import io

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text as sql

from app.main import app
from tests.conftest import H

SCAM = "Congratulations from Infosys! Pay the registration fee of Rs 2,000 to hr@infosys-careers.com within 24 hours."


def new(c, text=SCAM, **data):
    return c.post("/api/investigations", data={"text": text, **data})


def test_full_journey(make):
    c = make()
    r = new(c)
    assert r.status_code == 201, r.text
    iid = r.json()["id"]
    assert r.json()["level"] == "critical"
    assert c.get(f"/api/investigations/{iid}").json()["report"]["findings"]
    assert c.get("/api/investigations/stats").json()["levels"] == {"critical": 1}
    assert c.patch(f"/api/investigations/{iid}", json={"saved": True}).json()["saved"]
    assert c.get("/api/investigations?saved=true").json()["total"] == 1
    pdf = c.get(f"/api/investigations/{iid}/export?format=pdf")
    assert pdf.content.startswith(b"%PDF-") and "attachment" in pdf.headers["content-disposition"]
    assert c.get(f"/api/investigations/{iid}/export?format=json").json()["id"] == iid
    assert c.delete(f"/api/investigations/{iid}").status_code == 204
    assert c.get(f"/api/investigations/{iid}").status_code == 404


def test_users_are_isolated(make):
    a, b = make("a@example.org"), make("b@example.org")
    iid = new(a).json()["id"]
    assert b.get(f"/api/investigations/{iid}").status_code == 404
    assert b.get(f"/api/investigations/{iid}/export").status_code == 404
    assert b.patch(f"/api/investigations/{iid}", json={"saved": True}).status_code == 404
    assert b.delete(f"/api/investigations/{iid}").status_code == 404
    assert b.get("/api/investigations").json()["total"] == 0
    b.delete("/api/investigations")
    assert a.get("/api/investigations").json()["total"] == 1


def test_stored_text_is_encrypted(make, db):
    new(make())
    with db() as s:
        raw = str(s.execute(sql("SELECT title, report FROM investigations")).one())
    assert "infosys" not in raw.lower() and "registration" not in raw.lower()


@pytest.mark.parametrize("path", ["/api/me", "/api/investigations", "/api/community", "/api/moderation", "/api/admin/overview"])
def test_sign_in_required(db, path):
    assert TestClient(app).get(path).status_code == 401


def test_cross_site_requests_refused(make):
    c = make()
    assert c.post("/api/investigations", data={"text": SCAM}, headers={"X-Vouchline": ""}).status_code == 403
    assert c.post("/api/investigations", data={"text": SCAM}, headers={"Origin": "https://evil.example"}).status_code == 403


def test_login_rules(make):
    make()
    c = TestClient(app, headers=H)
    bad = c.post("/api/auth/login", json={"email": "a@example.org", "password": "nope"})
    none = c.post("/api/auth/login", json={"email": "zz@example.org", "password": "nope"})
    assert (bad.status_code, bad.json()) == (none.status_code, none.json()) == (401, bad.json())
    ok = c.post("/api/auth/login", json={"email": "A@example.org", "password": "correct horse 9"})
    cookie = ok.headers["set-cookie"].lower()
    assert ok.status_code == 200 and "httponly" in cookie and "samesite=lax" in cookie
    c.post("/api/auth/logout")
    assert c.get("/api/me").status_code == 401
    codes = [c.post("/api/auth/login", json={"email": "a@example.org", "password": "x"}).status_code for _ in range(12)]
    assert codes[-1] == 429


def test_validation_errors_do_not_echo_input(db):
    r = TestClient(app, headers=H).post("/api/auth/register", json={"email": "x@example.org", "password": "short"})
    assert r.status_code == 422 and "short" not in r.text.replace("shorter", "")


def test_password_reset(make, monkeypatch):
    from app.routes import auth
    links = []
    monkeypatch.setattr(auth, "_send_reset", lambda to, link: links.append(link))
    c = make()
    fresh = TestClient(app, headers=H)
    a = fresh.post("/api/auth/forgot", json={"email": "a@example.org"})
    b = fresh.post("/api/auth/forgot", json={"email": "nobody@example.org"})
    assert a.json() == b.json() and len(links) == 1
    tok = links[0].split("#")[1]
    assert fresh.post("/api/auth/reset", json={"token": tok, "password": "another secret 1"}).status_code == 204
    assert c.get("/api/me").status_code == 401  # old sessions end
    assert fresh.post("/api/auth/reset", json={"token": tok, "password": "another secret 2"}).status_code == 400
    assert fresh.post("/api/auth/login", json={"email": "a@example.org", "password": "another secret 1"}).status_code == 200


def test_uploads(make):
    c = make()
    ok = c.post("/api/investigations", files={"file": ("offer.txt", b"Offer letter. Pay the training fee of Rs 900.", "text/plain")})
    assert ok.status_code == 201 and ok.json()["level"] == "critical"
    assert c.post("/api/investigations", files={"file": ("a.exe", b"MZ")}).status_code == 422
    assert c.post("/api/investigations", files={"file": ("a.txt", io.BytesIO(b"a" * (10 * 1048576 + 5)))}).status_code == 422
    assert c.post("/api/investigations", files={"file": ("a.txt", io.BytesIO(b"a" * (12 * 1048576)))}).status_code == 413
    assert new(c, "").status_code == 422


def test_file_read_by_the_browser(make):
    c = make()
    r = new(c, "", document='{"filename": "o.pdf", "file_type": "pdf", "sha256": "", "size": 9, "text": "Offer. Pay the training fee of Rs 900.", "flags": ["javascript", "nonsense"], "ocr_used": false}')
    assert r.status_code == 201, r.text
    assert r.json()["level"] == "critical" and r.json()["title"] == "o.pdf"
    assert new(c, "", document="{").status_code == 422 and new(c, "a" * 60_001).status_code == 422
    assert new(c, "Received: from a by b\nFrom: HR <hr@infosys-careers.com>\nSubject: Offer\n\nPay the training fee.", eml="true").json()["kind"] == "email"


def test_eml_upload(make):
    raw = b"Received: from a by b\nFrom: HR <hr@infosys-careers.com>\nSubject: Offer\n\nPay the training fee of Rs 900."
    r = make().post("/api/investigations", files={"file": ("m.eml", raw)})
    assert r.json()["kind"] == "email" and r.json()["title"] == "Offer"


def test_community_is_moderated(make):
    a, b, mod, plain = make("a@example.org"), make("b@example.org"), make("m@example.org", "moderator"), make("p@example.org")
    body = {"target_type": "domain", "target": "https://quickhire-jobs.biz/x", "category": "payment", "description": "They asked me to pay a registration fee by UPI. Private: 98765"}
    rid = a.post("/api/community", json=body).json()["id"]
    assert a.post("/api/community", json=body).status_code == 409
    assert b.get("/api/community").json() == []  # not public before review
    assert plain.get("/api/moderation").status_code == 403
    assert not any(f["root"].startswith("community") for f in new(b, "Apply at quickhire-jobs.biz/x today").json()["report"]["findings"])
    assert mod.post(f"/api/moderation/reports/{rid}", json={"status": "published"}).status_code == 204
    pub = b.get("/api/community?q=quickhire").json()
    assert len(pub) == 1 and "description" not in pub[0]
    assert b.get("/api/community?q=%25").json() == []
    f = next(f for f in new(b, "Apply at quickhire-jobs.biz/x today").json()["report"]["findings"] if f["root"].startswith("community"))
    assert f["kind"] == "claim"
    assert b.post(f"/api/community/{rid}/dispute", json={"statement": "This is my company and the report is about somebody else."}).status_code == 201
    did = mod.get("/api/moderation").json()["disputes"][0]["id"]
    assert mod.post(f"/api/moderation/disputes/{did}", json={"status": "upheld"}).status_code == 204
    assert b.get("/api/community").json() == []


def test_moderator_cannot_publish_own(make):
    m = make("m@example.org", "moderator")
    rid = m.post("/api/community", json={"target_type": "email", "target": "x@y.com", "category": "other", "description": "d" * 40}).json()["id"]
    assert m.post(f"/api/moderation/reports/{rid}", json={"status": "published"}).status_code == 403


def test_admin(make):
    u, m, adm = make("u@example.org"), make("m@example.org", "moderator"), make("adm@example.org", "admin")
    assert u.get("/api/admin/users").status_code == m.get("/api/admin/users").status_code == 403
    assert adm.get("/api/admin/overview").json()["users"] == 3
    uid = u.get("/api/me").json()["id"]
    assert adm.patch(f"/api/admin/users/{uid}", json={"disabled": True}).status_code == 204
    assert u.get("/api/me").status_code == 401
    assert adm.patch(f"/api/admin/users/{adm.get('/api/me').json()['id']}", json={"role": "user"}).status_code == 400
    assert any(a["action"] == "admin.user_changed" for a in adm.get("/api/admin/audit").json())


def test_export_and_delete_account(make, db):
    c = make()
    new(c)
    assert len(c.get("/api/me/export").json()["investigations"]) == 1
    assert c.post("/api/me/delete", json={"password": "wrong"}).status_code == 400
    assert c.post("/api/me/delete", json={"password": "correct horse 9"}).status_code == 204
    with db() as s:
        assert [s.execute(sql(f"SELECT count(*) FROM {t}")).scalar() for t in ("users", "investigations", "user_sessions")] == [0, 0, 0]


def test_database_outage_is_a_clear_error(make, monkeypatch):
    from sqlalchemy.exc import OperationalError
    from sqlalchemy.orm import Session
    c = make()

    def boom(*a, **k):
        raise OperationalError("x", {}, Exception("down"))
    monkeypatch.setattr(Session, "get", boom)
    r = c.get("/api/me")
    assert r.status_code == 503 and "unavailable" in r.json()["detail"]


def test_headers(db):
    r = TestClient(app).get("/api/health")
    assert r.json() == {"status": "ok"} and "default-src 'self'" in r.headers["content-security-policy"]


def test_migration_matches_models(tmp_path):
    import os
    import subprocess
    import sys
    env = os.environ | {"VOUCHLINE_DATABASE_URL": f"sqlite:///{(tmp_path / 'm.db').as_posix()}"}
    for args in (["upgrade", "head"], ["check"]):
        r = subprocess.run([sys.executable, "-m", "alembic", *args], capture_output=True, text=True, env=env)
        assert r.returncode == 0, r.stdout + r.stderr


def test_visitor_address_needs_the_proxy_secret(monkeypatch):
    from starlette.requests import Request

    from app import security
    monkeypatch.setattr(security.get_settings(), "proxy_secret", "s3")

    def ip(given):
        return security.client_ip(Request({"type": "http", "client": ("10.0.0.1", 1), "headers": [(b"x-proxy-secret", given), (b"x-visitor-address", b"9.9.9.9")]}))
    assert ip(b"s3") == "9.9.9.9"
    assert ip(b"wrong") == ip(b"") == "10.0.0.1"
    monkeypatch.setattr(security.get_settings(), "proxy_secret", "")
    assert ip(b"") == "10.0.0.1"


@pytest.mark.parametrize("given", ["postgres://u:p@h/d", "postgresql://u:p@h/d", "postgresql+psycopg://u:p@h/d"])
def test_hosted_database_addresses(given):
    from app.config import Settings
    assert Settings(database_url=given).database_url == "postgresql+psycopg://u:p@h/d"
