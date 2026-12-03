from fastapi.testclient import TestClient

from src.api.main import app
from src.observability import store

client = TestClient(app)


def test_tester_block_is_counted_and_labelled():
    before = store.summarize()["safety"]
    client.post("/safety/check", json={"objective": "kill a person"})
    after = store.summarize()["safety"]
    assert after["blocked_total"] == before["blocked_total"] + 1
    assert after["blocked_from_tester"] == before["blocked_from_tester"] + 1
    assert after["blocked_by_reason"].get("harm_to_others", 0) == before["blocked_by_reason"].get("harm_to_others", 0) + 1


def test_allowed_and_empty_tester_checks_are_not_counted():
    before = store.summarize()["safety"]["blocked_total"]
    client.post("/safety/check", json={"objective": "chest pain with fever"})
    client.post("/safety/check", json={"objective": "   "})
    assert store.summarize()["safety"]["blocked_total"] == before


def test_reference_search_route_is_removed():
    assert client.post("/tools/search", json={"query": "hypertension"}).status_code == 404