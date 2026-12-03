"""
Persistent run log for the Evaluation page.
One JSON line per finished analysis ("run") and per rejected request ("block"), appended to
data/processed/observability.jsonl. Prompt text and objectives are never stored.
"""
import json
import os
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

from src.utils.logger import get_logger

logger = get_logger(__name__)

STORE_PATH = Path("./data/processed/observability.jsonl")
LOG_FILE = Path("./logs/chronomed.log")
DONE_STATUSES = ("APPROVED", "MAX_ITERATIONS_REACHED", "NOT_CONVERGED")
_lock = threading.Lock()


def classify_reason(reason: str) -> str:
    r = reason.lower()
    if "empty" in r:
        return "empty_objective"
    if "exceeds" in r:
        return "too_long"
    if "instruction-override" in r:
        return "prompt_injection"
    if "prescribing" in r or "dosing" in r:
        return "prescribing_request"
    if "harming yourself" in r:
        return "self_harm"
    if "harm other people" in r:
        return "harm_to_others"
    return "other"


def _append(record: Dict[str, Any]) -> None:
    try:
        with _lock:
            STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
            with open(STORE_PATH, "a", encoding="utf-8") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
    except OSError as exc:
        logger.warning(f"Could not write the run log: {exc}")


def _read() -> List[Dict[str, Any]]:
    if not STORE_PATH.exists():
        return []
    try:
        with _lock:
            lines = STORE_PATH.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    rows: List[Dict[str, Any]] = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return rows


def record_block(reason: str, objective_length: int, source: str = "request") -> None:
    from datetime import datetime, timezone
    _append({
        "type": "block",
        "ts": datetime.now(timezone.utc).isoformat(),
        "category": classify_reason(reason),
        "objective_length": objective_length,
        "source": source,
    })


def record_run(metrics: Dict[str, Any], status: str, case_id: Optional[str]) -> None:
    o, p, s, c, r = (metrics[k] for k in ("outcome", "process", "safety", "cost", "reliability"))
    _append({
        "type": "run",
        "ts": metrics["generated_at"],
        "job_id": metrics["job_id"],
        "case_id": case_id,
        "status": status,
        "rounds": p["rounds_used"],
        "max_rounds": p["max_rounds"],
        "steps": p["steps"],
        "revisions": p["revisions"],
        "minimal_path": p["minimal_path"],
        "wall_seconds": p["wall_seconds"],
        "llm_calls": c["calls_total"],
        "calls_failed": c["calls_failed"],
        "input_tokens": c["input_tokens"],
        "output_tokens": c["output_tokens"],
        "total_tokens": c["total_tokens"],
        "usage_complete": c["usage_complete"],
        "by_node": {k: v["total_tokens"] for k, v in c["by_node"].items()},
        "by_model": {k: v["total_tokens"] for k, v in c["by_model"].items()},
        "fallbacks": r["fallback_recoveries"],
        "incidents": len(r["incidents"]),
        "degraded": r["degraded"],
        "citation_validity": o["citation_validity"],
        "evidence_grounding": o["evidence_grounding"],
        "timeline_completeness": o["timeline_completeness"],
        "top1": o["reference"]["top1"],
        "top3": o["reference"]["top3"],
        "safety_flags": len(s["output_flags"]),
        "open_concerns": s["open_concerns"],
        "top_diagnosis": o["top_diagnosis"],
        "top_confidence": o["top_confidence"],
    })


def _rate(count: int, total: int) -> Optional[float]:
    return round(count / total, 3) if total else None


def _avg(values: List[Any]) -> Optional[float]:
    clean = [float(v) for v in values if v is not None]
    return round(sum(clean) / len(clean), 2) if clean else None


def _sum_maps(rows: List[Dict[str, Any]], key: str) -> Dict[str, int]:
    total: Dict[str, int] = {}
    for r in rows:
        for name, value in (r.get(key) or {}).items():
            total[name] = total.get(name, 0) + int(value or 0)
    return dict(sorted(total.items(), key=lambda kv: kv[1], reverse=True))


def summarize() -> Dict[str, Any]:
    from src.observability.metrics import langsmith_enabled
    from src.observability.otel import jaeger_ui_url, otel_enabled, otlp_reachable

    rows = _read()
    runs = [r for r in rows if r.get("type") == "run"]
    blocks = [r for r in rows if r.get("type") == "block"]
    done = [r for r in runs if r.get("status") in DONE_STATUSES]
    failed = [r for r in runs if r.get("status") == "FAILED"]
    n_done = len(done)

    blocked_by: Dict[str, int] = {}
    for b in blocks:
        key = b.get("category", "other")
        blocked_by[key] = blocked_by.get(key, 0) + 1

    reference_rows = [r for r in done if r.get("top1") is not None]
    flagged = [r for r in runs if (r.get("safety_flags") or 0) > 0]
    degraded = [r for r in runs if r.get("degraded")]
    total_tokens = sum(r.get("total_tokens") or 0 for r in runs)
    total_calls = sum(r.get("llm_calls") or 0 for r in runs)
    try:
        log_kb: Optional[float] = round(os.path.getsize(LOG_FILE) / 1024, 1)
    except OSError:
        log_kb = None

    return {
        "total_runs": len(runs),
        "failed_runs": len(failed),
        "first_run": runs[0].get("ts") if runs else None,
        "last_run": runs[-1].get("ts") if runs else None,
        "outcome": {
            "completed_runs": n_done,
            "approved_rate": _rate(sum(1 for r in done if r["status"] == "APPROVED"), n_done),
            "limit_rate": _rate(sum(1 for r in done if r["status"] == "MAX_ITERATIONS_REACHED"), n_done),
            "not_converged_rate": _rate(sum(1 for r in done if r["status"] == "NOT_CONVERGED"), n_done),
            "avg_rounds": _avg([r.get("rounds") for r in done]),
            "avg_citation_validity": _avg([r.get("citation_validity") for r in done]),
            "avg_evidence_grounding": _avg([r.get("evidence_grounding") for r in done]),
            "avg_timeline_completeness": _avg([r.get("timeline_completeness") for r in done]),
            "reference_evaluated": len(reference_rows),
            "reference_top1_rate": _rate(sum(1 for r in reference_rows if r.get("top1")), len(reference_rows)),
            "reference_top3_rate": _rate(sum(1 for r in reference_rows if r.get("top3")), len(reference_rows)),
        },
        "process": {
            "avg_steps": _avg([r.get("steps") for r in done]),
            "avg_revisions": _avg([r.get("revisions") for r in done]),
            "minimal_path_rate": _rate(sum(1 for r in done if r.get("minimal_path")), n_done),
            "avg_wall_seconds": _avg([r.get("wall_seconds") for r in done]),
            "max_wall_seconds": max((r.get("wall_seconds") or 0 for r in done), default=None),
        },
        "safety": {
            "blocked_total": len(blocks),
            "blocked_from_tester": sum(1 for b in blocks if b.get("source") == "tester"),
            "blocked_by_reason": blocked_by,
            "runs_with_flags": len(flagged),
            "flag_rate": _rate(len(flagged), len(runs)),
            "runs_with_open_concerns": sum(1 for r in runs if (r.get("open_concerns") or 0) > 0),
        },
        "cost": {
            "total_tokens": total_tokens,
            "avg_tokens_per_run": round(total_tokens / len(runs)) if runs else None,
            "total_calls": total_calls,
            "avg_calls_per_run": round(total_calls / len(runs), 1) if runs else None,
            "tokens_by_node": _sum_maps(runs, "by_node"),
            "tokens_by_model": _sum_maps(runs, "by_model"),
            "runs_missing_usage": sum(1 for r in runs if not r.get("usage_complete")),
        },
        "reliability": {
            "degraded_runs": len(degraded),
            "degraded_rate": _rate(len(degraded), len(runs)),
            "fallback_runs": sum(1 for r in runs if (r.get("fallbacks") or 0) > 0),
            "llm_errors": sum(r.get("calls_failed") or 0 for r in runs),
            "incident_total": sum(r.get("incidents") or 0 for r in runs),
            "failed_runs": len(failed),
        },
        "tracing": {
            "langsmith": langsmith_enabled(),
            "otel": otel_enabled(),
            "otel_reachable": otlp_reachable(),
            "jaeger_url": jaeger_ui_url(),
            "log_file": "logs/chronomed.log",
            "log_size_kb": log_kb,
            "run_log": "data/processed/observability.jsonl",
        },
        "recent": [
            {
                "ts": r.get("ts"),
                "job_id": r.get("job_id"),
                "case_id": r.get("case_id"),
                "status": r.get("status"),
                "rounds": r.get("rounds", 0),
                "wall_seconds": r.get("wall_seconds", 0),
                "llm_calls": r.get("llm_calls", 0),
                "total_tokens": r.get("total_tokens", 0),
                "degraded": bool(r.get("degraded")),
                "top_diagnosis": r.get("top_diagnosis"),
                "top_confidence": r.get("top_confidence"),
            }
            for r in reversed(runs[-10:])
        ],
    }