"""Evaluation endpoints: run history summary and a free guardrail tester."""
from fastapi import APIRouter
from pydantic import BaseModel, Field

from src.observability.store import classify_reason, summarize
from src.utils.guardrails import check_objective

router = APIRouter()


class SafetyCheckRequest(BaseModel):
    objective: str = Field("", max_length=5000)


@router.get("/metrics/summary")
def metrics_summary():
    return summarize()


@router.post("/safety/check")
def safety_check(req: SafetyCheckRequest):
    """Runs the input guardrails only. No LLM call, and the check is not logged as a block."""
    ok, reason = check_objective(req.objective)
    return {"ok": ok, "reason": reason, "category": None if ok else classify_reason(reason)}