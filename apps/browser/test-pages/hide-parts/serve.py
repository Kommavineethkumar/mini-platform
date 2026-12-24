"""Serves this folder on this computer only, with new letters for %HASH% at every load."""
import http.server, os, random, string, sys, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__))
class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        name = urllib.parse.urlparse(self.path).path.strip("/") or "news"
        file = os.path.join(HERE, name + ".html")
        if not name.isalnum() or not os.path.isfile(file):
            self.send_error(404); return
        body = open(file, encoding="utf-8").read()
        while "%HASH%" in body:
            body = body.replace("%HASH%", "".join(random.choices(string.ascii_letters + string.digits, k=5)) + str(random.randint(10, 99)), 1)
        self.send_response(200); self.send_header("content-type", "text/html; charset=utf-8"); self.send_header("cache-control", "no-store"); self.end_headers()
        self.wfile.write(body.encode())
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 8098), Page).serve_forever()
