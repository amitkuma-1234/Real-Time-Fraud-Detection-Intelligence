"""Child process: bytes on stdin, JSON on stdout. Holds no secrets and makes no network calls."""
from __future__ import annotations

import io
import json
import re
import sys
import warnings

from app.engine.documents import MAX_OCR_PAGES, MAX_PAGES, MAX_TEXT


def ocr(images: list[bytes]) -> str:
    import numpy as np
    from PIL import Image
    from rapidocr_onnxruntime import RapidOCR
    Image.MAX_IMAGE_PIXELS = 40_000_000
    warnings.simplefilter("error", Image.DecompressionBombWarning)
    # One thread: on small servers many threads fight over a slice of one CPU and take twice as long.
    engine, out = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1), []
    for raw in images:
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        im.thumbnail((2400, 2400))
        res, _ = engine(np.asarray(im))
        out.append("\n".join(r[1] for r in res or []))
    return "\n\n".join(out)


def pdf(data: bytes) -> dict:
    from pypdf import PdfReader
    r = PdfReader(io.BytesIO(data))
    if r.is_encrypted and not r.decrypt(""):
        raise ValueError("encrypted")
    flags = [f for f, rx in (("javascript", rb"/JavaScript\b|/JS\s*[(<\d]"), ("launch", rb"/Launch\b"), ("embedded", rb"/EmbeddedFiles?\b"), ("autoaction", rb"/OpenAction\b|/AA\s*<<")) if re.search(rx, data)]
    # Compressed object streams hide names from a byte scan: check the catalogue too.
    root = r.trailer["/Root"]
    names = root.get("/Names")
    names = names.get_object() if names else {}
    for key, flag in (("/JavaScript", "javascript"), ("/EmbeddedFiles", "embedded")):
        if key in names and flag not in flags:
            flags.append(flag)
    act = root.get("/OpenAction")
    act = act.get_object() if act is not None else None
    if isinstance(act, dict) and act.get("/S") in ("/JavaScript", "/Launch"):
        flag = "javascript" if act["/S"] == "/JavaScript" else "launch"
        if flag not in flags:
            flags.append(flag)
    text, images = [], []
    for page in r.pages[:MAX_PAGES]:
        t = page.extract_text() or ""
        text.append(t)
        if len(t.strip()) < 20 and len(images) < MAX_OCR_PAGES:
            big = sorted(page.images, key=lambda i: -len(i.data))[:1]
            images += [i.data for i in big]
    joined = "\n".join(text)
    used = False
    if len(joined.strip()) < 80 and images:
        joined, used = joined + "\n" + ocr(images), True
    meta = {k.lstrip("/").lower(): str(v)[:200] for k, v in (r.metadata or {}).items() if k in ("/Producer", "/Creator", "/Author", "/Title", "/CreationDate", "/ModDate")}
    return {"text": joined[:MAX_TEXT], "pages": len(r.pages), "metadata": meta, "flags": flags, "ocr_used": used}


def docx(data: bytes) -> dict:
    import zipfile

    from docx import Document
    z = zipfile.ZipFile(io.BytesIO(data))
    flags = ["macro"] if any("vbaProject" in n for n in z.namelist()) else []
    if any(b'attachedTemplate' in z.read(n) and b'TargetMode="External"' in z.read(n) for n in z.namelist() if n.endswith("settings.xml.rels")):
        flags.append("external_template")
    d = Document(io.BytesIO(data))
    parts = [p.text for s in d.sections for p in s.header.paragraphs + s.footer.paragraphs]
    parts += [p.text for p in d.paragraphs] + [" | ".join(c.text for c in row.cells) for t in d.tables for row in t.rows]
    cp = d.core_properties
    meta = {k: str(v)[:200] for k, v in (("author", cp.author), ("creationdate", cp.created), ("moddate", cp.modified)) if v}
    return {"text": "\n".join(parts)[:MAX_TEXT], "metadata": meta, "flags": flags}


def main() -> None:
    ext, data = sys.argv[1], sys.stdin.buffer.read()
    if ext == "pdf":
        res = pdf(data)
    elif ext == "docx":
        res = docx(data)
    elif ext in ("png", "jpg"):
        res = {"text": ocr([data])[:MAX_TEXT], "ocr_used": True}
    else:
        res = {"text": data.decode("utf-8", "replace")[:MAX_TEXT]}
    sys.stdout.buffer.write(json.dumps(res).encode())


if __name__ == "__main__":
    main()
