from __future__ import annotations

import json
import logging
import secrets
import smtplib
from datetime import timedelta
from email.message import EmailMessage

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, select

from ..config import get_settings
from ..models import AssistantMessage, CommunityReport, Investigation, PasswordReset, User, UserSession, utcnow
from ..security import COOKIE, DB, CurrentUser, audit, client_ip, digest, hash_password, limiter, start_session, verify_password

router = APIRouter(prefix="/api", tags=["account"])
log = logging.getLogger("vouchline.auth")
Password = Field(min_length=10, max_length=200)


class Register(BaseModel):
    email: EmailStr
    password: str = Password
    name: str = Field("", max_length=120)


class Login(BaseModel):
    email: EmailStr
    password: str = Field(max_length=200)


class Forgot(BaseModel):
    email: EmailStr


class Reset(BaseModel):
    token: str = Field(max_length=200)
    password: str = Password


class Update(BaseModel):
    name: str | None = Field(None, max_length=120)
    llm_consent: bool | None = None


class ChangePassword(BaseModel):
    current: str = Field(max_length=200)
    password: str = Password


class Confirm(BaseModel):
    password: str = Field(max_length=200)


def view(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "llm_consent": u.llm_consent, "created_at": u.created_at}


@router.post("/auth/register", status_code=201)
def register(body: Register, request: Request, response: Response, db: DB):
    limiter.check(f"register:{client_ip(request)}", 10, 3600)
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    u = User(email=email, name=body.name.strip(), password_hash=hash_password(body.password))
    db.add(u)
    db.flush()
    audit(db, u.id, "account.registered")
    start_session(db, u, response)
    return view(u)


@router.post("/auth/login")
def login(body: Login, request: Request, response: Response, db: DB):
    email = body.email.lower()
    limiter.check(f"login:{client_ip(request)}", 30, 900)
    limiter.check(f"login:{email}", 10, 900)
    u = db.scalar(select(User).where(User.email == email))
    if not verify_password(body.password, u.password_hash if u else None) or u.disabled:
        audit(db, u.id if u else None, "login.failed")
        db.commit()
        raise HTTPException(401, "The email or password is wrong.")
    audit(db, u.id, "login.ok")
    start_session(db, u, response)
    return view(u)


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: DB):
    if t := request.cookies.get(COOKIE):
        db.execute(delete(UserSession).where(UserSession.token_hash == digest(t)))
        db.commit()
    response.delete_cookie(COOKIE, path="/")


def _send_reset(to: str, link: str) -> None:
    s = get_settings()
    if not s.smtp_host:
        if not s.production:
            log.warning("No SMTP server configured. Password reset link (development only): %s", link)
        else:
            log.error("Password reset requested but no SMTP server is configured")
        return
    m = EmailMessage()
    m["Subject"], m["From"], m["To"] = "Reset your Vouchline password", s.smtp_from, to
    m.set_content(f"Open this link within one hour to choose a new password:\n\n{link}\n\nIf you did not ask for this, ignore this email.")
    try:
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as c:
            c.starttls()
            if s.smtp_user:
                c.login(s.smtp_user, s.smtp_password)
            c.send_message(m)
    except (OSError, smtplib.SMTPException):
        log.exception("Could not send the password reset email")


@router.post("/auth/forgot", status_code=202)
def forgot(body: Forgot, request: Request, tasks: BackgroundTasks, db: DB):
    limiter.check(f"forgot:{client_ip(request)}", 5, 3600)
    u = db.scalar(select(User).where(User.email == body.email.lower()))
    if u and not u.disabled:
        token = secrets.token_urlsafe(32)
        db.execute(delete(PasswordReset).where(PasswordReset.user_id == u.id))
        db.add(PasswordReset(token_hash=digest(token), user_id=u.id, expires_at=utcnow() + timedelta(hours=1)))
        audit(db, u.id, "password.reset_requested")
        db.commit()
        tasks.add_task(_send_reset, u.email, f"{get_settings().public_url}/reset#{token}")
    return {"message": "If that address has an account, a reset link is on its way."}


@router.post("/auth/reset", status_code=204)
def reset(body: Reset, request: Request, db: DB):
    limiter.check(f"reset:{client_ip(request)}", 10, 3600)
    row = db.get(PasswordReset, digest(body.token))
    if not row or row.expires_at < utcnow():
        raise HTTPException(400, "This link is invalid or has expired. Ask for a new one.")
    u = db.get(User, row.user_id)
    u.password_hash = hash_password(body.password)
    db.execute(delete(PasswordReset).where(PasswordReset.user_id == u.id))
    db.execute(delete(UserSession).where(UserSession.user_id == u.id))
    audit(db, u.id, "password.reset")
    db.commit()


@router.get("/me")
def me(user: CurrentUser):
    return view(user) | {"llm_available": bool(get_settings().llm_name), "llm_name": get_settings().llm_name, "retention_days": get_settings().retention_days}


@router.patch("/me")
def update(body: Update, user: CurrentUser, db: DB):
    if body.name is not None:
        user.name = body.name.strip()
    if body.llm_consent is not None:
        user.llm_consent = body.llm_consent
        audit(db, user.id, "consent.llm", str(body.llm_consent))
    db.commit()
    return view(user)


@router.post("/me/password", status_code=204)
def change_password(body: ChangePassword, request: Request, user: CurrentUser, db: DB):
    limiter.check(f"pw:{user.id}", 10, 900)
    if not verify_password(body.current, user.password_hash):
        raise HTTPException(400, "Your current password is wrong.")
    user.password_hash = hash_password(body.password)
    keep = digest(request.cookies.get(COOKIE, ""))
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.token_hash != keep))
    audit(db, user.id, "password.changed")
    db.commit()


@router.get("/me/export")
def export(user: CurrentUser, db: DB):
    inv = db.scalars(select(Investigation).where(Investigation.user_id == user.id).order_by(Investigation.created_at))
    chats: dict[str, list] = {}
    for m in db.scalars(select(AssistantMessage).join(Investigation).where(Investigation.user_id == user.id).order_by(AssistantMessage.id)):
        chats.setdefault(m.investigation_id, []).append({"role": m.role, "content": m.content, "created_at": m.created_at})
    rep = db.scalars(select(CommunityReport).where(CommunityReport.reporter_id == user.id))
    return {"account": view(user), "investigations": [{"id": i.id, "created_at": i.created_at, "report": json.loads(i.report), "assistant": chats.get(i.id, [])} for i in inv],
            "community_reports": [{"target": r.target, "description": r.description, "status": r.status, "created_at": r.created_at} for r in rep]}


@router.post("/me/delete", status_code=204)
def delete_account(body: Confirm, response: Response, user: CurrentUser, db: DB):
    limiter.check(f"pw:{user.id}", 10, 900)
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(400, "Your password is wrong.")
    audit(db, None, "account.deleted")
    db.delete(user)
    db.commit()
    response.delete_cookie(COOKIE, path="/")
