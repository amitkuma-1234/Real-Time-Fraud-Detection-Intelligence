"""Link structure, reputation services and passive page inspection."""
from __future__ import annotations

import ipaddress
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qsl, urlsplit

import httpx

from ..config import get_settings
from . import netsafe, patterns
from .domains import inspect_domain, lookalike_of, match_company
from .extract import parse_html, registrable
from .knowledge import BRANDS, FORM_HOSTS, JOB_PLATFORMS, OPEN_HOSTS, RISKY_TLDS, SHORTENERS
from .types import Context, Finding, Source

AGENT = "url_security"
MAX_URLS = 5


def structure(url: str, company: str = "", website: str = "") -> list[Finding]:
    """Offline checks on the link itself."""
    out: list[Finding] = []

    def add(**k):
        out.append(Finding(agent=AGENT, category="url", excerpt=url[:240], **k))

    try:
        p = urlsplit(url)
        host = (p.hostname or "").lower()
    except ValueError:
        add(severity="medium", root="malformed", title="Malformed link", detail="The link could not be parsed.")
        return out
    reg = registrable(host)
    try:
        ipaddress.ip_address(host)
        add(kind="confirmed_fact", severity="high", confidence=0.85, root=f"ip:{host}", title="Link points to a bare IP address", detail="Employers use named websites.")
        return out
    except ValueError:
        pass
    if p.username:
        add(kind="confirmed_fact", severity="high", confidence=0.9, root="userinfo", title="The link hides its real destination",
            detail=f"Text before the @ is not the website. This link opens {host}.")
    if reg in SHORTENERS:
        add(kind="confirmed_fact", severity="medium", confidence=0.6, root=f"short:{reg}", title="Shortened link hides the destination", detail="Ask for the full address.")
        return out
    if imit := lookalike_of(host) or (lookalike_of(host, {"company": (registrable(website),)}) if registrable(website) else None):
        out.append(Finding(agent=AGENT, category="domain", excerpt=url[:240], severity="critical", confidence=0.85, root=f"imitation:{reg}",
                           title=f"{reg} imitates {imit[1]}", detail=f"The domain {imit[2]}. {imit[1]} belongs to the real company; {reg} is not on our list of its domains.",
                           source=Source(name="Vouchline domain reference list")))
    else:
        sub = host[: -len(reg)].strip(".") if reg else ""
        for brand, doms in BRANDS.items():
            b = brand.replace(" ", "")
            if len(b) >= 4 and b in re.split(r"[.-]", sub) and reg not in doms and reg not in JOB_PLATFORMS:
                add(severity="high", confidence=0.85, root=f"subdomain:{reg}", title=f"'{brand.title()}' appears only as a subdomain",
                    detail=f"The site is really {reg}. The part before it can be anything its owner likes.")
                break
        if company and reg and reg not in JOB_PLATFORMS and reg not in OPEN_HOSTS:
            rel, official = match_company(host, company, website)
            if rel == "official":
                add(kind="confirmed_fact", polarity="reassuring", root=f"site:{reg}", title=f"{reg} is a domain of {company}",
                    detail="The link goes to the company's own domain.", source=Source(name="Website you supplied" if website else "Vouchline domain reference list"))
            elif rel == "mismatch":
                add(severity="medium", confidence=0.6, root=f"site:{reg}", title=f"{reg} is not {company}'s known domain", detail=f"Compare it with {official}.")
    if reg in OPEN_HOSTS or host in OPEN_HOSTS:
        add(kind="confirmed_fact", severity="medium", confidence=0.6, root=f"openhost:{reg}", title="Hosted on a free site builder", detail="Anyone can publish there under any company's name.")
    if any(f in f"{host}{p.path}" for f in FORM_HOSTS):
        add(kind="confirmed_fact", severity="low", confidence=0.6, root="public_form", title="Application goes to a public form service",
            detail="Some small employers do this. Do not enter ID or bank details in it.")
    if p.scheme == "http" and url.startswith("http://") and "://" in url:
        add(kind="confirmed_fact", polarity="neutral", root=f"http:{reg}", title="Link is not written as https", detail="The site may still redirect to a secure address.")
    if reg.rsplit(".", 1)[-1] in RISKY_TLDS:
        add(severity="low", confidence=0.5, root=f"tld:{reg}", title=f"Uncommon ending .{reg.rsplit('.', 1)[-1]}", detail="Cheap endings are over-represented in abuse, though many honest sites use them.")
    if "xn--" in host or not host.isascii():
        add(severity="high", confidence=0.75, root=f"idn:{reg}", title="Domain uses non-Latin look-alike letters", detail=f"In its technical form: {host.encode('idna').decode() if not host.isascii() else host}.")
    if hidden := [k for k, v in parse_qsl(p.query) if re.match(r"https?://", v)]:
        add(severity="low", confidence=0.5, root="open_redirect", title="Link carries another link inside it", detail=f"The '{hidden[0]}' parameter may forward you elsewhere.")
    if re.search(r"\.(apk|exe|scr|msi|js|iso|zip)$", p.path, re.I):
        add(kind="confirmed_fact", severity="high", confidence=0.85, root="download", title="Link downloads a file that can run code", detail="It was not downloaded here.")
    return out


def reputation(url: str) -> list[Finding]:
    """Safe Browsing and URLhaus, when keys are configured. Query strings are removed first."""
    s = get_settings()
    clean = url.split("?")[0].split("#")[0]
    out: list[Finding] = []

    def result(name: str, listed: bool | None, info: str, link: str):
        src = Source(name=name, url=link)
        if listed is None:
            out.append(Finding(agent=AGENT, category="url", kind="unknown", polarity="neutral", root=f"rep:{name}", title=f"{name} was not checked", detail=info, source=src))
        elif listed:
            out.append(Finding(agent=AGENT, category="url", kind="confirmed_fact", severity="critical", confidence=0.97, root=f"listed:{registrable(url)}", excerpt=clean[:240],
                               title=f"Listed as dangerous by {name}", detail=info, source=src))
        else:
            out.append(Finding(agent=AGENT, category="url", kind="confirmed_fact", polarity="neutral", root=f"rep:{name}", excerpt=clean[:240],
                               title=f"Not on the {name} list", detail="New scam sites are often not listed yet.", source=src))

    with httpx.Client(timeout=6) as c:
        if not s.safe_browsing_key:
            result("Google Safe Browsing", None, "No API key is configured on this server.", "https://safebrowsing.google.com/")
        else:
            try:
                r = c.post("https://safebrowsing.googleapis.com/v4/threatMatches:find", headers={"x-goog-api-key": s.safe_browsing_key}, json={
                    "client": {"clientId": "url-check", "clientVersion": "0.1"},
                    "threatInfo": {"threatTypes": ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE"], "platformTypes": ["ANY_PLATFORM"],
                                   "threatEntryTypes": ["URL"], "threatEntries": [{"url": clean}]}})
                r.raise_for_status()
                m = r.json().get("matches", [])
                result("Google Safe Browsing", bool(m), f"Category: {m[0].get('threatType', 'unspecified')}." if m else "", "https://safebrowsing.google.com/")
            except (httpx.HTTPError, ValueError):
                result("Google Safe Browsing", None, "The service did not answer.", "https://safebrowsing.google.com/")
        if not s.urlhaus_key:
            result("URLhaus", None, "No API key is configured on this server.", "https://urlhaus.abuse.ch/")
        else:
            try:
                r = c.post("https://urlhaus-api.abuse.ch/v1/url/", headers={"Auth-Key": s.urlhaus_key}, data={"url": clean})
                r.raise_for_status()
                st = r.json().get("query_status")
                if st not in ("ok", "no_results"):
                    raise ValueError(st)
                result("URLhaus", st == "ok", "Recorded as distributing malware.", "https://urlhaus.abuse.ch/")
            except (httpx.HTTPError, ValueError):
                result("URLhaus", None, "The service did not answer.", "https://urlhaus.abuse.ch/")
    return out


def page(url: str, company: str, website: str) -> tuple[list[Finding], str]:
    """Read the page as text. No script runs and no form is submitted."""
    out: list[Finding] = []
    try:
        res = netsafe.fetch(url)
    except netsafe.UnsafeURL as e:
        return [Finding(agent=AGENT, category="url", severity="medium", confidence=0.7, root="unsafe_url", excerpt=url[:240], title="Link was not opened", detail=f"{e}.")], ""
    except netsafe.FetchFailed as e:
        bad_cert = "certificate" in str(e)
        return [Finding(agent=AGENT, category="url", kind="confirmed_fact" if bad_cert else "unknown", polarity="risk" if bad_cert else "neutral",
                        severity="medium" if bad_cert else "info", confidence=0.7, root=f"fetch:{registrable(url)}", excerpt=url[:240],
                        title="The site's certificate is not valid" if bad_cert else "The page could not be read", detail=f"{e}.")], ""
    src = Source(name="Page content", url=res.final_url)
    start, final = registrable(url), registrable(res.final_url)
    if len(res.chain) > 1:
        moved = start != final
        out.append(Finding(agent=AGENT, category="url", kind="confirmed_fact", polarity="risk" if moved else "neutral", severity="low" if moved else "info", confidence=0.6,
                           root="redirect", excerpt=" → ".join(res.chain)[:240], source=src,
                           title=f"Redirects to {final}" if moved else "Redirects within the same site", detail=f"{len(res.chain) - 1} redirect(s) followed."))
        if moved:
            out += structure(res.final_url, company, website)
    doc = parse_html(res.body)
    text = re.sub(r"[ \t]+", " ", "".join(doc.parts))[:40_000]
    if res.status >= 400:
        out.append(Finding(agent=AGENT, category="url", kind="unknown", polarity="neutral", root=f"fetch:{final}", source=src,
                           title=f"The site answered with status {res.status}", detail="Its content could not be assessed."))
        return out, ""
    if doc.password_fields:
        for brand, doms in BRANDS.items():
            if re.search(rf"\b{re.escape(brand)}\b", doc.title, re.I) and final not in doms and final not in JOB_PLATFORMS:
                out.append(Finding(agent=AGENT, category="url", severity="critical", confidence=0.85, root=f"imitation:{final}", excerpt=doc.title.strip()[:240], source=src,
                                   title=f"Sign-in page uses the name {brand.title()} on {final}", detail="A password form under a brand on someone else's domain is a phishing pattern."))
                break
    for f in patterns.scan(text, AGENT, " (on the linked page)"):
        if f.polarity == "risk":
            f.source, f.confidence = src, round(f.confidence * 0.8, 2)
            out.append(f)
    return out, text


def analyse(urls: list[str], company: str, ctx: Context, live: bool) -> tuple[list[Finding], list[str]]:
    urls = urls[:MAX_URLS]
    out: list[Finding] = []
    texts: list[str] = []
    for u in urls:
        out += structure(u, company, ctx.company_website)
    if live and urls:
        with ThreadPoolExecutor(6) as ex:
            pages = [ex.submit(page, u, company, ctx.company_website) for u in urls]
            reps = [ex.submit(reputation, u) for u in urls]
            doms = {registrable(u) for u in urls} - {""} - JOB_PLATFORMS - SHORTENERS - OPEN_HOSTS
            ages = [ex.submit(inspect_domain, d, AGENT, live, False) for d in sorted(doms)[:3]]
            for f in pages:
                fs, t = f.result()
                out += fs
                texts.append(t)
            for f in reps + ages:
                out += f.result()
    return out, texts
