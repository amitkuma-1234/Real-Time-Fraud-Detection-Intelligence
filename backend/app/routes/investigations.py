from __future__ import annotations

import json
import re
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, ValidationError
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..engine import documents, graph
from ..engine.report_pdf import render
from ..engine.types import Context, Finding, Source
from ..models import CommunityReport, Investigation, User
from ..security import DB, CurrentUser, audit, limiter

router = APIRouter(prefix="/api/investigations", tags=["investigations"])
MAX_TEXT = 60_000


def community_lookup(db: Session):
    def look(targets: list[str]) -> list[Finding]:
        if not targets:
            return []
        rows = db.execute(select(CommunityReport.target_key, func.count(func.distinct(CommunityReport.reporter_id)))
                          .where(CommunityReport.status == "published", CommunityReport.target_key.in_(targets)).group_by(CommunityReport.target_key))
        return [Finding(agent="company_intelligence", category="company", kind="claim", severity="medium" if n < 3 else "high", confidence=0.6, root=f"community:{k}", excerpt=k,
                        title=f"Reported by {max(n, 1)} Vouchline {'member' if n < 2 else 'members'}", detail="A moderator reviewed the report for publication. The accusation itself is not proven.",
                        source=Source(name="Vouchline community reports")) for k, n in rows]
    return look


def _title(text: str, report: dict, filename: str | None) -> str:
    if report["email"] and report["email"]["subject"]:
        return report["email"]["subject"][:120]
    if filename:
        return filename[:120]
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "Untitled check")
    return re.sub(r"\s+", " ", first)[:120]


def summary(i: Investigation) -> dict:
    return {"id": i.id, "title": i.title, "kind": i.kind, "level": i.level, "score": i.score, "saved": i.saved, "created_at": i.created_at}


def own(db: Session, user: User, iid: str) -> Investigation:
    i = db.scalar(select(Investigation).where(Investigation.id == iid, Investigation.user_id == user.id))
    if i is None:
        raise HTTPException(404, "This report does not exist.")
    return i


@router.post("", status_code=201)
def create(user: CurrentUser, db: DB, text: Annotated[str, Form(max_length=MAX_TEXT)] = "", kind: Annotated[str, Form(max_length=24)] = "",
           context: Annotated[str, Form(max_length=4000)] = "{}", live_checks: Annotated[bool, Form()] = True, llm: Annotated[bool, Form()] = False,
           file: Annotated[UploadFile | None, File()] = None):
    limiter.check(f"investigate:{user.id}", 30, 3600)
    s = get_settings()
    if kind and kind not in graph.KINDS:
        raise HTTPException(422, "Unknown submission type.")
    try:
        ctx = Context.model_validate_json(context)
    except ValidationError:
        raise HTTPException(422, "The extra details are not valid.")
    doc = None
    if file is not None and file.filename:
        limit = s.max_upload_mb * 1024 * 1024
        data = file.file.read(limit + 1)
        try:
            ext = documents.validate(file.filename, data, limit)
        except documents.RejectedFile as e:
            raise HTTPException(422, str(e))
        if ext == "eml":
            text = data.decode("utf-8", "replace")[:400_000]
            kind = "email"
        else:
            doc = documents.parse(file.filename, data, ext)
    if not (text.strip() or doc or ctx.recruiter_email.strip()):
        raise HTTPException(422, "Paste a message or link, or add a file.")
    report = graph.investigate(text or (ctx.recruiter_email if not doc else ""), kind_hint=kind, context=ctx, document=doc, live=live_checks and s.live_checks,
                               llm_consent=llm and user.llm_consent, community=community_lookup(db))
    a = report["assessment"]
    i = Investigation(user_id=user.id, title=_title(text or ctx.recruiter_email, report, doc.filename if doc else None), kind=report["kind"], level=a["level"], score=a["score"], report=json.dumps(report))
    db.add(i)
    audit(db, user.id, "investigation.created", report["kind"])
    db.commit()
    return summary(i) | {"report": report}


@router.get("")
def listing(user: CurrentUser, db: DB, level: Annotated[str, Query(max_length=16)] = "", kind: Annotated[str, Query(max_length=24)] = "", saved: bool = False,
            offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=100)] = 25):
    q = select(Investigation).where(Investigation.user_id == user.id)
    if level:
        q = q.where(Investigation.level == level)
    if kind:
        q = q.where(Investigation.kind == kind)
    if saved:
        q = q.where(Investigation.saved)
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    return {"total": total, "items": [summary(i) for i in db.scalars(q.order_by(Investigation.created_at.desc()).offset(offset).limit(limit))]}


@router.get("/stats")
def stats(user: CurrentUser, db: DB):
    levels = dict(db.execute(select(Investigation.level, func.count()).where(Investigation.user_id == user.id).group_by(Investigation.level)).all())
    kinds = dict(db.execute(select(Investigation.kind, func.count()).where(Investigation.user_id == user.id).group_by(Investigation.kind)).all())
    saved = db.scalar(select(func.count()).where(Investigation.user_id == user.id, Investigation.saved))
    return {"total": sum(levels.values()), "levels": levels, "kinds": kinds, "saved": saved}


@router.get("/{iid}")
def detail(iid: str, user: CurrentUser, db: DB):
    i = own(db, user, iid)
    return summary(i) | {"report": json.loads(i.report)}


class Patch(BaseModel):
    saved: bool


@router.patch("/{iid}")
def patch(iid: str, body: Patch, user: CurrentUser, db: DB):
    i = own(db, user, iid)
    i.saved = body.saved
    db.commit()
    return summary(i)


@router.delete("/{iid}", status_code=204)
def remove(iid: str, user: CurrentUser, db: DB):
    db.delete(own(db, user, iid))
    audit(db, user.id, "investigation.deleted")
    db.commit()


@router.delete("", status_code=204)
def remove_all(user: CurrentUser, db: DB):
    db.execute(delete(Investigation).where(Investigation.user_id == user.id))
    audit(db, user.id, "investigation.deleted_all")
    db.commit()


@router.get("/{iid}/export")
def export(iid: str, user: CurrentUser, db: DB, format: Literal["pdf", "json"] = "pdf"):
    i = own(db, user, iid)
    report = json.loads(i.report)
    if format == "json":
        body, mime = json.dumps({"id": i.id, "created_at": i.created_at.isoformat(), **report}, indent=2).encode(), "application/json"
    else:
        body, mime = render(i.id, i.title, i.created_at, report), "application/pdf"
    return Response(body, media_type=mime, headers={"Content-Disposition": f'attachment; filename="vouchline-{i.id[:8]}.{format}"', "Cache-Control": "no-store"})
