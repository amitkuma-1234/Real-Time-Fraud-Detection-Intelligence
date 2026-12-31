from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import timedelta

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, text
from sqlalchemy.exc import OperationalError

from .config import ROOT, get_settings
from .db import SessionLocal
from .models import Investigation, utcnow
from .routes import auth, community, investigations

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("vouchline")
DIST = ROOT.parent / "frontend" / "dist"
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; "
       "connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")


@asynccontextmanager
async def lifespan(_: FastAPI):
    s = get_settings()
    if s.retention_days > 0:
        try:
            with SessionLocal() as db:
                n = db.execute(delete(Investigation).where(Investigation.created_at < utcnow() - timedelta(days=s.retention_days), Investigation.saved.is_(False))).rowcount
                db.commit()
                log.info("retention: removed %s expired investigations", n)
        except OperationalError:
            log.exception("retention sweep failed")
    yield


_s = get_settings()
app = FastAPI(title="Vouchline API", version="0.1.0", lifespan=lifespan, docs_url=None if _s.production else "/api/docs", redoc_url=None, openapi_url=None if _s.production else "/api/openapi.json")


@app.middleware("http")
async def guard(request: Request, call_next):
    if request.url.path.startswith("/api") and request.method not in ("GET", "HEAD", "OPTIONS"):
        # Another site cannot add this header without a CORS preflight, which is never granted.
        origin = request.headers.get("origin")
        if request.headers.get("x-vouchline") != "1" or (origin and origin.rstrip("/") not in get_settings().origins):
            return JSONResponse({"detail": "The request came from an unknown place."}, 403)
        if int(request.headers.get("content-length") or 0) > (get_settings().max_upload_mb + 1) * 1048576:
            return JSONResponse({"detail": f"The upload is larger than {get_settings().max_upload_mb} MB."}, 413)
    r = await call_next(request)
    h = r.headers
    h["X-Content-Type-Options"], h["X-Frame-Options"], h["Referrer-Policy"] = "nosniff", "DENY", "no-referrer"
    if not request.url.path.startswith("/api/docs"):
        h["Content-Security-Policy"] = CSP
    if request.url.path.startswith("/api"):
        h.setdefault("Cache-Control", "no-store")
    if get_settings().production:
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return r


@app.exception_handler(RequestValidationError)
async def invalid(_: Request, e: RequestValidationError):
    # Leaves out the submitted value, which could be a password.
    first = e.errors()[0]
    field = str(first["loc"][-1]).replace("_", " ") if first.get("loc") else "input"
    return JSONResponse({"detail": f"{field.capitalize()}: {first['msg']}"}, 422)


@app.exception_handler(OperationalError)
async def db_down(_: Request, e: OperationalError):
    log.error("database unavailable: %s", type(e.orig).__name__)
    return JSONResponse({"detail": "The database is unavailable. Please try again shortly."}, 503)


app.include_router(auth.router)
app.include_router(investigations.router)
app.include_router(community.router)


@app.get("/api/health")
def health():
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.get("/api/{path:path}", include_in_schema=False)
def api_404(path: str):
    return JSONResponse({"detail": "Not found"}, 404)


if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = (DIST / path).resolve()
        return FileResponse(f if path and f.is_file() and f.is_relative_to(DIST.resolve()) else DIST / "index.html")
