"""Build the navbar list for /other/ at deploy time.

Scans other/*.html and other/*/index.html, reads each page's title (or
<meta name="nav-title">), writes other/nav.json, and adds the navbar script
tag to each listed page that lacks it. Pages are skipped when they are in
SKIP, redirect elsewhere, or carry <meta name="nav" content="hide">.
Also lists the pages under doc/ (doc/**/index.html, skipping hubs marked
<meta name="nav" content="hub">) in doc/index.json for the /doc/ directory pages, and adds the
navbar to doc pages (it then lists doc tools) unless they carry <meta name="navbar" content="off">.
Runs in the Pages workflow on the checked-out copy; nothing is committed.
"""
import html
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
OTHER = ROOT / "other"
SKIP = {"index.html", "ac.html", "trips.html"}  # hub page; LCLink bot mini-app pages


def nav_src():
    """/other/nav.js with a content hash, so browsers pick up a new navbar at once."""
    try:
        import hashlib
        v = hashlib.sha1((OTHER / "nav.js").read_bytes()).hexdigest()[:8]
        return "/other/nav.js?v=" + v
    except OSError:
        return "/other/nav.js"


def add_tag(text, src):
    if re.search(r"<script[^>]+src=[\"']/other/nav\.js", text, re.I):  # a real tag, not a mention in a comment
        return re.sub(r"/other/nav\.js(\?v=\w+)?", src, text)
    tag = f'<script src="{src}" defer></script>'
    if re.search(r"</body>", text, re.I):
        return re.sub(r"</body>", tag + "\n</body>", text, count=1, flags=re.I)
    return text + "\n" + tag + "\n"


def meta(text, name):
    for tag in re.findall(r"<meta\b[^>]*>", text, re.I):
        if re.search(r'name\s*=\s*["\']' + name + r'["\']', tag, re.I):
            m = re.search(r'content\s*=\s*"([^"]*)"|content\s*=\s*\'([^\']*)\'', tag, re.I)
            if m:
                return html.unescape(m.group(1) or m.group(2) or "").strip()
    return None


def short(title):
    for sep in ("：", ": ", " - ", " | ", " · ", " — "):
        if sep in title:
            head = title.split(sep)[0].strip()
            if head:
                return head
    return title


def page_title(text, fallback):
    title = meta(text, "nav-title")
    if not title:
        m = re.search(r"<title[^>]*>(.*?)</title>", text, re.I | re.S)
        title = short(html.unescape(m.group(1)).strip()) if m else ""
    return title or fallback


def add_stats():
    """/other/stats.js (anonymous usage counts) on every page here: other/, doc/ and tools/. Not on the LCLink bot pages or redirects."""
    try:
        import hashlib
        v = hashlib.sha1((OTHER / "stats.js").read_bytes()).hexdigest()[:8]
    except OSError:
        return
    n = 0
    files = [p for d in ("other", "doc", "tools") for p in (ROOT / d).rglob("*.html")]
    for path in sorted(files):
        if path.parent == OTHER and path.name in ("ac.html", "trips.html"):
            continue
        try:
            text = path.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if "/other/stats.js" in text or not re.search(r"<title", text, re.I):
            continue
        if re.search(r'http-equiv\s*=\s*["\']refresh|location\.replace\(', text, re.I):
            continue
        tag = f'<script src="/other/stats.js?v={v}" defer></script>\n'
        ends = [m.start() for m in re.finditer(r"</body>", text, re.I)]
        text = text[: ends[-1]] + tag + text[ends[-1]:] if ends else text + "\n" + tag
        path.write_bytes(text.encode("utf-8"))
        n += 1
    print(f"stats: {n} pages")


def build_doc():
    """doc/index.json: every tool page under doc/, for the /doc/ and /doc/pdf/ directory pages."""
    doc = ROOT / "doc"
    if not doc.is_dir():
        return
    pages = []
    for path in sorted(doc.rglob("index.html")):
        rel = path.relative_to(doc).as_posix()
        if any(part.startswith(("_", ".")) for part in path.relative_to(doc).parts):
            continue
        try:
            text = path.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if (meta(text, "nav") or "").lower() in ("hide", "hub"):
            continue
        if re.search(r'http-equiv\s*=\s*["\']refresh|location\.replace\(', text, re.I):
            continue
        url = "/doc/" + rel[: -len("index.html")]
        pages.append({"title": page_title(text, path.parent.name), "url": url, "desc": meta(text, "description") or ""})
    # the navbar goes on every doc page (directory pages too) unless it opts out with <meta name="navbar" content="off">
    src = nav_src()
    for path in sorted(doc.rglob("index.html")):
        if any(part.startswith(("_", ".")) for part in path.relative_to(doc).parts):
            continue
        try:
            text = path.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if (meta(text, "navbar") or "").lower() == "off" or (meta(text, "nav") or "").lower() == "hide":
            continue
        if re.search(r'http-equiv\s*=\s*["\']refresh|location\.replace\(', text, re.I):
            continue
        new = add_tag(text, src)
        if new != text:
            path.write_bytes(new.encode("utf-8"))
    (doc / "index.json").write_text(json.dumps(pages, ensure_ascii=False, indent=1), "utf-8")
    print(f"doc: {len(pages)} pages", *(p["url"] for p in pages), sep="\n  ")


def main():
    build_doc()
    if not OTHER.is_dir():
        return
    try:
        build_other()
    finally:
        add_stats()


def build_other():
    pages = []
    src = nav_src()
    files = sorted(OTHER.glob("*.html")) + sorted(OTHER.glob("*/index.html"))
    for path in files:
        rel = path.relative_to(OTHER).as_posix()
        if rel in SKIP or path.parent.name.startswith(("_", ".")):
            continue
        try:
            text = path.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if (meta(text, "nav") or "").lower() == "hide":
            continue
        if re.search(r'http-equiv\s*=\s*["\']refresh|location\.replace\(', text, re.I):
            continue
        title = meta(text, "nav-title")
        if not title:
            m = re.search(r"<title[^>]*>(.*?)</title>", text, re.I | re.S)
            title = short(html.unescape(m.group(1)).strip()) if m else ""
        title = title or path.stem
        url = "/other/" + (rel[: -len("index.html")] if rel.endswith("/index.html") else rel)
        pages.append({"title": title, "url": url})
        new = add_tag(text, src)
        if new != text:
            path.write_bytes(new.encode("utf-8"))
    hub = OTHER / "index.html"
    if hub.exists():
        text = hub.read_bytes().decode("utf-8")
        hub.write_bytes(add_tag(text, src).encode("utf-8"))
    (OTHER / "nav.json").write_text(json.dumps(pages, ensure_ascii=False, indent=1), "utf-8")
    print(f"nav: {len(pages)} pages", *(p["url"] for p in pages), sep="\n  ")


if __name__ == "__main__":
    main()
