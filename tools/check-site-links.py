#!/usr/bin/env python3
"""Fail on any local image, stylesheet, script or link that would 404 on GitHub Pages.

Builds the site the way CI does (github environment, repo-name subpath) into a temp dir, then resolves every
local src/href and every CSS url() against that subpath, as the browser does. A root-absolute path such as
"/images/x.svg" works on a root host and breaks under /<repo>/: this finds those before a push.
Usage: python3 tools/check-site-links.py [--keep]"""
import os, re, subprocess, sys, tempfile
from html.parser import HTMLParser
from urllib.parse import urlparse, unquote, urljoin

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "https://ftnt-dspille.github.io/fsr-agentic-workshop/"
PREFIX = urlparse(BASE).path  # /fsr-agentic-workshop/


class P(HTMLParser):
    def __init__(self):
        super().__init__(); self.refs = []
    def handle_starttag(self, tag, a):
        a = dict(a)
        for k in ("src", "href", "poster", "data-src"):
            if a.get(k) and (tag in ("img", "source", "video", "script", "link") or k == "poster"):
                self.refs.append((tag, a[k]))
        if a.get("srcset"):
            for part in a["srcset"].split(","):
                self.refs.append((tag, part.strip().split(" ")[0]))
        if a.get("style"):
            for u in re.findall(r"url\(['\"]?([^'\")]+)", a["style"]): self.refs.append((tag + "[style]", u))
        if tag == "a" and a.get("href"): self.refs.append(("a", a["href"]))


def resolve(out, page_url, ref):
    ref = ref.split("#")[0].split("?")[0]
    if not ref or re.match(r"^(https?:|mailto:|data:|javascript:|tel:|//)", ref): return None
    full = urljoin(page_url, ref)
    path = unquote(urlparse(full).path)
    if not path.startswith(PREFIX): return ("outside-base", path)
    rel = path[len(PREFIX):]
    cand = os.path.join(out, rel)
    if os.path.isdir(cand): cand = os.path.join(cand, "index.html")
    return ("ok" if os.path.exists(cand) else "missing", path)


def main():
    out = tempfile.mkdtemp(prefix="site-check-")
    env = dict(os.environ, HUGO_ASSET_PREFIX="/fsr-agentic-workshop")
    r = subprocess.run(["hugo", "--quiet", "--environment", "github", "--config", "config.toml,config.github.toml",
                        "--destination", out], cwd=ROOT, env=env, capture_output=True, text=True)
    if r.returncode: print(r.stdout + r.stderr); return 1
    bad = {}
    for dp, _, fs in os.walk(out):
        for f in fs:
            fp = os.path.join(dp, f)
            rel = os.path.relpath(fp, out).replace(os.sep, "/")
            url = BASE + rel
            refs = []
            if f.endswith(".html"):
                p = P(); p.feed(open(fp, encoding="utf-8", errors="replace").read()); refs = p.refs
            elif f.endswith(".css"):
                refs = [("css", u) for u in re.findall(r"url\(['\"]?([^'\")]+)", open(fp, encoding="utf-8", errors="replace").read())]
            for tag, ref in refs:
                res = resolve(out, url, ref)
                if res and res[0] != "ok":
                    bad.setdefault((res[0], res[1]), set()).add(rel)
    for (kind, path), pages in sorted(bad.items()):
        ex = sorted(pages)[:3]
        print(f"BROKEN ({kind}): {path}  <- {len(pages)} file(s), e.g. {', '.join(ex)}")
    print(f"check-site-links: {len(bad)} broken reference(s)")
    return 1 if bad else 0


sys.exit(main())
