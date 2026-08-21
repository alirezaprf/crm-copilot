"""Shared LLM wiring — OpenAI-compatible client pointed at OpenRouter.

Base URL, key, model, and reasoning effort all come from `.env`.
"""

from __future__ import annotations

import os

from openai import OpenAI

# OpenRouter reasoning efforts, plus the values that mean "don't ask for any".
EFFORTS = ("minimal", "low", "medium", "high")
DISABLED = ("", "off", "none", "false", "0")


def model() -> str:
    return os.environ.get("OPENAI_MODEL", "gpt-4o-mini")


def client(**kwargs) -> OpenAI:
    return OpenAI(
        api_key=os.environ.get("OPENAI_API_KEY", ""),
        base_url=os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"),
        **kwargs,
    )


# Answers are short by contract (see `RULES` in agent.py), but a reasoning model
# spends output tokens thinking before it writes any of them. Left unset, the
# gemini-3.7-flash — against the account balance, and a key with a spend limit
DEFAULT_MAX_TOKENS = 8000


def max_tokens() -> int:
    return int(os.environ.get("OPENAI_MAX_TOKENS", DEFAULT_MAX_TOKENS))


def extra_body() -> dict:
    """`extra_body=` for chat.completions — asks OpenRouter to think first when
    OPENAI_REASONING_EFFORT names an effort, and to stay silent otherwise.

    Providers that don't do reasoning ignore the field, so it is safe to pass
    on every call.
    """
    effort = os.environ.get("OPENAI_REASONING_EFFORT", "").strip().lower()
    if effort in DISABLED:
        return {}
    if effort not in EFFORTS:
        raise ValueError(
            f"OPENAI_REASONING_EFFORT={effort!r} is not one of {', '.join(EFFORTS)} "
            f"(or {'/'.join(DISABLED[1:])} to turn reasoning off)"
        )
    return {"reasoning": {"effort": effort}}
