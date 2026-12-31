from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFError, TTFont
from reportlab.platypus import HRFlowable, KeepTogether, Paragraph, SimpleDocTemplate, Spacer

INK, SOFT, RULE = HexColor("#16211d"), HexColor("#55635d"), HexColor("#cfd8d2")
LEVEL = {"critical": ("Critical risk", "#a3200d"), "high": ("High risk", "#b8430a"), "moderate": ("Moderate risk", "#8a6100"), "low": ("Low risk", "#0f5c4a"), "insufficient": ("Insufficient evidence", "#55635d")}
GROUPS = (("Warning signs", lambda f: f["polarity"] == "risk" and f["kind"] in ("indicator", "claim")), ("Confirmed facts", lambda f: f["kind"] == "confirmed_fact"),
          ("Model and comparison opinions", lambda f: f["kind"] == "inference"), ("Unverified claims", lambda f: f["kind"] == "claim" and f["polarity"] != "risk"), ("Could not be determined", lambda f: f["kind"] == "unknown"))


def _fonts() -> tuple[str, str]:
    """A Unicode font when the machine has one; Helvetica otherwise."""
    for reg, bold in (("C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf"), ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")):
        if Path(reg).exists() and Path(bold).exists():
            try:
                pdfmetrics.registerFont(TTFont("V", reg))
                pdfmetrics.registerFont(TTFont("VB", bold))
                return "V", "VB"
            except TTFError:
                pass
    return "Helvetica", "Helvetica-Bold"


def render(iid: str, title: str, created: datetime, r: dict) -> bytes:
    reg, bold = _fonts()

    def st(size, color=INK, font=reg, after=4, before=0, indent=0):
        return ParagraphStyle(f"s{size}{font}{indent}", fontName=font, fontSize=size, leading=size * 1.45, textColor=color, spaceAfter=after, spaceBefore=before, leftIndent=indent, splitLongWords=1)

    body, small, h2, strong = st(9.5), st(8, SOFT), st(13, font=bold, before=14, after=5), st(9.5, font=bold, after=1)
    P = lambda t, s=body: Paragraph(escape(str(t)).replace("\n", "<br/>"), s)  # noqa: E731
    a = r["assessment"]
    label, color = LEVEL[a["level"]]
    flow = [P("Vouchline investigation report", small), P(title, st(17, font=bold, after=6)),
            P(f"Report {iid}  ·  {created:%d %b %Y, %H:%M} UTC  ·  {r['kind'].replace('_', ' ')}", small), HRFlowable(width="100%", color=RULE, spaceBefore=4, spaceAfter=8),
            P(label + (f"  ·  {a['score']}/100" if a["score"] is not None else ""), st(15, HexColor(color), bold, after=4)), P(a["summary"]), P(f"Confidence in this assessment: {a['confidence']}", small),
            P("What to do now", h2)] + [P(f"{n}. {t}") for n, t in enumerate(r["actions"], 1)]
    used: set[str] = set()
    for head, pick in GROUPS:
        items = [f for f in r["findings"] if pick(f) and f["id"] not in used]
        if not items:
            continue
        flow.append(P(head, h2))
        for f in items:
            used.add(f["id"])
            sev = f" — {f['severity']}" if f["polarity"] == "risk" else ""
            block = [P(f"{f['id']}  {f['title']}{sev}", strong), P(f["detail"], st(9.5, after=1))]
            if f["excerpt"]:
                block.append(P(f"“{f['excerpt']}”", st(9, SOFT, indent=10, after=1)))
            block += [P(f"Source: {f['source']['name']}{' — ' + f['source']['url'] if f['source']['url'] else ''}  ·  {f['source']['retrieved_at'][:16].replace('T', ' ')} UTC", small), Spacer(1, 4)]
            flow.append(KeepTogether(block))
    e = r["entities"]
    flow.append(P("Details found in the submission", h2))
    for k, v in (("Sender", e["sender"]), ("Companies named", ", ".join(e["companies"])), ("Recruiter named", e["recruiter"]), ("Links", "\n".join(e["urls"])), ("Email addresses", ", ".join(e["emails"])), ("Phone numbers", ", ".join(e["phones"])), ("Amounts", ", ".join(e["money"]))):
        if v:
            flow += [P(k, strong), P(v)]
    if r["references"]:
        flow.append(P("Published guidance", h2))
        flow += [P(f"{x['publisher']}, “{x['title']}” ({x['published']}): “{x['quote']}” {x['url']}") for x in r["references"]]
    flow.append(P("Limits of this report", h2))
    flow += [P(x) for x in r["limitations"]]

    def foot(c, d):
        c.setFont(reg, 7.5)
        c.setFillColor(SOFT)
        c.drawString(20 * mm, 11 * mm, "Vouchline — an assessment, not a legal determination")
        c.drawRightString(190 * mm, 11 * mm, f"Page {d.page}")

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=20 * mm, title=f"Vouchline report {iid[:8]}", author="Vouchline").build(flow, onFirstPage=foot, onLaterPages=foot)
    return buf.getvalue()
