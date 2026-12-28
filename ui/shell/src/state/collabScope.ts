// The shell's side of `mini.collab` (docs/design/collaborative-sdk-and-accessibility.md § 2-4): which scope an app works
// in (personal, team workspace or project), the person's role and what it allows, the per-app "personal copy" switch,
// what each view's room last reported (for the top band's pill), and the `collab.local` relay between windows.
//
// Fails closed: a team context whose role the shell cannot find is `viewer` (read-only), never an editor.
import { computed, signal } from "@preact/signals";
import { capabilitiesFor, collabScopeKey, effectiveRole, personalCollabScope, rolesInPlace, type CollabScope, type ContextsTree } from "@mini/types";
import { framesOf, post, type FrameCtx } from "../frame/bridge";
import type { CollabStatusReport } from "./bridgeMsg";
import { selfWindowId } from "./runtimeBus";
import { contexts, focused } from "./store";

export type CollabMode = "personal" | "team";
export type { CollabStatusReport };

/** Per-app override: `"personal"` makes that app work in the personal copy of a team context (`mini.collab.setMode`). */
export const appCollabMode = signal<Readonly<Record<string, CollabMode>>>({});

/** Set (or, with `"team"`, clear) an app's personal-copy override. Returns whether anything changed. */
export function setAppCollabMode(appId: string, mode: CollabMode): boolean {
  const cur = appCollabMode.peek();
  if ((cur[appId] ?? "team") === mode) return false;
  const next = { ...cur };
  if (mode === "personal") next[appId] = "personal"; else delete next[appId];
  appCollabMode.value = next;
  return true;
}

/** Pure: the scope of the tree's active context under `mode`. Null while no workspace is known (nothing to send). */
export function scopeFor(tree: ContextsTree | null | undefined, mode?: CollabMode): CollabScope | null {
  const act = tree?.active;
  if (!tree || !act?.workspace) return null;
  const local = tree.local.find((w) => w.id === act.workspace);
  const acct = act.account ? tree.accounts.find((a) => a.id === act.account) : undefined;
  const org = acct?.orgs.find((o) => o.id === act.org);
  const ws = org?.workspaces.find((w) => w.id === act.workspace);
  const prj = act.project ? ws?.projects.find((p) => p.id === act.project) : undefined;
  const label = { workspace: local?.name ?? ws?.name ?? act.workspace, ...(prj ? { project: prj.name } : {}), ...(org ? { org: org.name } : {}) };
  // A local workspace, or the personal copy of a team one: owner, full access, nothing leaves the device.
  if (!act.account || mode === "personal") return personalCollabScope(act.workspace, label);
  const kind = act.project ? "project" : "workspace";
  const role = effectiveRole(rolesInPlace(org?.role, ws?.role, prj), kind);
  const ids = { account: act.account, orgId: act.org, workspaceId: act.workspace, projectId: act.project };
  const name = acct?.user.name || acct?.user.email || "";
  // Taken out of it: an account that is online lists every place its person is in. What an open view shows from there goes too.
  const gone = acct?.status === "online" && (!ws || (kind === "project" && !prj));
  return {
    kind, key: collabScopeKey(kind, ids), account: act.account, ...(act.org ? { orgId: act.org } : {}), workspaceId: act.workspace,
    ...(act.project ? { projectId: act.project } : {}),
    ...(prj?.sharedFrom ? { sharedFrom: prj.sharedFrom } : {}),
    label, role, ...(org?.role === "guest" ? { guest: true } : {}), capabilities: { ...capabilitiesFor(role, kind), ...(gone ? { canRead: false } : {}) },
    ...(acct?.user.id ? { self: { id: acct.user.id, name } } : {}),
  };
}

/**
 * Whether the person is still in the scope of that key: its account is signed in on this computer, and lists the workspace or project. The
 * last is known only while the account is online. For what is kept on this computer of a team.
 */
export function stillIn(accounts: ContextsTree["accounts"], account: string, key: string): boolean {
  const a = accounts.find((x) => x.id === account);
  if (!a) return false;
  if (a.status !== "online") return a.status !== "signed_out";
  return a.orgs.some((o) => o.workspaces.some((w) => {
    const ids = { account: a.id, orgId: o.id, workspaceId: w.id };
    return key === collabScopeKey("workspace", ids) || w.projects.some((p) => key === collabScopeKey("project", { ...ids, projectId: p.id }));
  }));
}

/** The Project Brief is the only frame allowed a second scope while editing a personal copy. */
export function frameCollabScopes(appId: string, tree: ContextsTree | null, bound: ContextsTree["active"] | undefined, mode?: CollabMode) {
  if (!tree || !bound) return null;
  const boundTree = { ...tree, active: bound };
  const scope = scopeFor(boundTree, mode);
  if (!scope) return null;
  const teamScope = appId === "dev.mini.notes" && scope.kind === "personal" && bound.account ? scopeFor(boundTree, "team") : null;
  return { scope, ...(teamScope && teamScope.kind !== "personal" ? { teamScope } : {}) };
}

/** The scope `appId` works in right now. Reads signals, so effects and computeds that call it follow context, role and mode. */
export const resolveCollabScope = (appId: string): CollabScope | null => scopeFor(contexts.value, appCollabMode.value[appId]);

/** The active context is a team one (so "personal copy" means something). */
export const inTeamContext = computed(() => !!contexts.value?.active?.account);

// ------------------------------------------------------------------ status (feeds the top band's pill)

/** What each view's room last reported (`collab.status`), by view instance id. Dropped when the frame unmounts. */
export const collabStatus = signal<Readonly<Record<string, CollabStatusReport>>>({});

/** Changes each view still has to send, room by room: a view can hold several rooms, and its last report speaks for one of them. */
const waitingByRoom = signal<Readonly<Record<string, Readonly<Record<string, number>>>>>({});

/** Changes this view still has to send in one of its rooms, or in something of its own that is not a room (`collab.keeps`). */
export function recordWaiting(itemId: string, room: string, waiting: number) {
  const was = waitingByRoom.peek()[itemId] ?? {};
  if ((was[room] ?? 0) !== waiting) waitingByRoom.value = { ...waitingByRoom.peek(), [itemId]: { ...was, [room]: waiting } };
}
export function recordCollabStatus(itemId: string, report: CollabStatusReport) {
  recordWaiting(itemId, report.room, report.waiting ?? 0);
  collabStatus.value = { ...collabStatus.peek(), [itemId]: report };
}
export function forgetCollabStatus(itemId: string) {
  if (itemId in waitingByRoom.peek()) { const { [itemId]: _gone, ...rest } = waitingByRoom.peek(); waitingByRoom.value = rest; }
  if (!(itemId in collabStatus.peek())) return;
  const next = { ...collabStatus.peek() };
  delete next[itemId];
  collabStatus.value = next;
}

export interface FocusedCollab { itemId: string; appId: string; scope: CollabScope; report: CollabStatusReport; personalCopy: boolean; /** Changes of this view, in all its rooms, still to be sent. */ waiting: number }

const NO_ROOM: CollabStatusReport = { room: "", status: "closed", readOnly: false, peers: [] };
/** The focused view's room and scope, when that view has a live room; null otherwise (the pill is not drawn). */
export const focusedCollab = computed<FocusedCollab | null>(() => {
  const f = focused.value;
  if (!f) return null;
  const report = collabStatus.value[f.id];
  const copy = inTeamContext.value && appCollabMode.value[f.appId] === "personal";
  // An app that has no room of its own in a personal copy still needs the pill: it is the only way back to the team.
  if ((!report || report.status === "closed") && !copy) return null;
  // Of a personal copy the pill names the team it was copied from, which is where its button leads back to.
  const scope = copy ? scopeFor(contexts.value, "team") : resolveCollabScope(f.appId);
  if (!scope) return null;
  return { itemId: f.id, appId: f.appId, scope, report: report ?? NO_ROOM, personalCopy: copy, waiting: Object.values(waitingByRoom.value[f.id] ?? {}).reduce((sum, n) => sum + n, 0) };
});

// ------------------------------------------------------------------ `collab.local` relay (§ 4.3)

export const COLLAB_CHANNEL = "mini.collab.v1";
export interface CollabLocal { room: string; scopeKey: string; payload: Record<string, unknown> }
export interface CollabRelayMsg extends CollabLocal { appId: string; from: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** A message from another shell window on the channel; null when it is malformed or our own. */
export function parseRelay(raw: unknown, self: string): CollabRelayMsg | null {
  if (!isObj(raw) || !short(raw.appId, 200) || !short(raw.room, 64) || !short(raw.scopeKey, 800) || !short(raw.from, 200) || !isObj(raw.payload)) return null;
  if (raw.from === self) return null;
  return { appId: raw.appId, room: raw.room, scopeKey: raw.scopeKey, payload: raw.payload, from: raw.from };
}

let channel: BroadcastChannel | null | undefined;
const deliver = (appId: string, m: CollabLocal, except?: FrameCtx) => {
  for (const c of framesOf(appId)) if (c !== except && c.ready) post(c, { type: "collab.local", room: m.room, scopeKey: m.scopeKey, payload: m.payload });
};
/** The channel shared by this origin's shell windows; null where `BroadcastChannel` is missing (same-window relay only). */
function relayChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(COLLAB_CHANNEL);
    if (channel) channel.onmessage = (ev: MessageEvent) => { const m = parseRelay(ev.data, selfWindowId()); if (m) deliver(m.appId, m); };
  } catch { channel = null; }
  return channel;
}

/** Start listening for other windows' changes (idempotent). */
export function wireCollabRelay(): void { relayChannel(); }

/** An app's change: to its other frames in this window, and to its frames in the other windows. The sender hears nothing back. */
export function relayCollabLocal(from: FrameCtx, m: CollabLocal): void {
  deliver(from.appId, m, from);
  try { relayChannel()?.postMessage({ appId: from.appId, room: m.room, scopeKey: m.scopeKey, payload: m.payload, from: selfWindowId() } satisfies CollabRelayMsg); } catch { /* not cloneable, or the channel closed */ }
}

/** Tests: close the channel and forget everything. */
export function resetCollab(): void {
  try { channel?.close(); } catch { /* already closed */ }
  channel = undefined;
  appCollabMode.value = {};
  collabStatus.value = {};
  waitingByRoom.value = {};
}

/** The workspace a project is in; a workspace is its own. */
export const workspaceOf = (s: CollabScope): CollabScope => (s.kind !== "project" ? s : {
  ...s, kind: "workspace", projectId: undefined, sharedFrom: undefined, key: collabScopeKey("workspace", s), label: { workspace: s.label.workspace, ...(s.label.org ? { org: s.label.org } : {}) },
});
