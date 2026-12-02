"""
In-memory background runner for long agentic analyses.
The LangGraph workflow is streamed node by node, so the frontend can show a real reasoning trace.
A RunTracker callback records every LLM call (tokens, latency, errors, fallbacks), and when the run
finishes the six-dimension metrics are built and saved to the run log.
Jobs live in memory: restarting the API clears them. The run log on disk is kept.
"""
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Optional, Tuple

from langgraph.graph import END

from src.graph.workflow import route_after_critic
from src.observability.metrics import build_run_metrics
from src.observability.scoring import detect_incidents
from src.observability.store import record_run
from src.observability.otel import export_run_trace
from src.observability.tracker import RunTracker
from src.utils.logger import get_logger

logger = get_logger(__name__)

MAX_STORED_JOBS = 50
_jobs: Dict[str, Dict[str, Any]] = {}
_lock = threading.Lock()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _create_job(objective: str, case_id: Optional[str], max_iterations: int) -> str:
    job_id = uuid.uuid4().hex[:12]
    with _lock:
        _jobs[job_id] = {
            "job_id": job_id,
            "status": "running",
            "current_stage": "historian",
            "events": [],
            "incidents": [],
            "tracker": RunTracker(),
            "result": None,
            "metrics": None,
            "error": None,
            "objective": objective,
            "case_id": case_id,
            "max_iterations": max_iterations,
            "started_at": time.time(),
            "finished_at": None,
        }
        overflow = len(_jobs) - MAX_STORED_JOBS
        if overflow > 0:
            finished = sorted(
                (j for j in _jobs.values() if j["status"] != "running"),
                key=lambda j: j["started_at"],
            )
            for old in finished[:overflow]:
                _jobs.pop(old["job_id"], None)
    return job_id


def get_job(job_id: str) -> Optional[Dict[str, Any]]:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            return None
        snapshot = {k: v for k, v in job.items() if k not in ("tracker", "incidents")}
        snapshot["events"] = list(job["events"])
        tracker = job["tracker"]
        end = job["finished_at"] or time.time()
        snapshot["elapsed_seconds"] = round(end - job["started_at"], 1)
    snapshot["live"] = tracker.live_summary()
    return snapshot


def _describe(node: str, update: Dict[str, Any]) -> Tuple[str, str, Dict[str, Any]]:
    if node == "historian":
        chunks = update.get("retrieved_chunks", [])
        timeline = update.get("clinical_timeline", "")
        return (
            "Historian built the clinical timeline",
            f"{len(chunks)} excerpts retrieved, {len(timeline)} characters of timeline",
            {"chunks": len(chunks)},
        )
    if node == "diagnostician":
        hyps = update.get("hypotheses", [])
        return (
            "Diagnostician proposed hypotheses",
            f"{len(hyps)} differential diagnoses ranked by confidence",
            {"hypotheses": [{"diagnosis": h["diagnosis"], "confidence": h["confidence"]} for h in hyps]},
        )
    if node == "critic":
        approved = bool(update.get("critic_approved"))
        issues = list(update.get("critic_issues", []))
        target = update.get("revision_target", "none")
        if approved and not issues:
            title = "Critic approved the hypotheses"
        elif approved:
            title = "Iteration limit reached, accepted with open concerns"
        elif update.get("should_revise"):
            title = f"Critic requested a revision from the {target}"
        else:
            title = "Critic could not approve the hypotheses"
        return (
            title,
            f"Review round {update.get('iteration', '?')}: {len(issues)} issue(s) raised",
            {
                "approved": approved,
                "issues": issues,
                "feedback": update.get("critic_feedback", ""),
                "revision_target": target,
                "iteration": update.get("iteration"),
            },
        )
    return (node, "", {})


def _next_stage(node: str, state: Dict[str, Any]) -> Optional[str]:
    if node == "historian":
        return "diagnostician"
    if node == "diagnostician":
        return "critic"
    if node == "critic":
        nxt = route_after_critic(state)
        return None if nxt == END else nxt
    return None


def _run(job_id: str, graph, initial_state: Dict[str, Any], build_result: Callable[[Dict[str, Any], float], Dict[str, Any]]):
    started = time.time()
    started_iso = _now_iso()
    state: Dict[str, Any] = dict(initial_state)
    with _lock:
        job0 = _jobs[job_id]
        tracker: RunTracker = job0["tracker"]
        objective, case_id, max_iterations = job0["objective"], job0["case_id"], job0["max_iterations"]

    logger.info(f"[job {job_id}] started: case_id={case_id} max_iterations={max_iterations}")
    result: Optional[Dict[str, Any]] = None
    error: Optional[str] = None
    try:
        run_config = {
            "callbacks": [tracker],
            "run_name": "chronomed-analysis",
            "tags": ["chronomed", "analysis"],
            "metadata": {"job_id": job_id, "case_id": case_id or "all", "max_rounds": max_iterations},
        }
        for chunk in graph.stream(initial_state, config=run_config, stream_mode="updates"):
            for node, update in chunk.items():
                if not isinstance(update, dict):
                    continue
                found = detect_incidents(node, update, state)  # compares with the state before this update
                state.update(update)
                title, detail, data = _describe(node, update)
                if found:
                    data = {**data, "incidents": found}
                    for inc in found:
                        logger.warning(f"[job {job_id}] incident in {inc['agent']}: {inc['message']}")
                nxt = _next_stage(node, state)
                with _lock:
                    job = _jobs[job_id]
                    job["incidents"].extend(found)
                    job["events"].append({
                        "id": len(job["events"]) + 1,
                        "t": round(time.time() - started, 1),
                        "agent": node,
                        "title": title,
                        "detail": detail,
                        "data": data,
                    })
                    job["current_stage"] = nxt
        result = build_result(state, time.time() - started)
    except Exception as e:
        logger.error(f"[job {job_id}] failed: {e}")
        error = str(e)

    wall = time.time() - started
    with _lock:
        events = list(_jobs[job_id]["events"])
        incidents = list(_jobs[job_id]["incidents"])

    trace_id = export_run_trace(job_id, case_id, started, events, tracker.snapshot(), result, error)
    metrics: Optional[Dict[str, Any]] = None
    try:
        metrics = build_run_metrics(
            job_id=job_id, objective=objective, case_id=case_id, max_iterations=max_iterations, trace_id=trace_id,
            state=state, events=events, incidents=incidents, calls=tracker.snapshot(),
            result=result, wall_seconds=wall, started_iso=started_iso, finished_iso=_now_iso(),
        )
        record_run(metrics, status=result["status"] if result else "FAILED", case_id=case_id)
    except Exception as e:  # metrics must never break the analysis result
        logger.error(f"[job {job_id}] could not build metrics: {e}")

    with _lock:
        job = _jobs[job_id]
        job["status"] = "failed" if error else "completed"
        job["result"] = result
        job["error"] = error
        job["metrics"] = metrics
        job["current_stage"] = None
        job["finished_at"] = time.time()

    live = tracker.live_summary()
    logger.info(
        f"[job {job_id}] {'failed' if error else 'completed'} in {wall:.0f}s: {live['calls']} LLM calls, "
        f"{live['total_tokens']} tokens, {live['errors']} errors, {len(incidents)} incident(s)"
    )


def start_job(graph, objective: str, case_id: Optional[str], max_iterations: int,
              build_result: Callable[[Dict[str, Any], float], Dict[str, Any]]) -> str:
    job_id = _create_job(objective, case_id, max_iterations)
    initial_state = {
        "objective": objective,
        "case_id": case_id,
        "iteration": 0,
        "max_iterations": max_iterations,
    }
    threading.Thread(
        target=_run, args=(job_id, graph, initial_state, build_result), daemon=True
    ).start()
    return job_id