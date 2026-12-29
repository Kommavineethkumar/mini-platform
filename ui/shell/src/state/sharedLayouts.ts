// Shareable layouts (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md): send a layout to one person, make one the team
// layout of a workspace or project, clone a team layout and propose the change back. Only lanes the Portal already has:
//
//  - a layout to a person is an ordinary direct message (subject `mini.layout: <name>`, the bundle in the body);
//  - a team layout is the Dashboard's app settings at workspace or project level: `shellLayout` / `shellLayoutMode` for the sidebar,
//    top bar and panes, the existing `layout` / `layoutMode` for the Dashboard. The Portal enforces who may write them;
//  - a proposal is a message in the workspace's or project's open channel "Mini layouts".
//
// One format for all of them (`@mini/types/layoutBundle`). Nothing here replaces the person's own layout without their click,
// except a `fixed` team layout, which is the organisation's decision. A layout this Mini cannot read never half-applies.
// The functions above the "signals" line are pure and tested in sharedLayouts.test.ts.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { ContextsTree } from "@mini/types";
import {
  PROPOSAL_CHANNEL, builtWidgets, decodeBundle, encodeBundle, fits, layoutMessageBody, layoutSubject, parseLayoutMessage, partsOf, pickParts, revOf,
  type BaseLevel, type Decoded, type DashboardPart, type LayoutBundle, type LayoutMessageKind, type PartName, type ShellPart,
} from "@mini/types/layoutBundle";
import { newerValues } from "@mini/types/newerValues";
import { api, explain } from "../api/client";
import { saved as myLayout, layoutRevertTaps, layoutSavedTaps, teamLook } from "./layoutEdit";
import { LAYOUT_EDIT_KEY } from "@mini/types/layoutEdit";
import { addSavedLayout, bundleEnv, captureLayout, parseSavedLayout, partHooks, savedLayoutFor, showApplied, type SavedLayout } from "./savedLayouts";
import { appById, confirmDlg, contexts, layout, maxPanes, status, failToast, toast } from "./store";

export const DASHBOARD_APP = "dev.mini.dashboard";
/** A saved layout's pane arrangement as it travels: no id, pin, timestamps or view params. */
export type Arrangement = Omit<SavedLayout, "id" | "pinned" | "createdAt" | "updatedAt" | "look" | "dashboard" | "base" | "lookOnly">;
export type Bundle = LayoutBundle<Arrangement>;

// ---------------------------------------------------------------- pure: parts
const noParams = <T extends { params?: unknown }>(o: T): T => { const { params: _p, ...rest } = o; return rest as T; };

/** A saved layout's arrangement, without anything that names content (view params) or this device (id, pin, times). */
export function arrangementOf(s: SavedLayout): Arrangement {
  const { id: _i, pinned: _p, createdAt: _c, updatedAt: _u, look: _l, dashboard: _d, base: _b, lookOnly: _o, ...rest } = s;
  const out: Arrangement = { ...rest };
  if (rest.panes) out.panes = rest.panes.map(noParams);
  if (rest.dock) out.dock = noParams(rest.dock);
  if (rest.sidePanel) out.sidePanel = noParams(rest.sidePanel);
  return out;
}

/** Read a received arrangement with the saved layouts' own rules (`parseSavedLayout`), params stripped whatever was sent. */
export function parseArrangement(v: unknown, installed?: (appId: string) => boolean, appName: (id: string) => string = (id) => id): { value: Arrangement; dropped: string[] } | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const s = parseSavedLayout({ ...(v as Record<string, unknown>), id: "shared", pinned: false, createdAt: 0, updatedAt: 0, look: undefined, dashboard: undefined, base: undefined, lookOnly: undefined });
  if (!s) return null;
  const value = arrangementOf(s);
  const dropped: string[] = [];
  if (installed) {
    const missing = [...(value.panes ?? []).map((p) => p.appId), ...(value.dock?.appId ? [value.dock.appId] : []), ...(value.sidePanel ? [value.sidePanel.appId] : [])].filter((a) => !installed(a));
    const apps = [...new Set(missing)];
    if (missing.length) dropped.push(`${missing.length === 1 ? "1 pane" : `${missing.length} panes`} skipped: ${apps.map(appName).join(", ")} ${apps.length === 1 ? "is" : "are"} not installed`);
  }
  return { value, dropped };
}

/** Decode with this shell's rules: its arrangement parser and the apps installed here. */
export function decodeHere(raw: unknown, installed?: (appId: string) => boolean, appName?: (id: string) => string): Decoded<Arrangement> {
  return decodeBundle<Arrangement>(raw, { parseArrangement: (v) => parseArrangement(v, installed, appName), installed, appName });
}

/** A bundle's parts as a saved layout entry (Save a copy, Make my own copy). */
export function copyOf(b: Bundle, now: () => { mode: SavedLayout["mode"]; weights: number[] }): Omit<SavedLayout, "id" | "createdAt" | "updatedAt" | "pinned"> {
  const a = b.parts.arrangement;
  const shape = a ?? { name: b.name, kind: "structure" as const, ...now() };
  return {
    ...shape, name: b.name,
    ...(b.parts.shell ? { look: b.parts.shell } : {}),
    ...(b.parts.dashboard ? { dashboard: b.parts.dashboard } : {}),
    ...(a ? {} : { lookOnly: true as const }),
    ...(b.base ? { base: b.base } : {}),
  };
}

/** A saved layout entry as a bundle (Share…, Make this the team layout…). */
export function bundleOfSaved(s: SavedLayout, from?: { user: string; name: string }, madeWith?: string): Bundle {
  return encodeBundle<Arrangement>({
    name: s.name, madeWith, from, base: s.base,
    parts: { ...(s.lookOnly ? {} : { arrangement: arrangementOf(s) }), ...(s.look ? { shell: s.look } : {}), ...(s.dashboard ? { dashboard: s.dashboard } : {}) },
  });
}

// ---------------------------------------------------------------- pure: who may publish where
export interface TeamTarget { level: BaseLevel; id: string; name: string; account: string; org: string; canManage: boolean }

/** The workspace and project on screen, each with whether the person may publish its team layout (the Portal enforces it too). */
export function teamTargets(tree: ContextsTree | null): TeamTarget[] {
  const act = tree?.active;
  if (!tree || !act?.account || !act.org) return [];
  const acct = tree.accounts.find((a) => a.id === act.account);
  const org = acct?.orgs.find((o) => o.id === act.org);
  if (!acct || !org) return [];
  const orgAdmin = org.role === "owner" || org.role === "admin";
  const wsId = act.workspace.startsWith(`${acct.id}/`) ? act.workspace.slice(acct.id.length + 1) : act.workspace;
  const ws = org.workspaces.find((w) => w.id === wsId);
  if (!ws) return [];
  const wsAdmin = orgAdmin || ws.role === "admin";
  const out: TeamTarget[] = [{ level: "workspace", id: ws.id, name: ws.name, account: acct.id, org: org.id, canManage: wsAdmin }];
  const pj = act.project ? ws.projects.find((p) => p.id === act.project) : undefined;
  if (pj) out.push({ level: "project", id: pj.id, name: pj.name, account: acct.id, org: org.id, canManage: (pj.sharedFrom ? orgAdmin : wsAdmin) || pj.role === "manager" });
  return out;
}

export type Mode = "suggested" | "fixed";
export interface TeamLayout { bundle: Bundle; mode: Mode; rev: string; level: BaseLevel | "org"; dropped: string[] }
export type TeamRead = { team: TeamLayout | null; error: string | null };

/**
 * The team's shell layout from the Dashboard's resolved settings. An unset value (`{}`, the default) is no team layout. A value
 * this Mini cannot read is an error for managers and nothing for members: they stay on their own and `fixed` is not enforced.
 */
export function readTeam(values: Record<string, unknown> | undefined, sources: Record<string, string> | undefined, installed?: (id: string) => boolean): TeamRead {
  const raw = values?.shellLayout;
  if (!raw || typeof raw !== "object" || !Object.keys(raw).length) return { team: null, error: null };
  const d = decodeHere(raw, installed);
  if (!d.ok) return { team: null, error: d.message };
  const src = sources?.shellLayout;
  const level: TeamLayout["level"] = src === "project" || src === "workspace" ? src : "org";
  return { team: { bundle: d.bundle, mode: values?.shellLayoutMode === "fixed" ? "fixed" : "suggested", rev: revOf(raw), level, dropped: d.dropped }, error: null };
}

/** The Portal predates `shellLayout`: say so in words the person can act on. */
export const PORTAL_TOO_OLD = "Your Portal needs an update for team sidebar and top bar layouts.";
export const isPortalTooOld = (e: unknown) => /is not a setting of/i.test(e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- signals and actions (the shell's side)
export interface Received {
  /** The message's id. */
  id: string;
  kind: LayoutMessageKind;
  /** Who sent it, as the Portal says (never the bundle's own `from`). */
  sender: string;
  senderAddress: string;
  at: number;
  decoded: Decoded<Arrangement>;
  /** Proposals: the workspace or project it is for. */
  target?: { level: BaseLevel; id: string };
}

export const sharedWithMe = signal<Received[]>([]);
export const proposals = signal<Received[]>([]);
export const team = signal<TeamLayout | null>(null);
export const teamError = signal<string | null>(null);
export const sharingBusy = signal(false);
/** The Share… / Make this the team layout… dialog (frame/ShareLayoutDialog.tsx), with the layout it is about. */
export const shareDialog = signal<{ bundle: Bundle; mode: "person" | "team"; source?: SavedLayout } | null>(null);
export const openShare = (bundle: Bundle, mode: "person" | "team" = "person", source?: SavedLayout) => { shareDialog.value = { bundle, mode, source }; };
/** Is a Portal connected for the active context (sharing actions are hidden otherwise). */
export const portalTarget = computed(() => {
  const t = contexts.value;
  const act = t?.active;
  if (!t || !act?.account || !act.org) return null;
  const acct = t.accounts.find((a) => a.id === act.account);
  return acct?.orgs.some((o) => o.id === act.org) ? { account: acct.id, org: act.org, me: acct.user.id, myName: acct.user.name || acct.user.email } : null;
});
export const targets = computed(() => teamTargets(contexts.value));
export const manageable = computed(() => targets.value.filter((t) => t.canManage));

const installed = (id: string) => appById.value.has(id);
const appName = (id: string) => appById.value.get(id)?.manifest.name ?? id;
const enc = encodeURIComponent;

// ---------------------------------------------------------------- following (suggested) and fixed
const FOLLOW_KEY = "mini.teamLayout.follow.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
type Choice = "team" | "own";
function readChoices(): Record<string, Choice> { try { const v = JSON.parse(ls?.getItem(FOLLOW_KEY) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } }
const choices = signal<Record<string, Choice>>(readChoices());
const teamKey = (t: TeamLayout | null) => { const p = portalTarget.value; return p && t ? `${p.account}:${p.org}:${t.level}:${targets.value.find((x) => x.level === t.level)?.id ?? ""}` : ""; };
function setChoice(c: Choice) {
  const k = teamKey(team.peek());
  if (!k) return;
  const next = { ...choices.peek(), [k]: c };
  choices.value = next;
  try { ls?.setItem(FOLLOW_KEY, JSON.stringify(next)); } catch { /* kept for this session */ }
}
/** The team layout this person made the team's from this computer, last: no news to them (state/homeTeam.ts). */
const OWN_REV_KEY = "mini.teamLayout.ownRev.v1";
export const ownLayoutRev = signal<string | null>((() => { try { return ls?.getItem(OWN_REV_KEY) ?? null; } catch { return null; } })());
function noteOwnLayout(level: BaseLevel): void {
  const t = team.peek(), rev = t?.rev;
  if (!rev || t.level !== level) return; // the one in force here is somebody else's
  ownLayoutRev.value = rev;
  try { ls?.setItem(OWN_REV_KEY, rev); } catch { /* kept for this session */ }
}
const hasOwnLook = () => Object.keys(myLayout.value.shell).length + Object.keys(myLayout.value.apps).length > 0;
/** Does the person follow the suggested team layout? Their choice, else: yes when they have no layout of their own. */
export const following = computed(() => {
  const t = team.value;
  if (!t || t.mode === "fixed") return false;
  const c = choices.value[teamKey(t)];
  return c ? c === "team" : !hasOwnLook();
});
const TEAM_CACHE_MAX = 12;
const teamCache = new Map<string, { team: TeamLayout | null; error: string | null }>();
function rememberTeam(ctx: string, t: TeamLayout | null, err: string | null) {
  if (!ctx) return;
  if (teamCache.has(ctx)) teamCache.delete(ctx);
  teamCache.set(ctx, { team: t, error: err });
  while (teamCache.size > TEAM_CACHE_MAX) {
    const oldest = teamCache.keys().next().value;
    if (oldest === undefined) break;
    teamCache.delete(oldest);
  }
}

/** For tests: forget every follow choice. */
export function resetSharedLayoutsForTests() { choices.value = {}; ownLayoutRev.value = null; team.value = null; teamError.value = null; sharedWithMe.value = []; proposals.value = []; teamCache.clear(); }
export const followTeam = () => { setChoice("team"); applyTeamArrangement(true); };
export const keepMine = () => setChoice("own");

/**
 * The team layout's panes. A `fixed` one is applied by itself, once per team value (per workspace or project), so people can still
 * move panes after; a suggested one only when the person picks "Use team layout". Nothing else closes anyone's panes.
 */
const APPLIED_KEY = "mini.teamLayout.appliedRev.v2";
function applyTeamArrangement(force = false) {
  const t = team.peek();
  const a = t?.bundle.parts.arrangement;
  const k = teamKey(t);
  if (!t || !a || !k) return;
  let seen: Record<string, string> = {};
  try { const v = JSON.parse(ls?.getItem(APPLIED_KEY) ?? "{}"); if (v && typeof v === "object") seen = v; } catch { /* none */ }
  if (!force && seen[k] === t.rev) return;
  seen[k] = t.rev;
  try { ls?.setItem(APPLIED_KEY, JSON.stringify(seen)); } catch { /* none */ }
  // The team layout's panes come with its other parts and the person's follow choice, so a panes-only Undo is not offered
  // here; only an app it skipped is said. (Use my layout and Undo layout change still put the panes back.)
  applyArrangementNow(t.bundle.name, a, { text: `The team layout “${t.bundle.name}” is in place.`, quiet: true });
}
/**
 * Open a received arrangement's views in its shape (never as a recipe launch: its params are gone, it is a plain bundle here),
 * with one toast that names any app it skipped and offers Undo (`showApplied`). False when nothing of it could be opened.
 */
function applyArrangementNow(name: string, a: Arrangement, o: { text?: string; quiet?: boolean } = {}): boolean {
  return untracked(() => {
    const s = parseSavedLayout({ ...a, kind: a.kind === "recipe" ? "bundle" : a.kind, id: "shared", name, pinned: false, createdAt: 0, updatedAt: 0 });
    if (!s) return false;
    const r = savedLayoutFor(layout.peek(), s, bundleEnv());
    if (r.layout === layout.peek() && s.kind !== "structure") { toast(`Nothing in “${name}” can be opened here.`, { icon: "warn" }); return false; }
    showApplied(r, o.text ?? `Applied “${name}”.`, o.quiet ? { quiet: true } : {});
    return true;
  });
}

let wired = false;
/** Keep `teamLook` (what the layout editor layers) in step with the team layout and the person's choice. Once per window. */
export function wireSharedLayouts() {
  if (wired) return;
  wired = true;
  partHooks.apply = (s) => { if (s.look) void applyLook(s.name, s.look); if (s.dashboard) void applyDashboard(s.name, s.dashboard); };
  layoutSavedTaps.add(() => { if (following.peek()) setChoice("own"); });
  effect(() => {
    const t = team.value;
    const follow = following.value;
    const shell = t?.bundle.parts.shell;
    teamLook.value = t && shell && (t.mode === "fixed" || follow) ? { name: t.bundle.name, shell: shell.shell, apps: shell.apps, fixed: t.mode === "fixed", follow } : null;
  });
  effect(() => { if (team.value?.mode === "fixed") applyTeamArrangement(); });
  // "Revert to original" also stops following a suggested team layout.
  layoutRevertTaps.add(() => { if (following.peek()) setChoice("own"); });
  let lastCtx = "", lastDash = false;
  effect(() => {
    const act = contexts.value?.active;
    const ctx = act ? JSON.stringify([act.account ?? "", act.org ?? "", act.workspace, act.project ?? ""]) : "";
    // The Dashboard may arrive after the contexts at boot: its presence is part of what decides a reload.
    const dash = appById.value.has(DASHBOARD_APP);
    if (ctx === lastCtx && dash === lastDash) return;
    const moved = ctx !== lastCtx;
    const prevCtx = lastCtx;
    lastCtx = ctx; lastDash = dash;
    if (moved) {
      if (prevCtx) rememberTeam(prevCtx, team.peek(), teamError.peek());
      const hit = teamCache.get(ctx);
      team.value = hit ? hit.team : null;
      teamError.value = hit ? hit.error : null;
      sharedWithMe.value = [];
      proposals.value = [];
    }
    void untracked(loadTeam);
  });
}

// ---------------------------------------------------------------- loading
/** The team layout of the workspace or project on screen (the host's org-config, cached for offline use). */
let teamSeq = 0;
const contextKey = () => { const a = contexts.peek()?.active; return a ? `${a.account}:${a.org}:${a.workspace}:${a.project ?? ""}` : ""; };
export async function loadTeam(): Promise<void> {
  const seq = ++teamSeq;
  if (!portalTarget.peek() || !appById.peek().has(DASHBOARD_APP)) { team.value = null; teamError.value = null; return; }
  const asked = contextKey();
  try {
    const r = await api.orgConfig(DASHBOARD_APP);
    if (seq !== teamSeq || asked !== contextKey()) return; // another workspace or a newer read answered first
    const read = readTeam(r.values, r.sources, installed);
    team.value = read.team;
    teamError.value = read.error;
  } catch { /* offline with nothing cached, or no Dashboard: keep what is shown */ }
}

interface WireMessage { id: string; from: string; subject?: string; body: string; at: number }
interface WireConversation { id: string; kind: string; title?: string; scope?: { kind: string; id: string }; names?: Record<string, string>; lastAt?: number; head?: number }
/** How far back a conversation is read for layouts: its latest messages. */
const RECENT = 100;

async function layoutMessages(account: string, org: string, c: WireConversation, me: string): Promise<{ m: WireMessage; kind: LayoutMessageKind; raw: unknown }[]> {
  // Without `since` the Portal answers the latest page.
  const h = await api.portal<{ messages?: WireMessage[] }>(account, "GET", `orgs/${enc(org)}/conversations/${enc(c.id)}/messages?limit=${RECENT}`);
  const out: { m: WireMessage; kind: LayoutMessageKind; raw: unknown }[] = [];
  for (const m of h.messages ?? []) {
    if (!m || m.from === `user:${me}`) continue;
    const p = parseLayoutMessage(m);
    if (p) out.push({ m, kind: p.kind, raw: p.raw });
  }
  return out;
}

/** Layouts people sent to me (their direct messages), newest first; and, for managers, proposals to the team. */
export async function loadReceived(): Promise<void> {
  const p = portalTarget.peek();
  if (!p) { sharedWithMe.value = []; proposals.value = []; return; }
  try {
    const list = await api.portal<{ conversations?: WireConversation[] }>(p.account, "GET", `orgs/${enc(p.org)}/conversations?kind=dm`);
    const got: Received[] = [];
    for (const c of (list.conversations ?? []).slice(0, 30)) {
      const msgs = await layoutMessages(p.account, p.org, c, p.me);
      if (!msgs.length) continue;
      const one = await api.portal<{ conversation?: WireConversation }>(p.account, "GET", `orgs/${enc(p.org)}/conversations/${enc(c.id)}`).catch(() => null);
      for (const { m, kind } of msgs.filter((x) => x.kind === "share")) {
        got.push({ id: m.id, kind, sender: one?.conversation?.names?.[m.from] ?? m.from.replace(/^user:/, ""), senderAddress: m.from, at: m.at, decoded: decodeHere(msgs.find((x) => x.m.id === m.id)!.raw, installed, appName) });
      }
    }
    sharedWithMe.value = got.sort((a, b) => b.at - a.at);
  } catch (e) { failToast(e); }
  await loadProposals();
}

/** Open (and join) the workspace's or project's proposal channel. Joining is idempotent: the Portal answers the one that exists. */
async function proposalChannel(t: TeamTarget): Promise<WireConversation> {
  const r = await api.portal<{ conversation: WireConversation }>(t.account, "POST", `orgs/${enc(t.org)}/conversations`, {
    kind: "channel", title: PROPOSAL_CHANNEL, open: true, scope: { kind: t.level, id: t.id },
  });
  return r.conversation;
}

async function loadProposals(): Promise<void> {
  const got: Received[] = [];
  for (const t of manageable.peek()) {
    try {
      const c = await proposalChannel(t);
      const me = portalTarget.peek()?.me ?? "";
      for (const { m, kind, raw } of await layoutMessages(t.account, t.org, c, me)) {
        if (kind !== "proposal") continue;
        got.push({ id: m.id, kind, sender: c.names?.[m.from] ?? m.from.replace(/^user:/, ""), senderAddress: m.from, at: m.at, decoded: decodeHere(raw, installed, appName), target: { level: t.level, id: t.id } });
      }
    } catch { /* that channel cannot be read: nothing to show */ }
  }
  proposals.value = got.sort((a, b) => b.at - a.at);
}

// ---------------------------------------------------------------- capturing what is on screen
/** The Dashboard's widgets as a part (its headless list action). Null when there is no Dashboard or nothing can travel. */
export async function currentDashboardPart(): Promise<DashboardPart | null> {
  if (!appById.peek().has(DASHBOARD_APP)) return null;
  try {
    const r = await api.invoke({ action: "dashboard.widgets.list.v1", input: {} });
    const out = r.status === "ok" ? (r.output as { layout?: DashboardPart } | undefined) : undefined;
    return out?.layout ?? null;
  } catch { return null; }
}

/** What is on screen as a bundle: the panes (with their apps, never their content), "My layout", and the Dashboard. */
export async function captureCurrent(name: string, draft?: ShellPart): Promise<Bundle> {
  const s = captureLayout(layout.peek(), maxPanes.peek(), { id: "now", name, kind: layout.peek().items.length ? "bundle" : "structure", pinned: false, now: Date.now() });
  const look: ShellPart = draft ?? { shell: myLayout.peek().shell, apps: myLayout.peek().apps };
  const dashboard = await currentDashboardPart();
  const p = portalTarget.peek();
  return encodeBundle<Arrangement>({ name, madeWith: status.peek()?.version, from: p ? { user: p.me, name: p.myName } : undefined, parts: { arrangement: arrangementOf(s), shell: look, ...(dashboard ? { dashboard } : {}) } });
}
export const bundleFor = (s: SavedLayout) => { const p = portalTarget.peek(); return bundleOfSaved(s, p ? { user: p.me, name: p.myName } : undefined, status.peek()?.version); };

// ---------------------------------------------------------------- applying
/** Use a layout's sidebar and top bar as "My layout" (keeping site edits and where it applies). One click puts the old one back. */
export async function applyLook(name: string, look: ShellPart): Promise<boolean> {
  const before = myLayout.peek();
  const next = { ...before, enabled: true, shell: look.shell, apps: look.apps };
  myLayout.value = next;
  try { await api.saveCoreSettings({ [LAYOUT_EDIT_KEY]: next }); } catch (e) { myLayout.value = before; failToast(e); return false; }
  toast(`Using the sidebar and top bar of “${name}”.`, {
    icon: "check", action: "Undo",
    onAction: () => { myLayout.value = before; void api.saveCoreSettings({ [LAYOUT_EDIT_KEY]: before }).catch((e) => failToast(e)); },
  });
  return true;
}

/** Give the Dashboard a layout's widgets (it applies them the next time it is open, as the person's own). */
export async function applyDashboard(name: string, part: DashboardPart): Promise<boolean> {
  if (!appById.peek().has(DASHBOARD_APP)) { toast("The Dashboard is not installed, so its part was skipped.", { icon: "warn" }); return false; }
  try {
    const r = await api.invoke({ action: "dashboard.layout.apply.v1", input: { name, items: part.items, ...(part.customs ? { customs: part.customs } : {}) } });
    if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error.message : "The Dashboard needs your approval first. Check Requests.");
    return true;
  } catch (e) { failToast(e); return false; }
}

/** The `dropped` notes `parseArrangement` writes for panes whose apps are not installed (the applied toast names those apps itself). */
const PANES_SKIPPED = /^\d+ panes? skipped: /;

/**
 * Apply every part of a bundle (the person's click). A layout this Mini cannot read is refused whole. `from`: who sent it, so
 * the toast says "Applied Tomas's “Review bench”." (SHL-19); its Undo puts the panes back, and the sidebar and top bar have
 * their own Undo (`applyLook`).
 */
export async function applyBundle(d: Decoded<Arrangement>, from?: string): Promise<boolean> {
  if (!d.ok) { toast(d.message, { icon: "warn" }); return false; }
  const b = d.bundle;
  const who = from?.trim();
  const panes = b.parts.arrangement ? applyArrangementNow(b.name, b.parts.arrangement, { text: who ? `Applied ${who}’s “${b.name}”.` : `Applied “${b.name}”.` }) : false;
  if (b.parts.shell) await applyLook(b.name, b.parts.shell);
  if (b.parts.dashboard) await applyDashboard(b.name, b.parts.dashboard);
  const rest = panes ? d.dropped.filter((x) => !PANES_SKIPPED.test(x)) : d.dropped;
  if (rest.length) toast(`${rest.join(". ")}.`, { icon: "warn" });
  return true;
}

const shapeNow = () => { const s = captureLayout(layout.peek(), maxPanes.peek(), { id: "x", name: "x", kind: "structure", pinned: false, now: 0 }); return { mode: s.mode, weights: s.weights }; };

/** Save a copy into the person's own saved layouts. Nothing of theirs is overwritten. */
export function saveCopy(d: Decoded<Arrangement>): SavedLayout | null {
  if (!d.ok) { toast(d.message, { icon: "warn" }); return null; }
  const s = addSavedLayout(copyOf(d.bundle, shapeNow));
  if (s) toast(`Saved “${s.name}” to your layouts.${d.dropped.length ? ` ${d.dropped.join(". ")}.` : ""}`, { icon: "check" });
  return s;
}

/** "Make my own copy" of the team layout: a personal layout that remembers where it came from, so it can be proposed back. */
export function cloneTeam(): SavedLayout | null {
  const t = team.peek();
  const tg = t && targets.peek().find((x) => x.level === t.level);
  if (!t) return null;
  const b: Bundle = { ...t.bundle, name: `${t.bundle.name} (my copy)`, ...(tg ? { base: { level: tg.level, id: tg.id, rev: t.rev } } : {}) };
  return saveCopy({ ok: true, bundle: b, dropped: [] });
}

// ---------------------------------------------------------------- sending
async function send(account: string, org: string, conv: string, b: Bundle, kind: LayoutMessageKind): Promise<void> {
  await api.portal(account, "POST", `orgs/${enc(org)}/conversations/${enc(conv)}/messages`, { subject: layoutSubject(b, kind), body: layoutMessageBody(b, kind) });
}

export interface Person { userId: string; name: string }
/** People in the organisation to send a layout to (the Portal's directory). */
export async function findPeople(q: string, where?: { account: string; org: string; me: string }): Promise<Person[]> {
  const p = where ?? portalTarget.peek();
  if (!p) return [];
  const r = await api.portal<{ people?: { userId: string; name?: string; email?: string }[] }>(p.account, "GET", `orgs/${enc(p.org)}/people?limit=20${q.trim() ? `&q=${enc(q.trim())}` : ""}`);
  return (r.people ?? []).filter((x) => x.userId !== p.me).map((x) => ({ userId: x.userId, name: x.name || x.email || x.userId }));
}

/** Send a layout to one person: their direct message with me, found or made through the existing routes. Size checked first. */
export async function shareTo(person: Person, b: Bundle, parts: readonly PartName[]): Promise<{ ok: boolean; message: string }> {
  const p = portalTarget.peek();
  if (!p) return { ok: false, message: "Connect to a Portal to share layouts." };
  const picked = pickParts(b, parts);
  if (!partsOf(picked).length) return { ok: false, message: "Pick at least one part to share." };
  const f = fits(picked, "message");
  if (!f.ok) return { ok: false, message: f.message! };
  sharingBusy.value = true;
  try {
    const dm = await api.portal<{ conversation: { id: string } }>(p.account, "POST", `orgs/${enc(p.org)}/conversations`, { kind: "dm", members: [`user:${person.userId}`] });
    await send(p.account, p.org, dm.conversation.id, picked, "share");
    return { ok: true, message: `Sent “${picked.name}” to ${person.name}.` };
  } catch (e) { return { ok: false, message: explain(e) }; } finally { sharingBusy.value = false; }
}

/** The approach-1 fallback for a layout too large for a message: a file the person sends any way they like. */
export function layoutFile(b: Bundle): { name: string; text: string } {
  return { name: `${b.name.replace(/[^\w .-]+/g, "").trim() || "layout"}.mini-layout.json`, text: JSON.stringify(b, null, 2) };
}
/** A layout file someone gave me: decoded like any received layout. */
export function readLayoutFile(text: string): Decoded<Arrangement> {
  try { return decodeHere(JSON.parse(text), installed, appName); } catch { return { ok: false, reason: "not-a-layout", message: "This file is not a Mini layout." }; }
}

/** One line for each widget its owner built and typed something in: its name, and what. */
export const typedLines = (b: Bundle): string[] => builtWidgets(b).filter((w) => w.typed).map((w) => `${w.title}: ${w.typed}`);

/**
 * Propose a clone back to the team it came from (that workspace's or project's "Mini layouts" channel). With widgets that hold
 * something the person typed, they are asked first, each named with it. Null: they said no.
 */
export async function propose(s: SavedLayout): Promise<{ ok: boolean; message: string } | null> {
  const base = s.base;
  const t = base && targets.peek().find((x) => x.level === base.level && x.id === base.id);
  if (!base || !t) return { ok: false, message: "Open the workspace or project this copy came from to propose it." };
  const b = bundleFor(s);
  const f = fits(b, "message", "proposal");
  if (!f.ok) return { ok: false, message: f.message! };
  const typed = typedLines(b);
  if (typed.length) {
    const go = await new Promise<boolean>((resolve) => {
      confirmDlg.value = { title: `Propose “${b.name}” to ${t.name}?`, body: "Everyone there can see what was typed in these widgets.", list: typed, confirm: "Propose", run: () => resolve(true), cancel: () => resolve(false) };
    });
    if (!go) return null;
  }
  try {
    const c = await proposalChannel(t);
    await send(t.account, t.org, c.id, b, "proposal");
    return { ok: true, message: `Proposed “${b.name}” to ${t.name}.` };
  } catch (e) { return { ok: false, message: explain(e) }; }
}

// ---------------------------------------------------------------- publishing
const SHELL_PARTS = "sidebar, top bar and panes";
/** `now`: not saved, because somebody else changed the team layout since it was shown. This is what it is now. */
export interface PublishResult { ok: boolean; message: string; now?: TeamNow }

const teamPath = (t: TeamTarget) => `${t.level === "project" ? "projects" : "workspaces"}/${enc(t.id)}/apps/${DASHBOARD_APP}/config`;
const SHELL_KEYS = ["shellLayout", "shellLayoutMode"] as const, DASH_KEYS = ["layout", "layoutMode"] as const;
type LayoutKey = (typeof SHELL_KEYS)[number] | (typeof DASH_KEYS)[number];

/** What a workspace or project has as its team layout: the settings in force there, and which of them are its own. */
export interface TeamNow { values: Partial<Record<LayoutKey, unknown>>; own: { shell: boolean; dashboard: boolean } }
export async function teamNow(t: TeamTarget): Promise<TeamNow> {
  const r = await api.portal<{ values?: Record<string, unknown>; sources?: Record<string, string> }>(t.account, "GET", teamPath(t));
  const values: TeamNow["values"] = {};
  for (const k of [...SHELL_KEYS, ...DASH_KEYS]) if (r.values?.[k] !== undefined) values[k] = r.values[k];
  const own = (k: LayoutKey) => r.sources?.[k] === t.level;
  return { values, own: { shell: own("shellLayout"), dashboard: own("layout") } };
}
const keysOf = (parts: readonly PartName[]): LayoutKey[] => [...(parts.some((p) => p !== "dashboard") ? SHELL_KEYS : []), ...(parts.includes("dashboard") ? DASH_KEYS : [])];
const nameNow = (n: TeamNow): string | null => { const v = n.values.shellLayout as { name?: unknown } | undefined; return n.own.shell && typeof v?.name === "string" && v.name ? v.name : null; };

/** What publishing these parts takes the place of. Null when nothing was published there. */
export function replacesWords(n: TeamNow, parts: readonly PartName[], where: string): string | null {
  const name = nameNow(n);
  if (parts.some((p) => p !== "dashboard") && name) return `This replaces “${name}”, the team layout ${where} has now.`;
  return parts.includes("dashboard") && n.own.dashboard ? `This replaces the Dashboard ${where} has now.` : null;
}
function changedSince(t: TeamTarget, now: TeamNow): PublishResult {
  const name = nameNow(now);
  return { ok: false, now, message: `Somebody else changed the team layout of ${t.name} just now, so nothing was published.${name ? ` It is “${name}” now.` : ""} Publish again to replace it with yours.` };
}

/**
 * Make a layout the team layout of a workspace or project. The sidebar, top bar and panes go in `shellLayout`; the Dashboard
 * part in the Dashboard's own `layout`. Two writes, so a Portal that predates `shellLayout` still takes the Dashboard part.
 * `shown`: the team layout this person was looking at when they said so. One that changed since is not written over.
 */
export async function publishTeam(t: TeamTarget, b: Bundle, mode: Mode, parts: readonly PartName[] = partsOf(b), shown?: TeamNow): Promise<PublishResult> {
  if (!t.canManage) return { ok: false, message: `Only a manager of ${t.name} can change its team layout.` };
  const path = teamPath(t);
  const { base: _b, from: _f, ...clean } = pickParts(b, parts);
  const shellBundle = pickParts(clean as Bundle, parts.filter((p) => p !== "dashboard"));
  const dash = parts.includes("dashboard") ? clean.parts.dashboard : undefined;
  const done: string[] = [];
  const errors: string[] = [];
  if (partsOf(shellBundle).length) {
    const f = fits(shellBundle, "setting");
    if (!f.ok) return { ok: false, message: f.message! };
  }
  const now = await teamNow(t).catch(() => null); // the writes below say what is wrong
  if (now && shown && keysOf(parts).some((k) => JSON.stringify(now.values[k] ?? null) !== JSON.stringify(shown.values[k] ?? null))) return changedSince(t, now);
  // Someone may still get in between: a Portal that knows `base` refuses the write then.
  const base = (keys: readonly LayoutKey[]) => (now ? { base: Object.fromEntries(keys.map((k) => [k, now.values[k] ?? null])) } : {});
  const passed = async (e: unknown) => (newerValues(e) ? await teamNow(t).catch(() => null) : null);
  if (partsOf(shellBundle).length) {
    try { await api.portal(t.account, "PUT", path, { values: { shellLayout: shellBundle, shellLayoutMode: mode }, ...base(SHELL_KEYS) }); done.push(SHELL_PARTS); }
    catch (e) {
      const newer = await passed(e);
      if (newer) return changedSince(t, newer);
      errors.push(isPortalTooOld(e) ? PORTAL_TOO_OLD : explain(e));
    }
  }
  if (dash) {
    try { await api.portal(t.account, "PUT", path, { values: { layout: dash, layoutMode: mode }, ...base(DASH_KEYS) }); done.push("Dashboard"); }
    catch (e) {
      const newer = await passed(e);
      if (newer && !done.length) return changedSince(t, newer);
      errors.push(newer ? "Somebody else changed its Dashboard just now, so that was left as it is." : explain(e));
    }
  }
  if (done.length) void loadTeam().then(() => { if (done.includes(SHELL_PARTS)) noteOwnLayout(t.level); });
  if (!done.length) return { ok: false, message: errors.join(" ") || "Pick at least one part." };
  return { ok: !errors.length, message: `“${b.name}” is now the ${mode} team layout of ${t.name} (${done.join(" and ")}).${errors.length ? ` ${errors.join(" ")}` : ""}` };
}

/** Accept a proposal: it becomes the team layout. If the team layout changed since the copy was made, the manager is told first. */
export async function acceptProposal(r: Received, mode: Mode = team.peek()?.mode ?? "suggested"): Promise<PublishResult | null> {
  if (!r.decoded.ok) return { ok: false, message: r.decoded.message };
  const b = r.decoded.bundle;
  const t = targets.peek().find((x) => x.level === r.target?.level && x.id === r.target?.id);
  if (!t) return { ok: false, message: "Open that workspace or project to accept this proposal." };
  // Read now: another manager may have changed it since this Mini last looked.
  const shown = await teamNow(t).catch(() => undefined), kept = team.peek();
  const rev = !shown ? (kept?.level === t.level ? kept.rev : undefined) : shown.own.shell ? revOf(shown.values.shellLayout) : undefined;
  const changed = !!b.base && !!rev && b.base.rev !== rev;
  if (changed) {
    const go = await new Promise<boolean>((resolve) => {
      confirmDlg.value = {
        title: "The team layout changed since this copy",
        body: `${r.sender} started from an earlier team layout. Accepting replaces the current one with theirs; nothing is merged.`,
        confirm: "Make this the team layout", run: () => resolve(true), cancel: () => resolve(false),
      };
    });
    if (!go) return null;
  }
  return publishTeam(t, b, mode, partsOf(b), shown);
}
