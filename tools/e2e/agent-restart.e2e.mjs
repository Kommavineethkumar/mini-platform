// A job of the Agent's on a real host and in Mini's own shell, cut off in the middle: Mini crashes and is opened again, a
// result is lost on the way, a question or an approval stands open, and the computer sleeps. What it had done is never done twice.
//
//   node tools/e2e/agent-restart.e2e.mjs --binary target/debug/mini     (packages/.local packed: pnpm build)
//
// The model is a script on this computer; nothing leaves it. `--sleep` adds the case of a sleeping laptop (40 seconds).
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { check as checkIt, done, setup, snap } from "./lib.mjs";

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : "";
const check = (name, fn) => (name.includes(only) ? checkIt(name, () => fn().catch(async (e) => { await snap(page, "restart-failed").catch(() => undefined); throw e; })) : undefined);

const AGENT = "dev.mini.agent", NOTES = "dev.mini.notes";
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (what, fn, ms = 60_000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await wait(200); }
};

/** Plays `turn(messages, tools)`: `{ tool: [name, input] }`, `{ text }`, or `{ hang: true }` (it never answers). */
async function startModel() {
  const model = { turn: () => ({ text: "Nothing to do." }), seen: [] };
  const server = createServer(async (req, res) => {
    if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const names = (body.tools ?? []).map((t) => t.function?.name).filter(Boolean);
    // Titles and other small requests bring no tools.
    let plan = names.length ? model.turn(body.messages ?? [], names) : { text: "Notes" };
    // An app's tools are looked up first, as a real model has to.
    if (plan.tool && !names.some((n) => n.startsWith(plan.tool[0]))) plan = { tool: ["find_tools", { query: plan.tool[0].replaceAll("_", " ") }] };
    if (names.length) { model.seen.push(body.messages); model.names = names; }
    if (plan.hang) { req.socket.once("close", () => res.destroy()); return; }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    if (plan.text) send({ choices: [{ index: 0, delta: { role: "assistant", content: plan.text } }] });
    if (plan.tool) send({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${model.seen.length}`, type: "function", function: { name: names.find((n) => n.startsWith(plan.tool[0])) ?? plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return Object.assign(model, { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } });
}

const { host, browser, close } = await setup();
assert(host.crash, "needs --binary <mini>: this is about the real host going away");
const model = await startModel();
const call = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return JSON.parse(text);
};
const invoke = async (action, input) => (await call("POST", "/api/v1/actions/invoke", { action, input })).output;
const notes = async (word) => ((await invoke("notes.list.v1", {})).notes ?? []).filter((n) => JSON.stringify(n).includes(word));
const settings = (s) => call("PUT", `/api/v1/apps/${AGENT}/settings`, { defaultMode: "full", memory: false, planFirst: false, ...s });
const lookups = (messages) => new Set(messages.flatMap((m) => m.tool_calls ?? []).filter((c) => c.function.name === "find_tools").map((c) => c.id));
/** How many tool results the model has been given since the person's last message, the look-ups of tools apart. */
const results = (messages) => messages.slice(messages.findLastIndex((m) => m.role === "user" && !JSON.stringify(m.content).includes("[Mini went on")) + 1).filter((m) => m.role === "tool" && !lookups(messages).has(m.tool_call_id)).length;
const all = (messages) => JSON.stringify(messages);
const create = (title) => ({ tool: ["notes__create", { text: `# ${title}` }] });

const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
let page;
const agentFrame = () => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${AGENT}/`) && /view=main/.test(f.url()));
/** Opens Mini as a person does. `click`: they open the Agent themselves; without it, only what Mini opens again by itself is there. */
async function openMini(click = true) {
  page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(host.url);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30_000 });
  if (!click) return;
  if (!agentFrame()) await page.getByRole("button", { name: "Agent", exact: true }).first().click();
  const f = await waitFor("the Agent", agentFrame, 30_000);
  await f.waitForSelector("#ag-input");
}
async function say(text) {
  const f = agentFrame();
  await f.getByRole("button", { name: /New chat/ }).first().click().catch(() => undefined);
  await f.fill("#ag-input", text);
  await f.press("#ag-input", "Enter");
}
const crash = async () => { await host.crash(); await page.close(); await host.restart(); };
const thread = () => agentFrame().locator("body").innerText();

try {
  await host.install(AGENT); await host.install(NOTES);
  await call("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  await call("PUT", "/api/v1/settings/core", { "agent.mode": "full" });
  await settings({});
  await openMini();

  await check("a job goes on by itself after a crash, and nothing it had done is done twice", async () => {
    let hung = false, back = false;
    model.turn = (m) => {
      const n = results(m);
      if (n < 2) return create(`Alpha ${n + 1}`);
      if (!back) { hung = true; return { hang: true }; }
      return all(m).includes("Alpha 3") ? { text: "All three notes are there." } : create("Alpha 3");
    };
    await say("Write three notes");
    await waitFor("the third turn", () => hung, 20_000);
    await wait(1500);
    await crash();
    back = true;
    await openMini();
    await waitFor("the job's end", async () => (await thread()).includes("All three notes are there."), 90_000);
    assert((await notes("Alpha")).length === 3, `there are ${(await notes("Alpha")).length} notes`);
    assert(/went on from where it stopped/.test(await thread()), "the thread does not say that the job went on");
    await snap(page, "restart-1-went-on");
  });

  await check("a job goes on out of sight when the person comes back to another app", async () => {
    let hung = false, back = false;
    model.turn = () => (back ? { text: "Delta is thought through." } : ((hung = true), { hang: true }));
    await say("Think about Delta");
    await waitFor("the model", () => hung);
    await page.getByRole("button", { name: "Notes", exact: true }).first().click();
    await wait(2500);
    const asked = model.seen.length;
    await crash();
    back = true;
    await openMini(false);
    assert(!agentFrame(), "the Agent was opened at once");
    await waitFor("the job to go on", () => model.seen.length > asked, 60_000);
    await wait(2000);
    await snap(page, "restart-6-out-of-sight");
    await page.getByRole("button", { name: "Agent", exact: true }).first().click();
    await waitFor("the answer", async () => (await thread()).includes("Delta is thought through."), 20_000);
    assert(page.frames().filter((f) => f.url().includes(`/apps/${AGENT}/`)).length === 1, "the Agent was opened a second time");
  });

  await check("a note that was made, but whose answer never came back, is not made again", async () => {
    let lost = false;
    await page.route("**/actions.invoke/invoke", async (route) => {
      if (!route.request().postData()?.includes("Beta 1")) return route.continue();
      await route.fetch();
      lost = true; // the host did it; the view never hears
    });
    model.turn = (m) => (results(m) || all(m).includes("done before Mini closed") ? { text: "Beta is done." } : create("Beta 1"));
    await say("Write one note, Beta");
    await waitFor("the lost answer", () => lost);
    await wait(500);
    await crash();
    await openMini();
    await waitFor("the job's end", async () => (await thread()).includes("Beta is done."), 90_000);
    assert((await notes("Beta")).length === 1, `there are ${(await notes("Beta")).length} notes`);
    assert(all(model.seen.at(-1)).includes("was done before Mini closed"), "the model was not told what became of the step");
    await snap(page, "restart-2-not-twice");
  });

  await check("a question that stood open still stands, and is not asked about as a step", async () => {
    model.turn = (m) => (results(m) ? { text: `Then ${/chose \\?"Blue/.test(all(m)) ? "blue" : "something else"} it is.` } : { tool: ["ask_user", { question: "Which colour?", choices: ["Blue", "Green"] }] });
    await say("Pick a colour with me");
    await waitFor("the question", async () => (await thread()).includes("Which colour?"));
    await wait(1000);
    await crash();
    await openMini();
    await waitFor("the job", async () => (await thread()).includes("Which colour?"), 60_000);
    await waitFor("it to go on", async () => /went on from where it stopped/.test((await thread()).split("Pick a colour").at(-1)), 60_000);
    await snap(page, "restart-3-question");
    assert(!(await thread()).includes("may already have happened"), "a question was treated as a step that may have happened");
    await agentFrame().getByRole("button", { name: /Blue/ }).last().click();
    await waitFor("the answer", async () => (await thread()).includes("Then blue it is."));
  });

  await check("a step that waited for a yes asks once, and runs once", async () => {
    await call("POST", "/api/v1/rules", { actorKind: "agent", actionPattern: "notes.create.v1", decision: "ask" });
    model.turn = (m) => (results(m) ? { text: "Gamma is written." } : create("Gamma 1"));
    await say("Write one note, Gamma");
    const pending = async () => { const r = await call("GET", "/api/v1/requests?status=pending"); return (Array.isArray(r) ? r : r.requests).filter((x) => x.action === "notes.create.v1"); };
    await waitFor("the request", async () => (await pending()).length === 1);
    await wait(1000);
    await crash();
    await openMini();
    await waitFor("it to go on", async () => /went on from where it stopped/.test((await thread()).split("Gamma").slice(1).join("Gamma")), 60_000);
    await wait(1500);
    const open = await pending();
    assert(open.length === 1, `${open.length} requests stand`);
    assert((await notes("Gamma")).length === 0, "it ran without a yes");
    await snap(page, "restart-4-approval");
    await call("POST", `/api/v1/requests/${open[0].id}/decide`, { decision: "allow_once" });
    await waitFor("the note", async () => (await thread()).includes("Gamma is written."));
    assert((await notes("Gamma")).length === 1, "it ran more than once");
  });

  if (process.argv.includes("--sleep")) await check("a laptop that slept does not lose the job", async () => {
    let asked = false, awake = false;
    model.turn = () => { asked = true; return awake ? { text: "Still here after the nap." } : { hang: true }; };
    await say("Think about it for a while");
    await waitFor("the model", () => asked);
    const pids = execFileSync("pgrep", ["-f", "/tmp/chromium|chrome"], { encoding: "utf8" }).trim().split("\n");
    const signal = (s) => { for (const pid of pids) try { process.kill(Number(pid), s); } catch { /* gone */ } };
    signal("SIGSTOP");
    await wait(40_000);
    awake = true;
    signal("SIGCONT");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await agentFrame().evaluate(() => window.dispatchEvent(new Event("focus")));
    await wait(3000);
    const text = (await thread()).split("Think about it").at(-1);
    assert(!/taken over|Interrupted|went on from/.test(text), `the job was taken from its own view: ${text.slice(0, 200)}`);
    await snap(page, "restart-5-awake");
  });
} finally {
  if (process.env.MINI_DEBUG) console.log(JSON.stringify(model.seen.at(-1)?.slice(-4), null, 1).slice(0, 4000), model.names);
  model.close();
  await close();
}
done();
