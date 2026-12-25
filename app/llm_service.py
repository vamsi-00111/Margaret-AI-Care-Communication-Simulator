import os
import time
from typing import Type, TypeVar
from pydantic import BaseModel
from google import genai
from google.genai import types
from groq import Groq

from prompts import DISTRESS_GUARDRAIL_PROMPT, MARGARET_SYSTEM_PROMPT, FEEDBACK_SYSTEM_PROMPT
from schemas import DistressCheck, MargaretTurn, SessionFeedback

from CONFIG.settings import settings

T = TypeVar("T", bound=BaseModel)

PROVIDER = settings.llm_provider
GEMINI_MODEL = settings.gemini_model
GROQ_MODEL = settings.groq_model

gemini_client = genai.Client(api_key=settings.gemini_api_key) if settings.gemini_api_key else None
groq_client = Groq(api_key=settings.groq_api_key) if settings.groq_api_key else None


gemini_client = (
    genai.Client(api_key=settings.gemini_api_key)
    if settings.gemini_api_key
    else None
)
groq_client = (
    Groq(api_key=settings.groq_api_key) if settings.groq_api_key else None
)


def _call_gemini(
    system_prompt: str,
    user_prompt: str,
    response_model: Type[T],
    temperature: float,
) -> tuple[T, dict]:
    if not gemini_client:
        raise RuntimeError("GEMINI_API_KEY is not set in .env")
    response = gemini_client.models.generate_content(
        model=settings.gemini_model,
        contents=user_prompt,
        config=types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=temperature,
            response_mime_type="application/json",
            response_schema=response_model,
        ),
    )
    parsed = response_model.model_validate_json(response.text)
    usage = {
        "provider": "gemini",
        "model": settings.gemini_model,
        "input_tokens": getattr(response.usage_metadata, "prompt_token_count", 0) or 0,
        "output_tokens": getattr(response.usage_metadata, "candidates_token_count", 0) or 0,
    }
    return parsed, usage


def _call_groq(
    system_prompt: str,
    user_prompt: str,
    response_model: Type[T],
    temperature: float,
) -> tuple[T, dict]:
    if not groq_client:
        raise RuntimeError("GROQ_API_KEY is not set in .env")
    completion = groq_client.chat.completions.create(
        model=settings.groq_model,
        temperature=temperature,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        response_format={
            "type": "json_schema",
            "json_schema": {
                "name": response_model.__name__,
                "strict": False,
                "schema": response_model.model_json_schema(),
            },
        },
    )
    parsed = response_model.model_validate_json(completion.choices[0].message.content)
    usage = {
        "provider": "groq",
        "model": settings.groq_model,
        "input_tokens": getattr(completion.usage, "prompt_tokens", 0) or 0,
        "output_tokens": getattr(completion.usage, "completion_tokens", 0) or 0,
    }
    return parsed, usage


def call_structured_llm(
    system_prompt: str,
    user_prompt: str,
    response_model: Type[T],
    temperature: float = 0.4,
) -> tuple[T, dict]:
    """Call primary provider with 1 quick retry, then fall back if available."""
    primary = settings.llm_provider
    fallback = "groq" if primary == "gemini" else "gemini"
    runners = {"gemini": _call_gemini, "groq": _call_groq}
    clients = {"gemini": gemini_client, "groq": groq_client}

    last_err = None
    for attempt in range(2):
        try:
            return runners[primary](system_prompt, user_prompt, response_model, temperature)
        except Exception as exc:
            last_err = exc
            msg = str(exc)
            if ("503" in msg or "429" in msg or "UNAVAILABLE" in msg) and attempt == 0:
                time.sleep(1.5)
                continue
            break

    # Automatic fallback if the secondary API key is configured
    if clients.get(fallback):
        return runners[fallback](system_prompt, user_prompt, response_model, temperature)

    raise last_err


def format_history(history: list[dict]) -> str:
    """Format conversation history as a readable transcript."""
    lines = []
    for msg in history:
        role = "Student" if msg["role"] == "student" else msg["role"].capitalize()
        lines.append(f"{role}: {msg['text']}")
    return "\n".join(lines) if lines else "(No prior turns)"


def check_distress_guardrail(student_message: str, history: list[dict]) -> tuple[DistressCheck, dict]:
    """Dedicated safety guardrail function run BEFORE Margaret's persona LLM."""
    prompt = (
        f"Recent conversation:\n{format_history(history[-6:])}\n\n"
        f"Latest student message:\n\"{student_message}\""
    )
    return call_structured_llm(
        system_prompt=DISTRESS_GUARDRAIL_PROMPT,
        user_prompt=prompt,
        response_model=DistressCheck,
        temperature=0.0,
    )


def generate_margaret_reply(
    student_message: str,
    history: list[dict],
    current_trust: int,
) -> tuple[MargaretTurn, dict]:
    """Generate Margaret's adaptive in-character reply."""
    prompt = (
        f"Current trust_level: {current_trust}/10\n\n"
        f"Conversation so far:\n{format_history(history)}\n\n"
        f"Student just said: \"{student_message}\""
    )
    return call_structured_llm(
        system_prompt=MARGARET_SYSTEM_PROMPT,
        user_prompt=prompt,
        response_model=MargaretTurn,
        temperature=0.6,
    )


def generate_session_feedback(history: list[dict]) -> tuple[SessionFeedback, dict]:
    """Generate end-of-session feedback on communication, consent, and dignity."""
    prompt = f"Full session transcript:\n{format_history(history)}"
    return call_structured_llm(
        system_prompt=FEEDBACK_SYSTEM_PROMPT,
        user_prompt=prompt,
        response_model=SessionFeedback,
        temperature=0.3,
    )