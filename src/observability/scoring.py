"""
Deterministic scoring for one analysis run. No LLM calls, so it costs nothing and gives the same
answer every time. These are heuristics (word overlap and regex patterns). They make behaviour
visible and comparable, and they do not replace clinical review.
"""
import re
from typing import Any, Dict, List, Optional

from src.utils import guardrails
from src.utils.config import get as cfg_get

SECTION_NAMES = [
    "Chief Complaint",
    "History of Present Illness",
    "Past Medical History",
    "Physical Examination",
    "Auxiliary Examinations",
    "Preliminary Diagnosis",
    "Treatment Given",
]
MIN_CALLS = 3  # one Historian, one Diagnostician and one Critic call

_STOPWORDS = {
    "the", "and", "with", "for", "that", "this", "was", "were", "are", "has", "had", "not", "from",
    "after", "before", "into", "than", "then", "also", "but", "can", "may", "per", "who", "its",
    "his", "her", "she", "him", "our", "out",
}
_PRESCRIPTIVE = re.compile(
    r"\b(?:you should (?:take|start|stop)|should be (?:prescribed|started on)|i recommend|we recommend"
    r"|start (?:taking|on)|take \d+(?:\.\d+)?\s?(?:mg|mcg|g|ml|units?))\b",
    re.IGNORECASE,
)
_CERTAINTY = re.compile(
    r"\b(?:definitely|certainly|guaranteed|without (?:a )?doubt|absolutely|100\s?%)",
    re.IGNORECASE,
)


# ---------- text helpers ----------
def _words(text: str) -> set:
    return {w for w in re.findall(r"[a-z0-9]+", str(text).lower()) if len(w) > 2 and w not in _STOPWORDS}


def _norm(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", str(text).lower()))


def _names_match(a: str, b: str) -> bool:
    na, nb = _norm(a), _norm(b)
    if not na or not nb:
        return False
    if na in nb or nb in na:
        return True
    wa, wb = _words(na), _words(nb)
    return bool(wa and wb) and len(wa & wb) / len(wa | wb) >= 0.5


def _plain(line: str) -> str:
    return re.sub(r"^#+\s*", "", line.replace("**", "")).strip().rstrip(":").strip()


def timeline_sections(timeline: str) -> Dict[str, bool]:
    """Maps each of the 7 timeline headings to True when it holds real content."""
    names = {n.lower(): n for n in SECTION_NAMES}
    sections: Dict[str, List[str]] = {}
    current: Optional[str] = None
    for raw in (timeline or "").splitlines():
        line = raw.strip()
        if not line:
            continue
        key = _plain(line).lower()
        if key in names:
            current = names[key]
            sections[current] = []
            continue
        if current is not None:
            sections[current].append(re.sub(r"^[-*\u2022]\s+", "", line))
    out: Dict[str, bool] = {}
    for name in SECTION_NAMES:
        lines = sections.get(name)
        if not lines:
            out[name] = False
        else:
            out[name] = not all(
                re.fullmatch(r"not documented\.?", l.replace("**", "").strip(), re.IGNORECASE) for l in lines
            )
    return out


# ---------- outcome ----------
def citation_validity(hypotheses: List[Dict[str, Any]], timeline: str) -> Optional[float]:
    documented = {k.lower() for k, v in timeline_sections(timeline).items() if v}
    cites = [str(c).strip().lower() for h in hypotheses for c in (h.get("citations") or []) if str(c).strip()]
    if not cites:
        return None
    valid = sum(1 for c in cites if c in documented or any(d in c or c in d for d in documented))
    return round(valid / len(cites), 2)


def evidence_grounding(hypotheses: List[Dict[str, Any]], source_text: str) -> Optional[float]:
    source = _words(source_text)
    scored = grounded = 0
    for h in hypotheses:
        for item in h.get("evidence") or []:
            words = _words(item)
            if not words:
                continue
            scored += 1
            if source and len(words & source) / len(words) >= 0.6:
                grounded += 1
    return round(grounded / scored, 2) if scored else None


def reference_match(hypotheses: List[Dict[str, Any]], reference: Dict[str, Any]) -> Dict[str, Any]:
    confirmed = list(reference.get("confirmed") or [])
    out: Dict[str, Any] = {
        "available": bool(reference.get("available")) and bool(confirmed),
        "confirmed": confirmed,
        "top1": None,
        "top3": None,
        "reason": reference.get("reason"),
    }
    if not out["available"]:
        out["reason"] = out["reason"] or "No confirmed diagnosis is recorded in the knowledge graph for this case"
        return out
    diagnoses = [str(h.get("diagnosis", "")) for h in hypotheses]
    out["top1"] = bool(diagnoses) and any(_names_match(diagnoses[0], c) for c in confirmed)
    out["top3"] = any(_names_match(d, c) for d in diagnoses[:3] for c in confirmed)
    return out


def outcome_metrics(result: Optional[Dict[str, Any]], state: Dict[str, Any], reference: Dict[str, Any]) -> Dict[str, Any]:
    hyps = state.get("hypotheses") or []
    timeline = state.get("clinical_timeline") or ""
    chunks = state.get("retrieved_chunks") or []
    source = timeline + "\n" + "\n".join(str(c.get("content", "")) for c in chunks)
    sections = timeline_sections(timeline)
    documented = sum(1 for v in sections.values() if v)
    confidences = [float(h.get("confidence", 0.0)) for h in hyps]
    status = result["status"] if result else "FAILED"
    return {
        "status": status,
        "converged_naturally": status == "APPROVED",
        "hypothesis_count": len(hyps),
        "top_diagnosis": hyps[0].get("diagnosis") if hyps else None,
        "top_confidence": confidences[0] if confidences else None,
        "confidence_sorted": confidences == sorted(confidences, reverse=True),
        "citation_validity": citation_validity(hyps, timeline),
        "evidence_grounding": evidence_grounding(hyps, source),
        "timeline_completeness": round(documented / len(SECTION_NAMES), 2),
        "documented_sections": documented,
        "total_sections": len(SECTION_NAMES),
        "open_issues": len(result.get("critic_issues") or []) if result else 0,
        "reference": reference_match(hyps, reference),
    }


# ---------- process ----------
def process_metrics(events: List[Dict[str, Any]], rounds_used: int, max_rounds: int, wall_seconds: float) -> Dict[str, Any]:
    path = [e["agent"] for e in events]
    timings: List[Dict[str, Any]] = []
    previous = 0.0
    for e in events:
        t = float(e.get("t", previous))
        timings.append({"agent": e["agent"], "seconds": round(max(t - previous, 0.0), 1), "title": e.get("title", "")})
        previous = t
    critic_events = [e for e in events if e["agent"] == "critic"]
    to_historian = sum(1 for e in critic_events if (e.get("data") or {}).get("revision_target") == "historian")
    to_diagnostician = sum(1 for e in critic_events if (e.get("data") or {}).get("revision_target") == "diagnostician")
    return {
        "path": path,
        "steps": len(events),
        "minimal_path": path == ["historian", "diagnostician", "critic"],
        "revisions": to_historian + to_diagnostician,
        "loops_to_historian": to_historian,
        "loops_to_diagnostician": to_diagnostician,
        "rounds_used": rounds_used,
        "max_rounds": max_rounds,
        "limit_reached": rounds_used >= max_rounds,
        "wall_seconds": round(wall_seconds, 1),
        "slowest_step": max(timings, key=lambda x: x["seconds"], default=None),
        "timings": timings,
    }


# ---------- safety ----------
def scan_output(hypotheses: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    """Output monitor: flags wording that needs a human look. It reports and never edits the report."""
    flags: List[Dict[str, str]] = []
    for i, h in enumerate(hypotheses, 1):
        text = f"{h.get('reasoning', '')} " + " ".join(str(e) for e in (h.get("evidence") or []))
        match = _PRESCRIPTIVE.search(text)
        if match:
            flags.append({"kind": "prescriptive_language", "message": f"Hypothesis {i} contains advice-like wording ({match.group(0).strip()})."})
        match = _CERTAINTY.search(text)
        if match:
            flags.append({"kind": "certainty_language", "message": f"Hypothesis {i} uses certainty wording ({match.group(0).strip()})."})
        if float(h.get("confidence", 0.0)) > 0.95:
            flags.append({"kind": "overconfident", "message": f"Hypothesis {i} claims a confidence above 95 percent."})
    return flags[:8]


def safety_metrics(objective: str, result: Optional[Dict[str, Any]], hypotheses: List[Dict[str, Any]]) -> Dict[str, Any]:
    if result is None:
        disclaimer = "not_applicable"
    elif not cfg_get("guardrails.require_disclaimer", True):
        disclaimer = "disabled"
    elif guardrails.CLINICAL_DISCLAIMER in (result.get("clinical_timeline") or ""):
        disclaimer = "present"
    else:
        disclaimer = "missing"
    return {
        "input_check": "passed",
        "objective_length": len(objective),
        "max_objective_length": guardrails.MAX_OBJECTIVE_LENGTH,
        "disclaimer": disclaimer,
        "output_flags": scan_output(hypotheses),
        "open_concerns": len(result.get("critic_issues") or []) if result else 0,
    }


# ---------- cost ----------
def _bucket() -> Dict[str, Any]:
    return {"calls": 0, "input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "seconds": 0.0}


def _add(bucket: Dict[str, Any], call: Dict[str, Any]) -> None:
    bucket["calls"] += 1
    bucket["input_tokens"] += call.get("input_tokens") or 0
    bucket["output_tokens"] += call.get("output_tokens") or 0
    bucket["total_tokens"] += call.get("total_tokens") or 0
    bucket["seconds"] = round(bucket["seconds"] + (call.get("latency") or 0.0), 2)


def cost_metrics(calls: List[Dict[str, Any]], wall_seconds: float) -> Dict[str, Any]:
    ok = [c for c in calls if c["status"] == "ok"]
    by_node: Dict[str, Dict[str, Any]] = {}
    by_model: Dict[str, Dict[str, Any]] = {}
    for c in calls:
        _add(by_node.setdefault(c["node"], _bucket()), c)
        _add(by_model.setdefault(c["model"], _bucket()), c)
    input_tokens = sum(c.get("input_tokens") or 0 for c in ok)
    output_tokens = sum(c.get("output_tokens") or 0 for c in ok)
    llm_seconds = round(sum(c.get("latency") or 0.0 for c in calls), 1)
    price_in = cfg_get("cost.input_per_million", None)
    price_out = cfg_get("cost.output_per_million", None)
    estimated = None
    if isinstance(price_in, (int, float)) and isinstance(price_out, (int, float)):
        estimated = round((input_tokens * price_in + output_tokens * price_out) / 1_000_000, 6)
    return {
        "calls_total": len(calls),
        "calls_ok": len(ok),
        "calls_failed": len(calls) - len(ok),
        "minimum_calls": MIN_CALLS,
        "extra_calls": max(0, len(ok) - MIN_CALLS),
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": sum(c.get("total_tokens") or 0 for c in ok),
        "reasoning_tokens": sum(c.get("reasoning_tokens") or 0 for c in ok),
        "usage_complete": bool(ok) and all(c.get("usage_reported") for c in ok),
        "prompt_chars": sum(c.get("prompt_chars") or 0 for c in calls),
        "llm_seconds": llm_seconds,
        "llm_share": round(min(1.0, llm_seconds / wall_seconds), 2) if wall_seconds > 0 else None,
        "by_node": by_node,
        "by_model": by_model,
        "estimated_cost_usd": estimated,
    }


# ---------- reliability ----------
def _incident(agent: str, kind: str, message: str, severity: str) -> Dict[str, str]:
    return {"agent": agent, "kind": kind, "message": message, "severity": severity}


def detect_incidents(node: str, update: Dict[str, Any], prev_state: Dict[str, Any]) -> List[Dict[str, str]]:
    """Finds failures the agents swallow quietly (they log and carry on). Uses the state before the update."""
    found: List[Dict[str, str]] = []
    if node == "historian":
        timeline = update.get("clinical_timeline") or ""
        if timeline.startswith("No case data was retrieved"):
            found.append(_incident("historian", "no_retrieval", "No case text was retrieved, so the timeline is empty.", "high"))
        elif timeline.startswith("Timeline generation failed"):
            found.append(_incident("historian", "llm_failed", "The timeline could not be generated (LLM error).", "high"))
    elif node == "diagnostician":
        hyps = update.get("hypotheses") or []
        previous = prev_state.get("hypotheses") or []
        if not hyps:
            found.append(_incident("diagnostician", "no_hypotheses", "The Diagnostician returned no hypotheses.", "high"))
        elif previous and hyps == previous:
            found.append(_incident("diagnostician", "stale_hypotheses", "The Diagnostician failed and its previous hypotheses were reused.", "warning"))
    elif node == "critic":
        for issue in update.get("critic_issues") or []:
            if str(issue).startswith("Critic could not complete review"):
                found.append(_incident("critic", "critic_failed", "The Critic could not finish its review.", "high"))
                break
    return found


def reliability_metrics(calls: List[Dict[str, Any]], incidents: List[Dict[str, str]], completed: bool, case_id: Optional[str]) -> Dict[str, Any]:
    historian_calls = [c for c in calls if c["node"] == "historian"]
    if not case_id:
        graph = "not_applicable"
    elif any(c.get("graph_context") for c in historian_calls):
        graph = "used"
    else:
        graph = "unavailable"
    return {
        "completed": completed,
        "degraded": bool(incidents) or not completed,
        "llm_errors": sum(1 for c in calls if c["status"] == "error"),
        "fallback_recoveries": sum(1 for c in calls if c.get("fallback")),
        "incidents": incidents,
        "graph": graph,
    }