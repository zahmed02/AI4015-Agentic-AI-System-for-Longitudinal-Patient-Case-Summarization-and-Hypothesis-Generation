"""Builds the full metrics record (six dimensions) for one finished analysis."""
import os
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from typing import Any, Dict, List, Optional

from src.observability import scoring
from src.observability.otel import jaeger_ui_url, otel_enabled, otlp_reachable
from src.utils.logger import get_logger

logger = get_logger(__name__)

LOG_FILE = "logs/chronomed.log"
REFERENCE_TIMEOUT_SECONDS = 4.0


def langsmith_enabled() -> bool:
    flag = os.getenv("LANGSMITH_TRACING") or os.getenv("LANGCHAIN_TRACING_V2") or ""
    return flag.strip().lower() == "true" and bool(os.getenv("LANGSMITH_API_KEY") or os.getenv("LANGCHAIN_API_KEY"))


def fetch_reference(case_id: Optional[str]) -> Dict[str, Any]:
    """The case's own confirmed diagnoses from the knowledge graph. Gives up quickly if Neo4j is slow."""
    if not case_id:
        return {"available": False, "confirmed": [], "reason": "No case selected (global search)"}

    def _lookup() -> Dict[str, Any]:
        from src.retrieval.graph_retriever import get_graph_entities
        return get_graph_entities(case_id)

    pool = ThreadPoolExecutor(max_workers=1)
    try:
        entities = pool.submit(_lookup).result(timeout=REFERENCE_TIMEOUT_SECONDS)
    except FutureTimeout:
        return {"available": False, "confirmed": [], "reason": "The knowledge graph did not answer in time"}
    except Exception as exc:
        logger.warning(f"Reference lookup failed: {exc}")
        return {"available": False, "confirmed": [], "reason": "The knowledge graph is unavailable"}
    finally:
        pool.shutdown(wait=False)

    if not entities.get("available"):
        return {"available": False, "confirmed": [], "reason": "This case is not in the knowledge graph"}
    return {"available": True, "confirmed": entities.get("confirmed_diagnoses") or [], "reason": None}


def build_run_metrics(
    *,
    job_id: str,
    objective: str,
    case_id: Optional[str],
    max_iterations: int,
    state: Dict[str, Any],
    events: List[Dict[str, Any]],
    incidents: List[Dict[str, str]],
    calls: List[Dict[str, Any]],
    result: Optional[Dict[str, Any]],
    wall_seconds: float,
    started_iso: str,
    finished_iso: str,
    reference: Optional[Dict[str, Any]] = None,
    trace_id: Optional[str] = None,
) -> Dict[str, Any]:
    reference = reference if reference is not None else fetch_reference(case_id)
    rounds_used = (result or {}).get("iterations_used", state.get("iteration", 0))
    return {
        "job_id": job_id,
        "generated_at": finished_iso,
        "outcome": scoring.outcome_metrics(result, state, reference),
        "process": scoring.process_metrics(events, rounds_used, max_iterations, wall_seconds),
        "safety": scoring.safety_metrics(objective, result, state.get("hypotheses") or []),
        "cost": scoring.cost_metrics(calls, wall_seconds),
        "reliability": scoring.reliability_metrics(calls, incidents, result is not None, case_id),
        "observability": {
            "job_id": job_id,
            "started_at": started_iso,
            "finished_at": finished_iso,
            "events_recorded": len(events),
            "llm_calls_traced": len(calls),
            "llm_calls": calls,
            "log_file": LOG_FILE,
            "langsmith_tracing": langsmith_enabled(),
            "otel_tracing": otel_enabled(),
            "otel_reachable": otlp_reachable(),
            "trace_id": trace_id,
            "jaeger_url": jaeger_ui_url(),
        },
    }