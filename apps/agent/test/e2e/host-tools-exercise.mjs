// Calls every action a real Mini host offers, once, on a throwaway profile with harmless inputs, and writes what each
// one answered. Nothing here reaches the person's own Mini: the host is a fresh process on a temp profile with a fake
// HOME, a keyfile keystore and no login shell (host-tools-lib.mjs).
//   node apps/agent/test/e2e/host-tools-exercise.mjs <out.json>
//
// The caller is the shell (the person), so no approval is asked: this checks that each action runs and answers in its
// declared shape, not the approval path (host-stellar-approval.e2e.mjs covers that).
import { readdirSync, existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHost, outPath, root, verdict } from "./host-tools-lib.mjs";
import { idsIn, inOrder, inputFor, judged } from "./host-tools-plan.mjs";

const log = (...a) => console.log("[host-tools-exercise]", ...a);
const outFile = outPath(process.argv[2], "host-tools-exercise");

/** Refusals that are the point of the call, with what the error must say. Everything else must answer ok. */
const EXPECTED = {
  "agent.run.get.v1": /no run/i,
  "agent.run.cancel.v1": /no run/i,
  "agent.run.pause.v1": /no run/i,
  "agent.run.steer.v1": /no run/i,
  "agent.run.board.v1": /no run/i,
  "agent.chat.fork.v1": /chat does not exist/i,
  "agent.conversations.read.v1": /no longer there/i,
  "agent.skill.read.v1": /no skill called/i,
  "checkin.check.preview.v1": /team workspace/i,
  "checkin.check.save.v1": /depends on/i,
  "checkin.check.pause.v1": /no such check/i,
  "checkin.check.approve.v1": /no such check/i,
  "focus.session.complete.v1": /no active focus block/i,
  "recipes.routine.run.v1": /no routine/i,
  "recipes.note.run.v1": /add steps under/i,
  "moldable.notebook.run.v1": /nothing to run/i,
  "sysmon.cache.open.v1": /needs the Mini window/i,
  "terminal.input.v1": /does not exist/i,
};

/** Actions that start a model run; exercised by the agent-driven run instead, where a provider is registered. */
const MODEL_RUNS = new Set(["agent.ask.v1", "agent.delegate.v1", "agent.delegate.parallel.v1", "agent.bot.trigger.v1", "agent.bot.test.v1", "agent.bot.replay.v1", "agent.bot.work.v1"]);

/** Not called with an input nobody looked at: these would run a program, end or replace this host. */
const NOT_CALLED = /^platform\.(command|update|quit|restart)/;
/** The host asks the person before these, and nobody is here to answer. */
const ASKS_FIRST = new Set(["vault.login.save.v1"]);

/** The first string `id` anywhere in an output. */
const idIn = (v, depth = 0) => {
  if (!v || typeof v !== "object" || depth > 4) return undefined;
  if (typeof v.id === "string") return v.id;
  for (const x of Array.isArray(v) ? v : Object.values(v)) {
    const id = idIn(x, depth + 1);
    if (id) return id;
  }
  return undefined;
};

const today = new Date().toISOString().slice(0, 10);

/**
 * Inputs by action id (without the `.v1`). A function gets what earlier calls returned (`made[action]` is that
 * action's output) and may return undefined to say the call it depends on did not give it what it needs.
 * Order matters: a thing is made before it is read, changed and removed.
 */
const PLAN = [
  // ---- files and editor (inside the seeded workspace folder)
  ["files.list", {}],
  ["editor.write", { path: "scratch/edit.md", content: "# edit", createDirs: true }],
  ["files.create", { path: "scratch/hello.txt", content: "hello" }],
  ["files.read", { path: "scratch/hello.txt" }],
  ["files.write", { path: "scratch/hello.txt", content: "hello again", checkpoint: true }],
  ["files.search", { query: "hello" }],
  ["files.checkpoint.create", { path: "scratch/hello.txt", label: "exercise" }],
  ["files.checkpoint.list", {}],
  ["files.checkpoint.diff", (m) => (idIn(m["files.checkpoint.create"]) ? { id: idIn(m["files.checkpoint.create"]) } : undefined)],
  ["files.checkpoint.restore", (m) => (idIn(m["files.checkpoint.create"]) ? { id: idIn(m["files.checkpoint.create"]) } : undefined)],
  ["files.rename", { path: "scratch/hello.txt", name: "renamed.txt" }],
  ["files.bookmark.add", { path: "scratch" }],
  ["files.bookmark.list", {}],
  ["files.bookmark.remove", { path: "scratch" }],
  ["files.widget.recent", {}],
  ["files.widget.checkpoints", {}],
  ["editor.read", { path: "scratch/edit.md" }],
  ["editor.files.recent", {}],
  ["editor.widget.project", {}],
  // ---- notes
  ["notes.create", { text: "Exercise note\nbody" }],
  ["notes.list", {}],
  ["notes.search", { query: "Exercise" }],
  ["notes.get", (m) => (idIn(m["notes.create"]) ? { id: idIn(m["notes.create"]) } : undefined)],
  ["notes.update", (m) => (idIn(m["notes.create"]) ? { id: idIn(m["notes.create"]), text: "Exercise note\nchanged", pinned: true } : undefined)],
  ["notes.revisions.list", (m) => (idIn(m["notes.create"]) ? { id: idIn(m["notes.create"]) } : undefined)],
  ["notes.revisions.restore", (m) => {
    const id = idIn(m["notes.create"]);
    const rev = idIn(m["notes.revisions.list"]);
    return id && rev ? { id, revisionId: rev } : undefined;
  }],
  ["notes.widget.pinned", {}],
  ["notes.widget.recent", {}],
  ["notes.delete", (m) => (idIn(m["notes.create"]) ? { id: idIn(m["notes.create"]) } : undefined)],
  ["notes.trash.list", {}],
  ["notes.restore", (m) => (idIn(m["notes.create"]) ? { id: idIn(m["notes.create"]) } : undefined)],
  // ---- agent (no model call)
  ["agent.memory.remember", { text: "Exercise fact: the test colour is teal.", scope: "person", type: "fact" }],
  ["agent.memory.recall", { query: "test colour" }],
  ["agent.memory.files", { op: "list" }],
  ["agent.memory.forget", (m) => (idIn(m["agent.memory.remember"]) ? { id: idIn(m["agent.memory.remember"]) } : { text: "Exercise fact: the test colour is teal." })],
  ["agent.bot.create", { title: "Exercise bot", botInstructions: "Say hello.", botMode: "read" }],
  ["agent.bots.list", {}],
  ["agent.bot.state", (m) => (idIn(m["agent.bot.create"]) ? { conversationId: idIn(m["agent.bot.create"]), op: "list" } : undefined)],
  ["agent.bot.runs", (m) => (idIn(m["agent.bot.create"]) ? { botId: idIn(m["agent.bot.create"]) } : undefined)],
  ["agent.bot.export", {}],
  ["agent.bot.import", (m) => (m["agent.bot.export"] ? { pack: m["agent.bot.export"].pack ?? m["agent.bot.export"], dryRun: true } : undefined)],
  ["agent.bot.deadletter", { op: "list" }],
  ["agent.bot.picture", (m) => (idIn(m["agent.bot.create"]) ? { botId: idIn(m["agent.bot.create"]) } : undefined)],
  ["agent.runs.list", {}],
  ["agent.conversations.list", {}],
  ["agent.conversations.search", { q: "exercise" }],
  ["agent.conversations.read", { id: "conv_does_not_exist" }],
  ["agent.run.get", { task: "run_does_not_exist" }],
  ["agent.run.cancel", { task: "run_does_not_exist" }],
  ["agent.run.pause", { task: "run_does_not_exist" }],
  ["agent.run.steer", { task: "run_does_not_exist", text: "stop" }],
  ["agent.run.board", { task: "run_does_not_exist", edits: [{ id: "exercise-edit-1", by: { id: "exercise", name: "Exercise" }, at: Date.now(), kind: "change", step: "s1", before: "Old", after: "New" }] }],
  ["agent.chat.fork", { conversationId: "conv_does_not_exist" }],
  ["agent.skill.read", { name: "does-not-exist" }],
  ["agent.widget.runs", {}],
  ["agent.widget.needs", {}],
  ["agent.widget.bots", {}],
  // ---- browser (stored data only; page actions need a view)
  ["browser.tabs.list", {}],
  // edit and dissolve ride on the same call (one row per action): the host must accept the widened input.
  ["browser.tabs.group", { groups: [], edit: [], dissolve: [] }],
  ["browser.history.search", { q: "example" }],
  ["browser.bookmark.add", { url: "https://example.com/", title: "Example" }],
  ["browser.bookmarks.list", {}],
  ["browser.icons", { urls: ["https://example.com/"] }],
  ["browser.bookmarks.import", { html: '<DL><DT><A HREF="https://example.org/">Example Org</A></DL>', dryRun: false }],
  ["browser.bookmarks.import.undo", (m) => {
    const o = m["browser.bookmarks.import"];
    const batch = o?.batch ?? o?.batchId ?? idIn(o);
    return typeof batch === "string" ? { batch } : undefined;
  }],
  ["browser.snooze.wake", {}],
  ["browser.widget.tabs", {}],
  ["browser.widget.recent", {}],
  ["builder.draft.create", { sentence: "A tracker for the books I read" }],
  ["builder.widget.drafts", {}],
  ["canvas.widget.boards", {}],
  // ---- capital
  ["capital.hour.plan", { category: "Learning", date: today, intention: "Exercise the tools", startTime: "09:00", workMode: "human" }],
  ["capital.hour.list", { date: today }],
  ["capital.hour.close", (m) => (idIn(m["capital.hour.plan"]) ? { id: idIn(m["capital.hour.plan"]), actualActivity: "Exercised", energy: "High", focus: 4, interruptions: 0, score: 4 } : undefined)],
  ["capital.backlog.add", { category: "Learning", energy: "Low", minutes: 30, title: "Exercise backlog item" }],
  ["capital.backlog.list", {}],
  ["capital.backlog.update", (m) => (idIn(m["capital.backlog.add"]) ? { id: idIn(m["capital.backlog.add"]), title: "Exercise backlog item (edited)" } : undefined)],
  ["capital.backlog.complete", (m) => (idIn(m["capital.backlog.add"]) ? { id: idIn(m["capital.backlog.add"]) } : undefined)],
  ["capital.task.queue", { title: "Exercise queued task" }],
  ["capital.task.list", {}],
  ["capital.task.update", (m) => (idIn(m["capital.task.queue"]) ? { id: idIn(m["capital.task.queue"]), status: "cancelled" } : undefined)],
  ["capital.analytics.weekly", { date: today }],
  ["capital.widget.next", {}],
  ["capital.widget.weekly", {}],
  ["capital.backup.export", {}],
  ["capital.backup.import", (m) => (m["capital.backup.export"] ? { backup: m["capital.backup.export"].backup ?? m["capital.backup.export"] } : undefined)],
  ["capital.promote.teamboard", { title: "Exercise promoted task" }],
  ["capital.backlog.delete", (m) => (idIn(m["capital.backlog.add"]) ? { id: idIn(m["capital.backlog.add"]) } : undefined)],
  ["capital.hour.delete", (m) => (idIn(m["capital.hour.plan"]) ? { id: idIn(m["capital.hour.plan"]) } : undefined)],
  // ---- checkin (no portal account on this profile: the external ones must refuse, not send)
  ["checkin.draft", {}],
  ["checkin.widget.latest", {}],
  ["checkin.check.list", {}],
  ["checkin.check.preview", { time: "09:00", timeZone: "UTC", weekday: 1 }],
  ["checkin.check.save", (m) => {
    const hash = m["checkin.check.preview"]?.previewHash ?? m["checkin.check.preview"]?.hash;
    return hash ? { previewHash: hash, time: "09:00", timeZone: "UTC", weekday: 1 } : undefined;
  }],
  ["checkin.check.pause", { checkId: "check_does_not_exist", paused: true }],
  ["checkin.check.run", { checkId: "check_does_not_exist" }],
  ["checkin.check.approve", { checkId: "check_does_not_exist", period: "2026-W01" }],
  ["checkin.check.remove", { checkId: "check_does_not_exist" }],
  ["checkin.post", { health: "on_track", done: "Exercise only" }],
  // ---- dashboard
  ["dashboard.widgets.list", {}],
  ["dashboard.widget.activity", {}],
  ["dashboard.widget.add", { action: "notes.list.v1", template: "list", title: "Exercise widget" }],
  ["dashboard.tile.add", { app: "dev.mini.notes", kind: "action", action: "notes.list.v1", label: "Exercise tile" }],
  ["dashboard.layout.apply", { items: [{ widget: "builtin:clock", size: "m" }], name: "Exercise layout" }],
  // ---- focus
  ["focus.presets.list", {}],
  ["focus.session.start", { title: "Exercise session", minutes: 15 }],
  ["focus.session.status", {}],
  ["focus.session.pause", {}],
  ["focus.session.resume", {}],
  ["focus.widget.active", {}],
  ["focus.session.cancel", {}],
  ["focus.session.complete", {}],
  ["focus.session.alarm", {}],
  ["focus.session.digest", { days: 1 }],
  ["focus.digest.list", {}],
  ["focus.presets.save", (m) => {
    const presets = m["focus.presets.list"]?.presets;
    return Array.isArray(presets) ? { presets, expectedPresets: presets } : undefined;
  }],
  // ---- moldable
  ["moldable.pages.list", {}],
  ["moldable.page.write", { title: "Exercise", markdown: "# Exercise\n\n1 + 2" }],
  ["moldable.page.read", { title: "Exercise" }],
  ["moldable.search", { query: "Exercise" }],
  ["moldable.eval", { source: "1 + 2" }],
  ["moldable.examples.run", { page: "Exercise" }],
  ["moldable.widget.recent", {}],
  // ---- portal, reader
  ["portal.widget.approvals", {}],
  ["portal.widget.organisation", {}],
  ["reader.library.list", {}],
  ["reader.prefs.get", {}],
  ["reader.prefs.save", { mode: "auto" }],
  ["reader.progress.save", { path: "scratch/none.pdf", page: 1, pages: 2 }],
  ["reader.forget", { path: "scratch/none.pdf" }],
  ["reader.widget.continue", {}],
  // ---- recipes (nothing is run headless: a recipe may call any other action)
  ["recipes.list", {}],
  ["recipes.routines.list", {}],
  ["recipes.routine.list", {}],
  ["recipes.activity", { day: "today" }],
  ["recipes.widget.next", {}],
  ["recipes.save", { recipe: { id: "exercise-recipe", title: "Exercise recipe", description: "Lists notes.", icon: "📝", category: "other", inputs: [], prompt: "", steps: [{ action: "notes.list.v1", input: {} }], apps: ["dev.mini.notes"], actions: ["notes.list.v1"], mode: "read" } }],
  ["recipes.run", (m) => (m["recipes.save"] ? { id: idIn(m["recipes.save"]) ?? "exercise-recipe", headless: true } : undefined)],
  ["recipes.routine.create", (m) => (m["recipes.save"] ? { recipeId: idIn(m["recipes.save"]) ?? "exercise-recipe", label: "Exercise routine", daily: "03:00", enabled: false, notify: "none" } : undefined)],
  ["recipes.routine.pause", (m) => (idIn(m["recipes.routine.create"]) ? { id: idIn(m["recipes.routine.create"]) } : undefined)],
  ["recipes.routine.resume", (m) => (idIn(m["recipes.routine.create"]) ? { id: idIn(m["recipes.routine.create"]) } : undefined)],
  ["recipes.routine.pause", (m) => (idIn(m["recipes.routine.create"]) ? { id: idIn(m["recipes.routine.create"]) } : undefined)],
  ["recipes.routine.delete", (m) => (idIn(m["recipes.routine.create"]) ? { id: idIn(m["recipes.routine.create"]) } : undefined)],
  ["recipes.delete", (m) => (m["recipes.save"] ? { id: idIn(m["recipes.save"]) ?? "exercise-recipe" } : undefined)],
  ["recipes.routine.fire", { routineId: "routine_does_not_exist", manual: true }],
  ["recipes.routine.run", { id: "routine_does_not_exist" }],
  ["recipes.trigger.event", { event: "exercise.nothing" }],
  // ---- remote, schedule, sysmon
  ["remote.status", {}],
  ["remote.widget.status", {}],
  ["remote.pin", { appId: "dev.mini.notes", actionId: "notes.list.v1", pinned: false }],
  ["schedule.widget.next", {}],
  ["schedule.events.list", {}],
  ["sysmon.snapshot", {}],
  ["sysmon.report", {}],
  ["sysmon.widget.summary", {}],
  ["sysmon.widget.groups", {}],
  ["sysmon.cache.open", {}],
  ["sysmon.cache.clear", {}],
  // ---- teamboard (the local personal board)
  ["teamboard.projects.list", {}],
  ["teamboard.fields.list", {}],
  ["teamboard.personal.work", {}],
  ["teamboard.task.create", { title: "Exercise task" }],
  ["teamboard.tasks.list", {}],
  ["teamboard.task.update", (m) => (idIn(m["teamboard.task.create"]) ? { id: idIn(m["teamboard.task.create"]), title: "Exercise task (edited)" } : undefined)],
  ["teamboard.task.comment", (m) => (idIn(m["teamboard.task.create"]) ? { id: idIn(m["teamboard.task.create"]), body: "Exercise comment" } : undefined)],
  ["teamboard.project.people", {}],
  ["teamboard.widget.due", {}],
  ["teamboard.widget.mine", {}],
  ["teamboard.task.delete", (m) => (idIn(m["teamboard.task.create"]) ? { id: idIn(m["teamboard.task.create"]) } : undefined)],
  // ---- terminal (never starts a shell: only an input to a session that does not exist), vault, voice
  ["terminal.sessions", {}],
  ["terminal.widget.sessions", {}],
  ["terminal.input", { sessionId: "session_does_not_exist", data: "echo never-runs" }],
  ["vault.widget.status", {}],
  ["voice.widget.status", {}],
  // ---- kept.items (Notes' shelf) and the note runs Notes hands to the Recipes and Moldable engines
  ["agent.kept.list", {}],
  ["agent.kept.about", { subject: { kind: "page", url: "https://example.com/" } }],
  ["agent.kept.item", { source: "memory", id: "mem_does_not_exist" }],
  ["browser.kept.list", {}],
  ["browser.kept.about", { subject: { kind: "page", url: "https://example.com/" } }],
  ["portal.kept.list", {}],
  ["portal.kept.about", { subject: { kind: "page", url: "https://example.com/" } }],
  ["reader.kept.list", {}],
  ["reader.kept.about", { subject: { kind: "document", path: "docs/does-not-exist.pdf" } }],
  ["recipes.kept.list", {}],
  ["moldable.kept.list", {}],
  ["notes.about", { url: "https://example.com/" }],
  ["recipes.note.runs", { noteId: "n_exercise" }],
  ["recipes.note.stop", { runKey: "exercise-run" }],
  ["recipes.note.run", { text: "Exercise", noteId: "n_exercise" }],
  ["recipes.note.schedule", { noteId: "n_exercise", stop: true }],
  ["moldable.notebook.runs", { noteId: "n_exercise" }],
  ["moldable.notebook.stop", { runKey: "exercise-run" }],
  ["moldable.notebook.run", { text: "Exercise", noteId: "n_exercise" }],
];

const apps = readdirSync(join(root, "apps")).filter((a) => existsSync(join(root, "apps", a, "dist/manifest.json")));
const h = await bootHost({ name: "host-tools-exercise", apps, log });
const rows = [];
try {
  const actions = await h.api("GET", "/actions");
  const byId = new Map(actions.map((a) => [a.id, a]));

  const ws = await h.call("POST", "/local/workspaces", { name: "Exercise", seedStarter: true });
  if (!ws.ok) throw new Error(`workspace: ${ws.status} ${JSON.stringify(ws.body)}`);
  const context = { workspace: ws.body.id };
  const active = await h.call("PUT", "/contexts/active", context);
  log("workspace", ws.body.id, ws.body.folder ?? "", "active", active.status);
  if (ws.body.folder && !realpathSync(ws.body.folder).startsWith(realpathSync(h.profile))) throw new Error(`workspace folder ${ws.body.folder} is outside the profile`);

  const made = {};
  const invoke = async (id, input, waitMs = 20_000) => {
    const started = Date.now();
    const r = await h.call("POST", "/actions/invoke", { action: id, input, context, waitMs });
    const b = r.body ?? {};
    const kind = b.status ?? (r.ok ? "ok" : "http");
    const error = b.error ? `${b.error.code ?? ""}: ${String(b.error.message ?? "").slice(0, 160)}` : r.ok ? undefined : `http ${r.status} ${JSON.stringify(b).slice(0, 160)}`;
    return { kind, error, output: b.output, ms: Date.now() - started };
  };
  const row = (a, extra) => rows.push({ id: a.id, handler: a.handler, sideEffect: a.sideEffect, ...extra });

  const planned = new Set();
  for (const [short, spec] of PLAN) {
    const id = `${short}.v1`;
    planned.add(id);
    const a = byId.get(id);
    if (!a) { rows.push({ id, result: "missing", note: "planned but not offered by the host" }); continue; }
    const input = typeof spec === "function" ? spec(made) : spec;
    if (input === undefined) { row(a, { result: "not_run", note: "the call it depends on did not return what it needs" }); continue; }
    const r = await invoke(id, input);
    if (r.kind === "ok") made[short] = r.output;
    row(a, { result: r.kind, error: r.error, ms: r.ms, input, output: JSON.stringify(r.output ?? null).slice(0, 300) });
  }

  // Everything not planned: model runs are left to the agent-driven run, and view-handled actions to
  // host-tools-views.mjs, which opens their views. Any other is called with an input made from its schema
  // (host-tools-plan.mjs): it does its work, or says what to put right.
  const ids = new Map();
  for (const a of inOrder(actions)) {
    if (planned.has(a.id)) continue;
    if (MODEL_RUNS.has(a.id)) { row(a, { result: "skipped", note: "starts a model run; covered by the agent-driven run" }); continue; }
    if (a.handler !== "worker") { row(a, { result: "view", note: "needs its app's view; covered by host-tools-views.mjs" }); continue; }
    if (NOT_CALLED.test(a.id)) { row(a, { result: "skipped", note: "would stop, update or leave this host" }); continue; }
    if (ASKS_FIRST.has(a.id)) { row(a, { result: "skipped", note: "the host asks the person first" }); continue; }
    const had = ids.get(a.appId) ?? [];
    const input = inputFor(a, had);
    const r = await invoke(a.id, input);
    if (r.kind === "ok") ids.set(a.appId, [...had, ...idsIn(r.output)]);
    row(a, { ...judged(a, r), ms: r.ms, input, output: JSON.stringify(r.output ?? null).slice(0, 300) });
  }
} finally {
  await h.stop();
  writeFileSync(outFile, JSON.stringify(rows, null, 1));
  rmSync(h.profile, { recursive: true, force: true });
}
const tally = {};
for (const r of rows) tally[r.result] = (tally[r.result] ?? 0) + 1;
log("results", JSON.stringify(tally), "of", rows.length);
verdict(rows, { expected: EXPECTED, allowed: ["skipped", "view", "answered"] }, log);
