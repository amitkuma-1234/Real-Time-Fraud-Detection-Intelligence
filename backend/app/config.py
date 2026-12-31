from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path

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
    public_url: str = "http://localhost:5173"
    session_days: int = 14
    retention_days: int = 0  # 0 keeps investigations until the user deletes them
    max_upload_mb: int = 10

    live_checks: bool = True  # DNS, RDAP and page fetches
    safe_browsing_key: str = ""
    urlhaus_key: str = ""

    llm_provider: str = "none"  # none | anthropic
    llm_model: str = "claude-opus-5-6"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""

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
