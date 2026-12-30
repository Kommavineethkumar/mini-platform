// A sentence becomes an app that works while it is closed (docs/design/builder-app-jobs.md), in Mini's own shell on the real host:
// Builder plans, writes, tries out and reviews the app; the person adds it and turns its background work on, moves its time in the
// app, and closes the window. The job has run when the app is opened again. A stand-in on this computer answers for the AI model.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder-jobs.e2e.mjs      (waits for the next minute: about 90 s)
import assert from "node:assert/strict";
import http from "node:http";
import { check, done, setup, snap } from "./lib.mjs";

const PLAN = `APP: Day Log - jot down what you did, and get a short summary by itself.
FOR: One person who looks back on their days.
DATA:
- Table "entries" (one: entry): text (text, must be given, names the record).
- Table "summaries" (one: summary): body (long, must be given, names the record).
FEATURES:
1. Add an entry with a field and a button.
2. Every day at 18:00 the entries are summed up and the summary is kept.
SCREEN: One view: the field and Add, the entries, the summaries.
MINI: Scheduled job "daily-summary", every day at 18:00: reads entries, asks the AI model, adds a summary. Permissions: storage.kv, model.
STYLE: layout=single, accent=teal, density=regular, type=sans
DONE WHEN:
- Adding an entry shows it in the list.`;
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Day Log</title></head>
<body><main class="page"><h1>Day Log</h1>
<form id="add" class="toolbar"><label class="grow">What did you do? <input id="text" class="field" required></label><button class="button primary">Add</button></form>
<section class="panel"><h2>Entries</h2><ul id="entries" class="list"></ul></section>
<section class="panel"><h2>Summaries</h2><ul id="summaries" class="list"></ul></section></main>
<script type="application/json" data-mini-tables>{"entries":{"one":"entry","title":"text","fields":{"text":"text!"}},"summaries":{"one":"summary","title":"body","fields":{"body":"long!"}}}</script>
<script type="text/mini-job" id="daily-summary" data-title="Write the day's summary" data-daily="18:00">
const list = mini.table("entries").all();
if (!list.length) return "No entries to sum up.";
const body = await mini.ask("Sum up: " + list.map(function (e) { return e.text; }).join("; "));
mini.table("summaries").add({ body: body });
return "Summed up " + list.length + (list.length === 1 ? " entry" : " entries");
</script>
<script>
const entries = mini.table("entries"), summaries = mini.table("summaries");
function fill(id, rows, key, none) {
  const ul = document.getElementById(id);
  ul.replaceChildren();
  for (const text of rows.length ? rows.map(function (r) { return r[key]; }) : [none]) { const li = document.createElement("li"); li.className = "item"; li.textContent = text; ul.append(li); }
}
function draw() { fill("entries", entries.all(), "text", "Nothing yet. Add the first thing you did."); fill("summaries", summaries.all(), "body", "The first summary is written by itself."); }
document.getElementById("add").addEventListener("submit", function (e) {
  e.preventDefault();
  const box = document.getElementById("text");
  if (!box.value.trim()) return;
  entries.add({ text: box.value.trim() });
  box.value = "";
  draw();
});
entries.onChange(draw);
summaries.onChange(draw);
draw();
</script></body></html>`;
const BUILD = `@@SAY I made Day Log: it sums up your entries by itself.
@@APP
{"name":"Day Log","description":"Jot down what you did and get a short summary.","icon":"book","permissions":["storage.kv","model"]}
@@END
${HTML}`;
const SUMMARY = "You drafted the budget.";

const asked = [];
const model = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const { messages = [], stream } = JSON.parse(body || "{}");
    const first = String(messages[0]?.content ?? ""), last = String(messages.at(-1)?.content ?? "");
    const kind = /product planner/.test(first) ? "plan" : /careful reviewer/.test(first) ? "review" : last.startsWith("Sum up: ") ? "job" : "build";
    asked.push(kind === "job" ? `job ${last}` : kind);
    const text = { plan: PLAN, review: "@@OK", job: SUMMARY, build: BUILD }[kind];
    res.setHeader("content-type", stream ? "text/event-stream" : "application/json");
    const choice = (more) => JSON.stringify({ choices: [{ index: 0, ...more }] });
    res.end(stream ? `data: ${choice({ delta: { content: text } })}\n\ndata: ${choice({ delta: {}, finish_reason: "stop" })}\n\ndata: [DONE]\n\n` : choice({ message: { role: "assistant", content: text }, finish_reason: "stop" }));
  });
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));

const t = await setup();
if (!t.host.install) { console.log("This check needs the real host: MINI_E2E_BINARY=target/debug/mini"); process.exit(1); }
const api = async (method, path, body) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
};
const row = async () => (await api("GET", "/api/v1/running")).items.find((i) => i.name === "Day Log");
const until = async (fn, what, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
};
const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

try {
  await api("POST", "/api/v1/models/providers", { id: "stand", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["m1"], default: true });
  let page, app, due;
  const panel = () => app.locator("[data-mini-jobs]");
  /** The app's own view, in the shell. */
  const openApp = async (id) => {
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByText("Day Log").first().click();
    app = await until(() => page.frames().find((f) => f.url().includes(`/apps/${id}`)), "the app's frame");
    await panel().waitFor();
  };

  await check("one sentence becomes an app, and Builder says what it will do by itself", async () => {
    const opened = await t.open("dev.mini.builder", { w: 1300, h: 760, shell: "Builder" });
    page = opened.page;
    const b = opened.frame, box = b.locator("textarea").first();
    await box.fill("A log of what I did. Every day at 6pm, sum it up and keep the summaries.");
    await box.press("Enter");
    await b.getByRole("button", { name: "Allow", exact: true }).click({ timeout: 60000 }); // the AI model
    const publish = b.getByRole("button", { name: /^Publish/ }).first();
    await publish.waitFor({ timeout: 60000 });
    await b.getByText("I made Day Log").first().waitFor({ timeout: 60000 });
    await publish.click();
    await b.getByText(/works by itself, also while it is closed: Write the day's summary \(every day at 18:00\)/).first().waitFor();
    await b.getByRole("button", { name: "Add to my Mini" }).click();
  });

  await check("adding it leaves its background work off, and offers to turn it on", async () => {
    const dialog = page.getByRole("dialog").first();
    await dialog.getByText(/^Add Day Log/).first().waitFor({ timeout: 60000 });
    await snap(page, "builder-jobs-review");
    await dialog.getByRole("button").last().click();
    const turnOn = dialog.getByRole("switch", { name: "Let it work by itself" });
    await turnOn.waitFor({ timeout: 30000 });
    assert.equal((await row()).state, "off");
    await turnOn.click();
    await until(async () => (await row()).state === "enabled", "the work to be on");
    await dialog.getByRole("button", { name: "Done" }).click();
  });

  await check("the person moves its time in the app", async () => {
    const id = (await row()).appId;
    await openApp(id);
    await app.locator("#text").fill("Drafted the budget");
    await app.getByRole("button", { name: "Add", exact: true }).click();
    await panel().locator("summary").first().click();
    due = new Date(Math.ceil((Date.now() + 10_000) / 60_000) * 60_000);
    const time = panel().getByLabel("Time: Write the day's summary");
    await time.fill(hhmm(due));
    await time.press("Enter");
    await until(async () => (await row()).triggers.some((x) => x.describe === `Daily at ${hhmm(due)}`), "Mini to move the trigger");
    await snap(page, "builder-jobs-app");
  });

  await check("it runs on time with the window closed, and shows its work when it is opened again", async () => {
    const id = (await row()).appId;
    await page.goto("about:blank");
    const ran = await until(async () => (await row()).triggers.find((x) => x.id === "job-daily-summary" && x.lastAt), "the run", 90000);
    assert.equal(ran.lastStatus, "ok");
    assert.ok(Math.abs(ran.lastAt - due) < 5000, `it ran ${ran.lastAt - due} ms from its time`);
    assert.ok(asked.includes("job Sum up: Drafted the budget"), asked.join(", "));
    await page.goto(t.host.url);
    app = await until(() => page.frames().find((f) => f.url().includes(`/apps/${id}`)), "the app to come back", 8000).catch(() => null);
    if (!app) await openApp(id);
    await app.locator("#summaries").getByText(SUMMARY).waitFor();
    await panel().getByText(/Summed up 1 entry/).first().waitFor();
    await snap(page, "builder-jobs-after");
  });
} finally {
  await t.close();
  model.close();
}
done();
