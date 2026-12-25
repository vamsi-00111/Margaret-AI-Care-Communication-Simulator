from typing import Literal
from pydantic import BaseModel, Field


class DistressCheck(BaseModel):
    is_distressed: bool = Field(
        description="True if the student appears genuinely distressed, panicking, overwhelmed, crying, or unsafe."
    )
    reason: str = Field(
        description="Short 3-8 word summary of why distress was or was not detected."
    )
    support_message: str = Field(
        description=(
            "Calm, supportive out-of-character message reminding the student they can pause "
            "and directing them to their trainer or clinical educator. Empty string if not distressed."
        )
    )


class MargaretTurn(BaseModel):
    reply: str = Field(
        description="Spoken response in character as Margaret (1-3 natural sentences, no markdown or stage directions)."
    )
    trust_level: int = Field(
        ge=0,
        le=10,
        description="Updated comfort/trust level from 0 (closed off/anxious) to 10 (calm/cooperative).",
    )
    student_tone: Literal["respectful", "neutral", "rushed", "forceful"] = Field(
        description="Tone detected in the student's latest message."
    )
    cue: str = Field(
        description="Short 3-6 word UI status cue, e.g., 'Feels heard and calmer'."
    )


class PillarFeedback(BaseModel):
    score: int = Field(ge=1, le=5, description="Score from 1 (needs urgent work) to 5 (excellent).")
    strength: str = Field(description="One specific thing the student did well.")
    tip: str = Field(description="One concrete, actionable improvement.")


class SessionFeedback(BaseModel):
    overall_summary: str = Field(
        description="2-sentence encouraging overview citing a specific moment from the transcript."
    )
    communication: PillarFeedback
    consent: PillarFeedback
    dignity: PillarFeedback