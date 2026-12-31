#!/usr/bin/env python3
"""Mirror ONLY the public Rambam Yomi static application, then verify and stage it."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

ORIGIN = "https://rambam-yomi-study.haessentz.chatgpt.site"
PAGES = "https://williash7.github.io/rambam-yomi/"
BASE_FILES = (
    "index.html", "app.js", "install.js", "rambam-sync.js", "slide-viewer.js", "sw.js",
    "style.css", "reader.css", "wide.css", "install.css", "slide-viewer.css",
    "manifest.webmanifest", "icons/rambam-192.png", "icons/rambam-512.png",
    "icons/rambam-maskable-512.png", "data/text.json", "data/calendar.json",
    "data/slides.json", "data/intros.json",
)
SLIDE_PATTERN = re.compile(r"slides/[a-z0-9-]+/[a-z0-9-]+\.webp\Z")
SECRET_PATTERN = re.compile(rb"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-proj-[A-Za-z0-9_-]{30,}")
MAX_SINGLE = 12 * 1024**2
MAX_TOTAL = 850 * 1024**2
SITE = Path("site")
CACHE = Path(".mirror-cache.json")
MARKER = "source-manifest.json"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        raise RuntimeError("Unexpected redirect from allowed public origin")

OPENER = urllib.request.build_opener(NoRedirect)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def path_ok(path):
    return path in BASE_FILES or bool(SLIDE_PATTERN.fullmatch(path))

def image_refs(value):
    if isinstance(value, dict):
        for key, item in value.items():
            if key == "image":
                if not isinstance(item, str) or not SLIDE_PATTERN.fullmatch(item):
                    raise ValueError("Invalid or non-whitelisted slide path")
                yield item
            else:
                yield from image_refs(item)
    elif isinstance(value, list):
        for item in value:
            yield from image_refs(item)

def fetch(path, etag=None):
    if not path_ok(path):
        raise ValueError("Not a public allowlisted path: " + path)
    url = ORIGIN + "/" + ("" if path == "index.html" else path)
    headers = {"User-Agent": "RambamYomi-Public-Mirror/1.0", "Accept-Encoding": "identity"}
    if etag:
        headers["If-None-Match"] = etag
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers=headers)
            with OPENER.open(req, timeout=35) as response:
                if response.geturl() != url:
                    raise RuntimeError("Response URL changed")
                content = response.read(MAX_SINGLE + 1)
                if len(content) > MAX_SINGLE or not content:
                    raise ValueError("Invalid asset size: " + path)
                return content, response.headers.get("ETag", "")
        except urllib.error.HTTPError as err:
            if err.code == 304 and etag:
                return None, etag
            if err.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (TimeoutError, urllib.error.URLError):
            if attempt == 2:
                raise
        time.sleep(1 + attempt * 2)
    raise RuntimeError("Unreachable fetch state")

def validate_file(path, content):
    if path.endswith(".webp"):
        if len(content) < 16 or content[:4] != b"RIFF" or content[8:12] != b"WEBP" or int.from_bytes(content[4:8], "little") + 8 != len(content):
            raise ValueError("Malformed WebP: " + path)
    elif path.endswith(".png"):
        if content[:8] != b"\x89PNG\r\n\x1a\n":
            raise ValueError("Malformed PNG: " + path)
    else:
        content.decode("utf-8")
        if SECRET_PATTERN.search(content):
            raise ValueError("Unexpected private credential-like content")
        if path.endswith(".json") or path.endswith(".webmanifest"):
            json.loads(content)
        if path == "index.html":
            if b"<title>" not in content or b"app.js" not in content or b"manifest.webmanifest" not in content:
                raise ValueError("Not the expected Rambam home page")
        elif path.endswith(".js") or path.endswith(".css"):
            if content.lstrip().startswith(b"<!") or content.lstrip().startswith(b"<html"):
                raise ValueError("Unexpected HTML instead of code: " + path)

def transform(path, content):
    if path == "manifest.webmanifest":
        manifest = json.loads(content)
        # Separate project PWA ID rather than claiming the origin root.
        manifest["id"] = "./"
        manifest["start_url"] = "./"
        manifest["scope"] = "./"
        return (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    if path == "sw.js":
        return content.replace(b'href="/"', b'href="./"')
    if path == "index.html":
        template = Path("tools/public-index.html").read_bytes()
        # The hosted root injects per-request platform metadata. Never copy it.
        # Compare the actual app body (not the host wrapper) to the audited HTML.
        start = b'<a class="skip"'
        end = b'</footer>'
        if start not in content or end not in content or start not in template or end not in template:
            raise ValueError("Public app structure changed; review static HTML template")
        public_body = content[content.index(start):content.index(end) + len(end)]
        known_body = template[template.index(start):template.index(end) + len(end)]
        if public_body != known_body:
            raise ValueError("App body changed; review and refresh audited HTML template")
        for script in (b"install.js", b"rambam-sync.js", b"slide-viewer.js", b"app.js", b"manifest.webmanifest"):
            if script not in content or script not in template:
                raise ValueError("Expected public app file missing from HTML")
        return template.replace(b' crossorigin="use-credentials"', b"")
    return content

def load_cache():
    try:
        value = json.loads(CACHE.read_text())
        return value if isinstance(value, dict) else {}
    except (FileNotFoundError, ValueError):
        return {}

def current_pages_marker():
    try:
        with OPENER.open(PAGES + MARKER, timeout=15) as response:
            if response.geturl() != PAGES + MARKER:
                return None
            return response.read(MAX_SINGLE + 1)
    except Exception:
        return None

def main():
    prior = load_cache()
    fresh_meta = {}
    base = {}
    for path in BASE_FILES:
        content, etag = fetch(path)  # all small source files always re-validated
        validate_file(path, content)
        base[path] = content
        fresh_meta[path] = {"etag": etag, "sha256": digest(content)}
    text = json.loads(base["data/text.json"])
    cal = json.loads(base["data/calendar.json"])
    slides = json.loads(base["data/slides.json"])
    intros = json.loads(base["data/intros.json"])
    if not all(isinstance(x, dict) and x for x in (text, cal, slides, intros)) or not {"days", "chapters"} <= set(text) or not {"groups", "books"} <= set(intros):
        raise ValueError("Missing required study data")
    paths = set(image_refs(slides)) | set(image_refs(intros))
    if not paths or len(paths) < 900:
        raise ValueError("Incomplete public slide manifest")
    try:
        previous = json.loads((SITE / MARKER).read_text())
        if len(paths) < previous.get("slide_count", 0):
            raise ValueError("Refusing a partial update with fewer original slides")
    except FileNotFoundError:
        pass
    with tempfile.TemporaryDirectory(prefix="rambam-public-", dir=".") as tmp:
        stage = Path(tmp) / "site"
        stage.mkdir()
        hashes = {}
        size = 0
        for path, content in base.items():
            out = transform(path, content)
            target = stage / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(out)
            hashes[path] = digest(out)
            size += len(out)

        def mirror_asset(path):
            old = prior.get(path, {})
            old_file = SITE / path
            etag = old.get("etag") if isinstance(old, dict) else None
            if old_file.is_file() and etag:
                before = old_file.read_bytes()
                if digest(before) != old.get("sha256"):
                    etag = None
            else:
                etag = None
            content, tag = fetch(path, etag)
            if content is None:
                if not etag:
                    raise ValueError("Unexpected unmodified response")
                content = old_file.read_bytes()
            validate_file(path, content)
            out = stage / path
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(content)
            return path, len(content), digest(content), tag

        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            for path, length, sha, tag in pool.map(mirror_asset, sorted(paths)):
                size += length
                if size > MAX_TOTAL:
                    raise ValueError("Public mirror nearing GitHub Pages size limit")
                hashes[path] = sha
                fresh_meta[path] = {"etag": tag, "sha256": sha}
        # Ensure we didn't mix manifests from two different source publications.
        for path, expected in base.items():
            content, _ = fetch(path)
            if transform(path, content) != transform(path, expected):
                raise RuntimeError("Public website changed during download: " + path + "; retry the mirror")
        # Verify every referenced file exists and hashes match before stage becomes publishable.
        for path, sha in hashes.items():
            if digest((stage / path).read_bytes()) != sha:
                raise ValueError("Hash mismatch: " + path)
        marker = (json.dumps({
            "source": ORIGIN + "/", "slide_count": len(paths),
            "latest_lesson": max(text["days"]), "files": hashes
        }, indent=2, sort_keys=True) + "\n").encode()
        (stage / MARKER).write_bytes(marker)
        (stage / ".nojekyll").touch()
        cache_temp = Path(tmp) / "cache.json"
        cache_temp.write_text(json.dumps(fresh_meta, sort_keys=True, separators=(",", ":")) + "\n")
        # Swap only fully checked public directory, prior tree intact until here.
        backup = Path(tmp) / "prior"
        if SITE.exists():
            SITE.rename(backup)
        try:
            stage.rename(SITE)
            cache_temp.replace(CACHE)
        except Exception:
            if not SITE.exists() and backup.exists():
                backup.rename(SITE)
            raise
        print(f"Verified {len(paths)} illustration assets, {len(hashes)} public files, {size:,} bytes; latest lesson {max(text['days'])}")
        if os.environ.get("GITHUB_OUTPUT"):
            needs_deploy = current_pages_marker() != marker
            with open(os.environ["GITHUB_OUTPUT"], "a") as out:
                out.write("deploy=" + ("true" if needs_deploy else "false") + "\n")

if __name__ == "__main__":
    main()
