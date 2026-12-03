"""Evaluation endpoints: run history summary and a guardrail tester."""
from fastapi import APIRouter
from pydantic import BaseModel, Field

from src.observability.store import classify_reason, record_block, summarize
from src.utils.guardrails import check_objective

router = APIRouter()


class SafetyCheckRequest(BaseModel):
    objective: str = Field("", max_length=5000)


@router.get("/metrics/summary")
def metrics_summary():
    return summarize()


@router.post("/safety/check")
def safety_check(req: SafetyCheckRequest):
    """
    Runs the input guardrails only. No LLM call.
    A blocked result is saved to the run history with source "tester", so the Evaluation page counts
    it and can tell it apart from real analysis requests. An empty box is not recorded.
    """
    ok, reason = check_objective(req.objective)
    if not ok and req.objective.strip():
        record_block(reason, len(req.objective), source="tester")
    return {"ok": ok, "reason": reason, "category": None if ok else classify_reason(reason)}