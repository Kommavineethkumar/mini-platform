// SPIKE ONLY. Stands in for the third design: the client's own shell runs locally and everything else goes
// straight to the server. A local TLS front answers the shell's own files (`/assets/*`) from a host on this
// machine, so they never cross the link, and passes every other request through unchanged: one upstream
// HTTP/2 session per browser connection and one upstream socket per WebSocket, so the browser's own
// connection pattern (sandboxed app frames each get their own) is what the link sees. Nothing is shared,
// cached or compressed here beyond what the far side already does.
import http from "node:http";
import http2 from "node:http2";
import tls from "node:tls";

const noop = () => {};
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "host"]);
const clean = (h) => {
  const o = {};
  for (const [k, v] of Object.entries(h)) if (!k.startsWith(":") && !HOP.has(k) && v !== undefined) o[k] = v;
  return o;
};
const shellFile = (method, path) => (method === "GET" || method === "HEAD") && path.startsWith("/assets/");

/**
 * @param local   { host, port } plain-HTTP host on this machine that has the same shell build
 * @param remote  { host, port } TLS address of the server (through the simulated link)
 * @param isLocal (method, path) => boolean, which requests a local shell would not send to the server
 * @returns {{ port: number, stats(): object, close(): Promise<void> }}
 */
export async function startSplit({ local, remote, isLocal = shellFile, key, cert }) {
  const lh = local.host ?? "127.0.0.1", rh = remote.host ?? "127.0.0.1";
  const stats = { localRequests: 0, localBytes: 0, remoteRequests: 0, sessions: 0, sockets: 0 };
  const agent = new http.Agent({ keepAlive: true });
  const server = http2.createSecureServer({ key, cert, allowHTTP1: true });
  const socks = new Set(), ups = new Set();
  const track = (s) => { socks.add(s); s.on("close", () => socks.delete(s)); s.on("error", noop); };
  server.on("connection", track); server.on("secureConnection", track);
  server.on("tlsClientError", noop); server.on("sessionError", noop); server.on("clientError", (_e, s) => s.destroy());

  const fail = (res) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { "content-type": "text/plain" }); res.end("bad gateway");
  };
  const dial = (authority, alpn) =>
    tls.connect({ host: rh, port: remote.port, servername: authority.split(":")[0], ALPNProtocols: [alpn], rejectUnauthorized: false }); // SPIKE ONLY: self-signed

  // Browser connection -> its own upstream session, so connections are neither merged nor multiplied.
  const sessions = new WeakMap();
  const upstreamFor = (req, authority) => {
    const from = req.stream?.session ?? req.socket;
    let s = sessions.get(from);
    if (s && !s.closed && !s.destroyed) return s;
    s = http2.connect(`https://${authority}`, { createConnection: () => dial(authority, "h2") });
    s.on("error", noop); s.on("close", () => ups.delete(s));
    ups.add(s); stats.sessions++;
    sessions.set(from, s);
    from.once("close", () => s.destroy());
    return s;
  };

  server.on("request", (req, res) => {
    req.on("error", noop); res.on("error", noop);
    const authority = req.headers[":authority"] ?? req.headers.host;
    if (isLocal(req.method, req.url)) {
      stats.localRequests++;
      const up = http.request({ host: lh, port: local.port, method: req.method, path: req.url, headers: { ...clean(req.headers), host: authority }, agent });
      up.on("error", () => fail(res));
      res.on("close", () => { if (!res.writableFinished) up.destroy(); });
      up.on("response", (ur) => {
        ur.on("error", () => res.destroy());
        ur.on("data", (b) => { stats.localBytes += b.length; });
        res.writeHead(ur.statusCode, clean(ur.headers)); ur.pipe(res);
      });
      req.pipe(up);
      return;
    }
    stats.remoteRequests++;
    let up;
    try {
      up = upstreamFor(req, authority).request({ ":method": req.method, ":path": req.url, ":scheme": "https", ":authority": authority, ...clean(req.headers) });
    } catch { return fail(res); }
    up.on("error", () => fail(res));
    res.on("close", () => { if (!up.closed) up.close(http2.constants.NGHTTP2_CANCEL); });
    up.on("response", (h) => { res.writeHead(h[":status"], clean(h)); up.pipe(res); });
    req.pipe(up);
  });

  server.on("upgrade", (req, socket, head) => {
    const up = dial(req.headers.host, "http/1.1");
    stats.sockets++; ups.add(up);
    const kill = () => { socket.destroy(); up.destroy(); ups.delete(up); };
    socket.on("error", kill); up.on("error", kill); socket.on("close", kill); up.on("close", kill);
    up.on("secureConnect", () => {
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
    stats: () => ({ ...stats }),
    async close() {
      for (const s of socks) s.destroy();
      for (const u of ups) u.destroy();
      agent.destroy();
      await new Promise((ok) => server.close(ok));
    },
  };
}
