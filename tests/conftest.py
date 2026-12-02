"""Shared test setup."""
import os

# Tests must never export traces or send prompts anywhere. These are set before any project module
# is imported, and load_dotenv() does not override variables that already exist.
os.environ["OTEL_ENABLED"] = "false"
os.environ["LANGSMITH_TRACING"] = "false"
os.environ["LANGCHAIN_TRACING_V2"] = "false"

import pytest

from src.observability import store


@pytest.fixture(autouse=True)
def isolated_run_log(tmp_path, monkeypatch):
    """Tests that hit /analyze would otherwise write fake blocked requests into the real run log."""
    monkeypatch.setattr(store, "STORE_PATH", tmp_path / "observability.jsonl")