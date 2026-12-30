// What an organization decides for the Dashboard (D4: the person chooses, the org can enforce). Pure functions; the store holds the result.
//
//   dashboard.startPage       person | dashboard | newtab   -> the host applies it (Mini opens there); the Dashboard only says so
//   dashboard.inlineApprovals person | on | off              -> Approve / Deny on the "Needs you" widget
//   the team layout           app settings the portal serves (`orgSettings` in the manifest: `layout`, `layoutMode`)
//
// Nothing here changes a decision the organization has not published: `person` and "not published" both mean the person's own setting.
import { cut } from "./cut";
import { cleanSharedCustom } from "@mini/types/layoutBundle";
import { refKey } from "./doc";
import { builtinSpec } from "./builtins";
import { SIZES, type CustomWidget, type Doc, type Instance, type MapSpec, type Size, type WidgetDecl, type WidgetRef } from "./types";

export type Approvals = "person" | "on" | "off";
export type StartPage = "person" | "dashboard" | "newtab";

export interface DashPolicy { org: string | null; startPage: StartPage; inlineApprovals: Approvals }
export const NO_POLICY: DashPolicy = { org: null, startPage: "person", inlineApprovals: "person" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `GET /api/v1/policy` -> the `dashboard` area. */
export function parsePolicy(info: unknown): DashPolicy {
  if (!isObj(info)) return NO_POLICY;
  const d = isObj(info.policy) && isObj(info.policy.dashboard) ? info.policy.dashboard : {};
  return {
    org: typeof info.org === "string" ? info.org : null,
    startPage: d.startPage === "dashboard" || d.startPage === "newtab" ? d.startPage : "person",
    inlineApprovals: d.inlineApprovals === "on" || d.inlineApprovals === "off" ? d.inlineApprovals : "person",
  };
}

export interface Inline { on: boolean; /** Set when the organization, not the person, decided. */ lockedByOrg: boolean }

/** Approve and Deny on the "Needs you" widget: the org's `on` / `off` wins, otherwise the person's setting (default on). */
export function resolveInline(org: Approvals, mine: unknown): Inline {
  if (org === "on") return { on: true, lockedByOrg: true };
  if (org === "off") return { on: false, lockedByOrg: true };
  return { on: mine !== false, lockedByOrg: false };
}

// ---------------------------------------------------------------- the team layout

/** `layoutMode`: `suggested` is where a member starts (their own changes win once they make any); `fixed` is what every member sees. */
export type LayoutMode = "suggested" | "fixed";
export interface TeamItem { ref: WidgetRef; size?: Size; label?: string }
export interface TeamLayout { mode: LayoutMode; items: TeamItem[]; customs?: Record<string, CustomWidget> }

/** `"builtin:needs-you"`, `"app:dev.mini.notes:pinned"`, `"action:..."`, or `"custom:<id>"` (when its definition is in `customs`). */
export function parseWidgetKey(key: unknown, customs?: Readonly<Record<string, CustomWidget>>): WidgetRef | null {
  if (typeof key !== "string") return null;
  if (key.startsWith("builtin:")) { const id = key.slice(8), spec = builtinSpec(id); return spec && !spec.pinned && !spec.own ? { t: "builtin", id } : null; }
  if (key.startsWith("app:")) {
    const rest = key.slice(4), at = rest.indexOf(":");
    return at > 0 && at < rest.length - 1 ? { t: "app", app: rest.slice(0, at), widget: rest.slice(at + 1) } : null;
  }
  // `action:<appId>:<actionId>`: a pinned action. It runs for whoever presses it, with their own permissions (AK8).
  if (key.startsWith("action:")) {
    const rest = key.slice(7), at = rest.indexOf(":");
    return at > 0 && at < rest.length - 1 ? { t: "action", app: rest.slice(0, at), action: rest.slice(at + 1), label: rest.slice(at + 1) } : null;
  }
  if (key.startsWith("custom:")) {
    const id = key.slice(7);
    return id && customs?.[id] ? { t: "custom", id } : null;
  }
  return null;
}

/** The effective org settings of this app (`GET /apps/{id}/org-config` -> `values`). No usable layout = no team layout. */
export function parseTeamLayout(values: unknown): TeamLayout | null {
  if (!isObj(values) || !isObj(values.layout) || !Array.isArray(values.layout.items)) return null;
  const parsedCustoms: Record<string, CustomWidget> = {};
  if (isObj(values.layout.customs)) {
    for (const [cid, raw] of Object.entries(values.layout.customs).slice(0, 20)) {
      const cleaned = cleanSharedCustom(cid, raw);
      if (cleaned) parsedCustoms[cid] = { ...cleaned, map: cleaned.map as MapSpec };
    }
  }
  const items: TeamItem[] = [];
  const usedCustoms: Record<string, CustomWidget> = {};
  const seen = new Set<string>();
  for (const raw of values.layout.items.slice(0, 40)) {
    const o: Record<string, unknown> = isObj(raw) ? raw : { widget: raw };
    const ref = parseWidgetKey(o.widget, parsedCustoms);
    if (!ref || seen.has(refKey(ref))) continue;
    seen.add(refKey(ref));
    if (ref.t === "custom" && parsedCustoms[ref.id]) usedCustoms[ref.id] = parsedCustoms[ref.id];
    items.push({ ref, ...((SIZES as unknown[]).includes(o.size) ? { size: o.size as Size } : {}) });
    if (ref.t === "action" && typeof o.label === "string" && o.label) ref.label = cut(o.label, 60);
  }
  if (!items.length) return null;
  return { mode: values.layoutMode === "fixed" ? "fixed" : "suggested", items, ...(Object.keys(usedCustoms).length ? { customs: usedCustoms } : {}) };
}

/** The team's widgets as a dashboard. An app widget whose app is not installed here is left out (the rest still show). */
export function teamDoc(team: TeamLayout, available: WidgetDecl[]): Doc {
  // Ids follow the widget, so a rebuild (an app came or went) keeps each widget's state instead of reloading them all.
  const newId = (r: WidgetRef) => `team_${refKey(r).replace(/[^\w-]/g, "_").slice(0, 90)}`;
  const items: Instance[] = [];
  const customs: Record<string, CustomWidget> = {};
  for (const t of team.items) {
    if (t.ref.t === "builtin") {
      const spec = builtinSpec(t.ref.id)!;
      items.push({ id: newId(t.ref), ref: t.ref, size: t.size && spec.sizes.includes(t.size) ? t.size : spec.defaultSize });
    } else if (t.ref.t === "app") {
      const r = t.ref;
      const w = available.find((x) => x.appId === r.app && x.id === r.widget);
      if (w && (!w.placements || w.placements.includes("dashboard"))) items.push({ id: newId(r), ref: r, size: t.size && w.sizes.includes(t.size) ? t.size : w.sizes.includes(w.defaultSize) ? w.defaultSize : w.sizes[0] ?? "m" });
    } else if (t.ref.t === "action") {
      // A pinned action is drawn for everyone; whether it works is decided when it is pressed, against the viewer's own permissions.
      items.push({ id: newId(t.ref), ref: t.ref, size: t.size === "m" ? "m" : "s" });
    } else if (t.ref.t === "custom") {
      const def = team.customs?.[t.ref.id];
      if (!def) continue;
      customs[def.id] = def;
      items.push({ id: newId(t.ref), ref: t.ref, size: t.size ?? "m" });
    }
  }
  return { v: 1, items, customs, edited: false, seeded: [] };
}

export interface Resolved { doc: Doc | null; /** The member cannot change this dashboard. */ fixed: boolean; /** The doc comes from the team layout and should not be saved as the member's own. */ fromTeam: boolean }

/**
 * Which dashboard the member sees. `fixed`: the team's, always. `suggested`: the team's until the member has changed anything of their
 * own (a stored dashboard with `edited`); then theirs. No team layout: the stored one, or null for the store to make the default.
 */
export function chooseDoc(stored: Doc | null, team: TeamLayout | null, available: WidgetDecl[]): Resolved {
  if (!team) return { doc: stored, fixed: false, fromTeam: false };
  if (team.mode === "fixed") return { doc: teamDoc(team, available), fixed: true, fromTeam: true };
  if (stored?.edited) return { doc: stored, fixed: false, fromTeam: false };
  return { doc: teamDoc(team, available), fixed: false, fromTeam: true };
}
