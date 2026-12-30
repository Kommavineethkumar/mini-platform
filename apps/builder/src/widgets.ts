// The Builder widget: pure shaping of the drafts Builder keeps in `storage.kv` into `WidgetData` (CONTRACT § 3.7). No DOM, no ctx, and
// no import of the blueprints (their templates are large and a widget run must stay cheap): only types and the key names of persist.ts.
//
// Stored (persist.ts): `builder:projects:v2` = [{id, name, blueprint, updatedAt}] and `project:<id>` = the Draft. Builder keeps no
// record of an export or a build, so the widget shows drafts only.
import type { LauncherAnswer, WidgetAdd } from "@mini/types";
import type { Draft } from "./core/types";

export const APP_ID = "dev.mini.builder";
export const PROJECTS_KEY = "builder:projects:v2";
export const projectKey = (id: string) => `project:${id}`;
/** Drafts shown, and drafts read from storage to describe them. */
export const MAX_ROWS = 5;
/** A launcher answer holds at most 200 rows. */
const MAX_FOUND = 200;

export interface ProjectRow { id: string; name: string; updatedAt: number; ask?: string }

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The list as stored, leniently: anything that is not a project row is dropped; the most recent first. */
export function projectRows(raw: unknown): ProjectRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p): p is ProjectRow => !!p && typeof p === "object" && typeof (p as ProjectRow).id === "string" && (p as ProjectRow).id !== "" && typeof (p as ProjectRow).name === "string" && typeof (p as ProjectRow).updatedAt === "number" && Number.isFinite((p as ProjectRow).updatedAt))
    .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, ...(typeof p.ask === "string" && p.ask ? { ask: p.ask } : {}) }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** What the templates call themselves (core/blueprints.ts, which is not imported here). */
export const TEMPLATE_NAMES: ReadonlySet<string> = new Set(["Focus", "Quick commands", "Watchdog", "Triage", "Pulse", "Support desk"]);
/** Without the templates that were only looked at: they are kept as `legacy:<template>`, still under the template's own name. */
export const madeRows = (rows: readonly ProjectRow[]): ProjectRow[] => rows.filter((p) => !p.id.startsWith("legacy:") || !TEMPLATE_NAMES.has(p.name));

/** What is next for a draft, in words, from the draft as stored (any shape: one that is not a draft says nothing). */
export function nextStep(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const d = raw as Partial<Draft>;
  const words = d.asked ?? d.wanted;
  if (!d.app) return typeof words === "string" && words.trim() && !d.visual ? "Ready: press Make it" : "Look it over, then add it";
  const turns = Array.isArray(d.app.turns) ? d.app.turns : [], at = turns[d.app.head], last = turns[turns.length - 1];
  if (last?.status === "failed") return "Last change failed. Try again";
  if (last?.status === "stopped") return "Last change was stopped";
  const sent = Array.isArray(d.sent) ? d.sent[0] : undefined;
  if (!sent) return "Built. Add it to Mini";
  return sent.turn === at?.id ? "Up to date" : "Changed since you added it";
}

/** The person's apps for Mini's launcher, last changed first: their names, from the list alone. Mini keeps those that fit what is typed. */
export const appsFound = (rows: readonly ProjectRow[]): LauncherAnswer => ({
  screen: "list", placeholder: "Find an app you made", empty: { title: "No apps yet", text: "Say what you need in Builder and an app starts there." },
  items: rows.slice(0, MAX_FOUND).map((r) => {
    const name = clip((r.name.trim() || r.ask || "").replace(/[\s\p{Cc}]+/gu, " ").trim(), 120) || "Untitled app";
    return { id: r.id, title: name, subtitle: "An app you make", icon: "puzzle", actions: [{ do: "open", title: "Open in Builder", icon: "puzzle", view: "main", params: { project: r.id } }] };
  }),
});

type Open = { app: string; view: string; params?: { project: string } };
export interface BuilderWidget {
  kind: "list" | "empty";
  title: string; updatedAt: number; private: true; value?: number; subtitle?: string;
  items?: { id: string; title: string; subtitle?: string; icon: string; private: true; open: Open }[];
  footer?: { text: string; open: Open };
  empty?: { text: string };
  add: WidgetAdd;
  glance: { text: string; icon: string };
}
/** Say what an app should do: the words are kept as a draft and nothing is built until the person presses Make it in Builder. */
const DESCRIBE: WidgetAdd = { id: "builder.draft.create.v1", label: "Describe an app", field: "sentence", placeholder: "Describe an app", done: "Draft kept. Open it and press Make it" };

/** The drafts, newest first, each with what is next for it. `drafts` holds the stored draft of each shown project by id (missing: only its name). */
export function draftsWidget(rows: ProjectRow[], drafts: Record<string, unknown>, now = Date.now()): BuilderWidget {
  const home = { app: APP_ID, view: "main" };
  if (!rows.length) return { kind: "empty", title: "Drafts", updatedAt: now, private: true, empty: { text: "No drafts yet. Say what you need and an app starts here." }, add: DESCRIBE, footer: { text: "Open Builder", open: home }, glance: { text: "No drafts", icon: "puzzle" } };
  const items = rows.slice(0, MAX_ROWS).map((r) => {
    const sub = nextStep(drafts[r.id]);
    return { id: r.id, title: clip(r.name.trim() || r.ask || "Untitled app", 60), ...(sub ? { subtitle: sub } : {}), icon: "puzzle", private: true as const, open: { ...home, params: { project: r.id } } };
  });
  const rest = rows.length - items.length;
  return {
    kind: "list", title: "Drafts", updatedAt: now, private: true, value: rows.length, subtitle: rows.length === 1 ? "app started" : "apps started", items, add: DESCRIBE,
    footer: { text: rest > 0 ? `${rest} more` : "Open Builder", open: home },
    glance: { text: plural(rows.length, "draft"), icon: "puzzle" },
  };
}
