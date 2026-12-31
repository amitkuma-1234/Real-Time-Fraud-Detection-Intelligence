"""Domain identity: ownership hints, lookalikes, DNS mail records, age."""
from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache

import dns.exception
import dns.resolver

from . import netsafe
from .extract import registrable, split_domain
from .knowledge import BRANDS, FREE_MAIL, JOB_PLATFORMS, RECRUIT_WORDS
from .types import Finding, Source

LEGAL = {"ltd", "limited", "pvt", "private", "inc", "llc", "llp", "corp", "corporation", "co", "company", "plc", "gmbh", "the",
         "technologies", "technology", "solutions", "services", "group", "india", "global", "international", "consulting", "software",
         "systems", "labs", "hr", "team", "careers", "recruitment"}


def _words(name: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", name.lower().replace("&", " "))


def company_tokens(name: str) -> list[str]:
    w = _words(name)
    return [x for x in w if x not in LEGAL] or w


def known_domains(company: str) -> tuple[str, tuple[str, ...]] | None:
    """Brand matching the claimed name, ignoring legal words ('Infosys Ltd' yes, 'Amazon River Tours' no)."""
    words = _words(company)
    best = None
    for brand, doms in BRANDS.items():
        bw = brand.split()
        if words[:len(bw)] == bw and all(w in LEGAL for w in words[len(bw):]) and (best is None or len(brand) > len(best[0])):
            best = (brand, doms)
    return best


def skeleton(label: str) -> str:
    """Fold characters that look alike, so 'rnicros0ft' and 'microsoft' collide."""
    s = label.lower()
    if s.startswith("xn--"):
        try:
            s = s.encode().decode("idna")
        except UnicodeError:
            pass
    s = s.translate(str.maketrans({"0": "o", "1": "l", "3": "e", "5": "s", "4": "a", "7": "t", "$": "s", "і": "i", "а": "a", "е": "e",
                                   "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "ѕ": "s", "ı": "i", "ł": "l"}))
    return s.replace("rn", "m").replace("vv", "w").replace("cl", "d").replace("i", "l").replace("-", "")


def edit_distance(a: str, b: str) -> int:
    """Damerau-Levenshtein (adjacent transposition counts once)."""
    d = [[max(i, j) if not i or not j else 0 for j in range(len(b) + 1)] for i in range(len(a) + 1)]
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            cost = a[i - 1] != b[j - 1]
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                d[i][j] = min(d[i][j], d[i - 2][j - 2] + 1)
    return d[-1][-1]


def lookalike_of(domain: str, official: dict[str, tuple[str, ...]] | None = None) -> tuple[str, str, str] | None:
    """(brand, official domain, how) when domain imitates a listed or supplied brand."""
    official = official or BRANDS
    reg = registrable(domain)
    if not reg or reg in FREE_MAIL or any(reg in doms for doms in official.values()) or reg in JOB_PLATFORMS:
        return None
    label = split_domain(reg)[1]
    parts = [p for p in re.split(r"[-_]", label) if p]
    for doms in official.values():
        for dom in doms:
            good = split_domain(dom)[1]
            if len(good) < 3 or label == good:
                continue  # same name on another TLD is judged against the claimed company instead
            if len(good) >= 4 and skeleton(label) == skeleton(good):
                return good, dom, "uses look-alike characters"
            if len(good) >= 4 and good not in parts and any(skeleton(p) == skeleton(good) for p in parts):
                return good, dom, "uses look-alike characters"
            if good in parts and any(p in RECRUIT_WORDS for p in parts if p != good):
                return good, dom, "adds recruitment words to the brand name"
            if len(good) >= 5 and label.startswith(good) and label[len(good):] in RECRUIT_WORDS:
                return good, dom, "adds recruitment words to the brand name"
            if len(good) >= 6 and any(edit_distance(p, good) == 1 for p in {label, *parts}):
                return good, dom, "is one letter away from the real name"
    return None


def match_company(domain: str, company: str, website: str = "") -> tuple[str, str]:
    """Relationship of a domain to a claimed company.

    'official'   on the maintained list or the website the user supplied
    'mismatch'   the company is known to use other domains
    'consistent' name matches, nothing independently confirms it
    'unrelated'  nothing in the domain resembles the name
    """
    reg = registrable(domain)
    site = registrable(website) if website else ""
    if site:
        return ("official", site) if reg == site else ("mismatch", site)
    if known := known_domains(company):
        return ("official", known[1][0]) if reg in known[1] else ("mismatch", known[1][0])
    label = split_domain(reg)[1].replace("-", "")
    toks = company_tokens(company)
    joined, initials = "".join(toks), "".join(w[0] for w in _words(company))
    if joined and (joined in label or (len(label) >= 4 and label in "".join(_words(company))) or any(len(t) >= 4 and t in label for t in toks)):
        return "consistent", ""
    if len(initials) >= 3 and label.startswith(initials):
        return "consistent", ""
    return "unrelated", ""


def _records(name: str, kind: str) -> tuple[str, list[str]]:
    """('ok'|'none'|'nxdomain'|'unavailable', values)

    Home routers often fail on long TXT answers, so a public resolver is asked
    when the system one does not answer.
    """
    for servers in (None, ["1.1.1.1", "8.8.8.8"]):
        r = dns.resolver.Resolver(configure=servers is None)
        if servers:
            r.nameservers = servers
        r.lifetime = 2.5 if servers is None else 4.0
        try:
            ans = r.resolve(name, kind)
            if kind == "TXT":
                return "ok", [b"".join(x.strings).decode("utf-8", "replace") for x in ans]
            return "ok", [x.to_text() for x in ans]
        except dns.resolver.NXDOMAIN:
            return "nxdomain", []
        except dns.resolver.NoAnswer:
            return "none", []
        except (dns.exception.DNSException, OSError):
            continue
    return "unavailable", []


@lru_cache(maxsize=512)
def mail_records(domain: str, _bucket: int = 0) -> dict:
    with ThreadPoolExecutor(3) as ex:
        mx, txt, dm = ex.map(lambda a: _records(*a), [(domain, "MX"), (domain, "TXT"), (f"_dmarc.{domain}", "TXT")])
    spf = next((t for t in txt[1] if t.lower().startswith("v=spf1")), None)
    dmarc = next((t for t in dm[1] if t.lower().startswith("v=dmarc1")), None)
    policy = m.group(1).lower() if dmarc and (m := re.search(r"\bp\s*=\s*(\w+)", dmarc)) else None
    return {"exists": None if mx[0] == "unavailable" else mx[0] != "nxdomain",
            "mx": None if mx[0] == "unavailable" else [v.split()[-1].rstrip(".") for v in mx[1]],
            "spf": spf, "spf_known": txt[0] != "unavailable", "dmarc_policy": policy, "dmarc_known": dm[0] != "unavailable"}


@lru_cache(maxsize=512)
def domain_age(domain: str, _bucket: int = 0) -> dict:
    """Registration date over RDAP. {'status': 'ok'|'unavailable', ...}"""
    try:
        res = netsafe.fetch_json(f"https://rdap.org/domain/{domain}")
    except (netsafe.UnsafeURL, netsafe.FetchFailed) as e:
        return {"status": "unavailable", "reason": str(e)}
    try:
        data = json.loads(res)
        when = next(e["eventDate"] for e in data.get("events", []) if e.get("eventAction") == "registration")
        created = datetime.fromisoformat(when.replace("Z", "+00:00"))
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
    except (ValueError, KeyError, StopIteration, TypeError, AttributeError):
        return {"status": "unavailable", "reason": "The registry does not publish a registration date"}
    return {"status": "ok", "created": created.date().isoformat(), "days": (datetime.now(timezone.utc) - created).days}


def inspect_domain(domain: str, agent: str, live: bool, for_mail: bool) -> list[Finding]:
    """DNS and age findings for one registrable domain."""
    if not live:
        return [Finding(agent=agent, category="domain", kind="unknown", polarity="neutral", title=f"Live checks were off for {domain}",
                        detail="Domain age and mail records were not looked up.", root=f"live_off:{domain}")]
    out: list[Finding] = []
    bucket = int(datetime.now().timestamp() // 3600)
    with ThreadPoolExecutor(2) as ex:
        f_mail, f_age = ex.submit(mail_records, domain, bucket), ex.submit(domain_age, domain, bucket)
        mail, age = f_mail.result(), f_age.result()
    src = Source(name="Public DNS")
    if mail["exists"] is False:
        out.append(Finding(agent=agent, category="domain", kind="confirmed_fact", severity="high", confidence=0.9, root=f"nxdomain:{domain}",
                           title=f"{domain} does not exist in DNS", detail="A company in operation would have a working domain. It may also have been taken down.", source=src))
        return out
    if mail["exists"] is None:
        out.append(Finding(agent=agent, category="domain", kind="unknown", polarity="neutral", root=f"dns:{domain}",
                           title=f"DNS lookup for {domain} was unavailable", detail="Mail records could not be checked.", source=src))
    elif for_mail:
        if not mail["mx"]:
            out.append(Finding(agent=agent, category="email", kind="confirmed_fact", severity="medium", confidence=0.8, root=f"mx:{domain}",
                               title=f"{domain} has no mail servers", detail="The domain cannot receive replies, so mail claiming to come from it is suspect.", source=src))
        missing = [n for n, known, v in (("SPF", mail["spf_known"], mail["spf"]), ("DMARC", mail["dmarc_known"], mail["dmarc_policy"])) if known and not v]
        if missing:
            out.append(Finding(agent=agent, category="email", kind="confirmed_fact", severity="low", confidence=0.7, root=f"mailauth:{domain}",
                               title=f"{domain} publishes no {' or '.join(missing)} record",
                               detail="Other people can forge this domain more easily. Many small companies also lack these records.", source=src))
        elif not (mail["spf_known"] and mail["dmarc_known"]):
            out.append(Finding(agent=agent, category="email", kind="unknown", polarity="neutral", root=f"mailauth:{domain}",
                               title=f"SPF or DMARC setup of {domain} could not be read", detail="The DNS lookup did not answer.", source=src))
        elif mail["spf"] and mail["dmarc_policy"]:
            out.append(Finding(agent=agent, category="email", kind="confirmed_fact", polarity="neutral", root=f"mailauth:{domain}",
                               title=f"{domain} publishes SPF and DMARC (policy: {mail['dmarc_policy']})",
                               detail="This describes the domain's setup. It does not show that this particular message passed.", source=src))
    rsrc = Source(name="RDAP registration data", url=f"https://rdap.org/domain/{domain}")
    if age["status"] != "ok":
        out.append(Finding(agent=agent, category="domain", kind="unknown", polarity="neutral", root=f"age:{domain}",
                           title=f"Age of {domain} is unknown", detail=age["reason"] + ".", source=rsrc))
    else:
        d = age["days"]
        sev, pol = ("high", "risk") if d < 90 else ("medium", "risk") if d < 365 else ("info", "neutral")
        note = ("Scam domains are usually young. A genuine new business can be young too." if pol == "risk"
                else "Age alone does not show who controls the domain.")
        out.append(Finding(agent=agent, category="domain", kind="confirmed_fact", severity=sev, polarity=pol, confidence=0.8, root=f"age:{domain}",
                           title=f"{domain} was registered on {age['created']}", detail=f"That is {d:,} days ago. {note}", source=rsrc))
    return out
