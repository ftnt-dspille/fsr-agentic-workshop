#!/bin/sh
# Build a single PDF of the whole document from the print page (allpages.html).
#
# Usage:
#   sh scripts/make-pdf.sh [output.pdf]
#
# The output file is named after the site title (as computed by the template,
# see the meta name="pdf-file" tag in layouts/_default/allpages.html). The
# hugo site is built
# first if public/allpages.html does not exist yet. A local HTTP server is
# used so relative URLs (including ?width=... image parameters) resolve the
# same way as on the production web server.
#
# The render is driven over the Chrome DevTools protocol: after the page has
# loaded, every image is checked and images whose request failed or stalled
# are re-fetched a few times (with a cache-busting query string, which the
# server ignores). A request dropped mid-download would otherwise print as a
# broken-image icon, and the plain CLI never retries. If the DevTools
# connection cannot be established (or MAKE_PDF_CDP=0), the render falls back
# to the plain --print-to-pdf CLI.
#
# After the render, the table of contents entries are added to the PDF as
# bookmarks. This requires pypdf (pure Python, no native wheels), which is
# used from the system python3 if available, otherwise from a venv in
# $HOME/.cache/hugo-make-pdf/venv.
set -eu

cd "$(dirname "$0")/.."

[ -f public/allpages.html ] || hugo

PDF_NAME="$(python3 -c '
import re
try:
    html = open("public/allpages.html", encoding="utf-8").read()
    m = re.search(r"name=\"pdf-file\" content=\"([^\"]+)\"", html)
    print(m.group(1) if m else "allpages.pdf")
except OSError:
    print("allpages.pdf")
')"
OUT="${1:-public/$PDF_NAME}"

if [ -n "${CHROME_BIN:-}" ]; then
  CHROME="$CHROME_BIN"
elif [ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]; then
  CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
elif command -v chromium >/dev/null 2>&1; then
  CHROME="$(command -v chromium)"
elif command -v google-chrome >/dev/null 2>&1; then
  CHROME="$(command -v google-chrome)"
else
  echo "error: no Chrome/Chromium binary found (set CHROME_BIN to override)" >&2
  exit 1
fi

if python3 -c "import pypdf" >/dev/null 2>&1; then
  PY="python3"
else
  VENV="$HOME/.cache/hugo-make-pdf/venv"
  if [ ! -x "$VENV/bin/python" ]; then
    python3 -m venv "$VENV"
  fi
  "$VENV/bin/pip" install --quiet pypdf
  PY="$VENV/bin/python"
fi

# Local HTTP server on a free port. The socket is bound inside the serving
# process itself (port 0 = "pick one") and the port is only written out once
# the bind has succeeded, so no other process can grab the port in between.
PORTFILE="$(mktemp)"
SERVERLOG="$(mktemp)"
python3 - "$PORTFILE" 2>"$SERVERLOG" <<'PYEOF' &
import http.server
import os
import sys

directory = os.path.abspath("public")
port_file = sys.argv[1]

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=directory, **kwargs)

httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
with open(port_file, "w") as f:
    f.write(str(httpd.server_address[1]))
httpd.serve_forever()
PYEOF
SERVER_PID=$!
trap 'kill "$SERVER_PID" >/dev/null 2>&1 || true; rm -f "$PORTFILE" "$SERVERLOG"' EXIT INT TERM

i=0
until [ -s "$PORTFILE" ]; do
  i=$((i + 1))
  if [ "$i" -ge 30 ] || ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "error: local HTTP server did not start" >&2
    cat "$SERVERLOG" >&2
    exit 1
  fi
  sleep 0.5
done
PORT="$(cat "$PORTFILE")"

i=0
until python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$PORT/allpages.html', timeout=1).close()" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    echo "error: local HTTP server did not respond on port $PORT" >&2
    cat "$SERVERLOG" >&2
    exit 1
  fi
  sleep 0.5
done

# chrome prints harmless macOS display/sandbox noise to stderr; capture it
# and only show it if the render actually fails
ERRLOG="$(mktemp)"
render_cli() {
  "$CHROME" --headless=new \
    --no-sandbox \
    --disable-gpu \
    --disable-dev-shm-usage \
    --hide-scrollbars \
    --virtual-time-budget=20000 \
    --no-pdf-header-footer \
    --print-to-pdf="$1" \
    "http://127.0.0.1:$PORT/allpages.html"
}

# Render over the Chrome DevTools protocol so that images whose request
# failed or stalled can be re-fetched before the page is printed. Stdlib
# only: the DevTools websocket client below is a minimal RFC6455
# implementation (masked client frames, continuation frames, ping/pong).
render_cdp() {
  python3 - "$CHROME" "$PORT" "$1" <<'PYEOF'
import base64
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request

CHROME, PORT, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
URL = "http://127.0.0.1:%s/allpages.html" % PORT

CDP_UP_WAIT = float(os.environ.get("CDP_UP_WAIT", "60"))  # wait for the page target
RENDER_TIMEOUT = 600  # wait for the page load + every image to settle
POLL = 0.5  # image-state poll interval
MAX_RETRY_ROUNDS = 3  # per-image retry budget
STALE_PENDING = 30  # seconds an in-flight image may stall before re-fetch
LOG_INTERVAL = 15

# report the page load state and, per image, whether it is still loading
# (pending) or has finished without usable pixels (failed). Images without a
# src (layout spacers) and lazy images are ignored. Each image remembers its
# original src (__pdfBase) so retries can re-fetch the same resource with a
# cache-busting query string the server ignores.
STATE_EXPR = (
    "(() => { const imgs = Array.from(document.images); "
    "const o = {ready: document.readyState, total: imgs.length, pending: [], failed: []}; "
    "for (let i = 0; i < imgs.length; i++) { const im = imgs[i]; "
    "if (!im.hasAttribute('src') || im.loading === 'lazy') continue; "
    "if (!im.__pdfBase) { im.__pdfBase = im.getAttribute('src'); im.__pdfRound = 0; } "
    "if (!im.complete) o.pending.push(i); "
    "else if (im.naturalWidth === 0) o.failed.push({i: i, s: im.__pdfBase}); } "
    "return JSON.stringify(o); })()"
)


def retry_expr(indices):
    plan = json.dumps(json.dumps({"p": indices}))  # JS string literal of JSON
    return (
        "(() => { const plan = JSON.parse(%s); "
        "const imgs = Array.from(document.images); "
        "for (const i of plan.p) { const im = imgs[i]; "
        "if (im && im.__pdfBase) { im.__pdfRound += 1; "
        "im.src = im.__pdfBase + (im.__pdfBase.indexOf('?') >= 0 ? '&' : '?') "
        "+ '_r=' + im.__pdfRound; } } "
        "return true; })()" % plan
    )


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class WS:
    """Minimal RFC6455 client (text frames, masking, fragmentation, pings)."""

    def __init__(self, host, port, path):
        self.sock = socket.create_connection((host, port), timeout=300)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            "GET %s HTTP/1.1\r\n"
            "Host: %s:%d\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Key: %s\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n" % (path, host, port, key)
        )
        self.sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise IOError("websocket handshake failed")
            buf += chunk
        status, rest = buf.split(b"\r\n\r\n", 1)
        if b"101" not in status.split(b"\r\n", 1)[0]:
            raise IOError("websocket upgrade rejected: %r" % status[:100])
        self.buf = rest

    def _recv_exact(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(1 << 20)
            if not chunk:
                raise IOError("connection closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    @staticmethod
    def _mask(data, mask):
        return bytes(b ^ mask[i % 4] for i, b in enumerate(data))

    def send_text(self, text):
        data = text.encode("utf-8")
        n = len(data)
        if n < 126:
            head = b"\x81" + bytes([0x80 | n])
        elif n < 65536:
            head = b"\x81" + bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            head = b"\x81" + bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        self.sock.sendall(head + mask + self._mask(data, mask))

    def send_pong(self, payload):
        mask = os.urandom(4)
        head = b"\x82" + bytes([0x80 | len(payload)])
        self.sock.sendall(head + mask + self._mask(payload, mask))

    def recv_text(self):
        msg = b""
        while True:
            b0, b1 = self._recv_exact(2)
            opcode, n = b0 & 0x0F, b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._recv_exact(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._recv_exact(8))[0]
            masked = bool(b1 & 0x80)
            mask = self._recv_exact(4) if masked else b""
            payload = self._recv_exact(n)
            if masked:
                payload = self._mask(payload, mask)
            if opcode == 0x8:
                raise IOError("websocket closed by peer")
            if opcode == 0x9:
                self.send_pong(payload)
                continue
            if opcode in (0x1, 0x0):
                msg += payload
            if b0 & 0x80:
                return msg.decode("utf-8", "replace")


class CDP:
    def __init__(self, ws_url):
        m = re.match(r"ws://([^:/]+):(\d+)(.*)", ws_url)
        if not m:
            raise IOError("bad ws url: %r" % ws_url)
        self.ws = WS(m.group(1), int(m.group(2)), m.group(3))
        self.seq = 0

    def call(self, method, params=None, timeout=300):
        self.seq += 1
        msg_id = self.seq
        self.ws.send_text(json.dumps({"id": msg_id, "method": method,
                                      "params": params or {}}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            msg = json.loads(self.ws.recv_text())
            if msg.get("id") == msg_id:
                if "error" in msg:
                    raise IOError("CDP error for %s: %r" % (method, msg["error"]))
                return msg.get("result", {})
        raise TimeoutError("CDP call %s timed out" % method)


def wait_page_target(cdp_port, url_fragment):
    try:
        targets = json.load(urllib.request.urlopen(
            "http://127.0.0.1:%d/json" % cdp_port, timeout=3))
        for t in targets:
            if t.get("type") == "page" and url_fragment in t.get("url", ""):
                return t
    except Exception:
        pass
    return None


def report_failures(failed):
    seen = []
    for f in failed:
        if f["s"] not in seen:
            seen.append(f["s"])
    shown = ", ".join(seen[:10]) + (" ..." if len(seen) > 10 else "")
    sys.stderr.write(
        "warning: %d image(s) failed to load after %d retries and will "
        "print as broken-image icons: %s\n" % (len(seen), MAX_RETRY_ROUNDS, shown))


def wait_images(cdp):
    """Wait until the page has loaded and every image is settled.

    An in-flight image keeps complete=false until its body has arrived (or
    the request has failed terminally), so complete && naturalWidth===0 is
    a genuine failure that is worth re-fetching. Images that stall in-flight
    for too long are re-fetched as well.
    """
    t0 = time.time()
    last_log = 0.0
    pending_since = {}
    retries = {}
    while True:
        res = cdp.call("Runtime.evaluate",
                       {"expression": STATE_EXPR, "returnByValue": True})
        val = json.loads(res["result"]["value"])
        now = time.time()
        pending = val["pending"]
        failed = val["failed"]
        for i in pending:
            pending_since.setdefault(i, now)
        for i in [i for i in pending_since if i not in pending]:
            del pending_since[i]
        retry = [i for i, t in pending_since.items() if now - t >= STALE_PENDING]
        retry += [f["i"] for f in failed if retries.get(f["i"], 0) < MAX_RETRY_ROUNDS]
        if retry:
            retry = sorted(set(retry))
            for i in retry:
                retries[i] = retries.get(i, 0) + 1
                pending_since.pop(i, None)
            res = cdp.call("Runtime.evaluate",
                           {"expression": retry_expr(retry), "returnByValue": True})
            if "exceptionDetails" in res.get("result", {}):
                raise IOError("image retry failed in page: %r"
                              % res["result"]["exceptionDetails"].get("exception"))
            sys.stderr.write("retried %d failed/stalled image(s)\n" % len(retry))
            # the re-fetched images are in flight now; let them settle before
            # the termination checks below (pending/failed are stale here)
            time.sleep(POLL)
            continue
        if now - last_log >= LOG_INTERVAL:
            sys.stderr.write("rendering: %s, %d image(s) pending, %d failed\n"
                             % (val["ready"], len(pending), len(failed)))
            last_log = now
        if val["ready"] == "complete" and not pending and not failed:
            sys.stderr.write("all %d images loaded after %.1fs\n"
                             % (val["total"], now - t0))
            return
        if not pending and failed and all(
                retries.get(f["i"], 0) >= MAX_RETRY_ROUNDS for f in failed):
            report_failures(failed)
            return
        if now - t0 > RENDER_TIMEOUT:
            sys.stderr.write("warning: still %d pending / %d failed after %ds, "
                             "printing anyway\n"
                             % (len(pending), len(failed), RENDER_TIMEOUT))
            if failed:
                report_failures(failed)
            return
        time.sleep(POLL)


def main():
    cdp_port = free_port()
    profile = tempfile.mkdtemp(prefix="make-pdf-chrome-")
    chrome = subprocess.Popen(
        [CHROME, "--headless=new", "--no-sandbox", "--disable-gpu",
         "--disable-dev-shm-usage", "--hide-scrollbars", "--no-first-run",
         "--user-data-dir=" + profile,
         "--remote-debugging-port=%d" % cdp_port, URL],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        deadline = time.time() + CDP_UP_WAIT
        target = None
        while time.time() < deadline:
            target = wait_page_target(cdp_port, "allpages.html")
            if target:
                break
            time.sleep(0.2)
        if not target:
            raise RuntimeError("chrome DevTools endpoint never came up")
        cdp = CDP(target["webSocketDebuggerUrl"])
        cdp.call("Page.enable")
        cdp.call("Runtime.enable")
        wait_images(cdp)
        # Letter with the 0.4in margins the CLI applies by default
        res = cdp.call("Page.printToPDF", {
            "paperWidth": 8.5, "paperHeight": 11,
            "marginTop": 0.4, "marginBottom": 0.4,
            "marginLeft": 0.4, "marginRight": 0.4,
            "headerTemplate": "", "footerTemplate": "",
            "printBackground": True, "preferCSSPageSize": False,
            "landscape": False,
        }, timeout=600)
        with open(OUT, "wb") as f:
            f.write(base64.b64decode(res["data"]))
    finally:
        chrome.terminate()
        try:
            chrome.wait(timeout=10)
        except subprocess.TimeoutExpired:
            chrome.kill()
        shutil.rmtree(profile, ignore_errors=True)


try:
    main()
except Exception as e:
    sys.stderr.write("error: CDP render failed: %s\n" % e)
    sys.exit(1)
PYEOF
}

# render the PDF: DevTools first (with image retries), CLI as the fallback
CDP_OK=0
if [ "${MAKE_PDF_CDP:-1}" != "0" ]; then
  if render_cdp "$OUT"; then
    CDP_OK=1
  else
    echo "warning: DevTools render failed, falling back to --print-to-pdf" >&2
    rm -f "$OUT"
  fi
fi
if [ "$CDP_OK" != "1" ]; then
  if ! render_cli "$OUT" 2>"$ERRLOG"; then
    echo "error: chrome failed to render the PDF" >&2
    cat "$ERRLOG" >&2
    rm -f "$ERRLOG"
    exit 1
  fi
fi
rm -f "$ERRLOG"

# add the PDF bookmarks (sidebar outline) from the TOC entries
"$PY" - "public/allpages.html" "$OUT" <<'PYEOF'
import html as html_mod
import os
import re
import sys

from pypdf import PdfReader, PdfWriter

html_path, pdf_path = sys.argv[1], sys.argv[2]
reader = PdfReader(pdf_path)
writer = PdfWriter()
writer.append(reader)

# map anchor names to page numbers via the PDF's named destinations
# (pypdf keys them with a leading "/"; the HTML anchors have none)
pages = {}
for name, dest in reader.named_destinations.items():
    try:
        pages[name.lstrip("/")] = reader.get_destination_page_number(dest)
    except Exception:
        pass
text = open(html_path, encoding="utf-8").read()
pattern = re.compile(r'<div class="toc-(?:section|page-item)">\s*<a href="#([^"]+)">([^<]*)</a>')
toc = []
for match in pattern.finditer(text):
    anchor, title = match.group(1), html_mod.unescape(match.group(2))
    if anchor not in pages:
        continue
    toc.append((2 if "page-item" in match.group(0) else 1, title, pages[anchor]))
if not toc:
    sys.exit(0)
section = None
for level, title, page in toc:
    if level == 1:
        section = writer.add_outline_item(title, page)
    else:
        writer.add_outline_item(title, page, parent=section)
tmp = pdf_path + ".tmp"
writer.write(tmp)
os.replace(tmp, pdf_path)
print("added %d PDF bookmarks" % len(toc))
PYEOF

echo "wrote $OUT"
