// The four starter blueprints. Each is a small app that works the moment it is exported: a manifest plan (which pieces each surface
// adds), starting capabilities, and the code files (src/templates/<id>/*.tpl, plain text so the editor shows exactly what ships).
import type { Blueprint, Draft, Files, ManifestPart } from "./types";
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

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const SLOTS = ["full-page", "pane", "sidebar-panel"];

// ------------------------------------------------------------------ 1. Focus timer and notes widget

const focus: Blueprint = {
  id: "focus",
  title: "Focus timer and notes",
  tagline: "A timer, a notes box and a Dashboard widget",
  icon: "clock",
  surfaces: ["main", "widget"],
  offers: ["main", "widget", "skill"],
  highlights: ["App view with a timer", "Dashboard widget with today's minutes", "Keeps data with storage.kv"],
  draft: {
    id: "com.acme.focus", name: "Focus", version: "0.1.0",
    description: "A focus timer with a notes box, and a Dashboard widget that shows today's minutes.",
    publisherId: "acme", publisherName: "Acme", surfaces: [],
    capabilities: [
      { id: "storage.kv", reason: "Keep your sessions and notes." },
      { id: "notify", reason: "Tell you when a session is done." },
    ],
    files: { view: focusView, styles: focusStyles, worker: focusWorker, skill: focusSkill },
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
  title: "Quick command",
  tagline: "A palette action that copies a saved snippet",
  icon: "zap",
  surfaces: ["main", "command"],
  offers: ["main", "command", "skill"],
  highlights: ["“Copy snippet” action in the command palette", "Uses the system clipboard from a click, no permission", "Keeps snippets with storage.kv"],
  draft: {
    id: "com.acme.quick", name: "Quick commands", version: "0.1.0",
    description: "Save snippets, find one as you type and copy it. “Copy snippet” is also an action in the command palette.",
    publisherId: "acme", publisherName: "Acme", surfaces: [],
    capabilities: [{ id: "storage.kv", reason: "Keep your snippets." }],
    files: { view: quickView, styles: quickStyles, worker: quickWorker, skill: quickSkill },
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
  title: "Endpoint watchdog",
  tagline: "Checks your sites on a schedule and alerts you in the top bar",
  icon: "bell",
  surfaces: ["main", "background"],
  offers: ["main", "background", "skill"],
  highlights: ["Background check every 5 minutes", "Top-bar alert when an endpoint is down", "Reaches only the hosts you list"],
  draft: {
    id: "com.acme.watchdog", name: "Watchdog", version: "0.1.0",
    description: "Checks the endpoints you list every few minutes and puts an alert in the top bar when one is down.",
    publisherId: "acme", publisherName: "Acme", surfaces: [],
    capabilities: [
      { id: "storage.kv", reason: "Keep the endpoints and the last results." },
      { id: "net.fetch", hosts: ["example.com"], reason: "Check the sites you list." },
      { id: "schedule", reason: "Run the check every few minutes while Mini is open." },
    ],
    files: { view: watchView, styles: watchStyles, worker: watchWorker, skill: watchSkill },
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
  title: "Sprint triage",
  tagline: "Ranks tickets, saves them to a workspace file, and ships an agent skill",
  icon: "kanban",
  surfaces: ["main", "skill"],
  offers: ["main", "skill"],
  highlights: ["Ranks tickets by impact over effort", "Writes triage.md into the workspace folder", "Agent skill that follows the same steps"],
  draft: {
    id: "com.acme.triage", name: "Triage", version: "0.1.0",
    description: "Rank sprint tickets by impact over effort, save the list to your workspace, and let the agent do the same with a skill.",
    publisherId: "acme", publisherName: "Acme", surfaces: [],
    capabilities: [
      { id: "storage.kv", reason: "Keep the last ranking." },
      { id: "host.fs", roots: ["${workspace}"], mode: "rw", reason: "Write triage.md into your workspace folder." },
    ],
    files: { view: triageView, styles: triageStyles, worker: triageWorker, skill: triageSkill },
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

export const BLUEPRINTS: readonly Blueprint[] = [focus, quick, watch, triage];
export const DEFAULT_BLUEPRINT = focus.id;

export function blueprint(id: string): Blueprint {
  return BLUEPRINTS.find((b) => b.id === id) ?? BLUEPRINTS[0]!;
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

/** The manifest pieces for a draft, in order: the core, then one per switched-on surface. */
export function partsOf(d: Draft): ManifestPart[] {
  const b = blueprint(d.blueprint);
  return [b.core, ...d.surfaces.map((s) => b.parts[s]).filter((p): p is ManifestPart => !!p)];
}
