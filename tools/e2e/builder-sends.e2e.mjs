// An app made in Builder that adds to the person's other apps with `mini.send` (docs/design/builder-app-sends.md), for real: one
// `mini serve`, Mini's own window in Chromium, Notes and Board. Lee, who has no account, turns the Labs switch on, has the app made,
// adds it, and presses "Add to my tasks" and "Save as a note": Mini's dialog shows what is sent, nothing is there before it is
// confirmed, and then it is in Board and Notes. Cancel adds nothing, an app remembered for tasks ("Always use this") does not skip the
// dialog, and a script with no press gets nowhere.
//   CHROME=/path/to/chromium node tools/e2e/builder-sends.e2e.mjs [--binary target/debug/mini] [--packages packages/.local] [--out DIR]
// The three apps come from the built packages (`node tools/build-js.mjs`), so a binary built earlier will do.
// Not exercised: a model writing the app (a stand-in on this computer answers with a fixed page).
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILDER, check, must, plan, run, sleep, standIn, team, until, written } from "./builder-rig.mjs";

const at = process.argv.indexOf("--packages");
const packages = at > 0 ? resolve(process.argv[at + 1]) : join(resolve(dirname(fileURLToPath(import.meta.url)), "../.."), "packages/.local");
const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", NAME = "Follow ups";

// The app: people to call, each with the two buttons. What was sent is marked on the record, as the model is told to do.
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${NAME}</title></head><body><main class="page"><h1>${NAME}</h1>
<ul id="list" class="list"></ul><p id="says" class="muted" role="status"></p></main>
<script type="application/json" data-mini-tables>{"calls":{"one":"call","title":"who","fields":{"who":"text!","about":"text","task":"text","note":"text"}}}</script>
<script>
const calls = mini.table("calls"), list = document.getElementById("list"), says = document.getElementById("says");
if (!calls.all().length) { calls.add({ who: "Call Asha about the lease", about: "She has the new terms." }); calls.add({ who: "Call Ravi", about: "Desk by the window." }); }
function button(o, field, label, kind, item) {
  if (o[field]) { const done = document.createElement("span"); done.className = "muted"; done.textContent = o[field]; return done; }
  const b = document.createElement("button"); b.className = "button"; b.textContent = label;
  b.addEventListener("click", async () => {
    const out = await mini.send(kind, item);
    if (out.sent) calls.update(o.id, { [field]: out.mark });
    says.textContent = out.text;
  });
  return b;
}
function draw() {
  list.replaceChildren(...calls.all().map((o) => {
    const li = document.createElement("li"); li.className = "item";
    const who = document.createElement("span"); who.className = "grow"; who.textContent = o.who;
    li.append(who, button(o, "task", "Add to my tasks", "task", { title: o.who, notes: o.about, due: "2026-12-28" }), button(o, "note", "Save as a note", "note", { title: o.who, text: o.about }));
    return li;
  }));
}
calls.onChange(draw); draw();
</script></body></html>`;

await run(async () => {
  const { all: [lee, asha] } = await team(["Lee", "Asha"]);
  let id;
  const install = async (p, app) => {
    const r = await p.call("POST", "/apps/install", { source: { kind: "file", path: join(packages, `${app}.minipkg`) } });
    if (r.status === "review") await p.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.map((c) => c.id) });
  };
  const ask = async (p, action, input = {}) => { const r = await p.call("POST", "/actions/invoke", { action, input }); must(r.status === "ok", `${action}: ${JSON.stringify(r).slice(0, 300)}`); return r.output; };
  // A board of one's own starts with a few example tasks; only what this app sends counts here.
  const tasks = async (p) => (await ask(p, "teamboard.tasks.list.v1")).tasks.filter((t) => t.title.startsWith("Call "));
  const notes = async (p) => (await ask(p, "notes.list.v1", { limit: 50 })).notes;
  const app = (p) => p.frame(id);
  const row = (p, who) => app(p).locator("#list li").filter({ hasText: who });
  /** What a part of the page says, as it is seen. */
  const words = async (part) => (await part.allInnerTexts()).join(" ");
  const gone = (p) => until("the dialog to close", async () => (await p.view.locator(".ic").count()) === 0);
  /** Has the app made with the switch on, adds it to this Mini and opens it. */
  const make = async (p) => {
    await p.build("People I have to call, with a button that adds one to my tasks and one that saves a note", [plan(NAME), written(NAME, page)], 1);
    const b = p.frame(BUILDER);
    await p.picture(`1-made-${p.name}`);
    await b.getByRole("button", { name: "Publish", exact: true }).click();
    const panel = b.getByRole("dialog", { name: "Publish" });
    await panel.waitFor();
    // The first few are in sight, the rest one press away.
    const more = panel.getByRole("button", { name: /more things? it does in Mini/ });
    if (await more.count()) await more.click();
    const says = (await words(panel)).replace(/\s+/g, " ");
    must(says.includes("It can hand a task, a note or an event to another app. Mini asks you each time."), `the panel says: ${says}`);
    await p.picture(`2-publish-${p.name}`);
    await panel.getByRole("button", { name: "Add to my Mini" }).click();
    id = await p.adds(NAME);
    await p.says("is ready");
    await p.press(`Open ${NAME}`);
    await until("the app to open", async () => (await row(p, "Call Asha").count()) === 1);
  };

  await check("Lee turns the switch on and has the app made; what it may do is said before it is added, with nothing sent from the preview", async () => {
    for (const x of [BUILDER, BOARD, NOTES]) await install(lee, x);
    await lee.call("POST", "/models/providers", standIn);
    await lee.call("PUT", `/apps/${BUILDER}/settings`, { labsSends: true });
    await lee.view.reload();
    await lee.view.getByRole("button", { name: "Skip for now" }).click();
    await make(lee);
    must((await tasks(lee)).length === 0, "a task was there before anything was pressed");
  });

  await check("a script with no press gets nowhere: no dialog, and the app is told why", async () => {
    await app(lee).evaluate(() => { document.querySelector("#list button").click(); });
    await until("the sentence", async () => (await words(app(lee).locator("#says"))) === "Something is sent only when you press a button for it.");
    must((await lee.view.locator(".ic").count()) === 0, "a dialog opened");
  });

  await check("Add to my tasks: Mini's dialog names the app and the task, and Cancel adds nothing", async () => {
    await row(lee, "Call Asha").getByRole("button", { name: "Add to my tasks" }).click();
    await until("the dialog", () => lee.view.locator(".ic").isVisible());
    const says = (await words(lee.box())).replace(/\s+/g, " ");
    for (const part of [`From ${NAME}`, "Call Asha about the lease", "She has the new terms.", "Board"]) must(says.includes(part), `the dialog does not say "${part}": ${says}`);
    await lee.picture("3-dialog-task-light");
    await lee.press("Cancel");
    await gone(lee);
    await sleep(500);
    must((await tasks(lee)).length === 0, "Cancel added a task");
    must((await words(app(lee).locator("#says"))) === "", "the app says something after Cancel");
    must((await row(lee, "Call Asha").getByRole("button", { name: "Add to my tasks" }).count()) === 1, "the app took Cancel for sent");
  });

  await check("confirmed, the task is in Board with its notes and due day, and the app says Added to Board, also when it is opened again", async () => {
    await row(lee, "Call Asha").getByRole("button", { name: "Add to my tasks" }).click();
    await until("the dialog", () => lee.view.locator(".ic").isVisible());
    must((await tasks(lee)).length === 0, "the task was added before it was confirmed");
    // Mini asks every time for what a made app sends, so its dialog has nothing to remember.
    must((await lee.box().getByRole("switch").count()) === 0, "the dialog offers to remember the choice");
    await lee.press("Send");
    const [task] = await until("the task", async () => { const t = await tasks(lee); return t.length && t; });
    must(task.title === "Call Asha about the lease" && task.due === "2026-12-28", JSON.stringify(task));
    await until("the mark", async () => (await words(row(lee, "Call Asha"))).includes("Added to Board"));
    await lee.picture("4-task-added-light");
    await lee.view.reload();
    await until("the app again", async () => { if (!app(lee)) await lee.view.getByRole("button", { name: NAME, exact: true }).first().click(); return (await words(row(lee, "Call Asha"))).includes("Added to Board"); });
  });

  await check("with Board remembered for tasks from another app, the next press still asks, and Cancel still adds nothing", async () => {
    // What "Always use this" keeps when another app of Mini's sends a task.
    const board = (await lee.call("GET", "/intents?intent=create.task&context=current")).handlers.find((h) => h.appId === BOARD).id;
    await lee.call("PUT", "/settings", { "intents.defaults": { "create.task": board } });
    await row(lee, "Call Ravi").getByRole("button", { name: "Add to my tasks" }).click();
    await until("the dialog", () => lee.view.locator(".ic").isVisible());
    await lee.press("Cancel");
    await gone(lee);
    await sleep(500);
    must((await tasks(lee)).length === 1, "a remembered choice added a task by itself");
  });

  await check("Save as a note puts the note in Notes, in dark mode too", async () => {
    const before = (await notes(lee)).length;
    await lee.view.emulateMedia({ colorScheme: "dark" });
    await row(lee, "Call Ravi").getByRole("button", { name: "Save as a note" }).click();
    await until("the dialog", () => lee.view.locator(".ic").isVisible());
    const says = (await words(lee.box())).replace(/\s+/g, " ");
    for (const part of [`From ${NAME}`, "Call Ravi", "Desk by the window.", "Notes"]) must(says.includes(part), `the dialog does not say "${part}": ${says}`);
    await lee.picture("5-dialog-note-dark");
    await lee.press("Send");
    const now = await until("the note", async () => { const n = await notes(lee); return n.length > before && n; });
    must(now.length === before + 1 && JSON.stringify(now).includes("Call Ravi"), JSON.stringify(now).slice(0, 300));
    await until("the mark", async () => (await words(row(lee, "Call Ravi"))).includes("Added to Notes"));
    await lee.picture("6-note-added-dark");
    await lee.view.emulateMedia({ colorScheme: "light" });
  });

  await check("Asha, in a team workspace, adds one to the team's board the same way", async () => {
    await install(asha, BOARD); // the rig gave her Builder
    await asha.call("PUT", `/apps/${BUILDER}/settings`, { labsSends: true });
    await asha.view.reload();
    await make(asha);
    await row(asha, "Call Asha").getByRole("button", { name: "Add to my tasks" }).click();
    await until("the dialog", () => asha.view.locator(".ic").isVisible());
    must((await tasks(asha)).length === 0, "the task was added before it was confirmed");
    await asha.press("Send");
    await until("the task", async () => (await tasks(asha)).some((t) => t.title === "Call Asha about the lease"));
    await until("the mark", async () => (await words(row(asha, "Call Asha"))).includes("Added to Board"));
  });

  await check("About this app says it too", async () => {
    await lee.view.getByRole("button", { name: "Builder", exact: true }).first().click();
    const b = await until("Builder", () => lee.frame(BUILDER));
    // Mini was opened again since, and Builder opens on the list of apps.
    await b.getByText(NAME, { exact: true }).first().click();
    await b.getByRole("button", { name: "More", exact: true }).first().click();
    await b.getByRole("menuitem", { name: "About this app" }).click();
    await until("the line", async () => (await words(b.locator("body"))).includes("It can hand a task, a note or an event to another app."));
    await lee.picture("7-about");
  });
});
