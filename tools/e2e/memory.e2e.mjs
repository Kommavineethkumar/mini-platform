// Instinct-style memory on a real host: the real Agent package in headless Chrome, the real worker and storage, and a
// scripted local model (OpenAI-compatible) in place of a provider.
//
//   node tools/e2e/memory.e2e.mjs --binary target/debug/mini     (packages/.local/dev.mini.agent.minipkg packed)
//
// A chat saves five notes through agent.memory.remember.v1. The day's tidy then runs by itself after that finished task:
// it merges two notes, adds words to find one by, retires one and writes the profile. The Memory sheet shows the result,
// the same notes as files, and the history; a new chat starts with the profile and the tidied notes in its prompt, finds
// a note by an alias, and reads its memory as files. "Tidy now" runs a pass on demand, "Undo this tidy" takes the first
// one back, and everything is still there when the app is opened again.
import { existsSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done, setup, snap } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const AGENT = "dev.mini.agent";
if (!existsSync(resolve(here, "../../packages/.local", `${AGENT}.minipkg`))) { console.log(`packages/.local/${AGENT}.minipkg is missing: run pnpm build`); process.exit(1); }
if (!process.argv.includes("--binary") && !process.env.MINI_E2E_BINARY) { console.log("needs --binary <mini>: memory is kept by the real host's storage"); process.exit(1); }

const NOTES = [
  { text: "The staging server is called Orion", type: "fact" },
  { text: "Orion staging lives in eu-west-1", type: "fact" },
  { text: "Prefers short answers", type: "preference" },
  { text: "The Lisbon offsite is next Tuesday", type: "fact" },
  { text: "The design review happens every other Thursday morning", type: "fact" },
];
const MERGED = "The staging server is called Orion and lives in eu-west-1";
const ALIAS = "brevity";

const textOf = (m) => (typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p.text ?? "").join("") : "");

/** The tidy the model asks for on its first pass, from the rows it was shown. */
function tidy(rows) {
  const by = (re) => rows.filter((r) => re.test(r.text));
  const ops = [];
  if (by(/Orion/).length >= 2) ops.push({ op: "merge", ids: by(/Orion/).map((r) => r.id), text: MERGED });
  if (by(/short answers/)[0]) ops.push({ op: "alias", id: by(/short answers/)[0].id, aliases: [ALIAS, "concise replies"] });
  if (by(/Lisbon/)[0]) ops.push({ op: "retire", id: by(/Lisbon/)[0].id, why: "The offsite has passed" });
  const pages = {};
  for (const scope of new Set(rows.map((r) => r.scope))) {
    const mine = rows.filter((r) => r.scope === scope);
    const lines = [...(mine.some((r) => /Orion/.test(r.text)) ? [`${MERGED}.`] : []), ...mine.filter((r) => /short answers|design review/.test(r.text)).map((r) => `${r.text}.`)];
    if (lines.length) pages[scope] = lines.join("\n");
  }
  return { ops, pages };
}

/**
 * The scripted model. A tidy pass (told apart by its system prompt) gets a plan; a chat message carrying
 * "do: remember {..} ;; recall {..} :end" gets those tool calls one per turn and then their results back as the answer;
 * anything else gets "ok".
 */
async function startMockModel() {
  const seen = { dreams: [], runs: [], other: 0 };
  const server = createHttpServer(async (req, res) => {
    if (req.method === "GET" && req.url.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ data: [{ id: "mock-agent-1" }] })); return; }
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const msgs = body.messages ?? [];
    const system = msgs.filter((m) => m.role === "system").map(textOf).join("\n");
    const lastUser = msgs.map((m) => m.role).lastIndexOf("user");
    const user = textOf(msgs[lastUser]);
    const names = (body.tools ?? []).map((t) => t.function?.name).filter(Boolean);
    let plan = { text: "ok" };
    if (/^You tidy the notes/.test(system)) {
      const rows = [...user.matchAll(/^(\S+) \[([^\]]*)\] (.*)$/gm)].map(([, id, marks, text]) => { const m = marks.split(" · "); return { id, type: m[0], scope: m[1], by: m[2], text }; });
      const answer = seen.dreams.length ? { ops: [] } : tidy(rows);
      seen.dreams.push({ rows, answer, tools: names.length });
      plan = { text: JSON.stringify(answer) };
    } else {
      const m = /do: (.+?) :end/s.exec(user);
      if (m && names.length) {
        const steps = m[1].split(" ;; ").map((s) => { const p = /^(\w+) (\{.*\})$/s.exec(s.trim()); return { tool: p[1], input: JSON.parse(p[2]) }; });
        const results = msgs.slice(lastUser + 1).filter((x) => x.role === "tool").map(textOf);
        let run = seen.runs.find((r) => r.directive === m[1] && !r.done);
        if (!run) { run = { directive: m[1], system, tools: names, results: [], done: false }; seen.runs.push(run); }
        run.results = results;
        const step = steps[results.length];
        const name = step && names.find((n) => new RegExp(`^agent_+memory_+${step.tool}_+v1$`).test(n));
        if (step && name) plan = { tool: [name, step.input] };
        else { run.done = true; run.missing = step && !name ? step.tool : undefined; plan = { text: `Done (${results.length}).` }; }
      } else seen.other++;
    }
    const id = `chatcmpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (o) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", model: body.model, ...o })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: "assistant" } }] });
    if (plan.text) send({ choices: [{ index: 0, delta: { content: plan.text } }] });
    if (plan.tool) send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${id}`, type: "function", function: { name: plan.tool[0], arguments: JSON.stringify(plan.tool[1]) } }] } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: plan.tool ? "tool_calls" : "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 20 } });
    res.end("data: [DONE]\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { seen, port: server.address().port, close: () => new Promise((ok) => server.close(ok)) };
}

const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await pause(200); }
};

const { host, open, errors, close } = await setup();
const model = await startMockModel();
const call = async (method, path, body) => {
  const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
};

// The person in Requests: saving or forgetting a note changes something on this device, so in the chat's default mode the
// host holds each such call until someone allows it. Allow only the Agent's own memory actions, and keep the list.
// A note that follows the person everywhere is written to their own store, which the host asks about a second time
// when the writer is a run (`storeAsks`): allowed here as well, and counted so the double ask stays visible.
const approved = [];
const storeAsks = [];
let approving = true;
const approver = (async () => {
  while (approving) {
    try {
      const pending = await call("GET", "/api/v1/requests?status=pending");
      for (const r of pending ?? []) {
        if (r.appId !== AGENT) continue;
        const memory = r.kind === "action" && String(r.action).startsWith("agent.memory.");
        const store = r.kind === "capability" && r.capability === "storage.person";
        if (!memory && !store) continue;
        await call("POST", `/api/v1/requests/${r.id}/decide`, { decision: "allow_once" });
        (memory ? approved : storeAsks).push(r.action);
      }
    } catch { /* the host may be between requests or closing: try again */ }
    await pause(150);
  }
})();

/** Send one message with a script for the model, and wait until its run has finished. Returns what the model saw. */
const say = async (f, script) => {
  const directive = script.map((s) => `${s[0]} ${JSON.stringify(s[1])}`).join(" ;; ");
  await f.getByRole("button", { name: /^Model: mock-agent-1,/ }).waitFor();
  await f.locator("#ag-input").fill(`do: ${directive} :end`);
  await f.locator('button.send[aria-label="Send"]:enabled').waitFor();
  await f.locator("#ag-input").press("Enter");
  const run = await waitFor(`the run of "${directive.slice(0, 60)}"`, () => model.seen.runs.find((r) => r.directive === directive && r.done), 40000).catch(async (e) => {
    // What the chat shows when a run stalls says why (a card waiting for an answer, an error), which a timeout does not.
    const shown = ((await f.locator("#app").textContent().catch((x) => `(unreadable: ${x.message})`)) ?? "").replace(/\s+/g, " ").slice(-700);
    const waiting = await call("GET", "/api/v1/requests?status=pending").catch((x) => `(unreadable: ${x.message})`);
    throw new Error(`${e.message}; the chat shows: ${shown}; waiting in Requests: ${JSON.stringify(waiting).slice(0, 900)}; allowed so far: ${approved.length}`);
  });
  await waitFor("the composer to be free again", async () => (await f.locator('button.send[aria-label="Send"]').count()) > 0);
  assert(!run.missing, `the model was not offered agent.memory.${run.missing}.v1 (offered: ${run.tools.join(", ")})`);
  return run;
};
const sheetOf = (f) => f.getByRole("dialog", { name: "Agent memory" });
const openSheet = async (f) => {
  if (await sheetOf(f).count()) { await sheetOf(f).getByRole("button", { name: "Close", exact: true }).click(); await waitFor("the sheet to close", async () => !(await sheetOf(f).count())); }
  // Memory is a row of the header's More menu.
  await f.getByRole("button", { name: "More", exact: true }).first().click();
  await f.getByRole("menuitem", { name: "Memory", exact: true }).click();
  await sheetOf(f).waitFor();
  await waitFor("the sheet to load", async () => !(await sheetOf(f).locator(".spinner, [role=progressbar]").count()));
  return sheetOf(f);
};
/** One view of the sheet. Files and History are rarer: they wait in More memory views, and are a tab only while they are open. */
const showView = async (sheet, name) => {
  const tab = sheet.getByRole("tab", { name });
  if (!(await tab.count())) {
    await sheet.getByRole("button", { name: "More memory views" }).click();
    await sheet.page().frameLocator("#frame").getByRole("menuitem", { name }).click();
  } else await tab.click();
};
const remembered = async (sheet) => { await showView(sheet, /^Notes\b/); return sheet.locator(".mem-text").allTextContents(); };

let a;
// A refused call (the path outside the tree, below) is answered `invalid_input`, which the host sends as HTTP 400 and
// Chrome logs as a console error. That one is expected; any other failed request is not.
const refusals = [];
const watchRefusals = (pg) => pg.on("response", async (r) => {
  if (r.status() < 400) return;
  const body = await r.text().catch(() => "");
  refusals.push({ expected: r.status() === 400 && /\/api\/v1\/cap\/actions\.invoke\/invoke$/.test(r.url()) && /"code":"invalid_input"/.test(body) && /no file/i.test(body), status: r.status(), url: r.url(), body: body.slice(0, 300) });
});
try {
  await host.install(AGENT);
  await call("POST", "/api/v1/models/providers", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });
  // Mini makes the person's own account in its first seconds; until then the Agent's question of who they are is refused, and asked again later.
  await waitFor("the person's own account", () => call("GET", "/api/v1/messages/me").catch(() => null), 60000);
  a = await open(AGENT, { h: 860, onPage: watchRefusals });
  await a.frame.locator("#ag-input").waitFor();

  await check("a chat's remember calls save notes, and each answer says so", async () => {
    const run = await say(a.frame, NOTES.map((n) => ["remember", n]));
    assert(run.results.length === NOTES.length, `expected ${NOTES.length} tool results, the model saw ${run.results.length}: ${JSON.stringify(run.results).slice(0, 600)}`);
    for (const [i, r] of run.results.entries()) assert(/saved/i.test(r) && !/invalid_input|refused/i.test(r), `remember ${i + 1} did not save: ${r.slice(0, 300)}`);
    assert(run.tools.some((n) => /^agent_+memory_+files_+v1$/.test(n)), `the files action is not offered to the model: ${run.tools.join(", ")}`);
    assert(approved.length === NOTES.length && approved.every((x) => x === "agent.memory.remember.v1"), `each save should have asked the person once: ${JSON.stringify(approved)}`);
  });

  await check("the day's tidy runs by itself after that finished task, on the notes the agent wrote", async () => {
    await waitFor("the tidy pass to ask the model", () => model.seen.dreams.length >= 1);
    const d = model.seen.dreams[0];
    assert(d.tools === 0, `the tidy pass offered the model ${d.tools} tools; it must offer none`);
    assert(d.rows.length === NOTES.length, `the pass showed ${d.rows.length} notes, not ${NOTES.length}: ${JSON.stringify(d.rows)}`);
    assert(d.rows.every((r) => r.by === "by agent"), `a note was not marked as written by the agent: ${JSON.stringify(d.rows.map((r) => r.by))}`);
    assert(d.answer.ops.length === 3, `the scripted plan should have three changes: ${JSON.stringify(d.answer)}`);
  });

  let sheet;
  await check("the Memory sheet shows the tidied notes: one merged, one findable by new words, one retired", async () => {
    const texts = await waitFor("the tidy to show in the sheet", async () => { sheet = await openSheet(a.frame); const t = await remembered(sheet); return t.includes(MERGED) ? t : (await pause(600), undefined); }, 30000);
    await snap(a.page, "memory-remembered");
    assert(!texts.includes(NOTES[0].text) && !texts.includes(NOTES[1].text), `the merged notes are still listed on their own: ${JSON.stringify(texts)}`);
    assert(!texts.includes(NOTES[3].text), `the retired note is still listed: ${JSON.stringify(texts)}`);
    assert(texts.includes(NOTES[2].text) && texts.includes(NOTES[4].text), `an untouched note is missing: ${JSON.stringify(texts)}`);
    const merged = await sheet.locator("li").filter({ hasText: MERGED }).first().textContent();
    assert(/Tidied/.test(merged), `the merged note does not say the tidy wrote it: ${merged}`);
    const row = sheet.locator("li").filter({ hasText: NOTES[2].text }).first();
    await row.getByRole("button", { name: `More for: ${NOTES[2].text}` }).click();
    await a.frame.getByRole("menuitem", { name: "Show details" }).click();
    const pref = await row.textContent();
    assert(pref.includes(ALIAS), `the preference does not show the word it can now be found by: ${pref}`);
  });

  await check("Files shows the same notes as the files the agent reads", async () => {
    await showView(sheet, /^Files/);
    const list = sheet.locator('ul[aria-label="Memory files"] li');
    await list.first().waitFor();
    const paths = await sheet.locator('ul[aria-label="Memory files"] .mem-path').allTextContents();
    assert(paths.includes("README.md"), `no README.md among the files: ${JSON.stringify(paths)}`);
    let found;
    for (let i = 0; i < paths.length && !found; i++) {
      await list.nth(i).getByRole("button").first().click();
      const text = await sheet.locator("pre.mem-file").first().textContent();
      if (text.includes(MERGED)) found = { path: paths[i], text };
      await sheet.getByRole("button", { name: "All files" }).click();
      await list.first().waitFor();
    }
    assert(found, `no file holds the merged note; files: ${JSON.stringify(paths)}`);
    assert(!paths.some((p) => /\.\.|^\//.test(p)), `a file path leaves the tree: ${JSON.stringify(paths)}`);
    console.log(`       the merged note is in ${found.path}; ${paths.length} files`);
  });

  await check("History lists the saves and the tidy as commits, and a commit opens to what it changed", async () => {
    await showView(sheet, /^History/);
    const rows = sheet.locator('ul[aria-label="Memory history"] > li');
    await rows.first().waitFor();
    const texts = await rows.allTextContents();
    await snap(a.page, "memory-history");
    assert(texts.length >= 2, `expected the saves and the tidy, got ${texts.length} commits: ${JSON.stringify(texts)}`);
    const tidyAt = texts.findIndex((t) => /Tidy/.test(t) && /Undo this tidy/.test(t));
    assert(tidyAt >= 0, `no commit of the tidy pass with its undo: ${JSON.stringify(texts)}`);
    assert(texts.some((t, i) => i !== tidyAt && !/Undo this tidy/.test(t)), `no commit for the notes the chat saved: ${JSON.stringify(texts)}`);
    await rows.nth(tidyAt).locator("button.mem-filerow").click();
    const diff = await rows.nth(tidyAt).locator("pre.mem-file").textContent();
    assert(diff.includes(MERGED) && /Lisbon[^\n]*\(faded\)/.test(diff) && diff.includes(`also found by: ${ALIAS}`), `the tidy's commit does not show what it changed: ${JSON.stringify(diff).slice(0, 1200)} (all commits: ${JSON.stringify(texts).slice(0, 900)})`);
  });

  await check("a new chat starts with the profile and the tidied notes in its prompt, and finds a note by a word that is only an alias", async () => {
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await a.frame.getByRole("button", { name: "New chat", exact: true }).first().click();
    const run = await say(a.frame, [["recall", { query: ALIAS }]]);
    assert(run.system.includes(MERGED), `the merged note is not in the new chat's prompt: ${run.system.slice(-1500)}`);
    assert(/<memory kind="profile"/.test(run.system), `the profile page is not in the new chat's prompt: ${run.system.slice(-1500)}`);
    assert(!run.system.includes("Lisbon"), "the retired note is still in the prompt");
    assert(!run.system.includes(NOTES[1].text), "a note the merge replaced is still in the prompt");
    assert(run.results.length === 1 && run.results[0].includes(NOTES[2].text), `recall by "${ALIAS}" did not return the preference: ${run.results[0]?.slice(0, 400)}`);
    await pause(1500);
    assert(model.seen.dreams.length === 1, `a second tidy ran the same day (${model.seen.dreams.length} passes)`);
  });

  await check("the model reads its memory as files: list, grep by plain words, log", async () => {
    const run = await say(a.frame, [["files", { op: "list" }], ["files", { op: "grep", pattern: "orion" }], ["files", { op: "log" }], ["files", { op: "read", path: "../../etc/passwd" }]]);
    assert(run.results.length === 4, `expected four results, got ${run.results.length}`);
    assert(run.results[0].includes("README.md"), `list has no README.md: ${run.results[0].slice(0, 300)}`);
    assert(run.results[1].includes(MERGED), `grep did not find the merged note: ${run.results[1].slice(0, 300)}`);
    assert(/Tidy/.test(run.results[2]), `log has no tidy commit: ${run.results[2].slice(0, 300)}`);
    assert(/invalid_input|no file|not found/i.test(run.results[3]) && !/root:/.test(run.results[3]), `a path outside the tree was not refused: ${run.results[3].slice(0, 300)}`);
    assert(approved.length === NOTES.length, `reading memory asked the person for leave: ${JSON.stringify(approved.slice(NOTES.length))}`);
  });

  await check("Tidy now runs a pass on demand, and Undo this tidy takes the first pass back", async () => {
    sheet = await openSheet(a.frame);
    await showView(sheet, /^History/);
    await sheet.getByRole("button", { name: "Tidy now" }).click();
    await waitFor("the second pass to ask the model", () => model.seen.dreams.length >= 2);
    await waitFor("the pass to report", async () => /needed changing|Tidied/.test(await sheet.textContent()));
    await sheet.getByRole("button", { name: "Undo this tidy" }).first().click();
    await waitFor("the undo to report", async () => /Took back/.test(await sheet.textContent()));
    await snap(a.page, "memory-undone");
    const texts = await remembered(sheet);
    for (const n of NOTES) assert(texts.includes(n.text), `"${n.text}" did not come back: ${JSON.stringify(texts)}`);
    assert(!texts.includes(MERGED), `the merged note is still listed after the undo: ${JSON.stringify(texts)}`);
  });

  await check("after the undo a new chat's prompt carries the original notes and no stale profile", async () => {
    await sheet.getByRole("button", { name: "Close", exact: true }).click();
    await a.frame.getByRole("button", { name: "New chat", exact: true }).first().click();
    const run = await say(a.frame, [["recall", { query: "Lisbon offsite" }]]);
    assert(run.system.includes(NOTES[0].text) && run.system.includes(NOTES[1].text), `the original notes are not in the prompt: ${run.system.slice(-1500)}`);
    assert(!run.system.includes(MERGED), "the prompt still carries the merged note (a stale profile or note)");
    assert(run.results[0].includes(NOTES[3].text), `the restored note is not recalled: ${run.results[0].slice(0, 300)}`);
  });

  await check("everything is still there when the app is opened again", async () => {
    const b = await open(AGENT, { h: 860, fresh: true, onPage: watchRefusals });
    await b.frame.locator("#ag-input").waitFor();
    const s2 = await openSheet(b.frame);
    const texts = await remembered(s2);
    for (const n of NOTES) assert(texts.includes(n.text), `"${n.text}" is gone after reopening: ${JSON.stringify(texts)}`);
    await showView(s2, /^History/);
    const commits = await s2.locator('ul[aria-label="Memory history"] > li').allTextContents();
    assert(commits.length >= 3, `the history did not survive reopening: ${JSON.stringify(commits)}`);
    await snap(b.page, "memory-reopened");
  });
} catch (e) {
  await check("the run reached its end", async () => { throw e; });
} finally {
  if (process.env.MINI_E2E_VERBOSE) console.log(JSON.stringify({ dreams: model.seen.dreams, runs: model.seen.runs.map((r) => ({ directive: r.directive, results: r.results })) }, null, 1).slice(0, 6000));
  approving = false;
  await approver;
  await model.close();
  await close();
}
await pause(200);
const unexpected = refusals.filter((r) => !r.expected);
if (unexpected.length) console.log(`unexpected failed requests:\n  ${unexpected.map((r) => `${r.status} ${r.url} ${r.body}`).join("\n  ")}`);
if (storeAsks.length) console.log(`  note: the host asked ${storeAsks.length} more time(s) for the person's own store (${[...new Set(storeAsks)].join(", ")})`);
done(unexpected.length ? errors : errors.filter((e) => !/Failed to load resource: the server responded with a status of 400/.test(e)));
