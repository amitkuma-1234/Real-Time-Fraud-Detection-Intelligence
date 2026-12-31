from __future__ import annotations

import hmac
import hashlib
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import timedelta
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import delete
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import AuditLog, User, UserSession, utcnow

COOKIE = "vouchline_session"
_ph = PasswordHasher()
_DUMMY = _ph.hash("timing-equaliser")
DB = Annotated[Session, Depends(get_db)]


def hash_password(p: str) -> str:
    return _ph.hash(p)


def verify_password(p: str, h: str | None) -> bool:
    """Runs a hash even for unknown accounts, so timing does not reveal them."""
    try:
        ok = _ph.verify(h or _DUMMY, p)
    except (VerificationError, InvalidHashError):
        return False
    return ok and h is not None


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User, response: Response) -> None:
    s = get_settings()
    token = secrets.token_urlsafe(32)
    db.execute(delete(UserSession).where(UserSession.expires_at < utcnow()))
    db.add(UserSession(token_hash=digest(token), user_id=user.id, expires_at=utcnow() + timedelta(days=s.session_days)))
    db.commit()
    response.set_cookie(COOKIE, token, max_age=s.session_days * 86400, httponly=True, samesite="lax", secure=s.production, path="/")


def current_user(request: Request, db: DB) -> User:
    token = request.cookies.get(COOKIE)
    row = db.get(UserSession, digest(token)) if token else None
    user = db.get(User, row.user_id) if row and row.expires_at > utcnow() else None
    if user is None or user.disabled:
        raise HTTPException(401, "Please sign in.")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def require(*roles: str):
    def dep(user: CurrentUser) -> User:
        if user.role not in roles:
            raise HTTPException(403, "You do not have access to this.")
        return user
    return dep


def audit(db: Session, actor: str | None, action: str, detail: str = "") -> None:
    db.add(AuditLog(actor_id=actor, action=action, detail=detail[:400]))


class RateLimiter:
    """Sliding window held in this process. Use a shared store when running several workers."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, seconds: int) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > 20_000:
                self._hits = defaultdict(deque, {k: v for k, v in self._hits.items() if v and v[-1] > now - 3600})
            q = self._hits[key]
            while q and q[0] <= now - seconds:
                q.popleft()
            if len(q) >= limit:
                raise HTTPException(429, "Too many attempts. Please wait and try again.", headers={"Retry-After": str(int(q[0] + seconds - now) + 1)})
            q.append(now)

    def reset(self) -> None:
        self._hits.clear()


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    # Behind a proxy, run uvicorn with --proxy-headers and --forwarded-allow-ips.
    secret, given = get_settings().proxy_secret, request.headers.get("x-proxy-secret", "")
    if secret and hmac.compare_digest(given.encode(), secret.encode()):
        return request.headers.get("x-visitor-address", "unknown")[:64]
    return request.client.host if request.client else "unknown"
