from functools import lru_cache
from typing import Literal
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_provider: Literal["gemini", "groq"] = "groq"

    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"

    groq_api_key: str | None = None
    groq_model: str = "openai/gpt-oss-120b"

    port: int = 8000

    @property
    def active_model(self) -> str:
        return self.gemini_model if self.llm_provider == "gemini" else self.groq_model


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()