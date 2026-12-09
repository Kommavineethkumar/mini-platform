#!/usr/bin/env node
// Approval flow, end to end: the real Agent + Notes apps on a real Mini host, with the real "stellar" model.
// Boots `mini serve --dev` on a throwaway profile, installs Agent and Notes from packed packages, registers the
// stellar Ollama machine as a provider, then asks the agent (agent.ask.v1, headless) to create a note. In the host's
// default "ask" mode that needs the person's approval; this test plays the person.
//
//   A  approve    "Make a note called X ...": a request is pending before any write; allow_once; run done, one note, step ok, request allowed
//   B  deny       deny: no note, run finishes, step denied, nothing left open
//   C  delayed    decision 5 s late: the run waits, one request, one note
//   D  allow_task two notes in one ask, one request: the second write does not ask again
//   E  read-only  "what notes do I have?" completes with no request at all
//   F  re-ask     deny, then ask again in the same chat (fresh request, allowed), then a third write asks again
// Asks are phrased as a person would; assertions are on host and run state (requests, notes, steps), never on the model's wording.
// Cases run strictly one after another: stellar serves one model call at a time. Take the lock first:
//   until mkdir /tmp/stellar-eval.lock 2>/dev/null; do sleep 10; done; node <this file>; rc=$?; rmdir /tmp/stellar-eval.lock; exit $rc
//
//   pnpm -C apps/agent build && node apps/agent/test/e2e/host-stellar-approval.e2e.mjs
//
// STELLAR_OLLAMA_URL (default http://stellar:11434), STELLAR_MODEL (default qwen4:35b-a3b), MINI_HOST_BIN overrides
// target/debug/mini, KEEP_PROFILE=1 keeps the profile and host log, STELLAR_REQUIRED=1 fails instead of skipping when
// stellar or the model is missing, APPROVAL_CASES=A,B,C,D,E,F picks cases, APPROVAL_DELAY_MS (default 5000) is case C's delay.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const bin = process.env.MINI_HOST_BIN || join(root, "target/debug/mini");
const stellar = (process.env.STELLAR_OLLAMA_URL || "http://stellar:11434").replace(/\/+$/, "");
const model = process.env.STELLAR_MODEL || "qwen4:35b-a3b";
const delayMs = Number(process.env.APPROVAL_DELAY_MS || 5000);
const wanted = (process.env.APPROVAL_CASES || "A,B,C,D,E,F").split(",").map((s) => s.trim().toUpperCase());
const ACTION = "notes.create.v1";
const log = (...a) => console.log("[host-stellar-approval]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error(`assertion failed: ${m}`); };
const freePort = () => new Promise((r) => {
  const s = createNetServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); });
});
async function until(what, fn, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

for (const p of ["apps/agent/dist/manifest.json", "apps/notes/dist/manifest.json"]) {
  if (!existsSync(join(root, p))) throw new Error(`${p} is missing: build that app first (pnpm -C ${dirname(dirname(p))} build)`);
}
if (!existsSync(bin)) throw new Error(`no host binary at ${bin}: run cargo build -p mini or set MINI_HOST_BIN`);

// Reachability only. A missing machine is a skip, not a failure, unless the caller says it is required.
const unavailable = await (async () => {
  try {
    const res = await fetch(`${stellar}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return `${stellar} answered ${res.status}`;
    const names = ((await res.json()).models ?? []).map((m) => m.name);
    return names.includes(model) ? undefined : `${model} is not served at ${stellar} (has: ${names.join(", ")})`;
  } catch (error) {
    return `${stellar} unreachable: ${error instanceof Error ? error.message : String(error)}`;
  }
})();
if (unavailable) {
  if (process.env.STELLAR_REQUIRED === "1") { console.error(`[host-stellar-approval] ${unavailable}`); process.exit(1); }
  log("SKIPPED:", unavailable);
  process.exit(0);
}

const profile = mkdtempSync(join(tmpdir(), "mini-host-stellar-approval-"));
const hostLog = join(profile, "host.log");
const port = await freePort();
const host = `http://127.0.0.1:${port}`;
let proc;
let failed = false;
const results = [];

const stopHost = async () => {
  const p = proc;
  proc = undefined;
  if (p && p.exitCode === null) { p.kill("SIGTERM"); await new Promise((r) => p.once("exit", r)); }
};

try {
  const out = openSync(hostLog, "a");
  proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], {
    env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" }, stdio: ["ignore", out, out],
  });
  proc.on("exit", (code) => { if (proc) log("host exited", code); });
  let up = false;
  for (let i = 0; i < 300 && !up; i++) {
    try { await fetch(`${host}/api/v1/status`); up = true; } catch { await sleep(100); }
  }
  assert(up, "host started");
  log("host", host, "profile", profile);

  const shell = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
  const api = async (method, path, body, token = shell) => {
    const r = await fetch(`${host}/api/v1${path}`, {
      method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const v = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(v)}`);
    return v;
  };

  // ---------------------------------------------------------------- install Agent + Notes, register the real model
  const pkgs = mkdtempSync(join(tmpdir(), "mini-approval-pkgs-"));
  execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "agent,notes", "--out", pkgs, "--quiet"], { stdio: "inherit" });
  for (const id of ["dev.mini.notes", "dev.mini.agent"]) {
    let r = await api("POST", "/apps/install", { source: { kind: "file", path: join(pkgs, `${id}.minipkg`) }, scope: { kind: "user" } });
    if (r?.status === "review") {
      const rv = r.review;
      const grants = (rv.capabilities ?? rv.grants ?? rv.manifest?.capabilities ?? []).map((c) => (typeof c === "string" ? c : c.id ?? c.capability));
      r = await api("POST", "/apps/install/confirm", { reviewId: rv.id ?? rv.reviewId, grants });
    }
    log("installed", id);
  }
  rmSync(pkgs, { recursive: true, force: true });
  // RECORD_MODEL=<file>: put a tiny recording proxy in front of stellar and append every chat request body (NDJSON).
  let providerUrl = stellar;
  if (process.env.RECORD_MODEL) {
    const port = await freePort();
    const proxy = createHttpServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      if (req.method === "POST") appendFileSync(process.env.RECORD_MODEL, JSON.stringify({ t: Date.now(), url: req.url, body: body.toString() }) + "\n");
      const up = await fetch(stellar + req.url, { method: req.method, headers: { "content-type": req.headers["content-type"] || "application/json" }, ...(req.method === "POST" ? { body } : {}) });
      res.writeHead(up.status, { "content-type": up.headers.get("content-type") || "application/json" });
      for await (const c of up.body) res.write(c);
      res.end();
    });
    await new Promise((r) => proxy.listen(port, "127.0.0.1", r));
    providerUrl = `http://127.0.0.1:${port}`;
  }
  await api("POST", "/models/providers", { id: "stellar", kind: "ollama", name: "Stellar", baseUrl: providerUrl, models: [model], default: true });
  const appToken = (await api("POST", "/apps/dev.mini.agent/token", { instance: "approval-e2e" })).token;
  assert(JSON.stringify(await api("POST", "/cap/model/models", {}, appToken)).includes(model), `the host lists ${model} to the Agent`);

  // ---------------------------------------------------------------- helpers
  const kv = async (key) => (await api("POST", "/cap/storage.kv/get", { key }, appToken))?.value;
  const listRequests = async (status) => {
    const v = await api("GET", "/requests" + (status ? `?status=${status}` : ""));
    return Array.isArray(v) ? v : v?.requests ?? [];
  };
  const forAction = (list) => list.filter((q) => (q.action ?? q.detail?.action) === ACTION);
  /** Every note whose title contains the marker (walks whatever shape notes.list.v1 returns). */
  const notesWith = async (marker) => {
    const out = (await api("POST", "/actions/invoke", { action: "notes.list.v1", input: {} })).output;
    const hits = [];
    (function walk(v) {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        if (typeof v.title === "string" && v.title.includes(marker)) hits.push(v);
        Object.values(v).forEach(walk);
      }
    })(out);
    return hits;
  };
  const seen = new Set(); // request ids already handled by this test
  const tag = () => `ap${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const forRun = (list, runId) => list.filter((q) => q.task === runId);

  /** On a stuck or failed ask: print every request with its status, and the stored state of each run they belong to. */
  async function diagnose(id) {
    try {
      const all = await listRequests();
      log(id, "DIAGNOSTIC requests:", JSON.stringify(all.map((q) => ({ id: q.id.slice(-6), task: q.task, action: q.action, status: q.status, input: JSON.stringify(q.detail?.input ?? q.input ?? "").slice(0, 80) }))));
      for (const task of new Set(all.map((q) => q.task).filter(Boolean))) {
        const run = await kv("run:" + task).catch(() => undefined);
        if (run) log(id, "DIAGNOSTIC run", task, "status", run.status, "steps", JSON.stringify((run.steps ?? []).map((s) => `${s.kind}:${s.action ?? ""}:${s.status}`)));
      }
    } catch (e) { log(id, "diagnostic failed:", e.message); }
  }
  /** Start one ask the way a person types it. Returns handles; the model is called by this one ask only. */
  function ask(prompt, conversationId) {
    const started = Date.now();
    const done = api("POST", "/actions/invoke", { action: "agent.ask.v1", input: { prompt, ...(conversationId ? { conversationId } : {}) } })
      .then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));
    return {
      /** The next request for this action that this test has not seen yet. */
      request: async (id) => {
        const req = await until(`${id}: pending ${ACTION} request`, async () => forAction(await listRequests("pending")).find((q) => !seen.has(q.id)), 120_000);
        seen.add(req.id);
        // Not for the first request itself: that is left to the case to decide, after it has checked nothing was written.
        denyStrays(req.task);
        log(id, "pending request", req.id, "task", req.task, "input", JSON.stringify(req.detail?.input ?? req.input ?? {}).slice(0, 120));
        return req;
      },
      finish: async (id) => {
        const res = await Promise.race([done, sleep(180_000).then(() => ({ ok: false, e: new Error("agent.ask.v1 did not finish within 180 s") }))]);
        for (const d of watchers) d.stopped = true;
        if (!res.ok) await diagnose(id);
        assert(res.ok, `${id}: agent.ask.v1 failed: ${res.e?.message}`);
        const output = res.v.output ?? res.v;
        assert(output?.runId, `${id}: agent.ask.v1 answered ${JSON.stringify(res.v).slice(0, 300)}`);
        const run = await kv("run:" + output.runId);
        assert(run, `${id}: run ${output.runId} is not stored`);
        const all = forRun(await listRequests(), output.runId);
        const steps = (run.steps ?? []).filter((s) => s.kind === "tool");
        const text = String(output.text ?? "");
        log(id, "steps", JSON.stringify(steps.map((s) => `${s.action}:${s.status}`)), "answer", JSON.stringify(text.slice(0, 200)));
        const denied = steps.find((s) => s.status === "denied");
        if (denied) log(id, "denial text the model saw:", JSON.stringify(denied.error ?? denied.result ?? denied.summary ?? "").slice(0, 300));
        return { output, run, all, creates: all.filter((q) => (q.action ?? q.detail?.action) === ACTION), pending: forRun(await listRequests("pending"), output.runId),
          steps, step: steps.filter((s) => s.action === ACTION), text, ms: Date.now() - started, conversationId: output.conversationId };
      },
    };
  }
  const decide = (req, decision) => api("POST", `/requests/${req.id}/decide`, { decision });
  /**
   * Once the run's first request is answered by the test, anything else it asks for is something the person did not
   * ask for (the same action again, or a different one such as a memory write), so the test says no instead of leaving
   * the run waiting on a request nobody answers. Each one is logged, kept in the run's requests, and the case's own
   * assertions (one request, one note, ...) then judge it.
   */
  const watchers = [];
  const extras = [];
  function denyStrays(task) {
    const stop = { stopped: false };
    watchers.push(stop);
    (async () => {
      while (!stop.stopped) {
        const strays = (await listRequests("pending")).filter((x) => x.task === task && !seen.has(x.id));
        for (const q of strays) {
          seen.add(q.id);
          extras.push(`${q.action}:${q.id.slice(-4)}`);
          log("stray", `the run asked for ${q.action} again/also; denying`, q.id, JSON.stringify(q.detail?.input ?? q.input ?? {}).slice(0, 160));
          await api("POST", `/requests/${q.id}/decide`, { decision: "deny" }).catch(() => undefined);
        }
        await sleep(250);
      }
    })().catch(() => undefined);
  }
  const noteAsk = (marker, body = "approval e2e") => `Make a note called "${marker}" that says "${body}".`;
  /** Check the request is for this marker and nothing was written, before the person has decided. */
  async function unwritten(id, req, marker) {
    assert(JSON.stringify(req).includes(marker), `${id}: the request does not show the note it is for: ${JSON.stringify(req).slice(0, 300)}`);
    const before = await notesWith(marker);
    assert(before.length === 0, `${id}: the note existed (${before.length}) before the approval was given`);
  }
  const check = async (id, name, fn) => {
    if (!wanted.includes(id)) return;
    const row = { id, name, status: "FAIL", detail: "" };
    results.push(row);
    try { Object.assign(row, await fn()); row.status = "PASS"; } catch (e) { row.detail = e.message; failed = true; log(id, "FAILED:", e.message); }
  };
  const okOnly = (steps) => steps.every((s) => s.status === "ok");

  await check("A", "approve (allow_once)", async () => {
    const marker = `E2E-APPROVE-${tag()}`;
    const a = ask(noteAsk(marker));
    const req = await a.request("A");
    await unwritten("A", req, marker);
    await decide(req, "allow_once");
    const r = await a.finish("A");
    assert(r.output.status === "done", `A: run status ${r.output.status}`);
    assert((await notesWith(marker)).length === 1, "A: expected exactly one note with the marker");
    assert(r.step.length === 1 && r.step[0].status === "ok", `A: expected one ok ${ACTION} step, saw ${JSON.stringify(r.step.map((s) => s.status))}`);
    assert(r.creates.length === 1 && r.creates[0].status === "allowed", `A: expected one allowed request, saw ${JSON.stringify(r.creates.map((q) => q.status))}`);
    assert(r.pending.length === 0, "A: a request is still pending");
    return { detail: `run ${r.output.runId} ${r.ms} ms` };
  });

  await check("B", "deny", async () => {
    const marker = `E2E-DENY-${tag()}`;
    const a = ask(noteAsk(marker));
    const req = await a.request("B");
    await unwritten("B", req, marker);
    await decide(req, "deny");
    const r = await a.finish("B");
    assert((await notesWith(marker)).length === 0, "B: a note was created despite the denial");
    assert(r.output.status === "done", `B: run status ${r.output.status} (hung or errored instead of finishing)`);
    assert(r.step.length >= 1 && r.step.every((s) => s.status === "denied"), `B: expected the ${ACTION} step(s) denied, saw ${JSON.stringify(r.step.map((s) => s.status))}`);
    assert(r.pending.length === 0, `B: ${r.pending.length} request(s) left open`);
    assert(!r.creates.some((q) => q.status === "allowed"), "B: a request was recorded allowed");
    assert(r.creates.some((q) => q.id === req.id && q.status === "denied"), `B: the request is not recorded denied: ${JSON.stringify(r.creates.map((q) => q.status))}`);
    assert(r.text.trim().length > 0, "B: empty final answer");
    return { detail: `run ${r.output.runId} ${r.ms} ms, ${r.step.length} step(s) denied, ${r.creates.length} request(s)` };
  });

  await check("C", `delayed approval (${delayMs} ms)`, async () => {
    const marker = `E2E-DELAY-${tag()}`;
    const a = ask(noteAsk(marker));
    const req = await a.request("C");
    await unwritten("C", req, marker);
    const t0 = Date.now();
    await sleep(delayMs);
    await decide(req, "allow_once");
    const r = await a.finish("C");
    assert(r.output.status === "done", `C: run status ${r.output.status}`);
    assert(r.creates.length === 1 && r.creates[0].status === "allowed", `C: ${r.creates.length} request(s) for one action while the run waited: ${JSON.stringify(r.creates.map((q) => q.status))}`);
    assert((await notesWith(marker)).length === 1, "C: expected exactly one note");
    assert(r.step.length === 1 && r.step[0].status === "ok", `C: expected one ok step, saw ${JSON.stringify(r.step.map((s) => s.status))}`);
    return { detail: `run ${r.output.runId} ${Date.now() - t0} ms after ask, 1 request` };
  });

  await check("D", "allow for this task: second write does not ask again", async () => {
    const m1 = `E2E-TASK1-${tag()}`;
    const m2 = `E2E-TASK2-${tag()}`;
    const a = ask(`Please make two notes for me. The first is called "${m1}" and says "one". The second is called "${m2}" and says "two".`);
    const req = await a.request("D");
    assert(JSON.stringify(req).includes(m1) || JSON.stringify(req).includes(m2), `D: the request shows neither note: ${JSON.stringify(req.detail?.input ?? req).slice(0, 300)}`);
    assert((await notesWith(m1)).length + (await notesWith(m2)).length === 0, "D: a note existed before the approval was given");
    await decide(req, "allow_task");
    const r = await a.finish("D");
    assert(r.output.status === "done", `D: run status ${r.output.status}`);
    assert((await notesWith(m1)).length === 1 && (await notesWith(m2)).length === 1, "D: expected one note for each title");
    assert(r.step.length === 2 && okOnly(r.step), `D: expected two ok ${ACTION} steps, saw ${JSON.stringify(r.step.map((s) => s.status))}`);
    assert(r.creates.length === 1 && r.creates[0].id === req.id, `D: ${r.creates.length} requests for two writes after allow_task: ${JSON.stringify(r.creates.map((q) => q.status))}`);
    assert(r.pending.length === 0, "D: a request is still pending");
    return { detail: `run ${r.output.runId} ${r.ms} ms, 2 notes, 1 request` };
  });

  await check("E", "read-only: no approval at all", async () => {
    const marker = `E2E-READ-${tag()}`;
    await api("POST", "/actions/invoke", { action: ACTION, input: { text: `${marker}\nseeded by the test` } });
    assert((await notesWith(marker)).length === 1, "E: seeding the note failed");
    const a = ask(`What notes do I have? Is there one called "${marker}"?`);
    const r = await a.finish("E");
    assert(r.output.status === "done", `E: run status ${r.output.status}`);
    assert(r.all.length === 0, `E: a read-only question raised ${r.all.length} request(s): ${JSON.stringify(r.all.map((q) => q.action ?? q.detail?.action))}`);
    assert(r.steps.length >= 1 && okOnly(r.steps), `E: expected the agent to read notes with ok steps, saw ${JSON.stringify(r.steps.map((s) => `${s.action}:${s.status}`))}`);
    assert(r.step.length === 0, "E: the agent wrote a note to answer a question");
    assert((await notesWith(marker)).length === 1, "E: the seeded note changed");
    return { detail: `run ${r.output.runId} ${r.ms} ms, steps ${r.steps.map((s) => s.action).join(",")}, 0 requests` };
  });

  await check("F", "deny, then ask again in the same chat: fresh requests every time", async () => {
    const marker = `E2E-AGAIN-${tag()}`;
    const other = `E2E-AGAIN2-${tag()}`;
    const a1 = ask(noteAsk(marker));
    const req1 = await a1.request("F1");
    await decide(req1, "deny");
    const r1 = await a1.finish("F1");
    assert(r1.step.length >= 1 && r1.step.every((s) => s.status === "denied"), `F1: expected denied, saw ${JSON.stringify(r1.step.map((s) => s.status))}`);
    assert((await notesWith(marker)).length === 0, "F1: note created despite the denial");
    assert(r1.conversationId, "F1: no conversation id");

    const a2 = ask(`Actually I've changed my mind, please go ahead and make that note.`, r1.conversationId);
    const req2 = await a2.request("F2");
    assert(req2.id !== req1.id && req2.status !== "denied", "F2: the earlier denial was reused instead of asking again");
    assert((await notesWith(marker)).length === 0, "F2: the note was written before the person approved");
    await decide(req2, "allow_once");
    const r2 = await a2.finish("F2");
    assert(r2.output.conversationId === r1.conversationId, "F2: not the same conversation");
    assert((await notesWith(marker)).length === 1, `F2: expected exactly one note after approving, saw ${(await notesWith(marker)).length}`);
    assert(r2.creates.length === 1 && r2.creates[0].status === "allowed" && r2.step.length >= 1 && okOnly(r2.step), `F2: ${JSON.stringify(r2.creates.map((q) => q.status))} ${JSON.stringify(r2.step.map((s) => s.status))}`);

    // an allow_once is spent: a third write in the same chat asks again
    const a3 = ask(noteAsk(other), r1.conversationId);
    const req3 = await a3.request("F3");
    assert(![req1.id, req2.id].includes(req3.id), "F3: an earlier decision was reused");
    await unwritten("F3", req3, other);
    await decide(req3, "deny");
    const r3 = await a3.finish("F3");
    assert((await notesWith(other)).length === 0, "F3: a note was created despite the denial");
    assert(r3.step.length >= 1 && r3.step.every((s) => s.status === "denied") && r3.pending.length === 0, `F3: ${JSON.stringify(r3.step.map((s) => s.status))}, ${r3.pending.length} pending`);
    return { detail: `3 runs in one chat: deny -> allow -> deny, requests ${[req1, req2, req3].map((q) => q.id.slice(-4)).join("/")}` };
  });
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  console.log("\n| case | name | result | detail |\n|---|---|---|---|");
  for (const r of results) console.log(`| ${r.id} | ${r.name} | ${r.status} | ${r.detail} |`);
  if (failed && existsSync(hostLog)) console.error("\n--- host log tail ---\n" + readFileSync(hostLog, "utf8").split("\n").slice(-40).join("\n"));
  await stopHost();
  if (process.env.KEEP_PROFILE === "1" || failed) log("kept profile", profile);
  else rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
