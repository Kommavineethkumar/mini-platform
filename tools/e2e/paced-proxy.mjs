// A small HTTPS proxy between the host and the internet, for a check that has to look at a download while it is running.
//
// A fast line fetches 200 MB in two seconds, and then there is nothing left to cancel or to come back to. Through this proxy the
// real bytes still come from the real server (TLS goes through untouched), but at a pace the script sets, and not before it says so.
// Where this computer reaches the internet through a proxy of its own, that one is still used, and what it refuses stays refused.
import http from "node:http";
import { connect } from "node:net";

const NAMES = ["ALL_PROXY", "all_proxy", "HTTPS_PROXY", "https_proxy"];
const CONNECT_MS = 10000; // sooner than the host's own 30 s, so a server that never answers comes back as a refused tunnel

/** `mode`: "hold" keeps new tunnels waiting for an answer, "refuse" turns them away, "open" lets them through. */
export async function startPacedProxy({ bytesPerSecond, mode = "open" }) {
  const own = NAMES.map((n) => process.env[n]).find(Boolean);
  const upstream = own ? new URL(own.includes("://") ? own : `http://${own}`) : null;
  if (upstream && upstream.protocol !== "http:") throw new Error(`paced-proxy: this computer's proxy is ${upstream.protocol}//, and only an http:// one can be passed on to`);
  let pace = bytesPerSecond, turnedAway = "";
  const waiting = new Set(), socks = new Set();
  const track = (s) => { socks.add(s); s.on("close", () => socks.delete(s)); s.on("error", () => s.destroy()); };

  /** A tunnel to `target` ("host:port"): resolves with the socket, or with the status line's end when it was turned away. */
  const dial = (target) => new Promise((ok) => {
    if (upstream) {
      const auth = upstream.username ? { "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`).toString("base64")}` } : {};
      const req = http.request({ host: upstream.hostname, port: upstream.port || 80, method: "CONNECT", path: target, headers: { host: target, ...auth }, timeout: CONNECT_MS });
      req.on("connect", (res, socket, head) => { if (res.statusCode === 200) { if (head.length) socket.unshift(head); ok({ socket }); } else { socket.destroy(); ok({ refused: `${res.statusCode} ${res.statusMessage}` }); } });
      req.on("timeout", () => { req.destroy(); ok({ refused: "504 Gateway Timeout" }); });
      req.on("error", () => ok({ refused: "502 Bad Gateway" }));
      req.end();
      return;
    }
    const at = target.lastIndexOf(":");
    const socket = connect({ host: target.slice(0, at).replace(/^\[|\]$/g, ""), port: Number(target.slice(at + 1)) });
    socket.setTimeout(CONNECT_MS, () => { socket.destroy(); ok({ refused: "504 Gateway Timeout" }); });
    socket.once("connect", () => { socket.setTimeout(0); ok({ socket }); });
    socket.once("error", () => ok({ refused: "502 Bad Gateway" }));
  });

  const server = http.createServer((_req, res) => { res.writeHead(501); res.end(); });
  server.on("connection", track);
  server.on("connect", async (req, client, head) => {
    if (mode === "hold") await new Promise((go) => waiting.add(go));
    if (client.destroyed) return;
    const { socket, refused } = mode === "refuse" ? { refused: "502 Bad Gateway" } : await dial(req.url);
    if (refused && mode !== "refuse") turnedAway = refused;
    if (refused) { client.end(`HTTP/1.1 ${refused}\r\n\r\n`); return; }
    track(socket);
    client.on("close", () => socket.destroy()); socket.on("close", () => client.end());
    client.write("HTTP/1.1 200 OK\r\n\r\n");
    if (head.length) socket.write(head);
    client.pipe(socket);
    socket.on("data", (chunk) => {
      client.write(chunk);
      if (pace === Infinity) return;
      socket.pause();
      setTimeout(() => socket.resume(), (chunk.length / pace) * 1000);
    });
  });
  await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });

  // The host reads these when it starts.
  for (const n of NAMES) delete process.env[n];
  process.env.HTTPS_PROXY = process.env.https_proxy = `http://127.0.0.1:${server.address().port}`;
  return {
    /** The answer to the last tunnel that this computer itself could not open; empty while every one opened. */
    turnedAway: () => turnedAway,
    /** Changes what happens to tunnels; any that were held go on under the new mode. */
    set(next, bytes = pace) { mode = next; pace = bytes; if (next !== "hold") { for (const go of waiting) go(); waiting.clear(); } },
    async close() { for (const s of socks) s.destroy(); await new Promise((ok) => server.close(ok)); },
  };
}
