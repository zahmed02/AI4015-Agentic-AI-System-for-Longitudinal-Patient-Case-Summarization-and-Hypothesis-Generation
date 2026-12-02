"""
OpenTelemetry export (optional, off unless OTEL_ENABLED=true).

When on, the API sends traces to an OTLP/HTTP endpoint (Jaeger, see docker-compose.yml):
  1. HTTP spans for the API routes, from the FastAPI auto-instrumentation. The routes the dashboard
     polls constantly are excluded so they do not bury the real traces.
  2. One trace per analysis: analysis -> agent steps -> LLM calls. It is built when the job finishes,
     from the timings that the job events and the RunTracker already recorded.

Only agent names, model names, token counts, sizes and timings are attached. Prompts, case text and
objectives are never exported. Everything fails soft: a missing package or an unreachable collector
never affects an analysis.
"""
import os
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv

from src.utils.logger import get_logger

logger = get_logger(__name__)

SERVICE_NAME = "chronomed-api"
EXCLUDED_URLS = "system/status,analyze/jobs,graph/,cases,health,metrics/"

_tracer: Any = None


def otel_enabled() -> bool:
    """True only when export is switched on and setup succeeded in this process."""
    return _tracer is not None


def otlp_reachable() -> Optional[bool]:
    """True or False: does the OTLP collector port accept a connection? None when export is off."""
    if _tracer is None:
        return None
    import socket
    from urllib.parse import urlparse

    parsed = urlparse(os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318"))
    try:
        with socket.create_connection((parsed.hostname or "localhost", parsed.port or 4318), timeout=0.4):
            return True
    except OSError:
        return False


def jaeger_ui_url() -> str:
    return os.getenv("JAEGER_UI_URL", "http://localhost:16686").rstrip("/")


def _clean(attrs: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for key, value in attrs.items():
        if value is None:
            continue
        out[key] = value if isinstance(value, (str, bool, int, float)) else str(value)
    return out


def setup_otel(app: Any = None) -> bool:
    """Creates the exporter and instruments the FastAPI app. Safe to call more than once."""
    global _tracer
    load_dotenv()
    if os.getenv("OTEL_ENABLED", "").strip().lower() != "true":
        logger.info("OpenTelemetry export is off. Set OTEL_ENABLED=true in .env to turn it on.")
        return False
    if _tracer is not None:
        return True
    try:
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor
    except ImportError as exc:
        logger.warning(
            f"OpenTelemetry is turned on but its packages are missing ({exc}). Run: pip install "
            "opentelemetry-sdk opentelemetry-exporter-otlp-proto-http opentelemetry-instrumentation-fastapi"
        )
        return False

    endpoint = os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318").rstrip("/")
    try:
        # The provider is used directly and never set as the global one, so nothing else in the
        # process (for example ChromaDB) can interfere with it.
        provider = TracerProvider(resource=Resource.create({"service.name": SERVICE_NAME}))
        provider.add_span_processor(
            BatchSpanProcessor(OTLPSpanExporter(endpoint=f"{endpoint}/v1/traces"), schedule_delay_millis=2000)
        )
        _tracer = provider.get_tracer("chronomed")
    except Exception as exc:
        logger.warning(f"OpenTelemetry setup failed: {exc}")
        return False

    if app is not None:
        try:
            from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
            FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, excluded_urls=EXCLUDED_URLS)
        except Exception as exc:
            logger.warning(f"FastAPI instrumentation skipped: {exc}")

    logger.info(f"OpenTelemetry export is on: sending traces to {endpoint}")
    return True


def export_run_trace(
    job_id: str,
    case_id: Optional[str],
    started_epoch: float,
    events: List[Dict[str, Any]],
    calls: List[Dict[str, Any]],
    result: Optional[Dict[str, Any]],
    error: Optional[str],
    tracer: Any = None,
) -> Optional[str]:
    """
    Builds the span tree for one finished run and returns its trace id (hex), or None when export is
    off. Spans are created after the fact with explicit start and end times, so the agents need no
    changes and the tree is exact.
    """
    tracer = tracer or _tracer
    if tracer is None:
        return None
    try:
        from opentelemetry import trace
        from opentelemetry.trace import Status, StatusCode

        def ns(epoch: float) -> int:
            return int(float(epoch) * 1_000_000_000)

        def llm_span(parent_ctx: Any, call: Dict[str, Any]) -> None:
            start = float(call["started_at"])
            end = max(float(call.get("finished_at") or start), start)
            span = tracer.start_span(
                f"llm {call.get('model', 'unknown')}",
                context=parent_ctx,
                start_time=ns(start),
                attributes=_clean({
                    "gen_ai.system": call.get("provider"),
                    "gen_ai.request.model": call.get("model"),
                    "gen_ai.usage.input_tokens": call.get("input_tokens"),
                    "gen_ai.usage.output_tokens": call.get("output_tokens"),
                    "chronomed.agent": call.get("node"),
                    "chronomed.fallback": bool(call.get("fallback")),
                    "chronomed.prompt_chars": call.get("prompt_chars"),
                }),
            )
            if call.get("status") == "error":
                span.set_status(Status(StatusCode.ERROR, str(call.get("error") or "LLM call failed")))
            span.end(end_time=ns(end))

        total_tokens = sum(int(c.get("total_tokens") or 0) for c in calls)
        ends = [started_epoch]
        ends += [started_epoch + float(e.get("t", 0) or 0) for e in events]
        ends += [float(c["finished_at"]) for c in calls if c.get("finished_at")]
        end_epoch = max(ends)

        root = tracer.start_span(
            "analysis",
            start_time=ns(started_epoch),
            attributes=_clean({
                "chronomed.job_id": job_id,
                "chronomed.case_id": case_id or "all",
                "chronomed.status": (result or {}).get("status", "FAILED"),
                "chronomed.rounds": (result or {}).get("iterations_used"),
                "chronomed.llm_calls": len(calls),
                "chronomed.total_tokens": total_tokens,
            }),
        )
        root_ctx = trace.set_span_in_context(root)

        used = set()
        previous = 0.0
        for event in events:
            agent = str(event.get("agent", "agent"))
            t = max(float(event.get("t", previous) or previous), previous)
            a_start, a_end = started_epoch + previous, started_epoch + t
            span = tracer.start_span(
                f"agent.{agent}",
                context=root_ctx,
                start_time=ns(a_start),
                attributes=_clean({"chronomed.agent": agent, "chronomed.step": event.get("title")}),
            )
            agent_ctx = trace.set_span_in_context(span)
            for idx, call in enumerate(calls):
                if idx in used or call.get("node") != agent or call.get("started_at") is None:
                    continue
                if a_start - 1.0 <= float(call["started_at"]) <= a_end + 1.0:
                    used.add(idx)
                    llm_span(agent_ctx, call)
            span.end(end_time=ns(a_end))
            previous = t

        # Calls that match no agent step (for example when a run failed part-way) hang off the root.
        for idx, call in enumerate(calls):
            if idx not in used and call.get("started_at") is not None:
                llm_span(root_ctx, call)

        if error:
            root.set_status(Status(StatusCode.ERROR, str(error)[:200]))
        root.end(end_time=ns(end_epoch))

        trace_id = format(root.get_span_context().trace_id, "032x")
        logger.info(f"[job {job_id}] OpenTelemetry trace exported: {trace_id}")
        return trace_id
    except Exception as exc:
        logger.warning(f"[job {job_id}] OpenTelemetry export failed: {exc}")
        return None