"""Uses real public services. Run with: pytest -m live"""
import pytest

from app.engine import netsafe
from app.engine.domains import domain_age, mail_records

pytestmark = pytest.mark.live


def test_dns_and_rdap():
    m = mail_records("infosys.com")
    assert m["exists"] and m["mx"] and m["spf"]
    a = domain_age("infosys.com")
    assert a["status"] == "ok" and a["days"] > 5000, a
    assert mail_records("no-such-domain-vouchline-test.com")["exists"] is False


def test_fetch_public_page():
    r = netsafe.fetch("http://example.com/")
    assert r.status == 200 and "Example Domain" in r.body


def test_public_name_for_loopback_is_refused():
    with pytest.raises(netsafe.UnsafeURL):
        netsafe.fetch("http://localtest.me/")
