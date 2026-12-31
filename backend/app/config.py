from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / ".data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", env_prefix="VOUCHLINE_", extra="ignore")

    env: str = "development"  # development | production | test
    database_url: str = f"sqlite:///{(DATA_DIR / 'vouchline.db').as_posix()}"
    # Derives the at-rest encryption key. Required in production.
    secret_key: str = ""
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000"
    # Shared with the web worker, which then vouches for the visitor's address.
    proxy_secret: str = ""
    public_url: str = "http://localhost:5173"
    session_days: int = 14
    retention_days: int = 0  # 0 keeps investigations until the user deletes them
    max_upload_mb: int = 10

    live_checks: bool = True  # DNS, RDAP and page fetches
    safe_browsing_key: str = ""
    urlhaus_key: str = ""

    llm_provider: str = "none"  # none | groq | anthropic
    llm_model: str = ""  # empty uses the provider's default below
    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""

    @field_validator("database_url")
    @classmethod
    def _psycopg(cls, v: str) -> str:
        """Hosts hand out postgres:// or postgresql:// addresses. We use the psycopg 3 driver."""
        for p in ("postgres://", "postgresql://"):
            if v.startswith(p):
                return "postgresql+psycopg://" + v[len(p):]
        return v

    @property
    def llm_name(self) -> str:
        """Provider shown to users, empty when none is ready."""
        if self.llm_provider == "groq":
            return "Groq" if self.groq_api_key else ""
        return "Anthropic" if self.llm_provider == "anthropic" else ""

    @property
    def production(self) -> bool:
        return self.env == "production"

    @property
    def origins(self) -> set[str]:
        return {o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()}


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if not s.secret_key:
        if s.production:
            raise RuntimeError("VOUCHLINE_SECRET_KEY must be set in production")
        key_file = DATA_DIR / "dev-secret.key"
        DATA_DIR.mkdir(exist_ok=True)
        if not key_file.exists():
            key_file.write_text(secrets.token_urlsafe(48))
        s.secret_key = key_file.read_text().strip()
    return s
