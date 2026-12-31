import os
import tempfile

_tmp = tempfile.mkdtemp(prefix="vouchline-test-")
os.environ.update(VOUCHLINE_ENV="test", VOUCHLINE_SECRET_KEY="test-only-key", VOUCHLINE_DATABASE_URL=f"sqlite:///{_tmp}/t.db".replace("\\", "/"),
                  VOUCHLINE_LIVE_CHECKS="false", VOUCHLINE_LLM_PROVIDER="none", VOUCHLINE_GROQ_API_KEY="", VOUCHLINE_LLM_MODEL="", VOUCHLINE_SAFE_BROWSING_KEY="", VOUCHLINE_URLHAUS_KEY="", VOUCHLINE_SMTP_HOST="")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402
from app.security import limiter  # noqa: E402

H = {"X-Vouchline": "1"}


@pytest.fixture
def db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    limiter.reset()
    yield SessionLocal


@pytest.fixture
def make(db):
    clients = []

    def _make(email="a@example.org", role=None):
        c = TestClient(app, headers=H)
        r = c.post("/api/auth/register", json={"email": email, "password": "correct horse 9", "name": "Test"})
        assert r.status_code == 201, r.text
        if role:
            with SessionLocal() as s:
                s.get(User, r.json()["id"]).role = role
                s.commit()
        clients.append(c)
        return c
    yield _make
    for c in clients:
        c.close()
