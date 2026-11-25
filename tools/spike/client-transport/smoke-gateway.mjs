// SPIKE ONLY. Checks that the Relay gateway comes up behind the stand-in connector and answers for its public name.
//   node tools/spike/client-transport/smoke-gateway.mjs <mini binary> <packages dir>
import http from "node:http";
import { PUBLIC_HOST, startHost } from "./host.mjs";

const host = await startHost({ binary: process.argv[2], packagesDir: process.argv[3], apps: ["dev.mini.terminal", "dev.mini.notes"] });
try {
  const gw = await host.startRelay();
  const pair = await host.pair();
  console.log("gateway port", gw, "| pair fields", Object.keys(pair).join(","), "| url", String(pair.url).replace(/[A-Za-z0-9_-]{12,}/g, "<redacted>"));
  const get = (path, headers) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port: gw, path, headers }, (res) => {
    let b = ""; res.on("data", (d) => { b += d; });
    res.on("end", () => ok({ status: res.statusCode, len: b.length, enc: res.headers["content-encoding"] ?? "none", cache: res.headers["cache-control"] ?? "none", pairing: b.includes("Connect to Mini") }));
  }).on("error", no));
  console.log("GET / with public Host ->", JSON.stringify(await get("/", { host: PUBLIC_HOST, "accept-encoding": "br, gzip" })));
  console.log("GET / with loopback Host ->", (await get("/", {})).status);
} catch (e) {
  console.log("FAIL", e.message, "\n", host.log().slice(-1500));
  process.exitCode = 1;
} finally { await host.stop(); }
