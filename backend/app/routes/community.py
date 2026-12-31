from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..engine import ml
from ..engine.extract import EMAIL_RE, registrable
from ..config import get_settings
from ..models import AuditLog, CommunityReport, Dispute, Investigation, User, UserSession, utcnow
from ..security import DB, CurrentUser, audit, limiter, require
from sqlalchemy import delete, text as sql

router = APIRouter(prefix="/api", tags=["community"])
Moderator = Annotated[User, Depends(require("moderator", "admin"))]
Admin = Annotated[User, Depends(require("admin"))]


class NewReport(BaseModel):
    target_type: Literal["email", "domain", "company", "recruiter", "phone"]
    target: str = Field(min_length=3, max_length=320)
    category: Literal["payment", "impersonation", "phishing", "fake_job", "fake_offer", "identity_theft", "other"]
    description: str = Field(min_length=30, max_length=4000)


class Review(BaseModel):
    status: Literal["published", "rejected"]
    note: str = Field("", max_length=1000)


class NewDispute(BaseModel):
    statement: str = Field(min_length=30, max_length=4000)


class DisputeReview(BaseModel):
    status: Literal["upheld", "declined"]


class UserPatch(BaseModel):
    role: Literal["user", "moderator", "admin"] | None = None
    disabled: bool | None = None


def key_for(kind: str, target: str) -> str:
    t = target.strip().lower()
    if kind == "email":
        if not EMAIL_RE.fullmatch(t):
            raise HTTPException(422, "Enter a full email address.")
        return t
    if kind == "domain":
        d = registrable(t)
        if not d:
            raise HTTPException(422, "Enter a domain such as example.com.")
        return d
    if kind == "phone":
        digits = "".join(c for c in t if c.isdigit())
        if not 7 <= len(digits) <= 15:
            raise HTTPException(422, "Enter a full phone number.")
        return digits
    return " ".join(t.split())


def view(r: CommunityReport, private: bool = False) -> dict:
    d = {"id": r.id, "target_type": r.target_type, "target": r.target, "category": r.category, "status": r.status, "created_at": r.created_at}
    # The free text may hold personal details, so only the reporter and moderators see it.
    return d | {"description": r.description, "moderator_note": r.moderator_note} if private else d


@router.post("/community", status_code=201)
def submit(body: NewReport, user: CurrentUser, db: DB):
    limiter.check(f"community:{user.id}", 10, 86400)
    key = key_for(body.target_type, body.target)
    if db.scalar(select(CommunityReport).where(CommunityReport.reporter_id == user.id, CommunityReport.target_key == key, CommunityReport.status != "rejected")):
        raise HTTPException(409, "You have already reported this.")
    r = CommunityReport(reporter_id=user.id, target_type=body.target_type, target=body.target.strip(), target_key=key, category=body.category, description=body.description.strip())
    db.add(r)
    audit(db, user.id, "community.submitted", body.target_type)
    db.commit()
    return view(r, True)


@router.get("/community")
def browse(user: CurrentUser, db: DB, q: Annotated[str, Query(max_length=200)] = "", limit: Annotated[int, Query(ge=1, le=100)] = 50):
    sel = select(CommunityReport).where(CommunityReport.status == "published")
    if q.strip():
        safe = q.strip().lower().replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_")
        sel = sel.where(CommunityReport.target_key.like(f"%{safe}%", escape="\\"))
    return [view(r) for r in db.scalars(sel.order_by(CommunityReport.created_at.desc()).limit(limit))]


@router.get("/community/mine")
def mine(user: CurrentUser, db: DB):
    return [view(r, True) for r in db.scalars(select(CommunityReport).where(CommunityReport.reporter_id == user.id).order_by(CommunityReport.created_at.desc()))]


@router.post("/community/{rid}/dispute", status_code=201)
def dispute(rid: str, body: NewDispute, user: CurrentUser, db: DB):
    limiter.check(f"dispute:{user.id}", 10, 86400)
    r = db.get(CommunityReport, rid)
    if not r or r.status != "published":
        raise HTTPException(404, "This report does not exist.")
    if db.scalar(select(Dispute).where(Dispute.report_id == rid, Dispute.user_id == user.id, Dispute.status == "open")):
        raise HTTPException(409, "Your dispute is already waiting for review.")
    db.add(Dispute(report_id=rid, user_id=user.id, statement=body.statement.strip()))
    audit(db, user.id, "community.disputed", rid)
    db.commit()
    return {"message": "A moderator will review your dispute."}


# --- moderation ---

@router.get("/moderation")
def queue(mod: Moderator, db: DB):
    pend = db.scalars(select(CommunityReport).where(CommunityReport.status == "pending").order_by(CommunityReport.created_at)).all()
    counts = dict(db.execute(select(CommunityReport.target_key, func.count()).group_by(CommunityReport.target_key)).all())
    disp = db.execute(select(Dispute, CommunityReport).join(CommunityReport).where(Dispute.status == "open").order_by(Dispute.created_at)).all()
    return {"pending": [view(r, True) | {"same_target": counts[r.target_key] - 1} for r in pend],
            "disputes": [{"id": d.id, "statement": d.statement, "created_at": d.created_at, "report": view(r, True)} for d, r in disp]}


@router.post("/moderation/reports/{rid}", status_code=204)
def review(rid: str, body: Review, mod: Moderator, db: DB):
    r = db.get(CommunityReport, rid)
    if not r:
        raise HTTPException(404, "This report does not exist.")
    if r.reporter_id == mod.id and body.status == "published":
        raise HTTPException(403, "Another moderator must publish your own report.")
    r.status, r.moderator_note, r.reviewed_at = body.status, body.note.strip(), utcnow()
    audit(db, mod.id, f"community.{body.status}", rid)
    db.commit()


@router.post("/moderation/disputes/{did}", status_code=204)
def review_dispute(did: str, body: DisputeReview, mod: Moderator, db: DB):
    d = db.get(Dispute, did)
    if not d or d.status != "open":
        raise HTTPException(404, "This dispute does not exist.")
    d.status = body.status
    if body.status == "upheld":
        db.get(CommunityReport, d.report_id).status = "rejected"
    audit(db, mod.id, f"dispute.{body.status}", did)
    db.commit()


# --- administration ---

@router.get("/admin/overview")
def overview(admin: Admin, db: DB):
    s = get_settings()
    count = lambda m, *w: db.scalar(select(func.count()).select_from(m).where(*w))  # noqa: E731
    try:
        db.execute(sql("SELECT 1"))
        database = "ok"
    except Exception:
        database = "unavailable"
    return {"users": count(User), "investigations": count(Investigation), "pending_reports": count(CommunityReport, CommunityReport.status == "pending"),
            "open_disputes": count(Dispute, Dispute.status == "open"), "levels": dict(db.execute(select(Investigation.level, func.count()).group_by(Investigation.level)).all()),
            "database": database, "model": ml.status(),
            "integrations": [{"name": n, "configured": c, "purpose": p} for n, c, p in (
                ("DNS and RDAP lookups", s.live_checks, "Domain age and mail records"), ("Google Safe Browsing", bool(s.safe_browsing_key), "Known phishing sites"),
                ("URLhaus", bool(s.urlhaus_key), "Known malware links"), ("AI assistant", bool(s.llm_name), "Summaries, chat and context review, with user consent"),
                ("Outgoing email", bool(s.smtp_host), "Password reset messages"))]}


@router.get("/admin/users")
def users(admin: Admin, db: DB, q: Annotated[str, Query(max_length=200)] = "", limit: Annotated[int, Query(ge=1, le=200)] = 100):
    sel = select(User, select(func.count()).where(Investigation.user_id == User.id).scalar_subquery())
    if q.strip():
        sel = sel.where(User.email.contains(q.strip().lower(), autoescape=True))
    return [{"id": u.id, "email": u.email, "role": u.role, "disabled": u.disabled, "created_at": u.created_at, "investigations": n} for u, n in db.execute(sel.order_by(User.created_at.desc()).limit(limit))]


@router.patch("/admin/users/{uid}", status_code=204)
def edit_user(uid: str, body: UserPatch, admin: Admin, db: DB):
    if uid == admin.id:
        raise HTTPException(400, "You cannot change your own access.")
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "This account does not exist.")
    if body.role is not None:
        u.role = body.role
    if body.disabled is not None:
        u.disabled = body.disabled
        if body.disabled:
            db.execute(delete(UserSession).where(UserSession.user_id == uid))
    audit(db, admin.id, "admin.user_changed", f"{uid} {body.model_dump(exclude_none=True)}")
    db.commit()


@router.get("/admin/audit")
def audit_log(admin: Admin, db: DB, limit: Annotated[int, Query(ge=1, le=500)] = 100):
    return [{"id": a.id, "actor_id": a.actor_id, "action": a.action, "detail": a.detail, "created_at": a.created_at} for a in db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit))]
