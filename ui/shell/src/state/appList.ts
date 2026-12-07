import { blockedHostNotice } from "./hostCompatibility";
// The one list of apps the shell shows: one entry per app id, with every install scope under it.
// The host already returns one row per id (`installs` lists the scopes); this also protects against older hosts that list a row per
// scope, hides the retired Voice Island once Voice or Island replaced it, and merges catalog entries of the same package.
//
// Which install runs where (docs/INTEGRATION.md, "One app, several installs"): the most specific scope that applies wins:
// Project > Workspace > Organisation > Personal, but a switched-off install never hides a working one. Only the winner runs and is launched; the others stay installed and take over if
// the winner is removed or the context changes. Uninstalling or disabling one scope never touches another.
import type { ContextsTree, Scope } from "@mini/types";
import type { ShellApp } from "../api/client";
import { ISLAND_ID, VOICE_ID, VOICE_ISLAND_ID } from "./island";
import { scopeLabel } from "../pages/common/scopes";

const RANK: Record<string, number> = { project: 4, workspace: 3, org: 2, user: 1, public: 0 };
export const scopeRank = (s: Scope) => RANK[s.kind] ?? 0;

export interface InstallBadge {
  scope: Scope;
  /** "Personal", "Organisation Acme", "Workspace Side" ... */
  label: string;
  version: string;
  enabled: boolean;
  required: boolean;
  /** This is the install that runs in the current context. */
  active: boolean;
}
export interface AppEntry {
  id: string;
  /** The install that runs here. */
  app: ShellApp;
  installs: InstallBadge[];
}

export function badgeLabel(scope: Scope, tree?: ContextsTree): string {
  switch (scope.kind) {
    case "user": return "Personal";
    case "org": { const n = scopeLabel(scope, tree); return n && n !== "Organisation" ? `Organisation ${n}` : "Organisation"; }
    case "workspace": return `Workspace ${scopeLabel(scope, tree)}`;
    case "project": return `Project ${scopeLabel(scope, tree)}`;
    default: return "Everyone";
  }
}

const sameScope = (a: Scope, b: Scope) => a.kind === b.kind && (a.id ?? "") === (b.id ?? "");

/** One entry per app id. `list` is the installed apps (rows per scope are merged); the retired Voice Island is hidden when replaced. */
export function dedupeApps(list: readonly ShellApp[], tree?: ContextsTree): AppEntry[] {
  const ids = new Set(list.map((a) => a.id));
  const replaced = ids.has(ISLAND_ID) || ids.has(VOICE_ID);
  const order: string[] = [];
  const groups = new Map<string, ShellApp[]>();
  for (const a of list) {
    if (a.id === VOICE_ISLAND_ID && replaced) continue;
    const g = groups.get(a.id);
    if (g) g.push(a); else { groups.set(a.id, [a]); order.push(a.id); }
  }
  return order.map((id) => {
    const rows = groups.get(id)!;
    // Every install, from the host's `installs` and from any extra rows an older host sent.
    const installs: { scope: Scope; version: string; enabled: boolean; required: boolean }[] = [];
    const add = (i: { scope: Scope; version: string; enabled: boolean; required: boolean }) => { if (!installs.some((x) => sameScope(x.scope, i.scope))) installs.push(i); };
    for (const r of rows) { for (const i of r.installs ?? []) add(i); add(r); }
    const blocked = rows.find(row => !!blockedHostNotice(row));
    const selected = (scope: Scope) => !!blocked && sameScope(scope, blocked.scope);
    installs.sort((a, b) => Number(selected(b.scope)) - Number(selected(a.scope))
      || Number(b.enabled) - Number(a.enabled) || scopeRank(b.scope) - scopeRank(a.scope));
    const top = installs[0]!;
    const app = rows.find((r) => sameScope(r.scope, top.scope)) ?? rows[0]!;
    return {
      id, app,
      installs: installs.map((i, n) => ({ scope: i.scope, label: badgeLabel(i.scope, tree), version: i.version, enabled: i.enabled, required: i.required, active: n === 0 })),
    };
  });
}

/** "Personal 1.2.0 · Organisation Acme 1.3.0" */
export const versionsText = (e: AppEntry): string => e.installs.map((i) => `${i.label} ${i.version}`).join(" · ");

// ---------------------------------------------------------------- catalog

const cmp = (a: string, b: string) => {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0), pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] ?? 0) - (pb[i] ?? 0); if (d) return d; }
  return 0;
};

/** One catalog entry per package id: the newest version (an organisation's "required" copy wins a tie), installed / update flags merged. */
export function dedupeCatalog<T extends { packageId: string; version: string; source: string; installed: boolean; updateAvailable: boolean; availability: string }>(entries: readonly T[]): T[] {
  const out = new Map<string, T>();
  for (const e of entries) {
    const cur = out.get(e.packageId);
    if (!cur) { out.set(e.packageId, e); continue; }
    const better = cmp(e.version, cur.version) > 0 || (cmp(e.version, cur.version) === 0 && e.availability === "required" && cur.availability !== "required");
    const head = better ? e : cur;
    out.set(e.packageId, { ...head, installed: cur.installed || e.installed, updateAvailable: cur.updateAvailable || e.updateAvailable });
  }
  return [...out.values()];
}
