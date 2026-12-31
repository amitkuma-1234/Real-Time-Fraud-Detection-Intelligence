"""LangGraph investigation: intake → specialists in parallel → reconcile → assess → recommend."""
from __future__ import annotations

import logging
import operator
import re
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Annotated, Callable, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.types import Send

from . import documents, email_analysis, extract, llm, ml, patterns, scoring, url_analysis
from .domains import match_company
from .extract import registrable
from .knowledge import DISPOSABLE, FREE_MAIL, REFERENCES
from .types import Context, Document, Finding, Source, now_iso

log = logging.getLogger("vouchline.graph")
AGENT_TIMEOUT = 40.0
KINDS = ("email", "job_posting", "document", "url", "conversation", "recruiter")


class State(TypedDict, total=False):
    text: str
    kind_hint: str
    context: Context
    document: Document | None
    live: bool
    llm_consent: bool
    community: list[Finding]
    kind: str
    entities: dict
    email: email_analysis.ParsedEmail | None
    findings: Annotated[list[Finding], operator.add]
    trace: Annotated[list[dict], operator.add]
    questions: Annotated[list[str], operator.add]
    final: list[Finding]
    assessment: scoring.Assessment
    actions: list[str]


def classify(text: str, hint: str, has_doc: bool, raw: bool) -> str:
    if hint in KINDS:
        return hint
    if raw:
        return "email"
    if has_doc:
        return "document"
    t = text.strip()
    if re.fullmatch(r"\S+", t):
        return "recruiter" if extract.EMAIL_RE.fullmatch(t) else "url" if extract.urls(t) else "conversation"
    if re.search(r"^(?:from|subject|to)\s*:", t, re.I | re.M):
        return "email"
    if re.search(r"^\s*\[?\d{1,2}[/:.]\d{1,2}.{0,24}?(?:-|\])\s*[^:\n]{1,40}:", t, re.M):
        return "conversation"
    hits = len(re.findall(r"\b(?:responsibilities|requirements|qualifications|job description|job title|experience required|key skills|we are looking for|about the role|benefits)\b", t, re.I))
    if hits >= 2:
        return "job_posting"
    if re.search(r"\b(?:dear|regards|sincerely|hi|hello)\b", t, re.I):
        return "email"
    return "job_posting" if hits else "conversation"


def _person(p: email_analysis.ParsedEmail | None) -> str | None:
    """The From name, when it looks like a person rather than 'HR Team'."""
    name = p.from_name.strip() if p else ""
    generic = re.search(r"\b(?:hr|team|desk|careers?|jobs?|recruit\w*|talent|hiring|support|department|no-?reply)\b|@", name, re.I)
    return name if re.fullmatch(r"[^\W\d_]+(?:[ .'-]+[^\W\d_]+){1,3}\.?", name) and not generic else None


def intake(s: State) -> dict:
    ctx, doc, text = s["context"], s.get("document"), s.get("text", "")
    if doc and doc.text:
        text = f"{text}\n\n{doc.text}".strip()
    raw = email_analysis.looks_raw(text)
    parsed = email_analysis.parse(text) if raw else None
    kind = classify(text, s.get("kind_hint", ""), bool(doc), raw)
    body = f"{parsed.subject}\n{parsed.body}" if parsed else text
    mails = extract.emails(body)
    sender = ctx.recruiter_email.strip().lower() or (parsed.from_addr if parsed else "")
    if not sender:
        m = re.search(r"^from\s*:.*?([\w.+-]+@[\w.-]+\.\w+)", body, re.I | re.M)
        sender = m.group(1).lower() if m else (mails[0] if mails else "")
    links = extract.urls(body)
    companies = [ctx.company] if ctx.company else extract.company_claims(body)
    ent = {"sender": sender, "emails": mails, "urls": links, "phones": extract.phones(body), "money": extract.money(body)[:12],
           "companies": companies, "recruiter": ctx.recruiter_name or extract.recruiter_claim(body) or _person(parsed), "words": len(body.split()), "body": body}
    return {"kind": kind, "email": parsed, "entities": ent,
            "trace": [{"agent": "intake", "status": "done", "ms": 0, "note": f"Read as: {kind.replace('_', ' ')}"}]}


# --- specialists -----------------------------------------------------------

def run_pattern(s: State) -> list[Finding]:
    body = s["entities"]["body"]
    found = patterns.scan(body)
    if seq := patterns.sequence(body, found):
        found.append(seq)
    return found


def run_email(s: State) -> list[Finding]:
    e, p = s["entities"], s.get("email")
    out: list[Finding] = []
    if p:
        out += email_analysis.header_findings(p) + email_analysis.attachment_findings(p.attachments)
    elif s["kind"] == "email":
        out.append(Finding(agent=email_analysis.AGENT, category="email", kind="unknown", polarity="neutral", root="auth", title="No email headers were supplied",
                           detail="SPF, DKIM and DMARC cannot be judged. In Gmail, use 'Show original' and paste everything."))
    if e["sender"]:
        out += email_analysis.sender_findings(e["sender"], e["companies"], s["context"], s["live"])
    return out


def run_url(s: State) -> list[Finding]:
    e = s["entities"]
    return url_analysis.analyse(e["urls"], e["companies"][0] if e["companies"] else "", s["context"], s["live"])[0]


def run_document(s: State) -> list[Finding]:
    return documents.findings(s["document"])  # type: ignore[arg-type]


def run_job(s: State) -> list[Finding]:
    e, body = s["entities"], s["entities"]["body"]
    out = ml.assess_job_text(body)

    def add(**k):
        out.append(Finding(agent="job_posting", category="job", **k))

    if e["words"] >= 40:
        if not e["companies"]:
            add(severity="medium", confidence=0.6, root="no_company", title="No employer is named", detail="You cannot check an employer the advert does not name. Agencies sometimes withhold it at first.")
        if not re.search(r"\b(?:responsib\w+|you will|duties|role involves|your role|day[- ]to[- ]day|key skills|requirements?)\b", body, re.I):
            add(severity="low", confidence=0.6, root="vague_job", title="The work itself is not described", detail="There are no clear duties or requirements.")
    return out


def run_recruiter(s: State) -> list[Finding]:
    """Identity consistency from supplied facts. No private or scraped profile data."""
    e, ctx = s["entities"], s["context"]
    out: list[Finding] = []

    def add(**k):
        out.append(Finding(agent="recruiter_identity", category="recruiter", **k))

    name, local = e["recruiter"], e["sender"].split("@")[0] if e["sender"] else ""
    if name and local and registrable(e["sender"]) not in FREE_MAIL:
        parts = [p for p in re.findall(r"[a-z]+", name.lower()) if len(p) > 2]
        generic = re.search(r"\b(?:hr|jobs?|careers?|recruit\w*|talent|hiring|info|contact|noreply|no-reply|team)\b", re.sub(r"[._-]", " ", local))
        flat = re.sub(r"[^a-z]", "", local)
        initials = "".join(p[0] for p in name.lower().split())
        if parts and not generic and not any(p in flat for p in parts) and flat != initials:
            add(severity="low", confidence=0.5, root="name_mismatch", excerpt=e["sender"], title="The name and email address do not match", detail=f"The sender signs as {name}, but the address does not contain that name.")
    others = {registrable(m) for m in e["emails"]} - {registrable(e["sender"]) if e["sender"] else "", ""}
    corporate = others - FREE_MAIL - DISPOSABLE
    if e["sender"] and registrable(e["sender"]) in FREE_MAIL and corporate:
        add(severity="medium", confidence=0.6, root="mixed_identity", excerpt=", ".join(sorted(others))[:240], title="Contact details mix a free mailbox with a company domain",
            detail="Copying a real company's address next to a private contact is a way to look genuine. Write to the company address to check.")
    if ctx.linkedin_url:
        ok = registrable(ctx.linkedin_url) == "linkedin.com" and re.search(r"linkedin\.com/in/[\w%-]+", ctx.linkedin_url)
        if ok:
            add(kind="unknown", polarity="neutral", root="linkedin", excerpt=ctx.linkedin_url, title="LinkedIn profile was not opened",
                detail="LinkedIn does not permit automated reading. A profile does not prove identity either: message the person there and ask whether they contacted you.", source=Source(name="Address you supplied"))
        else:
            add(severity="medium", confidence=0.7, root="linkedin", excerpt=ctx.linkedin_url, title="That is not a LinkedIn profile address", detail="Personal profiles start with linkedin.com/in/.", source=Source(name="Address you supplied"))
    if name:
        add(kind="claim", polarity="neutral", root="recruiter_claim", title=f"The sender presents themselves as {name}", detail="This is a claim. Nothing public was found or searched that confirms it.")
    else:
        add(kind="unknown", polarity="neutral", root="recruiter_claim", title="No recruiter name was found", detail="Ask for the person's full name and job title.")
    return out


def run_company(s: State) -> list[Finding]:
    """Do all the contact points agree about which company this is?"""
    e, ctx = s["entities"], s["context"]
    out: list[Finding] = []

    def add(**k):
        out.append(Finding(agent="company_intelligence", category="company", **k))

    if not e["companies"]:
        add(kind="unknown", polarity="neutral", root="company_claim", title="No company name was found", detail="Add it to compare it with the sender and links.")
        return out + s.get("community", [])
    company = e["companies"][0]
    add(kind="claim" if not ctx.company else "unknown", polarity="neutral", root="company_claim", title=f"Company named: {company}",
        detail="Registration was not checked: no company registry is connected. Look the company up in your country's official register.")
    doms = {registrable(m) for m in e["emails"] + ([e["sender"]] if e["sender"] else [])} | {registrable(u) for u in e["urls"]}
    official = sorted(d for d in doms if d and match_company(d, company, ctx.company_website)[0] == "official")
    if official:
        add(kind="confirmed_fact", polarity="neutral", root="official_domain", title=f"{official[0]} is mentioned and belongs to {company}", detail="Mentioning a real address does not link the sender to it.",
            source=Source(name="Website you supplied" if ctx.company_website else "Vouchline domain reference list"))
    return out + s.get("community", [])



AGENTS: dict[str, Callable[[State], list[Finding]]] = {
    "scam_pattern": run_pattern, "email_fraud": run_email, "url_security": run_url, "document": run_document,
    "job_posting": run_job, "recruiter_identity": run_recruiter, "company_intelligence": run_company,
}
LABEL = {"scam_pattern": "Scam patterns", "email_fraud": "Email and sender", "url_security": "Links", "document": "Document", "job_posting": "Job advert",
         "recruiter_identity": "Recruiter identity", "company_intelligence": "Company", "context_review": "Language model review"}


def route(s: State) -> list[Send]:
    names = ["scam_pattern", "recruiter_identity", "company_intelligence"]
    if s["entities"]["sender"] or s.get("email") or s["kind"] == "email":
        names.append("email_fraud")
    if s["entities"]["urls"]:
        names.append("url_security")
    if s.get("document"):
        names.append("document")
    if s["kind"] == "job_posting":
        names.append("job_posting")
    return [Send(n, s) for n in names]


def _agent(name: str) -> Callable[[State], dict]:
    def node(s: State) -> dict:
        t0 = time.monotonic()
        ex = ThreadPoolExecutor(1)
        try:
            found = ex.submit(AGENTS[name], s).result(timeout=AGENT_TIMEOUT)
            status, note = "done", f"{len(found)} finding{'' if len(found) == 1 else 's'}"
        except Exception as e:  # one failing module must not lose the report
            timeout = isinstance(e, FutureTimeout)
            log.error("agent %s failed: %s", name, type(e).__name__, exc_info=not timeout)
            status, note = ("timeout" if timeout else "failed"), "This part of the check did not finish"
            found = [Finding(agent=name, category="job" if name == "job_posting" else "content", kind="unknown", polarity="neutral", root=f"failed:{name}",
                             title=f"{LABEL[name]} check did not finish", detail="Its results are missing from this report. Run the check again later.")]
        finally:
            ex.shutdown(wait=False, cancel_futures=True)
        return {"findings": found, "trace": [{"agent": name, "status": status, "ms": int((time.monotonic() - t0) * 1000), "note": note}]}
    return node


def context_review(s: State) -> dict:
    t0 = time.monotonic()
    provider = llm.get_provider() if s.get("llm_consent") else None
    if provider is None:
        note = "Not used: no provider configured on this server" if s.get("llm_consent") else "Not used: you did not opt in"
        return {"trace": [{"agent": "context_review", "status": "skipped", "ms": 0, "note": note}]}
    try:
        found, questions = llm.review(s["entities"]["body"], s["findings"], provider)
        status, note = "done", f"{len(found)} finding{'' if len(found) == 1 else 's'}"
    except Exception as e:
        log.warning("llm review failed: %s", type(e).__name__)
        found, questions, status, note = [], [], "failed", str(e) if isinstance(e, llm.LLMUnavailable) else "The review did not finish"
    return {"findings": found, "questions": questions, "trace": [{"agent": "context_review", "status": status, "ms": int((time.monotonic() - t0) * 1000), "note": note}]}


# --- synthesis -------------------------------------------------------------

def reconcile(s: State) -> dict:
    """Drop duplicates and state contradictions openly."""
    found = scoring.dedupe(s["findings"])
    good = [f for f in found if f.polarity == "reassuring"]
    bad = [f for f in found if f.polarity == "risk" and f.severity in ("high", "critical")]
    if good and bad:
        found.append(Finding(agent="cross_source", category="content", kind="inference", polarity="neutral", root="contradiction", title="The evidence points both ways",
                             detail=f"“{good[0].title}” is reassuring, yet “{bad[0].title}” is serious. A real domain or a passed check does not cancel out a harmful request.",
                             source=Source(name="Comparison of findings above")))
    return {"final": found}


def assess(s: State) -> dict:
    done = sum(1 for f in s["final"] if f.kind == "confirmed_fact")
    return {"assessment": scoring.assess(s["final"], s["entities"]["words"], done)}


def recommend(s: State) -> dict:
    roots = {f.root for f in s["final"] if f.polarity == "risk"}
    level = s["assessment"].level
    company = s["entities"]["companies"][0] if s["entities"]["companies"] else "the company"
    a: list[str] = []
    if roots & {"payment", "cheque_return", "crypto_payment", "task_scam"}:
        a.append("Do not pay anything, even if they say it is refundable.")
        a.append("If you have already paid, call your bank now and ask them to stop or dispute the payment.")
    if "otp_password" in roots:
        a.append("Do not share any code, PIN or password. If you did, change it and tell your bank.")
    if roots & {"identity_documents", "bank_details"}:
        a.append("Hold back ID and bank details until you have a contract you have checked with the employer.")
    if "remote_access" in roots or "unknown_install" in roots or "download" in roots or "attachment" in roots or any(r.startswith("doc:") for r in roots):
        a.append("Do not open the attachment or install anything they send.")
    if any(r.startswith(("imitation:", "listed:", "subdomain:")) for r in roots):
        a.append("Do not enter details on that site. Type the company's address yourself.")
    a.append(f"Contact {company} through its own website and ask whether this job and this recruiter are real. Do not use contact details from the message.")
    if level in ("critical", "high"):
        a.append("Keep the messages and any payment records, then report them to the police or your national cybercrime service.")
    else:
        a.append("Look for the same vacancy on the company's own careers page.")
    if level == "insufficient":
        a.insert(0, "Add the full message, the sender's address or the link, then check again.")
    return {"actions": a}


def _shown(p: email_analysis.ParsedEmail | None, body: str) -> str:
    """The text the report marks up: for a raw email, the readable headers and the body."""
    if not p:
        return body
    head = [f"From: {p.from_name} <{p.from_addr}>" if p.from_name else f"From: {p.from_addr}"]
    head += [f"Reply-To: {p.reply_to}"] if p.reply_to else []
    head += [f"Return-Path: {p.return_path}"] if p.return_path else []
    return "\n".join(head + [f"Subject: {p.subject}", "", p.body])


def build():
    g = StateGraph(State)
    g.add_node("intake", intake)
    for name in AGENTS:
        g.add_node(name, _agent(name))
        g.add_edge(name, "context_review")
    g.add_node("context_review", context_review)
    g.add_node("reconcile", reconcile)
    g.add_node("assess", assess)
    g.add_node("recommend", recommend)
    g.add_edge(START, "intake")
    g.add_conditional_edges("intake", route, list(AGENTS))
    for a, b in (("context_review", "reconcile"), ("reconcile", "assess"), ("assess", "recommend"), ("recommend", END)):
        g.add_edge(a, b)
    return g.compile()


_graph = build()


def investigate(text: str, *, kind_hint: str = "", context: Context | None = None, document: Document | None = None, live: bool = True,
                llm_consent: bool = False, community: Callable[[list[str]], list[Finding]] | None = None) -> dict:
    """Run a full investigation and return the JSON report body."""
    ctx = context or Context()
    known: list[Finding] = []
    if community:
        blob = f"{text}\n{document.text if document else ''}\n{ctx.recruiter_email}"
        targets = {registrable(m) for m in extract.emails(blob)} - FREE_MAIL | set(extract.emails(blob)) | {registrable(u) for u in extract.urls(blob)}
        known = community(sorted(t for t in targets if t))
    s = _graph.invoke({"text": text, "kind_hint": kind_hint, "context": ctx, "document": document, "live": live, "llm_consent": llm_consent,
                       "community": known, "findings": [], "trace": [], "questions": []})
    ent = {k: v for k, v in s["entities"].items() if k != "body"}
    fs = s["final"]
    used = list(dict.fromkeys(f.reference for f in fs if f.reference and f.polarity == "risk"))
    p = s.get("email")
    return {
        "kind": s["kind"], "generated_at": now_iso(), "assessment": s["assessment"].model_dump(), "entities": ent,
        "email": p.model_dump(exclude={"body"}) if p else None, "document": document.model_dump(exclude={"text"}) if document else None,
        "text": _shown(p, s["entities"]["body"])[:60_000], "findings": [{"id": f"F{i + 1}", **f.model_dump()} for i, f in enumerate(fs)],
        "actions": s["actions"], "questions": s.get("questions", []), "references": [REFERENCES[r] for r in used], "trace": s["trace"],
        "live_checks": live, "model_version": ml.status().get("version"),
        "limitations": ["This is an automated assessment, not a legal finding about any person or company.",
                        "Scam sites and senders change quickly. The checks describe the moment the report was made."],
    }
