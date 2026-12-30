// Prompt 27 on a real host: an Agent dry run's proposed edits as one change set, reviewed and decided in the real Agent
// run view and written through the real Editor, on a disposable git repo (the host's temporary workspace).
//
//   node tools/e2e/change-set.e2e.mjs --binary target/debug/mini     (packages/.local/dev.mini.{agent,editor}.minipkg packed)
//
// A scripted mock model (OpenAI-compatible, local) makes a bot's headless dry run propose three writes; nothing reaches
// the disk. Then, in the Agent's run view: the card says "Not atomic"; "Review the change set" sends it to the Editor;
// two windows approve at once and only one applies; a third-party edit makes the revert stop on that file and leave it.
// A second dry run is rejected and writes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const AGENT = "dev.mini.agent", EDITOR = "dev.mini.editor";
for (const app of [AGENT, EDITOR]) {
  if (!existsSync(resolve(here, "../../packages/.local", `${app}.minipkg`))) { console.log(`packages/.local/${app}.minipkg is missing: run pnpm build`); process.exit(1); }
}
if (!process.argv.includes("--binary") && !process.env.MINI_E2E_BINARY) { console.log("needs --binary <mini>: the change set is written by the real Editor on a real host"); process.exit(1); }

const ORIGINAL = { "src/greet.ts": "export function greet(name: string) {\n  return 'hi ' + name;\n}\n", "README.md": "# Greeter\n", "notes.txt": "unrelated\n" };
const PATCHED = "export function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n";
const WRITES = [
  { path: "src/greet.ts", content: PATCHED },
  { path: "README.md", content: "# Greeter\n\nSays hello.\n" },
  { path: "docs/USAGE.md", content: "greet('you')\n" },
];

/** A model that writes the three files, one tool call per turn, then answers. */
async function startMockModel() {
  const calls = [];
  const server = createHttpServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    // Count this turn's tool results only: a second dry run on the same bot carries the first run's history.
    const msgs = body.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    const done = msgs.slice(lastUser + 1).filter((m) => m.role === "tool").length;
    const writeTool = (body.tools ?? []).map((t) => t.function?.name).find((n) => /^editor_+write_+v1$/.test(n ?? ""));
    const plan = writeTool && done < WRITES.length ? { tool: [writeTool, WRITES[done]] } : { text: "Proposed three changes." };
    calls.push({ tools: (body.tools ?? []).length, plan: plan.tool ? plan.tool[1].path : "text" });
    const id = `chatcmpl_${calls.length}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (plan.text) send({ choices: [{ index: 0, delta: { content: plan.text } }] });
    if (plan.tool) send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${calls.length}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { calls, port: server.address().port, close: () => new Promise((ok) => server.close(ok)) };
}

const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const waitFor = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 200)); }
};

const { host, open, errors, close } = await setup();
const model = await startMockModel();
const call = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
};
const invoke = async (action, input) => {
  const r = await call("POST", "/api/v1/actions/invoke", { action, input, waitMs: 60000 });
  assert(r.status === "ok", `${action}: ${JSON.stringify(r).slice(0, 400)}`);
  return r.output;
};

// The disposable repo is the host's own temporary workspace (removed with the profile on close).
// The person in Requests: the host holds each Agent `editor.*` call as a pending request until someone
// decides it (POST /api/v1/requests/{id}/decide, what the shell's Requests view sends). Allow only those,
// once each, and keep the list so the run shows exactly which writes a person let through.
const approved = [];
let approving = true;
const approver = (async () => {
  while (approving) {
    try {
      const pending = await call("GET", "/api/v1/requests?status=pending");
      for (const r of pending) {
        if (r.actor?.kind !== "agent" || r.actor?.appId !== AGENT || !String(r.action ?? "").startsWith("editor.")) continue;
        await call("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        approved.push(`${r.action} ${r.detail?.input?.path ?? ""}`.trim());
      }
    } catch {
      // The host may be between requests or closing; try again on the next tick.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
})();
const repo = host.workspace;
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
const read = (p) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), "utf8") : undefined);
const status = () => git("status", "--porcelain").trim().split("\n").filter(Boolean).sort();
for (const [p, c] of Object.entries(ORIGINAL)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), c); }
git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "init");

// Reading a file that does not exist yet (the proposal's new docs/USAGE.md) is answered `not_found`, which the host
// sends as HTTP 404 and Chrome logs as a console error. Those are expected; any other 404 is not. The Agent asks through the
// one invoke address every action has, so there the action must be the Editor's read.
const notFound = [];
const watch404 = (pg) => pg.on("response", async (r) => {
  if (r.status() !== 404) return;
  const body = await r.text().catch(() => "");
  const asked = r.url().endsWith("/api/v1/actions/invoke") ? /"action":"editor\.read\.v1"/.test(r.request().postData() ?? "") : /\/api\/v1\/cap\/(actions\.invoke\/invoke|host\.fs\/read)$/.test(r.url());
  notFound.push({ expected: asked && /"code":"not_found"/.test(body) && /"message":"file not found"/.test(body), url: r.url(), body: body.slice(0, 200) });
});
try {
  await host.install(AGENT); await host.install(EDITOR);
  await call("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  const bot = await invoke("agent.bot.create.v1", { title: "Greeter fixer", role: "Edits the greeter", mode: "full", allowedActions: ["editor.*"], triggers: [{ kind: "webhook", label: "Go" }] });
  const botId = bot.conversationId;
  // The trigger waits for its run; a dry run records the proposed writes on the run and writes nothing.
  const dryRun = async () => {
    const fired = await invoke("agent.bot.trigger.v1", { conversationId: botId, kind: "webhook", dryRun: true, prompt: "Make greet friendlier and document it.", idempotencyKey: `e2e-${Date.now()}-${Math.random()}` });
    assert(fired.fired === true && fired.runId && fired.status === "done", `the dry run did not finish: ${JSON.stringify(fired)}`);
    return fired.runId;
  };
  // The Editor open in its own view answers editor.open.v1 (a UI handler) for the review.
  const editor = await open(EDITOR, { onPage: watch404 });
  const runView = (runId) => open(AGENT, { view: "run", params: { runId }, h: 760, fresh: true, onPage: (pg) => {
    watch404(pg);
  } });
  /** The view again after a reload: the run record is what it shows. */
  const card = (f) => f.locator('section[aria-label="Change set"]');
  const button = (f, name) => card(f).getByRole("button", { name, exact: true });
  const outcomes = async (f) => Object.fromEntries(await card(f).locator('table[aria-label="Write set"] tbody tr').evaluateAll((rows) => rows.map((tr) => [tr.querySelector("code")?.textContent ?? "", tr.textContent ?? ""])));

  // First, on a clean repo: rejecting a proposal writes nothing.
  const runId2 = await dryRun();
  const c2 = await runView(runId2);
  await check("rejecting a whole proposal writes nothing", async () => {
    await button(c2.frame, "Review the change set").click({ timeout: 30000 }).catch(async (e) => { throw new Error(`${e.message.split("\n")[0]}\n  card: ${await card(c2.frame).textContent().catch(() => "none")}`); });
    await button(c2.frame, "Don’t allow").click();
    await waitFor("the rejection", async () => /Rejected/.test(await card(c2.frame).textContent()) || undefined, 20000);
    assert(status().length === 0, `the repo changed: ${status()}`);
  });
  const runId = await dryRun();
  await check("a headless dry run proposes three writes and none reaches the disk", async () => {
    assert(model.calls.filter((c) => c.plan !== "text").length === 6, // three for the rejected run above, three here
      `model calls: ${JSON.stringify(model.calls)}`);
    assert(status().length === 0, `the repo changed during the dry run: ${status()}`);
  });

  const a = await runView(runId);
  await check("the run view's card says Not atomic and sends the whole proposal to the Editor", async () => {
    await card(a.frame).waitFor();
    assert((await card(a.frame).textContent()).includes("Not atomic"), "no Not atomic label");
    await button(a.frame, "Review the change set").click();
    await card(a.frame).locator('table[aria-label="Write set"]').waitFor({ timeout: 30000 });
    const o = await outcomes(a.frame);
    assert(JSON.stringify(Object.keys(o).sort()) === JSON.stringify(WRITES.map((w) => w.path).sort()), `write set: ${JSON.stringify(o)}`);
    assert(status().length === 0, "reviewing wrote something");
  });

  const b = await runView(runId);
  await check("two windows approve at once: one applies every file once, the other is refused", async () => {
    await button(b.frame, "Approve and write").waitFor();
    await Promise.all([button(a.frame, "Approve and write").click(), button(b.frame, "Approve and write").click()]);
    await waitFor("the change set to be applied", async () => (await card(a.frame).textContent()).includes("Applied") || undefined, 30000)
      .catch(async (e) => { await snap(a.page, "change-set-apply-a"); throw new Error(`${e.message}\n  A: ${await card(a.frame).textContent()}\n  B: ${await card(b.frame).textContent()}\n  repo: ${status()}`); });
    assert(read("src/greet.ts") === PATCHED && read("docs/USAGE.md") === "greet('you')\n" && read("notes.txt") === ORIGINAL["notes.txt"], "files are not what the proposal wrote");
    const texts = `${await card(a.frame).textContent()} || ${await card(b.frame).textContent()}`;
    assert(!/Conflict|Failed|Not fully applied/.test(texts), `a second apply ran: ${texts}`);
    // Each file write needs its own approval in Requests, so a second apply would show up here as extra writes.
    const writes = approved.filter((a) => a.startsWith("editor.write.v1")).sort();
    assert(JSON.stringify(writes) === JSON.stringify(WRITES.map((w) => `editor.write.v1 ${w.path}`).sort()), `writes were not applied exactly once each: ${JSON.stringify(writes)}`);
  });

  // As designed (and unit-tested): a revert checks every file first; one changed by someone else stops it, nothing is put back.
  await check("a third-party edit after apply: the revert stops on that file and overwrites nothing", async () => {
    writeFileSync(join(repo, "README.md"), "# Greeter\n\nSays hello.\nEdited by someone else.\n");
    writeFileSync(join(repo, "notes.txt"), "unrelated, edited\n");
    const fa = (await runView(runId)).frame; // a reopened window, reading the record from the store
    await button(fa, "Revert what was written").click();
    await waitFor("the revert", async () => /Reverted|Left in place|Partly reverted|Revert stopped/.test(await card(fa).textContent()) || undefined, 30000);
    const o = await outcomes(fa);
    assert(/Revert stopped/.test(await card(fa).textContent()), `card: ${await card(fa).textContent()}`);
    assert(read("src/greet.ts") === PATCHED && read("docs/USAGE.md") === "greet('you')\n", "a file was put back although the revert stopped");
    assert(read("README.md").includes("Edited by someone else."), "the third-party edit was overwritten");
    assert(read("notes.txt") === "unrelated, edited\n", "an unrelated edit was touched");
    assert(/Conflict|Left in place/.test(o["README.md"] ?? ""), `README.md outcome: ${o["README.md"]}`);
    console.log(`       outcomes: ${JSON.stringify(o)}`);
  });

  void editor;
} finally {
  approving = false;
  await approver;
  console.log(`  person approved in Requests: ${approved.length} (${[...new Set(approved)].join(", ")})`);
  await model.close();
  await close();
}
// Drop Chrome's 404 console lines only when every 404 seen was an expected `not_found` read.
await new Promise((r) => setTimeout(r, 200));
const unexpected404 = notFound.filter((n) => !n.expected);
if (unexpected404.length) console.log("unexpected 404s:\n  " + unexpected404.map((n) => `${n.url} ${n.body}`).join("\n  "));
const consoleProblems = unexpected404.length ? errors : errors.filter((e) => !/Failed to load resource: the server responded with a status of 404/.test(e));
done(consoleProblems);
