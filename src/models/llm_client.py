"""
Central LLM client factory.
Primary: Gemini. Fallback: Groq.
Reads config.yaml by default; env vars (PRIMARY_LLM / FALLBACK_LLM) override it
so you can swap models for a single run without editing the file.

Timeouts matter: with the Gemini client's defaults, a rate-limited or overloaded call can retry
silently for many minutes, and the fallback only starts after the primary finally raises.
A short timeout and a single retry make a slow primary fail fast so the Groq fallback takes over.
"""
import os
from functools import lru_cache
from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_groq import ChatGroq
from src.utils.config import get as cfg_get
from src.utils.logger import get_logger

load_dotenv()
logger = get_logger(__name__)

PRIMARY_MODEL = os.getenv("PRIMARY_LLM") or cfg_get("llm.primary_model", "gemini-flash-latest")
FALLBACK_MODEL = os.getenv("FALLBACK_LLM") or cfg_get("llm.fallback_model", "openai/gpt-oss-120b")
GEMINI_KEY = os.getenv("GEMINI_API_KEY")
GROQ_KEY = os.getenv("GROQ_API_KEY")

# Seconds before one Gemini request is abandoned, and how many attempts the client makes.
PRIMARY_TIMEOUT = float(os.getenv("PRIMARY_TIMEOUT_SECONDS") or cfg_get("llm.primary_timeout_seconds", 90))
PRIMARY_RETRIES = int(os.getenv("PRIMARY_MAX_RETRIES") or cfg_get("llm.primary_max_retries", 1))


@lru_cache(maxsize=4)
def get_primary_llm(temperature: float = 0.0):
    base = dict(model=PRIMARY_MODEL, google_api_key=GEMINI_KEY, temperature=temperature)
    try:
        return ChatGoogleGenerativeAI(**base, timeout=PRIMARY_TIMEOUT, max_retries=PRIMARY_RETRIES)
    except Exception as exc:  # a client that rejects these options: keep working with its defaults
        logger.warning(f"Gemini client did not accept timeout and retry options ({exc}). Using its defaults.")
        return ChatGoogleGenerativeAI(**base)


@lru_cache(maxsize=4)
def get_fallback_llm(temperature: float = 0.0):
    return ChatGroq(
        model=FALLBACK_MODEL,
        groq_api_key=GROQ_KEY,
        temperature=temperature,
    )


def get_llm(temperature: float = 0.0):
    """Primary with automatic fallback on rate-limit / server errors."""
    primary = get_primary_llm(temperature=temperature)
    fallback = get_fallback_llm(temperature=temperature)
    return primary.with_fallbacks([fallback])