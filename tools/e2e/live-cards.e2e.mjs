// "Show it live" (Labs) on the real host with the real packages: what the Agent's page does for a widget under an answer, with the
// Agent's own app token and no new capability. It lists the widgets, reads one, adds and ticks a task from it outside any task, reads
// what changed elsewhere, and the reference it keeps goes to storage. No browser is needed. KEEP=1 leaves the host up, with a chat in it
// ("What is on my list?") whose answer offers the card. Run: node tools/e2e/live-cards.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { startRealHost } from "./lib.mjs";

const AGENT = "dev.mini.agent", BOARD = "dev.mini.teamboard";
const host = await startRealHost(process.argv[process.argv.indexOf("--binary") + 1]);
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e?.message ?? e).split("\n").slice(0, 6).join("\n     ")}`); } };
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};

try {
  for (const id of [AGENT, BOARD, "dev.mini.habits"]) await host.install(id);
  const { token } = await call("POST", `/apps/${AGENT}/token`, {});
  const agent = (method, path, body) => call(method, path, body, token);
  const read = (force) => agent("POST", "/widgets/read", { app: BOARD, widget: "my-open", ...(force ? { force } : {}) });
  const press = async (action, input) => { const r = await agent("POST", "/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r).slice(0, 300)); return r.output; };
  const row = (s, words) => s.data.items?.find((i) => i.title.includes(words));
  // The host reads again 1 to 10 s after the last read (what the read costs decides), with no event for an app: the page looks now and then.
  const until = async (ok) => { for (let i = 0; i < 24; i++) { const s = await read(); if (ok(s)) return s; await new Promise((x) => setTimeout(x, 500)); } throw new Error("still the old answer after 12 s"); };

  await check("the Agent's page may list and read the widgets", async () => {
    const { widgets } = await agent("GET", "/widgets?context=current");
    assert.ok(widgets.some((w) => w.appId === BOARD && w.id === "my-open"));
    assert.equal((await read()).status, "ok");
  });
  await check("adds with the box, and ticks, as a press and not as a step of a run", async () => {
    const { add } = (await read()).data;
    await press(add.id, { ...(add.input ?? {}), [add.field]: "Send the invoice" });
    await press(add.id, { ...(add.input ?? {}), [add.field]: "Call the dentist" });
    const it = row(await until((s) => row(s, "Send the invoice")), "Send the invoice");
    await press(it.action.id, it.action.input);
    await until((s) => !row(s, "Send the invoice"));
  });
  await check("shows what the person changed elsewhere, without being told", async () => {
    const r = await call("POST", "/actions/invoke", { action: "teamboard.task.create.v1", input: { title: "Water the plants" } });
    assert.equal(r.status, "ok", JSON.stringify(r).slice(0, 200));
    await until((s) => row(s, "Water the plants"));
  });

  const at = Date.now(), step = { id: "s1", kind: "tool", title: "Listed tasks", action: "teamboard.tasks.list.v1", input: {}, startedAt: at, endedAt: at, status: "ok" };
  const run = { id: "live-run", conversationId: "live-chat", title: "What is on my list?", prompt: "What is on my list?", status: "done", startedAt: at, endedAt: at, mode: "ask", origin: "ui", research: false, maxSteps: 4,
    steps: [step], segments: [{ type: "step", stepId: "s1" }, { type: "text", text: "You have two open tasks: call the dentist, and water the plants." }], grantsUsed: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 } };
  const conv = { id: "live-chat", title: "What is on my list?", createdAt: at, updatedAt: at, history: [], lastRunId: "live-run", lastStatus: "done", items: [{ kind: "user", id: "q", at, text: "What is on my list?" }, { kind: "run", id: "a", at, runId: "live-run" }] };
  for (const [key, value] of [["run:live-run", run], ["conv:live-chat", conv], ["conversations", [{ id: conv.id, title: conv.title, createdAt: at, updatedAt: at, lastRunId: run.id, lastStatus: "done" }]]]) await agent("POST", "/cap/storage.kv/set", { key, value });
  await call("PUT", `/apps/${AGENT}/settings`, { labsLiveCards: true }).catch((e) => console.log(`     settings: ${e.message}`));
  if (process.env.KEEP) { console.log(`up ${host.url}`); await new Promise(() => {}); }
} finally { await host.close(); }
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
