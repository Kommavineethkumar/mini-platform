// SPIKE ONLY. A stand-in for a CDN edge (Cloudflare) in front of the server: terminates TLS (h2 + http/1.1, no
// extended CONNECT so browsers open WebSockets as separate http/1.1 connections), reverse-proxies to a plain-HTTP
// origin over a keep-alive agent, brotli-compresses compressible responses, and tunnels WebSocket upgrades.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib from "node:zlib";

/** Self-signed { key, cert } PEM for `hostname` (SAN), made with the openssl CLI in a temp dir that is removed. */
export function selfSigned(hostname) {
  const dir = mkdtempSync(join(tmpdir(), "mini-spike-cert-"));
  try {
    const san = /^[\d.]+$|:/.test(hostname) ? `IP:${hostname}` : `DNS:${hostname}`;
    writeFileSync(join(dir, "c.cnf"), `[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=v3\n[dn]\nCN=${hostname}\n[v3]\nsubjectAltName=${san}\n`);
    execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", join(dir, "c.cnf"), "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem")], { stdio: "ignore" });
    return { key: readFileSync(join(dir, "k.pem"), "utf8"), cert: readFileSync(join(dir, "c.pem"), "utf8") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "proxy-authenticate", "proxy-authorization"]);
const COMPRESSIBLE = /^(text\/(?!event-stream)|application\/(javascript|x-javascript|json|xml|wasm|manifest\+json|[\w.+-]*\+(json|xml))|image\/svg\+xml)/i;
const noop = () => {};

/** Drops hop-by-hop headers (plus anything named by `connection`) and h2 pseudo headers. */
function clean(headers) {
  const named = String(headers.connection ?? "").toLowerCase().split(",").map((s) => s.trim());
  const out = {};
  for (const [k, v] of Object.entries(headers)) { if (k.startsWith(":") || HOP.has(k) || named.includes(k) || v === undefined) continue; out[k] = v; }
  return out;
}

export async function startEdge({ target: { host = "127.0.0.1", port }, key, cert }) {
  const agent = new http.Agent({ keepAlive: true });
  const server = http2.createSecureServer({ key, cert, allowHTTP1: true });
  const socks = new Set();
  const track = (s) => { socks.add(s); s.on("close", () => socks.delete(s)); s.on("error", noop); };
  server.on("connection", track); server.on("secureConnection", track);
  server.on("tlsClientError", noop); server.on("sessionError", noop); server.on("clientError", (_e, s) => s.destroy());

  server.on("request", (req, res) => {
    req.on("error", noop); res.on("error", noop);
    const headers = clean(req.headers);
    headers.host = req.headers[":authority"] ?? req.headers.host;
    const up = http.request({ host, port, method: req.method, path: req.url, headers, agent });
    up.on("error", () => {
      if (!res.headersSent) { res.writeHead(502, { "content-type": "text/plain" }); res.end("bad gateway"); } else res.destroy();
    });
    res.on("close", () => { if (!res.writableFinished) up.destroy(); });
    up.on("response", (ur) => {
      ur.on("error", () => res.destroy());
      const h = clean(ur.headers), type = String(ur.headers["content-type"] ?? "").split(";")[0].trim();
      const squeeze = !ur.headers["content-encoding"] && /\bbr\b/.test(String(req.headers["accept-encoding"] ?? "")) && COMPRESSIBLE.test(type)
        && req.method !== "HEAD" && ur.statusCode !== 204 && ur.statusCode !== 304;
      if (squeeze) {
        delete h["content-length"]; h["content-encoding"] = "br";
        h.vary = h.vary ? `${h.vary}, accept-encoding` : "accept-encoding";
      }
      res.writeHead(ur.statusCode, h);
      if (!squeeze) { ur.pipe(res); return; }
      const br = zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
      br.on("error", () => res.destroy());
      res.on("close", () => { br.destroy(); ur.destroy(); });
      ur.pipe(br).pipe(res);
    });
    req.pipe(up);
  });

  server.on("upgrade", (req, socket, head) => {
    const up = connect({ host, port });
    const kill = () => { socket.destroy(); up.destroy(); };
    socket.on("error", kill); up.on("error", kill); socket.on("close", kill); up.on("close", kill);
    up.on("connect", () => {
      up.setNoDelay(true);
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      up.write(`${raw}\r\n`); if (head?.length) up.write(head);
      socket.pipe(up); up.pipe(socket);
    });
  });

  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });
  return {
    port: server.address().port,
    async close() {
      for (const s of socks) s.destroy();
      agent.destroy();
      await new Promise((ok) => server.close(ok));
    },
  };
}
