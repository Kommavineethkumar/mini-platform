// The Builder widget: pure shaping of the drafts Builder keeps in `storage.kv` into `WidgetData` (CONTRACT § 3.7). No DOM, no ctx, and
// no import of the blueprints (their templates are large and a widget run must stay cheap): only types and the key names of persist.ts.
//
// Stored (persist.ts): `builder:projects:v2` = [{id, name, blueprint, updatedAt}] and `project:<id>` = the Draft. Builder keeps no
// record of an export or a build, so the widget shows drafts only.
import type { LauncherAnswer } from "@mini/types/launcher";
import type { Draft, SurfaceId } from "./core/types";

export const APP_ID = "dev.mini.builder";
export const PROJECTS_KEY = "builder:projects:v2";
export const projectKey = (id: string) => `project:${id}`;
/** Drafts shown, and drafts read from storage to describe them. */
export const MAX_ROWS = 5;
/** A launcher answer holds at most 200 rows. */
const MAX_FOUND = 200;

export interface ProjectRow { id: string; name: string; updatedAt: number }

const SURFACE_LABEL: Record<SurfaceId, string> = { main: "view", widget: "widget", command: "actions", skill: "skill", background: "background", bot: "bot" };
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The list as stored, leniently: anything that is not a project row is dropped; the most recent first. */
export function projectRows(raw: unknown): ProjectRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p): p is ProjectRow => !!p && typeof p === "object" && typeof (p as ProjectRow).id === "string" && (p as ProjectRow).id !== "" && typeof (p as ProjectRow).name === "string" && typeof (p as ProjectRow).updatedAt === "number" && Number.isFinite((p as ProjectRow).updatedAt))
    .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** "view, widget · 3 permissions · v1.0.0" from a stored draft (any shape: a draft that is not one is described by its name alone). */
export function describeDraft(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const d = raw as Partial<Draft>;
  const parts: string[] = [];
  const surfaces = Array.isArray(d.surfaces) ? d.surfaces.filter((s): s is SurfaceId => typeof s === "string" && s in SURFACE_LABEL) : [];
  if (surfaces.length) parts.push(surfaces.map((s) => SURFACE_LABEL[s]).join(", "));
  const caps = Array.isArray(d.capabilities) ? d.capabilities.length : 0;
  parts.push(caps ? plural(caps, "permission") : "no permissions");
  if (typeof d.version === "string" && d.version) parts.push(`v${clip(d.version, 16)}`);
  return parts.join(" · ");
}

/** The person's apps for Mini's launcher, last changed first: their names, from the list alone. Mini keeps those that fit what is typed. */
export const appsFound = (rows: readonly ProjectRow[]): LauncherAnswer => ({
  screen: "list", placeholder: "Find an app you made", empty: { title: "No apps yet" },
  items: rows.slice(0, MAX_FOUND).map((r) => ({ id: r.id, title: clip(r.name.replace(/\s+/g, " ").trim() || "Untitled app", 120), subtitle: "An app you make", icon: "puzzle", actions: [{ do: "open", title: "Open in Builder", view: "main", params: { project: r.id } }] })),
});

export interface BuilderWidget {
  kind: "list" | "empty";
  title: string; updatedAt: number; private: true;
  items?: { id: string; title: string; subtitle?: string; time: number; icon: string; private: true; open: { app: string; view: string } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string };
  glance: { text: string; icon: string };
}

/** The drafts, newest first. `drafts` holds the stored draft of each shown project by id (missing: the row has only its name). */
export function draftsWidget(rows: ProjectRow[], drafts: Record<string, unknown>, now = Date.now()): BuilderWidget {
  if (!rows.length) return { kind: "empty", title: "Drafts", updatedAt: now, private: true, empty: { text: "No drafts yet. Start from a blueprint and it shows up here." }, glance: { text: "No drafts", icon: "puzzle" } };
  const items = rows.slice(0, MAX_ROWS).map((r) => {
    const sub = describeDraft(drafts[r.id]);
    return { id: r.id, title: clip(r.name.trim() || "Untitled app", 60), ...(sub ? { subtitle: sub } : {}), time: r.updatedAt, icon: "puzzle", private: true as const, open: { app: APP_ID, view: "main" } };
  });
  const rest = rows.length - items.length;
  return {
    kind: "list", title: "Drafts", updatedAt: now, private: true, items,
    footer: { text: rest > 0 ? `${rest} more` : "Open Builder", open: { app: APP_ID, view: "main" } },
    glance: { text: plural(rows.length, "draft"), icon: "puzzle" },
  };
}
