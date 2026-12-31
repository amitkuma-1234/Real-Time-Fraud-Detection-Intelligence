"""Raw message parsing, header authentication and sender identity."""
from __future__ import annotations

import re
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import parseaddr

from pydantic import BaseModel

from .domains import inspect_domain, lookalike_of, match_company
from .extract import html_to_text, registrable
from .knowledge import DISPOSABLE, FREE_MAIL
from .types import Context, Finding, Source

AGENT = "email_fraud"
DANGEROUS_EXT = (".exe", ".scr", ".js", ".vbs", ".bat", ".cmd", ".msi", ".apk", ".iso", ".img", ".lnk", ".hta", ".jar", ".ps1", ".docm", ".xlsm", ".html", ".htm", ".svg")
_HEADER_START = re.compile(r"^(?:Return-Path|Received|Delivered-To|From|Date|Subject|To|Message-ID|MIME-Version|Authentication-Results|DKIM-Signature|ARC-[\w-]+|X-[\w-]+|Reply-To)\s*:", re.I)


class ParsedEmail(BaseModel):
    from_name: str = ""
    from_addr: str = ""
    reply_to: str = ""
    return_path: str = ""
    subject: str = ""
    date: str = ""
    message_id: str = ""
    received: list[str] = []
    auth_results: list[str] = []
    dkim_domains: list[str] = []
    attachments: list[str] = []
    body: str = ""


def looks_raw(text: str) -> bool:
    """True when the text opens with a real header block, not just a pasted 'From:' line."""
    lines = text.lstrip().splitlines()[:80]
    n = 0
    for ln in lines:
        if not ln.strip():
            break
        if _HEADER_START.match(ln):
            n += 1
        elif not ln[0].isspace() and not re.match(r"^[\w-]+:\s", ln):
            break
    return n >= 2


def _addr(value: str | None) -> str:
    return parseaddr(value or "")[1].lower()


def parse(raw: str | bytes) -> ParsedEmail:
    data = raw.lstrip().encode("utf-8", "replace") if isinstance(raw, str) else raw
    msg: EmailMessage = BytesParser(policy=policy.default).parsebytes(data)  # type: ignore[assignment]

    def get(name: str) -> str:
        try:
            return str(msg.get(name) or "")
        except Exception:  # malformed header
            return ""

    body, attachments = "", []
    for part in msg.walk():
        if part.is_multipart():
            continue
        if fn := part.get_filename():
            attachments.append(fn)
            continue
        if part.get_content_type() in ("text/plain", "text/html"):
            try:
                content = part.get_content()
            except Exception:
                content = (part.get_payload(decode=True) or b"").decode("utf-8", "replace")
            if part.get_content_type() == "text/html":
                content = "" if body.strip() else html_to_text(content)
            body += content + "\n"
    name, addr = parseaddr(get("From"))
    dkim = [m.group(1).lower() for h in msg.get_all("DKIM-Signature", []) if (m := re.search(r"\bd=([^;\s]+)", str(h)))]
    return ParsedEmail(from_name=name, from_addr=addr.lower(), reply_to=_addr(get("Reply-To")), return_path=_addr(get("Return-Path")),
                       subject=get("Subject"), date=get("Date"), message_id=get("Message-ID"),
                       received=[re.sub(r"\s+", " ", str(h)) for h in msg.get_all("Received", [])][:20],
                       auth_results=[re.sub(r"\s+", " ", str(h)) for h in msg.get_all("Authentication-Results", [])][:5],
                       dkim_domains=dkim, attachments=attachments[:30], body=body.strip())


def auth_verdicts(p: ParsedEmail) -> dict[str, str | None]:
    """Results written by the receiving server. Only the topmost header is used:
    lower ones could have been added by the sender."""
    top = p.auth_results[0] if p.auth_results else ""
    return {m: (r.group(1).lower() if (r := re.search(rf"\b{m}\s*=\s*(\w+)", top, re.I)) else None) for m in ("spf", "dkim", "dmarc")}


def header_findings(p: ParsedEmail) -> list[Finding]:
    out: list[Finding] = []
    src = Source(name="Message headers (as pasted)")
    dom = registrable(p.from_addr)

    def add(**k):
        out.append(Finding(agent=AGENT, category="email", source=src, **k))

    v = auth_verdicts(p)
    if not p.auth_results:
        add(kind="unknown", polarity="neutral", root="auth", title="SPF, DKIM and DMARC results are not available",
            detail="The pasted message has no Authentication-Results header, so nothing can be said about whether it passed.")
    else:
        for name, res in v.items():
            label = name.upper()
            if res is None:
                add(kind="unknown", polarity="neutral", root=f"auth:{name}", title=f"No {label} result was recorded", detail="The receiving server did not report it.")
            elif res == "pass":
                add(kind="confirmed_fact", polarity="reassuring" if name == "dmarc" else "neutral", root=f"auth:{name}", excerpt=f"{name}={res}",
                    title=f"{label} passed, according to the receiving server",
                    detail=f"The message was authorised by {dom or 'the sending domain'}. That shows where it came from, not that the sender is honest.")
            elif res in ("fail", "softfail", "permerror", "quarantine", "reject"):
                sev = "critical" if name == "dmarc" else "medium"
                add(kind="confirmed_fact", severity=sev, confidence=0.88 if name == "dmarc" else 0.7, root="auth_fail", excerpt=f"{name}={res}",
                    title=f"{label} check: {res}",
                    detail=("The From address could not be authenticated, which is what a spoofed sender looks like." if name == "dmarc"
                            else "One authentication check failed. Forwarding can cause this too."))
            else:
                add(kind="confirmed_fact", polarity="neutral", root=f"auth:{name}", excerpt=f"{name}={res}", title=f"{label} result: {res}", detail="Neither a pass nor a failure.")
    if p.reply_to and registrable(p.reply_to) != dom:
        free = registrable(p.reply_to) in FREE_MAIL and dom not in FREE_MAIL
        add(kind="confirmed_fact", severity="high" if free else "medium", confidence=0.85 if free else 0.7, root="reply_to", excerpt=f"Reply-To: {p.reply_to}",
            title="Replies go to a different domain",
            detail=f"The message says it is from {p.from_addr or 'an unknown address'}, but your answer would go to {p.reply_to}.")
    if p.return_path and dom and registrable(p.return_path) not in ("", dom):
        add(kind="confirmed_fact", severity="low", confidence=0.4, root="return_path", excerpt=f"Return-Path: {p.return_path}",
            title="Bounce address uses another domain", detail="Normal for bulk mail services, so this is a weak sign.")
    shown = re.search(r"[\w.+-]+@[\w.-]+\.\w+", p.from_name)
    if shown and registrable(shown.group(0)) != dom:
        add(kind="confirmed_fact", severity="high", confidence=0.9, root="display_name", excerpt=f"{p.from_name} <{p.from_addr}>",
            title="The display name shows a different email address", detail="The visible name contains one address while the message was sent from another.")
    if p.received:
        add(kind="confirmed_fact", polarity="neutral", root="received", excerpt=p.received[-1][:240], title=f"{len(p.received)} mail hops recorded",
            detail="The earliest hop is quoted. Senders can forge the lower entries.")
    return out


def attachment_findings(names: list[str]) -> list[Finding]:
    bad = [n for n in names if n.lower().endswith(DANGEROUS_EXT) or re.search(r"\.(?:pdf|docx?|jpe?g|png)\.\w+$", n, re.I)]
    if not bad:
        return []
    return [Finding(agent=AGENT, category="email", kind="confirmed_fact", severity="high", confidence=0.85, root="attachment", excerpt=", ".join(bad)[:240],
                    title="Attachment type can run code", detail="Do not open it. Job documents are normally plain PDF or DOCX files. The attachment was not opened here.",
                    source=Source(name="Message attachments"))]


def sender_findings(addr: str, companies: list[str], ctx: Context, live: bool) -> list[Finding]:
    """Who controls this address, and does that fit the company it claims?"""
    out: list[Finding] = []
    dom = registrable(addr)

    def add(**k):
        out.append(Finding(agent=AGENT, excerpt=addr, **{"category": "email", **k}))

    if not dom:
        add(kind="confirmed_fact", severity="medium", confidence=0.8, root="bad_sender", title="The sender address is not a valid public address", detail="No public domain could be read from it.")
        return out
    company = ctx.company or (companies[0] if companies else "")
    if dom in DISPOSABLE:
        add(kind="confirmed_fact", severity="high", confidence=0.9, root="sender_domain", title="Disposable email service", detail=f"{dom} provides throwaway mailboxes. No employer recruits from one.")
        return out
    if dom in FREE_MAIL:
        has_known = company and match_company(dom, company, ctx.company_website)[0] == "mismatch"
        if has_known:
            add(severity="high", confidence=0.75, root="sender_domain", title=f"Free mailbox used in the name of {company}",
                detail=f"{company} has its own domain ({match_company(dom, company, ctx.company_website)[1]}). Its recruiters would normally write from it. Agencies and individuals may not.")
        else:
            add(severity="low", confidence=0.5, root="sender_domain", title="Sent from a free email provider",
                detail="Small businesses and independent recruiters often use these, so on its own this proves nothing.")
        return out
    imitation = lookalike_of(dom) or (lookalike_of(dom, {ctx.company or "company": (registrable(ctx.company_website),)}) if registrable(ctx.company_website) else None)
    if imitation:
        name, official, how = imitation
        add(category="domain", severity="critical", confidence=0.85, root=f"imitation:{dom}", title=f"{dom} imitates {official}",
            detail=f"The domain {how}. {official} belongs to the real company; {dom} is not on our list of its domains.", source=Source(name="Vouchline domain reference list"))
    elif company:
        rel, official = match_company(dom, company, ctx.company_website)
        if rel == "official":
            add(category="company", kind="confirmed_fact", polarity="reassuring", root="sender_domain", title=f"{dom} is a domain of {company}",
                detail="The address uses the company's own domain. From addresses can be forged, so check the authentication results too.",
                source=Source(name="Website you supplied" if ctx.company_website else "Vouchline domain reference list"))
        elif rel == "mismatch":
            add(category="company", severity="high", confidence=0.75, root="sender_domain", title=f"{dom} is not {company}'s known domain",
                detail=f"Expected something like {official}. A staffing agency would explain this; ask which company employs the sender.",
                source=Source(name="Website you supplied" if ctx.company_website else "Vouchline domain reference list"))
        elif rel == "consistent":
            add(category="company", kind="inference", polarity="neutral", root="sender_domain", title=f"{dom} resembles the name {company}",
                detail="The names fit, but anyone can register a fitting domain. Not independently verified.")
        else:
            add(category="company", severity="medium", confidence=0.55, root="sender_domain", title=f"{dom} does not resemble {company}",
                detail="The sender's domain and the claimed company have nothing in common by name.")
    else:
        add(kind="unknown", polarity="neutral", root="sender_domain", title="No company name to compare with the sender", detail="Add the company name to check the match.")
    out += inspect_domain(dom, AGENT, live, for_mail=True)
    return out
