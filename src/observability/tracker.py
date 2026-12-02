"""
Collects one record per LLM call (agent, model, tokens, latency, errors, fallbacks) for a single
analysis run. It is attached to the LangGraph run as a LangChain callback, so the agents need no
changes. Only sizes are stored, never prompt text. Observability must never break an analysis,
so every handler swallows its own errors.
"""
import threading
import time
from typing import Any, Dict, List, Optional
from uuid import UUID

from langchain_core.callbacks import BaseCallbackHandler

from src.utils.logger import get_logger

logger = get_logger(__name__)

GRAPH_MARKER = "Known entities (knowledge graph)"
FALLBACK_WINDOW_SECONDS = 5.0

# Used when LangGraph does not say which node a call belongs to.
PROMPT_MARKERS = [
    ("You are the Historian", "historian"),
    ("You are the Diagnostician", "diagnostician"),
    ("You are the Critic", "critic"),
    ("Extract structured clinical entities", "graph_builder"),
]


def _safe(method):
    def wrapper(self, *args, **kwargs):
        try:
            return method(self, *args, **kwargs)
        except Exception as exc:  # observability must never break an analysis
            logger.warning(f"RunTracker.{method.__name__} failed: {exc}")
            return None

    wrapper.__name__ = method.__name__
    return wrapper


def _as_int(value: Any) -> Optional[int]:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: List[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                parts.append(str(part.get("text", "")))
        return "".join(parts)
    return str(content)


def _extract_usage(response: Any):
    """Returns (usage dict or None, model name or None) from an LLMResult."""
    usage, model = None, None
    try:
        generation = response.generations[0][0]
        message = getattr(generation, "message", None)
        if message is not None:
            usage = getattr(message, "usage_metadata", None)
            meta = getattr(message, "response_metadata", None) or {}
            model = meta.get("model_name") or meta.get("model")
    except (AttributeError, IndexError, TypeError):
        pass
    if not usage:
        out = getattr(response, "llm_output", None) or {}
        token_usage = out.get("token_usage") or out.get("usage")
        if isinstance(token_usage, dict):
            usage = {
                "input_tokens": token_usage.get("prompt_tokens"),
                "output_tokens": token_usage.get("completion_tokens"),
                "total_tokens": token_usage.get("total_tokens"),
            }
        model = model or out.get("model_name")
    return usage, model


class RunTracker(BaseCallbackHandler):
    def __init__(self) -> None:
        super().__init__()
        self._lock = threading.Lock()
        self._pending: Dict[UUID, Dict[str, Any]] = {}
        self._last_error_at: Dict[str, float] = {}
        self.calls: List[Dict[str, Any]] = []

    def _begin(self, run_id, serialized, metadata, kwargs, first_text, total_chars, has_graph):
        node = (metadata or {}).get("langgraph_node") or ""
        if not node:
            node = next((n for marker, n in PROMPT_MARKERS if marker in first_text), "unknown")
        ids = (serialized or {}).get("id") or []
        provider = str(ids[-1]) if ids else str(kwargs.get("name") or "llm")
        params = kwargs.get("invocation_params") or {}
        model = (
            params.get("model")
            or params.get("model_name")
            or ((serialized or {}).get("kwargs") or {}).get("model")
            or "unknown"
        )
        now = time.time()
        with self._lock:
            last_error = self._last_error_at.get(node)
            self._pending[run_id] = {
                "node": node,
                "provider": provider,
                "model": str(model),
                "prompt_chars": total_chars,
                "graph_context": has_graph,
                "_t0": now,
                "_after_error": last_error is not None and (now - last_error) <= FALLBACK_WINDOW_SECONDS,
            }

    @_safe
    def on_chat_model_start(self, serialized, messages, *, run_id, parent_run_id=None, tags=None, metadata=None, **kwargs):
        texts = [_text_of(getattr(m, "content", "")) for batch in messages for m in batch]
        self._begin(
            run_id, serialized, metadata, kwargs,
            texts[0] if texts else "", sum(len(t) for t in texts),
            any(GRAPH_MARKER in t for t in texts),
        )

    @_safe
    def on_llm_start(self, serialized, prompts, *, run_id, parent_run_id=None, tags=None, metadata=None, **kwargs):
        self._begin(
            run_id, serialized, metadata, kwargs,
            prompts[0] if prompts else "", sum(len(p) for p in prompts),
            any(GRAPH_MARKER in p for p in prompts),
        )

    def _finish(self, run_id, status, usage=None, model=None, error=None):
        with self._lock:
            rec = self._pending.pop(run_id, None)
            if rec is None:
                return
            now = time.time()
            started = rec.pop("_t0")
            after_error = rec.pop("_after_error")
            usage = usage or {}
            details = usage.get("output_token_details") if isinstance(usage, dict) else None
            input_tokens = _as_int(usage.get("input_tokens"))
            output_tokens = _as_int(usage.get("output_tokens"))
            total = _as_int(usage.get("total_tokens"))
            if total is None and input_tokens is not None and output_tokens is not None:
                total = input_tokens + output_tokens
            rec.update({
                "id": len(self.calls) + 1,
                "status": status,
                "error": error,
                "latency": round(now - started, 2),
                "started_at": round(started, 3),
                "finished_at": round(now, 3),
                "model": str(model) if model else rec["model"],
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "total_tokens": total,
                "reasoning_tokens": _as_int(details.get("reasoning")) if isinstance(details, dict) else None,
                "usage_reported": status == "ok" and total is not None,
                "fallback": status == "ok" and after_error,
            })
            if status == "error":
                self._last_error_at[rec["node"]] = now
            else:
                self._last_error_at.pop(rec["node"], None)
            self.calls.append(rec)

    @_safe
    def on_llm_end(self, response, *, run_id, parent_run_id=None, **kwargs):
        usage, model = _extract_usage(response)
        self._finish(run_id, "ok", usage=usage, model=model)

    @_safe
    def on_llm_error(self, error, *, run_id, parent_run_id=None, **kwargs):
        self._finish(run_id, "error", error=f"{type(error).__name__}: {str(error)[:160]}")

    def snapshot(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [dict(c) for c in self.calls]

    def live_summary(self) -> Dict[str, int]:
        calls = self.snapshot()
        return {
            "calls": len(calls),
            "total_tokens": sum(c.get("total_tokens") or 0 for c in calls),
            "errors": sum(1 for c in calls if c["status"] == "error"),
            "fallbacks": sum(1 for c in calls if c.get("fallback")),
        }