"""Shared vocabulary for every analysis module."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field

# What kind of statement a finding is. The report keeps these apart.
Kind = Literal["confirmed_fact", "indicator", "inference", "claim", "unknown"]
Severity = Literal["info", "low", "medium", "high", "critical"]
Polarity = Literal["risk", "reassuring", "neutral"]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Source(BaseModel):
    name: str
    url: str | None = None
    retrieved_at: str = Field(default_factory=now_iso)


class Finding(BaseModel):
    agent: str
    category: str  # email | domain | url | content | document | recruiter | company | job | model
    title: str
    detail: str
    kind: Kind = "indicator"
    polarity: Polarity = "risk"
    severity: Severity = "info"
    confidence: float = Field(0.8, ge=0, le=1)
    # Findings with the same root describe the same underlying fact and are scored once.
    root: str = ""
    excerpt: str | None = None
    source: Source = Field(default_factory=lambda: Source(name="Submitted content"))
    reference: str | None = None  # key into knowledge.REFERENCES


class Context(BaseModel):
    """Optional details the user supplies next to the submission."""
    company: str = Field("", max_length=200)
    company_website: str = Field("", max_length=300)
    recruiter_name: str = Field("", max_length=200)
    recruiter_email: str = Field("", max_length=320)
    linkedin_url: str = Field("", max_length=300)


class Document(BaseModel):
    filename: str
    file_type: str
    sha256: str
    size: int
    text: str = ""
    pages: int | None = None
    metadata: dict[str, str] = {}
    flags: list[str] = []
    ocr_used: bool = False
    error: str | None = None
