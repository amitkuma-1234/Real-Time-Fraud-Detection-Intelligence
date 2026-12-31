"""Pull entities out of free text. Deterministic; no network."""
from __future__ import annotations

import html
import re
from html.parser import HTMLParser
from urllib.parse import urlsplit

import tldextract

# Bundled public-suffix snapshot only: never fetch the list at runtime.
_tld = tldextract.TLDExtract(suffix_list_urls=(), cache_dir=None)

EMAIL_RE = re.compile(r"(?<![\w.+-])([a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+[a-z]{2,24})(?![\w-])", re.I)
URL_RE = re.compile(r"\b(?:https?://|www\.)[^\s<>\"'\])}]+", re.I)
BARE_DOMAIN_RE = re.compile(r"(?<![@\w./-])((?:[a-z0-9](?:[a-z0-9-]{0,62})\.)+[a-z]{2,24})(/[^\s<>\"'\])}]*)?(?![\w@])", re.I)
PHONE_RE = re.compile(r"(?<![\w.])(\+?\d[\d\s().-]{8,16}\d)(?!\w)")
MONEY_RE = re.compile(
    r"(?:(?:₹|\$|€|£|\brs\.?|\binr|\busd|\beur|\bgbp)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:lakhs?|lacs?|lpa|k|crores?|million)\b)?"
    r"|\b\d[\d,]*(?:\.\d+)?\s*(?:/-|rupees|rs\b|inr\b|usd\b|dollars|euros|pounds|lpa\b|lakhs?\b|usdt\b))", re.I)
FILE_SUFFIXES = {"pdf", "docx", "doc", "txt", "png", "jpg", "jpeg", "zip", "exe", "js", "py", "html", "xlsx", "apk"}


def registrable(host_or_email: str) -> str:
    """example: jobs.mail.acme.co.in -> acme.co.in ('' when not a real domain)."""
    host = host_or_email.rsplit("@", 1)[-1].strip().strip(".").lower()
    if "://" in host:
        host = urlsplit(host).hostname or ""
    r = _tld(host)
    return f"{r.domain}.{r.suffix}" if r.domain and r.suffix else ""


def split_domain(host: str) -> tuple[str, str, str]:
    r = _tld(host.lower().strip("."))
    return r.subdomain, r.domain, r.suffix


def emails(text: str) -> list[str]:
    return list(dict.fromkeys(m.group(1).lower() for m in EMAIL_RE.finditer(text)))


def urls(text: str) -> list[str]:
    out: list[str] = []
    for m in URL_RE.finditer(text):
        u = m.group(0).rstrip(".,;:!?*_")
        out.append(u if "://" in u else "http://" + u)
    rest = URL_RE.sub(" ", EMAIL_RE.sub(" ", text))
    for m in BARE_DOMAIN_RE.finditer(rest):
        host = m.group(1).lower()
        if registrable(host) and host.rsplit(".", 1)[-1] not in FILE_SUFFIXES:
            # "done.Please" style typos: demand lower case or a path
            if m.group(1) == host or m.group(2):
                out.append("http://" + host + (m.group(2) or "").rstrip(".,;:!?"))
    return list(dict.fromkeys(out))


def phones(text: str) -> list[str]:
    found = []
    for m in PHONE_RE.finditer(URL_RE.sub(" ", text)):
        digits = re.sub(r"\D", "", m.group(1))
        if 10 <= len(digits) <= 15 and not re.fullmatch(r"\d{4}-\d{2}-\d{2}.*", m.group(1)):
            found.append(m.group(1).strip())
    return list(dict.fromkeys(found))


def money(text: str) -> list[str]:
    return list(dict.fromkeys(m.group(0).strip() for m in MONEY_RE.finditer(text)))


_ORG = r"([A-Z][\w&'’.-]*(?:[ ](?:[A-Z][\w&'’.-]*|of|and|&)){0,4})"
COMPANY_RES = [
    re.compile(r"\b(?:company|employer|organi[sz]ation)(?:\s+name)?\s*[:\-–]\s*([^\n,;|]{2,80})", re.I),
    re.compile(r"\b(?:from|at|with|join|joining|behalf of|representing)\s+(?:the\s+)?(?:HR\s+(?:team|department)\s+(?:of|at)\s+)?" + _ORG),
    re.compile(_ORG + r"\s+(?:is hiring|is looking for|Recruitment Team|HR Team|HR Department|Careers|Talent Acquisition)\b"),
]
NOT_ORG = {"usdt", "bitcoin", "btc", "crypto", "upi", "home", "india", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "whatsapp",
           "telegram", "linkedin", "google meet", "zoom", "gmail", "the", "our", "hr", "you", "us", "your", "naukri", "indeed",
           "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"}


def company_claims(text: str) -> list[str]:
    out = []
    for rx in COMPANY_RES:
        for m in rx.finditer(text):
            name = m.group(1).split(". ")[0].strip(" .,-:")
            if len(name) > 1 and name.lower() not in NOT_ORG and name.split()[0].lower() not in NOT_ORG:
                out.append(name)
    return list(dict.fromkeys(out))[:6]


def recruiter_claim(text: str) -> str | None:
    pats = [r"(?:recruiter|contact person|hr manager|hiring manager)(?:\s+name)?\s*[:\-–]\s*([A-Z][a-z]+(?: [A-Z][a-z]+){0,2})",
            r"\b(?:I am|I'm|[Tt]his is|[Mm]y name is)\s+([A-Z][a-z]+(?: [A-Z][a-z]+){0,2})\b",
            r"(?:Regards|Sincerely|Thanks|Thank you),?\s*\n+\s*([A-Z][a-z]+(?: [A-Z][a-z]+){0,2})\s*(?:\n|$)"]
    for p in pats:
        if m := re.search(p, text):
            return m.group(1)
    return None


class _Text(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.title = ""
        self.password_fields = 0
        self.links: list[tuple[str, str]] = []
        self._skip = 0
        self._in_title = False
        self._href: str | None = None
        self._label: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style", "noscript", "template"):
            self._skip += 1
        elif tag == "title":
            self._in_title = True
        elif tag == "input" and (a.get("type") or "").lower() == "password":
            self.password_fields += 1
        elif tag == "a":
            self._href, self._label = a.get("href"), []
        elif tag in ("p", "br", "div", "li", "tr", "h1", "h2", "h3"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "template"):
            self._skip = max(0, self._skip - 1)
        elif tag == "title":
            self._in_title = False
        elif tag == "a" and self._href:
            self.links.append((self._href, "".join(self._label).strip()))
            self._href = None

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif not self._skip:
            self.parts.append(data)
            if self._href is not None:
                self._label.append(data)


def parse_html(raw: str) -> _Text:
    p = _Text()
    try:
        p.feed(raw)
    except Exception:  # malformed markup: keep what was read
        pass
    return p


def html_to_text(raw: str) -> str:
    t = "".join(parse_html(raw).parts)
    return re.sub(r"\n\s*\n+", "\n\n", re.sub(r"[ \t\r\f]+", " ", html.unescape(t))).strip()
