#!/usr/bin/env node
// What a run does when its AI service fails, against a real Mini host and the packed Agent (test-only; not part of the package).
//   pnpm --filter ./apps/agent build && MINI_HOST_BIN=target/debug/mini node apps/agent/test/e2e/model-down.e2e.mjs
// Two stand-in services: "main" answers with the refusals that Claude's API documents, "spare" always answers. Each way is
// asked for without and with a backup model. See docs/design/agent-model-down.md.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.."), work = mkdtempSync(join(tmpdir(), "mdown-")), port = Number(process.env.MINI_PORT ?? 7461), host = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let mode = "ok", failed = 0; const seen = [];
const FAIL = {
  busy: [529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, {}],
  hour: [429, { type: "error", error: { type: "rate_limit_error", message: "This request would exceed your limit." } }, { "retry-after": "3600" }],
  cap: [429, { type: "error", error: { type: "rate_limit_error", message: "Spend limit reached", details: { error_code: "enforced_spend_limit_reached" } } }, {}],
  gone: [404, { type: "error", error: { type: "not_found_error", message: "model: main-1" } }, {}],
  key: [401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, {}],
};
const service = (name) => new Promise((ok) => {
  const s = createServer(async (req, res) => {
    let b = ""; for await (const c of req) b += c;
    if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [] })); }
    seen.push(name);
    if (name === "main" && mode !== "ok") { const [st, body, h] = FAIL[mode]; res.writeHead(st, { "content-type": "application/json", ...h }); return res.end(JSON.stringify(body)); }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (d) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: name, choices: [d] })}\n\n`);
    send({ index: 0, delta: { role: "assistant", content: `Hello from ${name}.` } }); send({ index: 0, delta: {}, finish_reason: "stop" }); res.end("data: [DONE]\n\n");
  });
  s.listen(0, "127.0.0.1", () => ok(s));
});
const main = await service("main"), spare = await service("spare");
const pkgs = join(work, "pkgs");
execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "agent", "--out", pkgs, "--quiet"], { stdio: "inherit" });
const proc = spawn(resolve(process.env.MINI_HOST_BIN ?? join(root, "target/debug/mini")), ["serve", "--dev", "--profile", join(work, "p"), "--port", String(port)], { env: { ...process.env, MINI_HOME: join(work, "p"), MINI_KEYSTORE: "keyfile" }, stdio: "ignore" });
let tok; const api = async (m, p, b) => { const r = await fetch(host + "/api/v1" + p, { method: m, headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: b && JSON.stringify(b) }); const t = await r.text(); let v; try { v = JSON.parse(t); } catch { v = t; } return { status: r.status, body: v }; };
try {
  for (let i = 0; i < 100; i++) { try { await fetch(host + "/api/v1/status"); break; } catch { await sleep(200); } }
  tok = (await (await fetch(host + "/api/v1/dev/shell-token")).json()).token;
  let r = await api("POST", "/apps/install", { source: { kind: "file", path: join(pkgs, "dev.mini.agent.minipkg") }, scope: { kind: "user" } });
  if (r.body?.status === "review") { const v = r.body.review; r = await api("POST", "/apps/install/confirm", { reviewId: v.id ?? v.reviewId, grants: (v.capabilities ?? v.grants ?? v.manifest?.capabilities ?? []).map((c) => typeof c === "string" ? c : c.id ?? c.capability) }); }
  console.log("install", r.status, (await api("GET", "/apps/dev.mini.agent")).body?.version);
  for (const [id, s, d] of [["main", main, true], ["spare", spare, false]]) await api("POST", "/models/providers", { id, kind: "openai_compatible", baseUrl: `http://127.0.0.1:${s.address().port}/v1`, models: [`${id}-1`], default: d });
  const ask = async (m, backup) => {
    const goesOn = m === "ok" || (backup && m !== "key"), by = m === "ok" ? "main" : "spare";
    mode = m; seen.length = 0; const t = Date.now();
    const x = await api("POST", "/actions/invoke", { action: "agent.ask.v1", input: { prompt: `Say hello (${m} ${backup ? "with" : "without"} a backup)`, model: "main::main-1" } });
    const o = x.body?.output ?? {};
    const good = goesOn ? o.status === "done" && o.text === `Hello from ${by}.` : !!x.body?.error && !seen.includes("spare");
    if (!good) failed++;
    console.log(`${good ? "ok  " : "FAIL"}  ${m} ${backup ? "with" : "without"} a backup: ${seen.join(", ")} in ${Math.round((Date.now() - t) / 1000)} s`, good ? "" : JSON.stringify(x.body).slice(0, 300));
  };
  for (const m of ["ok", "key", "cap", "hour", "gone"]) await ask(m);
  await api("PUT", "/apps/dev.mini.agent/settings", { fallbackModel: "spare::spare-1" });
  for (const m of ["key", "cap", "hour", "gone", "busy"]) await ask(m, true);
} finally { proc.kill(); main.close(); spare.close(); }
process.exit(failed ? 1 : 0);
