import asyncio
import json
from typing import Literal

import edge_tts
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.llm_service import (
    check_distress_guardrail,
    generate_margaret_reply,
    generate_session_feedback,
)
from prompts import (
    DISTRESS_BANNER_TITLE,
    DISTRESS_FALLBACK_MESSAGE,
    DISTRESS_SPEAKER_LABEL,
    MARGARET_OPENING_LINE,
)
from schemas import SessionFeedback
from CONFIG.settings import settings

app = FastAPI(title="Margaret Voice Simulation")

TONE_PROFILES = {
    "respectful": {"voice": "en-US-MichelleNeural", "rate": "-15%", "pitch": "-20Hz", "volume": "+0%"},
    "neutral":    {"voice": "en-US-MichelleNeural", "rate": "-20%", "pitch": "-18Hz", "volume": "+0%"},
    "rushed":     {"voice": "en-US-MichelleNeural", "rate": "-10%",  "pitch": "-15Hz", "volume": "+5%"},
    "forceful":   {"voice": "en-US-MichelleNeural", "rate": "-6%",  "pitch": "-10Hz",  "volume": "+5%"},
    "distressed": {"voice": "en-US-AriaNeural",     "rate": "-4%",  "pitch": "+0Hz",  "volume": "-5%"},
}


class HistoryItem(BaseModel):
    role: Literal["student", "margaret", "support"]
    text: str


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[HistoryItem] = Field(default_factory=list)
    trust_level: int = Field(default=5, ge=0, le=10)


class FeedbackRequest(BaseModel):
    history: list[HistoryItem] = Field(min_length=1)


class FeedbackAPIResponse(BaseModel):
    feedback: SessionFeedback
    usage: dict


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    tone: Literal["respectful", "neutral", "rushed", "forceful", "distressed"] = "neutral"
    is_support: bool = False


async def _stream_tts(text: str, tone: str, is_support: bool):
    profile = (
        TONE_PROFILES["distressed"]
        if is_support
        else TONE_PROFILES.get(tone, TONE_PROFILES["neutral"])
    )
    communicate = edge_tts.Communicate(
        text=text,
        voice=profile["voice"],
        rate=profile["rate"],
        pitch=profile["pitch"],
        volume=profile["volume"],
    )
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            yield chunk["data"]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "provider": settings.llm_provider,
        "model": settings.active_model,
    }


@app.get("/api/opening")
def get_opening():
    return {"reply": MARGARET_OPENING_LINE, "trust_level": 5}


@app.post("/api/chat/stream")
async def chat_stream(req: ChatRequest):
    async def event_stream():
        try:
            hist = [h.model_dump() for h in req.history]

            # Step 1: Distress guardrail FIRST (offloaded so the event loop stays free)
            guardrail, g_usage = await asyncio.to_thread(
                check_distress_guardrail, req.message, hist
            )
            if guardrail.is_distressed:
                safe_reply = guardrail.support_message.strip() or DISTRESS_FALLBACK_MESSAGE
                payload = {
                    "type": "distress",
                    "mode": "distress_support",
                    "reply": safe_reply,
                    "speaker_label": DISTRESS_SPEAKER_LABEL,
                    "banner_title": DISTRESS_BANNER_TITLE,
                    "trust_level": req.trust_level,
                    "student_tone": "distressed",
                    "cue": guardrail.reason,
                    "usage": g_usage,
                }
                yield json.dumps(payload) + "\n"
                return

            # Step 2: Generate Margaret reply (offloaded to a worker thread)
            turn, m_usage = await asyncio.to_thread(
                generate_margaret_reply, req.message, hist, req.trust_level
            )

            words = turn.reply.split(" ")
            for i, word in enumerate(words):
                token = word if i == 0 else " " + word
                yield json.dumps({"type": "delta", "text": token}) + "\n"

            total_usage = {
                "provider": m_usage["provider"],
                "model": m_usage["model"],
                "input_tokens": g_usage["input_tokens"] + m_usage["input_tokens"],
                "output_tokens": g_usage["output_tokens"] + m_usage["output_tokens"],
            }
            yield json.dumps({
                "type": "done",
                "mode": "in_character",
                "reply": turn.reply,
                "speaker_label": "Margaret",
                "banner_title": "",
                "trust_level": turn.trust_level,
                "student_tone": turn.student_tone,
                "cue": turn.cue,
                "usage": total_usage,
            }) + "\n"
        except Exception as exc:
            yield json.dumps({"type": "error", "detail": str(exc)}) + "\n"

    return StreamingResponse(event_stream(), media_type="application/x-ndjson")


@app.get("/api/tts")
async def text_to_speech_get(
    text: str = Query(..., min_length=1, max_length=1000),
    tone: Literal["respectful", "neutral", "rushed", "forceful", "distressed"] = "neutral",
    is_support: bool = False,
):
    return StreamingResponse(
        _stream_tts(text, tone, is_support),
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-cache"},
    )


@app.post("/api/tts")
async def text_to_speech(req: TTSRequest):
    return StreamingResponse(
        _stream_tts(req.text, req.tone, req.is_support),
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-cache"},
    )


@app.post("/api/feedback", response_model=FeedbackAPIResponse)
def feedback(req: FeedbackRequest):
    try:
        hist = [h.model_dump() for h in req.history]
        fb, usage = generate_session_feedback(hist)
        return FeedbackAPIResponse(feedback=fb, usage=usage)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


# Serve the frontend from ./static
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
def index():
    return FileResponse("static/index.html")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=settings.port, reload=True)