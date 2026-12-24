#!/usr/bin/env node
// Serves public/ on http://127.0.0.1:5058 with the headers from firebase.json (including the CSP), so a local
// preview fails the same way production would. No dependencies. `node tools/site-web/scripts/serve.mjs [port]`.
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { homepage } from "./versions.mjs";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(site, "public");
const port = Number(process.argv[2] || 5058);
const global = JSON.parse(readFileSync(join(site, "firebase.json"), "utf8")).hosting.headers.find((h) => h.source === "**").headers;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".json": "application/json" };

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(root, path));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try { if (statSync(file).isDirectory()) file = join(file, "index.html"); } catch { /* falls through to 404 */ }
  let body;
  try { body = file === join(root, "index.html") ? homepage() : readFileSync(file); } catch { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); return; }
  for (const { key, value } of global) if (key !== "Strict-Transport-Security") res.setHeader(key, value);
  res.setHeader("content-type", TYPES[extname(file)] || "application/octet-stream");
  res.setHeader("cache-control", "no-cache");
  res.end(body);
}).listen(port, "127.0.0.1", () => console.log(`Mini homepage on http://127.0.0.1:${port}/`));
