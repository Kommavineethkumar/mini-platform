// An app made in Builder reads what the person keeps in other apps (docs/design/builder-cross-app-data.md), in Mini's own shell on
// the real host: a note, a Board task, a Schedule event and files are made through those apps' own actions; Builder's planner is shown
// the reads that fit, the person presses Allow in the thread, adds the app, and it shows the real data. A stand-in on this computer
// answers for the AI model. builder-reads-apps.api.e2e.mjs is the same story with no browser.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder-reads-apps.e2e.mjs      (about half a minute)
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const ASK = "My day on one page: my notes, my tasks, my meetings and the files in the Trip folder.";
const READS = ["notes.list.v1", "teamboard.tasks.list.v1", "schedule.events.list.v1", "files.list.v1"];
const PLAN = `APP: My Day - notes, tasks, meetings and files on one page.
FOR: One person who keeps these in Mini.
DATA: Nothing of its own.
FEATURES:
1. Four lists, read when the app opens and with Refresh.
SCREEN: One view: Notes, Tasks, Meetings, Files.
MINI: mini.use of ${READS.join(", ")}. Permissions: none.
STYLE: layout=single, accent=teal, density=regular, type=sans
DONE WHEN:
- Each list shows what is kept, or one line saying what would show there.`;
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>My Day</title></head>
<body><main class="page"><div class="toolbar"><h1 class="grow">My Day</h1><button id="refresh" class="button">Refresh</button></div>
<section class="panel"><h2>Notes</h2><ul id="notes" class="list"></ul></section>
<section class="panel"><h2>Tasks</h2><ul id="tasks" class="list"></ul></section>
<section class="panel"><h2>Meetings</h2><ul id="events" class="list"></ul></section>
<section class="panel"><h2>Files in Trip</h2><ul id="files" class="list"></ul></section></main>
<script>
function fill(id, lines, none) {
  const ul = document.getElementById(id);
  ul.replaceChildren();
  for (const text of lines.length ? lines : [none]) { const li = document.createElement("li"); li.className = "item"; li.textContent = text; ul.append(li); }
}
async function part(id, none, read) {
  try { fill(id, await read(), none); } catch (e) { fill(id, [], none + " " + e.message); }
}
function load() {
  part("notes", "Your notes show here.", async function () { return (await mini.use("notes.list.v1", { limit: 5 })).notes.map(function (n) { return n.title; }); });
  part("tasks", "Your tasks show here.", async function () { return (await mini.use("teamboard.tasks.list.v1", {})).tasks.map(function (t) { return t.title + " (" + t.column + (t.due ? ", due " + t.due : "") + ")"; }); });
  part("events", "Your meetings show here.", async function () { return (await mini.use("schedule.events.list.v1", {})).events.map(function (e) { return e.start.slice(11) + " " + e.title; }); });
  part("files", "The files show here.", async function () { return (await mini.use("files.list.v1", { path: "Trip" })).entries.map(function (f) { return f.name; }); });
}
document.getElementById("refresh").addEventListener("click", load);
load();
</script></body></html>`;
const BUILD = `@@SAY I made My Day: your notes, tasks, meetings and files on one page.
@@APP
{"name":"My Day","description":"Notes, tasks, meetings and files on one page.","icon":"calendar","permissions":[]}
@@END
${HTML}`;

const asked = {};
const model = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const { messages = [], stream } = JSON.parse(body || "{}");
    const first = String(messages[0]?.content ?? "");
    const kind = /product planner/.test(first) ? "plan" : /careful reviewer/.test(first) || /You draw /.test(first) ? "review" : "build";
    asked[kind] ??= String(messages.at(-1)?.content ?? "");
    const text = { plan: PLAN, review: "@@OK", build: BUILD }[kind];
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
const act = async (action, input) => { const r = await api("POST", "/api/v1/actions/invoke", { action, input }); assert.equal(r.status, "ok", JSON.stringify(r)); return r.output; };
const until = async (fn, what, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
};
const pad = (n) => String(n).padStart(2, "0");
const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
const day = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;

try {
  await api("POST", "/api/v1/models/providers", { id: "stand", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["m1"], default: true });
  let page, app;
  const list = (id) => app.locator(`#${id} li`).allTextContents();
  const myDay = async () => (await api("GET", "/api/v1/apps")).find((a) => (a.name ?? a.manifest?.name) === "My Day");
  const openApp = async () => {
    const { id } = await myDay();
    await page.getByRole("button", { name: /All apps/ }).first().click();
    await page.getByRole("dialog").getByText("My Day").first().click();
    app = await until(() => page.frames().find((f) => !f.isDetached() && f.url().includes(`/apps/${id}`)), "the app's frame");
  };

  await check("the person keeps a note, a task, a meeting and files, each in its own app", async () => {
    for (const id of ["notes", "teamboard", "schedule", "files"]) await t.host.install(`dev.mini.${id}`);
    await act("notes.create.v1", { text: "Packing for Goa\nSunscreen, charger" });
    await act("teamboard.task.create.v1", { title: "Book the taxi", column: "To do", due: day });
    mkdirSync(join(t.host.workspace, "Trip"));
    for (const [name, text] of [["Tickets.txt", "PNR"], ["Budget.csv", "what,cost\nTaxi,900\n"]]) writeFileSync(join(t.host.workspace, "Trip", name), text);
    // Schedule makes an event in its own view, so it is opened once.
    const s = await t.open("dev.mini.schedule", { w: 1000, h: 700 });
    await s.frame.locator(".day-head").first().waitFor();
    await s.page.evaluate((a) => window.__shell.send({ type: "command", name: "schedule.event.create.v1", id: "e1", args: a }), { title: "Call the hotel", date: day, time: "10:30", minutes: 30 });
    const made = await (await s.page.waitForFunction(() => window.__shell.messages.find((m) => m.type === "commandResult" && m.re === "e1"))).jsonValue();
    assert.equal(made.output?.created, true, JSON.stringify(made));
    await until(async () => (await act("schedule.events.list.v1", {})).events.length === 1, "the event to be saved");
    await s.page.close();
    // In a workspace of the person's own every event is private: another app reads "A private event" until they allow its words.
    const settings = await api("GET", "/api/v1/apps/dev.mini.schedule/settings");
    await api("PUT", "/api/v1/apps/dev.mini.schedule/settings", { ...(settings.values ?? settings), chatReadsPrivate: true });
  });

  await check("the planner is shown the reads that fit the sentence, and nothing is kept before Allow", async () => {
    const opened = await t.open("dev.mini.builder", { w: 1300, h: 760, shell: "Builder" });
    page = opened.page;
    const b = opened.frame, box = b.locator("textarea").first();
    await box.fill(ASK);
    await box.press("Enter");
    const allow = b.getByRole("button", { name: "Allow", exact: true });
    await b.getByText(/This lets the app read "List notes" from Notes/).first().waitFor({ timeout: 60000 });
    const plan = asked.plan.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2, l.indexOf(" (")));
    for (const id of READS) assert.ok(plan.includes(id), `${id} is not in what the planner was shown: ${plan.join(", ")}`);
    const words = await b.locator("body").textContent();
    for (const w of ['"List team board tasks" from Board', '"Read my schedule" from Schedule', '"List workspace files" from Files', "It can only read"]) assert.ok(words.includes(w), `the question does not say ${w}`);
    assert.equal(await b.getByText("I made My Day").count(), 0);
    await snap(page, "builder-reads-allow");
    await allow.click();
    await b.getByText("I made My Day").first().waitFor({ timeout: 60000 });
    await b.getByRole("button", { name: /^Publish/ }).first().click();
    await b.getByRole("button", { name: "Add to my Mini" }).click();
  });

  await check("Mini says what the app reads, and it is allowed exactly that", async () => {
    const dialog = page.getByRole("dialog").first();
    await dialog.getByText(/^Add My Day/).first().waitFor({ timeout: 60000 });
    await snap(page, "builder-reads-review");
    await dialog.getByRole("button").last().click();
    const row = await until(myDay, "the app to be added");
    const invoke = (row.manifest?.capabilities ?? []).filter((c) => c.id === "actions.invoke");
    assert.deepEqual(invoke.map((c) => c.actions), [READS]);
    const close = dialog.getByRole("button", { name: "Done" });
    if (await close.isVisible().catch(() => false)) await close.click();
  });

  await check("opened, it shows the real note, task, meeting and files", async () => {
    if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
    await openApp();
    await until(async () => (await list("notes")).length && (await list("files")).length && (await list("tasks")).length && (await list("events")).length, "the lists");
    const tasks = await list("tasks"); // a new board has starter tasks too
    assert.ok(tasks.includes(`Book the taxi (To do, due ${day})`), tasks.join(" | "));
    const all = { notes: await list("notes"), events: await list("events"), files: (await list("files")).sort() };
    assert.deepEqual(all, { notes: ["Packing for Goa"], events: ["10:30 Call the hotel"], files: ["Budget.csv", "Tickets.txt"] });
    await snap(page, "builder-reads-light");
  });

  await check("Refresh shows what changed since, and a folder that is gone leaves the others standing", async () => {
    await act("notes.create.v1", { text: "Ask about late checkout" });
    await api("POST", "/api/v1/actions/invoke", { action: "files.rename.v1", input: { path: "Trip", name: "Goa" } });
    await app.getByRole("button", { name: "Refresh" }).click();
    await until(async () => (await list("notes")).includes("Ask about late checkout"), "the new note");
    await until(async () => /^The files show here\. /.test((await list("files"))[0] ?? ""), "the folder's empty state");
    assert.ok((await list("tasks")).some((t) => t.startsWith("Book the taxi")));
    await api("POST", "/api/v1/actions/invoke", { action: "files.rename.v1", input: { path: "Goa", name: "Trip" } });
  });

  await check("the same in the dark", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await app.getByRole("button", { name: "Refresh" }).click();
    await until(async () => (await list("files")).length === 2, "the files again");
    await snap(page, "builder-reads-dark");
  });
} finally {
  await t.close();
  model.close();
}
done();
