"""Document intake. Untrusted files are parsed in a separate, time-limited process."""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

from .types import Document, Finding, Source

AGENT = "document"
TYPES = {"pdf": (b"%PDF-",), "docx": (b"PK\x03\x04",), "png": (b"\x89PNG\r\n\x1a\n",), "jpg": (b"\xff\xd8\xff",), "jpeg": (b"\xff\xd8\xff",), "txt": (), "eml": ()}
MAX_PAGES, MAX_OCR_PAGES, MAX_TEXT = 40, 6, 120_000
MAX_UNZIPPED = 60 * 1024 * 1024
TIMEOUT = 75


class RejectedFile(ValueError):
    pass


def validate(filename: str, data: bytes, max_bytes: int) -> str:
    name = Path(filename.replace("\\", "/")).name
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in TYPES:
        raise RejectedFile("Use a PDF, DOCX, TXT, EML, PNG or JPG file.")
    if not data:
        raise RejectedFile("The file is empty.")
    if len(data) > max_bytes:
        raise RejectedFile(f"The file is larger than {max_bytes // 1048576} MB.")
    if TYPES[ext] and not data.startswith(TYPES[ext]):
        raise RejectedFile(f"The content is not a real {ext.upper()} file.")
    if ext in ("txt", "eml") and b"\x00" in data[:4096]:
        raise RejectedFile("The file is not plain text.")
    if ext == "docx":
        try:
            infos = zipfile.ZipFile(io.BytesIO(data)).infolist()
        except zipfile.BadZipFile:
            raise RejectedFile("The DOCX file is damaged.")
        if sum(i.file_size for i in infos) > MAX_UNZIPPED or len(infos) > 5000:
            raise RejectedFile("The DOCX file expands to an unsafe size.")
        if not any(i.filename == "word/document.xml" for i in infos):
            raise RejectedFile("The content is not a real DOCX file.")
    return "jpg" if ext == "jpeg" else ext


def parse(filename: str, data: bytes, ext: str) -> Document:
    doc = Document(filename=Path(filename.replace("\\", "/")).name[:200], file_type=ext, sha256=hashlib.sha256(data).hexdigest(), size=len(data))
    # The worker gets no application secrets.
    env = {k: v for k, v in os.environ.items() if not k.startswith(("VOUCHLINE_", "ANTHROPIC_"))}
    env["PYTHONIOENCODING"] = "utf-8"
    try:
        r = subprocess.run([sys.executable, "-m", "app.engine.docworker", ext], input=data, capture_output=True, timeout=TIMEOUT,
                           cwd=Path(__file__).resolve().parents[2], env=env)
        if r.returncode:
            raise ValueError(r.stderr.decode("utf-8", "replace")[-300:])
        res = json.loads(r.stdout)
    except subprocess.TimeoutExpired:
        doc.error = "The file took too long to read."
        return doc
    except ValueError:
        doc.error = "The file could not be read. It may be damaged or password-protected."
        return doc
    return doc.model_copy(update=res)


FLAG_TEXT = {
    "javascript": ("PDF contains JavaScript", "critical", "An offer letter has no need for scripts. The script was not run."),
    "launch": ("PDF tries to start a program", "critical", "The action was not run."),
    "embedded": ("PDF has files hidden inside it", "medium", "They were not opened."),
    "autoaction": ("PDF runs an action when opened", "low", "Often only a page-view setting."),
    "macro": ("Document contains macros", "high", "Macros can run code. They were not run."),
    "external_template": ("Document loads a remote template", "high", "Opening it in Word would contact another server."),
}


def findings(doc: Document) -> list[Finding]:
    src = Source(name=f"File: {doc.filename}")
    out: list[Finding] = []

    def add(**k):
        out.append(Finding(agent=AGENT, category="document", source=src, **k))

    if doc.error:
        add(kind="unknown", polarity="neutral", root="doc_error", title="The document could not be read", detail=doc.error)
        return out
    for flag in doc.flags:
        title, sev, detail = FLAG_TEXT[flag]
        add(kind="confirmed_fact", severity=sev, confidence=0.85, root=f"doc:{flag}", title=title, detail=detail)
    if doc.ocr_used:
        add(kind="unknown", polarity="neutral", root="ocr", title="Text was read from an image", detail="Text recognition makes mistakes. Compare the quotes with your copy.")
    if not doc.text.strip():
        add(kind="unknown", polarity="neutral", root="no_text", title="No readable text was found", detail="The content could not be analysed.")
        return out
    tool = " ".join(doc.metadata.get(k, "") for k in ("producer", "creator")).strip()
    if tool:
        editor = re.search(r"canva|photoshop|ilovepdf|sejda|smallpdf|pdfescape|gimp|illustrator", tool, re.I)
        add(kind="confirmed_fact", polarity="risk" if editor else "neutral", severity="low" if editor else "info", confidence=0.45, root="doc_tool", excerpt=tool[:240],
            title=f"Made with {editor.group(0)}" if editor else "Creation software recorded",
            detail="Large employers usually generate letters from an HR system. Small ones may well use design tools." if editor else "Metadata can be edited and proves nothing alone.")
    if re.search(r"offer|appointment|employment|internship|joining", doc.text, re.I):
        if re.search(r"\[(?:candidate|company|name|date|position|your)[^\]]{0,30}\]|<<\w+>>|\{\{\w+\}\}|\bX{4,}\b|lorem ipsum", doc.text, re.I):
            add(severity="medium", confidence=0.75, root="template", title="Unfilled template text", detail="Placeholders were left in, which suggests a copied template.")
        lacking = [n for n, rx in (("a job title", r"\b(?:position|designation|role|title|as an? )\b"), ("pay", r"\b(?:salary|ctc|compensation|stipend|remuneration|wage|per annum|lpa)\b"),
                                   ("a start date", r"\b(?:joining|start(?:ing)?|commence\w*)\b"), ("a company address or contact", r"\b(?:address|road|street|floor|nagar|sector|phone|tel|www|@)")) if not re.search(rx, doc.text, re.I)]
        if len(lacking) >= 2:
            add(severity="medium", confidence=0.55, root="doc_incomplete", title="Basic offer details are missing", detail="Not found: " + ", ".join(lacking) + ".")
    add(kind="unknown", polarity="neutral", root="signature", title="Signature, stamp and logo were not verified",
        detail="Their appearance cannot show that they are genuine. Confirm the letter with the company through contact details you find yourself.")
    return out
