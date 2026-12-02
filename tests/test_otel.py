"""OpenTelemetry tests. They use an in-memory exporter, so no Jaeger or network is needed."""
import pytest

pytest.importorskip("opentelemetry.sdk.trace")

from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from src.observability import otel

START = 1_000_000.0


def _call(node, begin, end, status="ok", fallback=False):
    ok = status == "ok"
    return {
        "node": node, "provider": "ChatGroq", "model": "m", "status": status,
        "error": None if ok else "RuntimeError: quota",
        "started_at": START + begin, "finished_at": START + end, "latency": end - begin,
        "prompt_chars": 1000, "fallback": fallback,
        "input_tokens": 100 if ok else None, "output_tokens": 20 if ok else None,
        "total_tokens": 120 if ok else None,
    }


def test_export_run_trace_builds_nested_spans():
    exporter = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    tracer = provider.get_tracer("test")

    events = [
        {"agent": "historian", "t": 30.0, "title": "h"},
        {"agent": "diagnostician", "t": 75.0, "title": "d"},
        {"agent": "critic", "t": 110.0, "title": "c"},
    ]
    calls = [
        _call("historian", 2, 29),
        _call("diagnostician", 32, 40, status="error"),
        _call("diagnostician", 41, 74, fallback=True),
        _call("critic", 77, 109),
    ]
    trace_id = otel.export_run_trace(
        "job1", "48", START, events, calls, {"status": "APPROVED", "iterations_used": 1}, None, tracer=tracer
    )

    spans = exporter.get_finished_spans()
    assert len(spans) == 8  # 1 root + 3 agent steps + 4 LLM calls
    root = next(s for s in spans if s.name == "analysis")
    assert trace_id == format(root.context.trace_id, "032x")
    assert root.attributes["chronomed.job_id"] == "job1"
    assert root.attributes["chronomed.llm_calls"] == 4

    agents = {s.name: s for s in spans if s.name.startswith("agent.")}
    assert set(agents) == {"agent.historian", "agent.diagnostician", "agent.critic"}
    llm = [s for s in spans if s.name.startswith("llm ")]
    assert len(llm) == 4
    for span in llm:
        parent = agents[f"agent.{span.attributes['chronomed.agent']}"]
        assert span.parent.span_id == parent.context.span_id

    failed = [s for s in llm if s.status.status_code.name == "ERROR"]
    assert len(failed) == 1 and "gen_ai.usage.input_tokens" not in failed[0].attributes
    assert any(s.attributes.get("gen_ai.usage.input_tokens") == 100 for s in llm)


def test_export_returns_none_when_disabled(monkeypatch):
    monkeypatch.setattr(otel, "_tracer", None)
    assert otel.export_run_trace("j", None, START, [], [], None, None) is None


def test_setup_is_off_by_default(monkeypatch):
    monkeypatch.setattr(otel, "_tracer", None)
    monkeypatch.setenv("OTEL_ENABLED", "false")
    assert otel.setup_otel() is False
    assert otel.otel_enabled() is False

def test_otlp_reachable(monkeypatch):
    monkeypatch.setattr(otel, "_tracer", None)
    assert otel.otlp_reachable() is None
    monkeypatch.setattr(otel, "_tracer", object())
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:9")
    assert otel.otlp_reachable() is False
