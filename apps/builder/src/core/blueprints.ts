// The starter blueprints. Each is a small app that works the moment it is exported: a manifest plan (which pieces each surface
// adds), starting capabilities, and the code files (src/templates/<id>/*.tpl, plain text so the editor shows exactly what ships).
import type { Blueprint, Draft, Files, ManifestPart, Tailor } from "./types";
import focusView from "../templates/focus/view.tsx.tpl?raw";
import focusStyles from "../templates/focus/styles.css.tpl?raw";
import focusWorker from "../templates/focus/worker.ts.tpl?raw";
import focusSkill from "../templates/focus/SKILL.md.tpl?raw";
import quickView from "../templates/quick/view.tsx.tpl?raw";
import quickStyles from "../templates/quick/styles.css.tpl?raw";
import quickWorker from "../templates/quick/worker.ts.tpl?raw";
import quickSkill from "../templates/quick/SKILL.md.tpl?raw";
import watchView from "../templates/watch/view.tsx.tpl?raw";
import watchStyles from "../templates/watch/styles.css.tpl?raw";
import watchWorker from "../templates/watch/worker.ts.tpl?raw";
import watchSkill from "../templates/watch/SKILL.md.tpl?raw";
import triageView from "../templates/triage/view.tsx.tpl?raw";
import triageStyles from "../templates/triage/styles.css.tpl?raw";
import triageWorker from "../templates/triage/worker.ts.tpl?raw";
import triageSkill from "../templates/triage/SKILL.md.tpl?raw";
import liveView from "../templates/live/view.tsx.tpl?raw";
import liveStyles from "../templates/live/styles.css.tpl?raw";
import liveWorker from "../templates/live/worker.ts.tpl?raw";
import liveSkill from "../templates/live/SKILL.md.tpl?raw";
import botView from "../templates/botpack/view.tsx.tpl?raw";
import botStyles from "../templates/botpack/styles.css.tpl?raw";
import botWorker from "../templates/botpack/worker.ts.tpl?raw";
import botSkill from "../templates/botpack/SKILL.md.tpl?raw";
import botPack from "../templates/botpack/bot.json.tpl?raw";

/** The publisher of an app until its maker says who that is. People see it where a maker's name stands, so it must not look like a real one. */
export const MAKER_UNSAID = "Made in Builder";

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const SLOTS = ["full-page", "pane", "sidebar-panel"];

// ------------------------------------------------------------------ 1. Focus timer and notes widget

const focus: Blueprint = {
  id: "focus",
  ns: "focus",
  title: "Focus timer and notes",
  tagline: "A timer, a notes box and a Dashboard widget",
  icon: "clock",
  surfaces: ["main", "widget"],
  offers: ["main", "widget", "skill"],
  highlights: ["App view with a timer", "Dashboard widget with today's minutes", "Remembers what you add"],
  draft: {
    id: "com.acme.focus", name: "Focus", version: "0.1.0",
    description: "A focus timer with a notes box, and a Dashboard widget that shows today's minutes.",
    publisherId: "acme", publisherName: MAKER_UNSAID, surfaces: [],
    capabilities: [
      { id: "storage.kv", reason: "Keep your sessions and notes." },
      { id: "notify", reason: "Tell you when a session is done." },
    ],
    files: { view: focusView, styles: focusStyles, worker: focusWorker, skill: focusSkill, bot: "" },
  },
  core: {
    actions: [
      { id: "focus.today.v1", title: "Today's focus", description: "Sessions, minutes and notes for today.", input: obj(), output: obj({ sessions: { type: "integer" }, minutes: { type: "integer" }, notes: { type: "array" } }, ["sessions", "minutes", "notes"]), sideEffect: "none", handler: "worker" },
      { id: "focus.session.log.v1", title: "Log a focus session", description: "Adds a finished session of the given length to today.", input: obj({ minutes: { type: "integer", minimum: 1, maximum: 240 } }, ["minutes"]), output: obj({ sessions: { type: "integer" }, minutes: { type: "integer" } }), sideEffect: "local", handler: "worker" },
      { id: "focus.notes.save.v1", title: "Save a focus note", description: "Keeps a short note with today's sessions.", input: obj({ text: { type: "string", maxLength: 500 } }, ["text"]), output: obj({ count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
    ],
    needs: ["storage.kv"],
  },
  parts: {
    main: { views: [{ id: "main", title: "Focus", slots: SLOTS, default: "pane" }], needs: ["notify"] },
    widget: {
      actions: [{ id: "focus.widget.today.v1", title: "Focus today (widget data)", description: "Widget data: today's focused minutes.", input: obj(), output: obj({ kind: { type: "string" } }, ["kind"]), sideEffect: "none", handler: "worker" }],
      widgets: [{
        id: "today", title: "Focus today", description: "Minutes focused today and how many sessions", action: "focus.widget.today.v1", sizes: ["s", "m"], defaultSize: "s", refreshSec: 60,
        placements: ["sidebar", "dashboard"], preview: { kind: "metric", title: "Focus today", value: 75, unit: "min", caption: "3 sessions" },
      }],
    },
    skill: { skills: "skills/" },
  },
};

// ------------------------------------------------------------------ 2. Quick command utility

const quick: Blueprint = {
  id: "quick",
  ns: "quick",
  title: "Saved snippets",
  tagline: "Keep text you use often and copy it in one step",
  icon: "zap",
  surfaces: ["main", "command"],
  offers: ["main", "command", "skill"],
  highlights: ["“Copy snippet” action in the command palette", "Uses the system clipboard from a click, no permission", "Remembers your snippets"],
  draft: {
    id: "com.acme.quick", name: "Quick commands", version: "0.1.0",
    description: "Save snippets, find one as you type and copy it. “Copy snippet” is also an action in the command palette.",
    publisherId: "acme", publisherName: MAKER_UNSAID, surfaces: [],
    capabilities: [{ id: "storage.kv", reason: "Keep your snippets." }],
    files: { view: quickView, styles: quickStyles, worker: quickWorker, skill: quickSkill, bot: "" },
  },
  core: {
    actions: [
      { id: "quick.list.v1", title: "List snippets", description: "The saved snippets, with today's date filled in.", input: obj(), output: obj({ snippets: { type: "array", items: { type: "object" } } }, ["snippets"]), sideEffect: "none", handler: "worker" },
      { id: "quick.add.v1", title: "Add a snippet", description: "Saves a snippet with a title and text.", input: obj({ title: { type: "string", maxLength: 60 }, text: { type: "string", maxLength: 2000 } }, ["title", "text"]), output: obj({ count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
    ],
    needs: ["storage.kv"],
  },
  parts: {
    main: { views: [{ id: "main", title: "Quick commands", slots: SLOTS, default: "pane" }] },
    // A `ui` action runs in the open view, where the clipboard is. Declaring `view` makes the host open it first.
    command: {
      actions: [{ id: "quick.copy.v1", title: "Copy snippet", description: "Puts the named snippet on the clipboard.", input: obj({ id: { type: "string" }, title: { type: "string" } }), output: obj({ copied: { type: "boolean" }, title: { type: "string" } }, ["copied"]), sideEffect: "local", handler: "ui", view: "main" }],
      needs: ["main"],
    },
    skill: { skills: "skills/" },
  },
};

// ------------------------------------------------------------------ 3. Endpoint watchdog

const watch: Blueprint = {
  id: "watch",
  ns: "watch",
  title: "Website checker",
  tagline: "Checks your sites and tells you when one is down",
  icon: "bell",
  surfaces: ["main", "background"],
  offers: ["main", "background", "skill"],
  highlights: ["Background check every 5 minutes", "Top-bar alert when an endpoint is down", "Reaches only the hosts you list"],
  draft: {
    id: "com.acme.watchdog", name: "Watchdog", version: "0.1.0",
    description: "Checks the endpoints you list every few minutes and puts an alert in the top bar when one is down.",
    publisherId: "acme", publisherName: MAKER_UNSAID, surfaces: [],
    capabilities: [
      { id: "storage.kv", reason: "Keep the endpoints and the last results." },
      { id: "net.fetch", hosts: ["example.com"], reason: "Check the sites you list." },
      { id: "schedule", reason: "Run the check every few minutes while Mini is open." },
    ],
    files: { view: watchView, styles: watchStyles, worker: watchWorker, skill: watchSkill, bot: "" },
  },
  core: {
    actions: [
      { id: "watch.check.v1", title: "Check the endpoints", description: "Fetches every endpoint and fails, naming them, when one is down.", input: obj(), output: obj({ ok: { type: "boolean" }, checked: { type: "integer" } }), sideEffect: "external", handler: "worker", timeoutMs: 60000 },
      { id: "watch.status.v1", title: "Last results", description: "The results of the last check.", input: obj(), output: obj({ results: { type: "array", items: { type: "object" } }, at: { type: "integer" } }, ["results"]), sideEffect: "none", handler: "worker" },
      { id: "watch.add.v1", title: "Add an endpoint", description: "Watches another https address. Its host must be on the allowed list.", input: obj({ name: { type: "string" }, url: { type: "string" } }, ["name", "url"]), output: obj({ count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
    ],
    needs: ["storage.kv", "net.fetch"],
  },
  parts: {
    main: { views: [{ id: "main", title: "Watchdog", slots: SLOTS, default: "pane" }], needs: ["schedule"] },
    background: {
      background: {
        triggers: [
          { id: "boot", on: "startup", action: "watch.check.v1" },
          { id: "tick", on: "schedule", action: "watch.check.v1", schedule: { every: "5m" } },
        ],
        concurrency: { overlap: "skip" },
        budget: { timeMs: 30000 },
      },
      topbar: {
        activities: [{
          id: "endpoint-down", kind: "generic", title: "An endpoint is down", subtitle: "Open Watchdog to see which one", priority: "high", tint: "danger", icon: "warn", privacy: "private", expiresSec: 900,
          compact: { icon: "warn", text: "Endpoint down", tint: "danger" },
          expanded: { body: "A check failed. Open Watchdog to see which endpoint did not answer." },
          triggers: [{ id: "down", on: "schedule", schedule: "*", when: "status=error", minIntervalSec: 60 }],
        }],
      },
      needs: ["storage.kv", "net.fetch"],
    },
    skill: { skills: "skills/" },
  },
};

// ------------------------------------------------------------------ 4. Sprint triage helper

const triage: Blueprint = {
  id: "triage",
  ns: "triage",
  title: "Task ranking",
  tagline: "Puts the tasks that help most for the least work first",
  icon: "kanban",
  surfaces: ["main", "skill"],
  offers: ["main", "skill"],
  highlights: ["Ranks tickets by impact over effort", "Writes triage.md into the workspace folder", "Agent skill that follows the same steps"],
  draft: {
    id: "com.acme.triage", name: "Triage", version: "0.1.0",
    description: "Rank sprint tickets by impact over effort, save the list to your workspace, and let the agent do the same with a skill.",
    publisherId: "acme", publisherName: MAKER_UNSAID, surfaces: [],
    capabilities: [
      { id: "storage.kv", reason: "Keep the last ranking." },
      { id: "host.fs", roots: ["${workspace}"], mode: "rw", reason: "Write triage.md into your workspace folder." },
    ],
    files: { view: triageView, styles: triageStyles, worker: triageWorker, skill: triageSkill, bot: "" },
  },
  core: {
    actions: [
      { id: "triage.score.v1", title: "Rank tickets", description: "Scores tickets by impact over effort and returns them best first.", input: obj({ items: { type: "array", items: obj({ title: { type: "string" }, impact: { type: "integer", minimum: 1, maximum: 5 }, effort: { type: "integer", minimum: 1, maximum: 5 } }, ["title"]) } }, ["items"]), output: obj({ ranked: { type: "array", items: { type: "object" } } }, ["ranked"]), sideEffect: "none", handler: "worker" },
      { id: "triage.save.v1", title: "Save the ranking", description: "Keeps the ranking and writes triage.md into the workspace folder.", input: obj({ items: { type: "array", items: { type: "object" } } }, ["items"]), output: obj({ path: { type: "string" }, count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
    ],
    needs: ["storage.kv", "host.fs"],
  },
  parts: {
    main: { views: [{ id: "main", title: "Sprint triage", slots: SLOTS, default: "pane" }] },
    skill: { skills: "skills/" },
  },
};

// ------------------------------------------------------------------ 5. Live widget app

const live: Blueprint = {
  id: "live",
  ns: "pulse",
  title: "Checklist",
  tagline: "Things to tick off, with two Dashboard widgets",
  icon: "chart",
  surfaces: ["main", "widget"],
  offers: ["main", "widget", "skill"],
  highlights: ["Two widgets declared in manifest.json", "Worker handlers return list, metric and empty widget data", "Remembers what you add"],
  draft: {
    id: "com.acme.pulse", name: "Pulse", version: "0.1.0",
    description: "A checklist with two Dashboard widgets: what is still open, and how much is done.",
    publisherId: "acme", publisherName: MAKER_UNSAID, surfaces: [],
    capabilities: [{ id: "storage.kv", reason: "Keep your checklist." }],
    files: { view: liveView, styles: liveStyles, worker: liveWorker, skill: liveSkill, bot: "" },
  },
  core: {
    actions: [
      { id: "pulse.items.list.v1", title: "List the items", description: "Every item on the checklist, done or not.", input: obj(), output: obj({ items: { type: "array", items: { type: "object" } } }, ["items"]), sideEffect: "none", handler: "worker" },
      { id: "pulse.items.add.v1", title: "Add an item", description: "Adds an item to the checklist.", input: obj({ title: { type: "string", maxLength: 120 } }, ["title"]), output: obj({ count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
      { id: "pulse.items.toggle.v1", title: "Tick an item", description: "Marks an item done, or not done again.", input: obj({ id: { type: "string" } }, ["id"]), output: obj({ count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
    ],
    needs: ["storage.kv"],
  },
  parts: {
    main: { views: [{ id: "main", title: "Pulse", slots: SLOTS, default: "pane" }] },
    widget: {
      actions: [
        { id: "pulse.widget.open.v1", title: "Open items (widget data)", description: "Widget data: the items still open, as a list.", input: obj(), output: obj({ kind: { type: "string" } }, ["kind"]), sideEffect: "none", handler: "worker" },
        { id: "pulse.widget.done.v1", title: "Done (widget data)", description: "Widget data: how many items are done, as one number.", input: obj(), output: obj({ kind: { type: "string" } }, ["kind"]), sideEffect: "none", handler: "worker" },
      ],
      widgets: [
        {
          id: "open", title: "Open items", description: "The items still open", action: "pulse.widget.open.v1", sizes: ["s", "m"], defaultSize: "m", refreshSec: 60,
          placements: ["sidebar", "dashboard"],
          preview: { kind: "list", title: "Open items", items: [{ title: "Review open requests" }, { title: "Send the summary" }], footer: { text: "2 open of 3" } },
        },
        {
          id: "done", title: "Done", description: "How many items are done", action: "pulse.widget.done.v1", sizes: ["s", "m"], defaultSize: "s", refreshSec: 60,
          placements: ["sidebar", "dashboard"], preview: { kind: "metric", title: "Done", value: 1, unit: "of 3", caption: "2 still open" },
        },
      ],
    },
    skill: { skills: "skills/" },
  },
};

// ------------------------------------------------------------------ 6. Bot and skill pack

const botpack: Blueprint = {
  id: "botpack",
  ns: "desk",
  title: "Team bot",
  tagline: "A bot that answers in your team's own way",
  icon: "agent",
  surfaces: ["skill", "bot"],
  offers: ["main", "skill", "bot"],
  highlights: ["SKILL.md the Mini agent can follow", "Bot persona, triggers and handoff rules as JSON", "Worker actions the skill calls"],
  draft: {
    id: "com.acme.supportdesk", name: "Support desk", version: "0.1.0",
    description: "A support-desk skill and bot for your team: saved replies, a case log, and rules for when to hand over.",
    publisherId: "acme", publisherName: MAKER_UNSAID, surfaces: [],
    capabilities: [{ id: "storage.kv", reason: "Keep the case log." }],
    files: { view: botView, styles: botStyles, worker: botWorker, skill: botSkill, bot: botPack },
  },
  core: {
    actions: [
      { id: "desk.macros.list.v1", title: "List saved replies", description: "The team's saved replies.", input: obj(), output: obj({ macros: { type: "array", items: { type: "object" } } }, ["macros"]), sideEffect: "none", handler: "worker" },
      { id: "desk.cases.list.v1", title: "List logged cases", description: "The cases logged so far, oldest first.", input: obj(), output: obj({ cases: { type: "array", items: { type: "object" } } }, ["cases"]), sideEffect: "none", handler: "worker" },
      { id: "desk.cases.log.v1", title: "Log a case", description: "Records how a support case ended.", input: obj({ summary: { type: "string", maxLength: 300 }, outcome: { type: "string", enum: ["answered", "escalated", "waiting"] } }, ["summary"]), output: obj({ count: { type: "integer" } }), sideEffect: "local", handler: "worker" },
    ],
    needs: ["storage.kv"],
  },
  parts: {
    main: { views: [{ id: "main", title: "Support desk", slots: SLOTS, default: "pane" }] },
    skill: { skills: "skills/" },
    // The bot is a file in the export (static/bots/), read by the people who set the bot up. The manifest does not change.
    bot: {},
  },
};

export const BLUEPRINTS: readonly Blueprint[] = [focus, quick, watch, triage, live, botpack];
export const DEFAULT_BLUEPRINT = focus.id;

export function blueprint(id: string): Blueprint {
  return BLUEPRINTS.find((b) => b.id === id) ?? BLUEPRINTS[0];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The blueprint's widgets, whichever surface declares them. */
function widgetsOf(b: Blueprint): { id: string; title: string }[] {
  return Object.values(b.parts).flatMap((p) => (p?.widgets ?? []) as { id: string; title: string }[]);
}

/** The blueprint's starting files, fitted to a tailored draft: its action namespace, its name, its widget titles. */
export function tailoredFiles(b: Blueprint, t: Tailor | undefined): Files {
  const f = { ...b.draft.files };
  if (!t) return f;
  const ns = (s: string) => (t.ns === b.ns ? s : s.replace(new RegExp("([\"'`])" + esc(b.ns) + "\\.", "g"), `$1${t.ns}.`));
  f.view = ns(f.view).replace(/mini\.ui\.setTitle\("[^"]*"\)/, `mini.ui.setTitle(${JSON.stringify(t.title)})`);
  f.worker = ns(f.worker);
  for (const w of widgetsOf(b)) {
    const next = t.widgetTitles?.[w.id];
    if (next && next !== w.title) f.worker = f.worker.split(JSON.stringify(w.title)).join(JSON.stringify(next));
  }
  f.skill = ns(f.skill).replace(/^name\s*:.*$/m, `name: ${t.slug}`);
  if (f.bot.trim()) {
    try {
      const pack = JSON.parse(f.bot) as { bots?: { id?: string; title?: string; skills?: string[] }[] };
      const bot = pack.bots?.[0];
      if (bot) { bot.id = `${t.slug}-bot`; bot.title = `${t.title} bot`; bot.skills = [t.slug]; }
      f.bot = JSON.stringify(pack, null, 2) + "\n";
    } catch { /* the template is ours and parses; a broken one is left as it is */ }
  }
  return f;
}

/** A manifest piece with the tailoring applied: action ids move to the new namespace, the view and the widgets take their new titles. */
function tailorPart(p: ManifestPart, b: Blueprint, d: Draft): ManifestPart {
  const t = d.tailor!;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return t.ns !== b.ns && v.startsWith(b.ns + ".") ? t.ns + v.slice(b.ns.length) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const { needs, ...rest } = p;
  const out = walk(rest) as ManifestPart;
  if (needs) out.needs = needs;
  if (out.views) out.views = (out.views as Record<string, unknown>[]).map((v) => ({ ...v, title: d.name.trim() || t.title }));
  if (out.widgets) {
    out.widgets = (out.widgets as { id: string; title: string; preview?: Record<string, unknown> }[]).map((w) => {
      const title = t.widgetTitles?.[w.id];
      return title ? { ...w, title, ...(w.preview ? { preview: { ...w.preview, ...(w.preview.title !== undefined ? { title } : {}) } } : {}) } : w;
    });
  }
  return out;
}

const cloneFiles = (f: Files): Files => ({ ...f });

/** A fresh draft of a blueprint: its surfaces on, its capabilities and code as shipped. */
export function draftOf(id: string): Draft {
  const b = blueprint(id);
  return { ...structuredCloneJson(b.draft), blueprint: b.id, surfaces: [...b.surfaces], files: cloneFiles(b.draft.files) };
}

function structuredCloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** The manifest pieces for a draft, in order: the core, then one per switched-on surface. A tailored draft gets its own action ids and titles. */
export function partsOf(d: Draft): ManifestPart[] {
  const b = blueprint(d.blueprint);
  const parts = [b.core, ...d.surfaces.map((s) => b.parts[s]).filter((p): p is ManifestPart => !!p)];
  return d.tailor ? parts.map((p) => tailorPart(p, b, d)) : parts;
}
