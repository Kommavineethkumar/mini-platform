// Sharing an app a person made (docs/design/builder-share.md): where it can go, who is there, what is shared now, and the calls
// that change it. The Portal decides who may; this only asks. No DOM here (ShareApp.tsx draws it).
import { readListingVibe } from "@mini/types/vibe";
import { effectiveRole, isTeamWorkspace, rolesInPlace, type ContextsTree } from "@mini/types";
import type { VibeResult } from "@mini/types/vibe";
import { api, HostError } from "../../api/client";
import { fold } from "../../state/toldApart";

/** One place an app can be shared in: a team workspace, the project that is open, or the person's own account (`ownPlaces`). */
export interface SharePlace {
  key: string;
  account: string;
  me: string;
  /** The Portal's own id of the organisation, and its name. */
  org: string;
  orgName: string;
  kind: "workspace" | "project" | "user";
  /** The Portal's own id of the workspace or project, or of the person. */
  id: string;
  /** The workspace as the contexts tree names it, and its name: shared records are always the whole workspace's. */
  workspace: string;
  workspaceName: string;
  name: string;
  /** The person can let any app in there. Someone who cannot may still share their own, when the Portal says so (`peopleIn`). */
  decides: boolean;
}

const bare = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const READS_ONLY = new Set(["viewer", "guest"]);

/** Every place the person may share an app in: the open project, then the open workspace, then their other team workspaces. */
export function sharePlaces(tree: ContextsTree | null | undefined): SharePlace[] {
  const out: SharePlace[] = [];
  const active = tree?.active;
  for (const a of tree?.accounts ?? []) for (const o of a.orgs) for (const w of o.workspaces) {
    if (!isTeamWorkspace({ account: a.id, org: o.id, workspace: w.id })) continue;
    const at = { account: a.id, me: a.user.id, org: bare(o.id), orgName: o.name, workspace: w.id, workspaceName: w.name };
    const add = (kind: "workspace" | "project", id: string, name: string, project?: Parameters<typeof rolesInPlace>[2]) => {
      const role = effectiveRole(rolesInPlace(o.role, w.role, project), kind);
      if (!READS_ONLY.has(role)) out.push({ ...at, key: `${a.id}/${kind}/${bare(id)}`, kind, id: bare(id), name, decides: role === "owner" || role === "admin" || role === "manager" });
    };
    add("workspace", w.id, w.name);
    const p = active?.workspace === w.id && active.project ? w.projects.find((x) => x.id === active.project) : undefined;
    if (p) add("project", p.id, p.name, p);
  }
  const rank = (p: SharePlace) => (p.workspace !== active?.workspace ? 2 : p.kind === "project" ? 0 : 1);
  return out.sort((x, y) => rank(x) - rank(y));
}

/** The person's own account on each Portal, the open one first: an app kept there is theirs alone, and reaches the other computers they sign in on. */
export function ownPlaces(tree: ContextsTree | null | undefined): SharePlace[] {
  const all = (tree?.accounts ?? []).filter((a) => a.user?.id).map((a): SharePlace => ({ key: `${a.id}/user`, account: a.id, me: a.user.id, org: "", orgName: "", kind: "user", id: a.user.id, workspace: "", workspaceName: "", name: a.user.email || a.user.name, decides: true }));
  const open = tree?.active?.account;
  return all.sort((x, y) => Number(y.account === open) - Number(x.account === open));
}

export interface Member { id: string; name: string; email: string }

/** The others in this place, by name, and whether the person may share here without an admin's yes. An older Portal does not say. */
export async function peopleIn(place: SharePlace): Promise<{ people: Member[]; alone: boolean }> {
  const r = await api.portal<{ members?: unknown; mayShareAlone?: unknown }>(place.account, "GET", `${place.kind}s/${encodeURIComponent(place.id)}/members`);
  const rows = Array.isArray(r?.members) ? (r.members as Record<string, unknown>[]) : [];
  const people = rows.flatMap((m) => (typeof m.userId === "string" && m.userId !== place.me ? [{ id: m.userId, name: String(m.name || m.email || "Someone"), email: String(m.email ?? "") }] : []))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { people, alone: place.decides || r?.mayShareAlone === true };
}

interface Listing { id: string; version: string; status: string; at: number; people: Member[] | null; note?: string; /** A bot sent it back after its vibe check: nobody said no. */ failed?: true; botName?: string }

/** What this person shares of the app in one place. */
export interface ShareState {
  /** The listing approved last: it says who can get the app now. */
  live?: Listing;
  /** A request an admin has not answered yet. */
  waiting?: Listing;
  /** The last request, when an admin said no and nothing was asked since. */
  sentBack?: Listing;
  /** The fingerprint of each version the Portal has, so the same version is not sent twice. */
  sent: Record<string, string>;
  /** Everything of the person's that is out or waiting there, for a Portal that cannot stop it all in one call. */
  open: string[];
}

type Row = Record<string, unknown>;
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => Boolean(x) && typeof x === "object") : []);
const failedIn = (raw: unknown): Pick<Listing, "failed" | "botName"> => { const v = readListingVibe(raw); return v?.held === "failed" ? { failed: true, botName: v.check?.botName ?? v.checks[0]?.botName } : {}; };
const listingOf = (l: Row): Listing => ({
  id: String(l.id), version: String(l.version), status: String(l.status), at: Number(l.decidedAt ?? l.requestedAt ?? 0),
  people: Array.isArray(l.people) ? rowsOf(l.people).map((p) => ({ id: String(p.id), name: String(p.name || p.email || "Someone"), email: String(p.email ?? "") })) : null,
  ...(typeof l.note === "string" && l.note ? { note: l.note } : {}),
  ...failedIn(l.vibe),
});

/** Reads `GET /packages/{id}/versions` for one place. */
export function shareStateOf(versions: unknown, place: SharePlace): ShareState {
  const state: ShareState = { sent: {}, open: [] };
  const mine: Listing[] = [];
  for (const v of rowsOf(versions)) {
    if (typeof v.version === "string" && typeof v.sha256 === "string") state.sent[v.version] = v.sha256;
    for (const l of rowsOf(v.listings)) {
      const by = typeof l.requestedBy === "string" ? l.requestedBy : (l.requestedBy as Row | null)?.id;
      if (l.scopeKind === place.kind && l.scopeId === place.id && by === place.me) mine.push(listingOf(l));
    }
  }
  mine.sort((a, b) => b.at - a.at);
  state.live = mine.find((l) => l.status === "approved");
  state.waiting = mine.find((l) => l.status === "pending");
  state.open = mine.filter((l) => l.status === "approved" || l.status === "pending").map((l) => l.id);
  const last = mine.find((l) => l.status !== "withdrawn");
  if (last?.status === "rejected") state.sentBack = last;
  return state;
}

export async function readShare(appId: string, place: SharePlace): Promise<ShareState> {
  try {
    const r = await api.portal<{ versions?: unknown }>(place.account, "GET", `packages/${encodeURIComponent(appId)}/versions`);
    return shareStateOf(r?.versions, place);
  } catch (e) {
    // Never sent to this Portal: nothing is shared yet.
    if (e instanceof HostError && (e.status === 404 || e.code === "not_found")) return { sent: {}, open: [] };
    throw e;
  }
}

/** Whether this Portal can keep an app to named people. An older one would not read the names and share with everyone, so it is asked first. */
export async function canChoosePeople(place: SharePlace): Promise<boolean> {
  const r = await api.portal<{ features?: unknown }>(place.account, "GET", "health").catch(() => undefined);
  return Array.isArray(r?.features) && r.features.includes("listing.people");
}

export const TOO_OLD = "This Portal is too old to share with chosen people only. Share with everyone, or ask whoever looks after it to update it.";

export interface SharedPackage { appId: string; name: string; version: string; base64: string; sha256?: string; /** It keeps records people could share. */ records?: boolean }

/** The package's SHA-256, or undefined where the page has no Web Crypto (Mini opened over plain http from another device). */
export async function fingerprint(base64: string): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const CHANGED = "This app changed since it was last shared, but its version did not. Change something in Builder, then share it again.";

/** Shares this version with everyone in the place, or with `people` only. Answers whether it is out, or waits for an admin. */
export async function shareApp(pkg: SharedPackage, place: SharePlace, people: string[] | null, now: ShareState, vibe?: { result: VibeResult; confirmed: boolean; note?: string }): Promise<"shared" | "asked"> {
  const had = now.sent[pkg.version];
  if (had && pkg.sha256 && had !== pkg.sha256) throw new Error(CHANGED);
  if (people && !(await canChoosePeople(place))) throw new Error(TOO_OLD);
  const r: { listing?: { status?: string } } | undefined = had
    ? await api.portal(place.account, "POST", `packages/${encodeURIComponent(pkg.appId)}/versions/${encodeURIComponent(pkg.version)}/listings`, { scopeKind: place.kind, scopeId: place.id, ...(people ? { people } : {}), ...(vibe ? { vibe } : {}) })
    : await api.publish({ base64: pkg.base64, account: place.account, scope: { kind: place.kind, id: place.id }, ...(people ? { people } : {}), ...(vibe ? { vibe } : {}) });
  // The new request takes the place of one still waiting: an admin should not be asked about both.
  if (now.waiting && now.waiting.version !== pkg.version) await takeBack(place, now.waiting.id).catch(() => undefined);
  return r?.listing?.status === "approved" ? "shared" : "asked";
}

export const takeBack = (place: SharePlace, listing: string) => api.portal(place.account, "POST", `listings/${encodeURIComponent(listing)}/withdraw`, {});

/** Takes every version of an app kept for oneself back from one's other computers. Copies there stay. */
export async function stopKeeping(place: SharePlace, now: ShareState): Promise<void> {
  for (const id of now.open) await takeBack(place, id);
}

/** Stops sharing every version in this place. Answers the names of others who share the same app there, if any. */
export async function stopSharing(appId: string, place: SharePlace, now: ShareState): Promise<string[]> {
  const r = await api.portal<{ stillSharedBy?: { name?: string; email?: string }[] }>(place.account, "POST", `packages/${encodeURIComponent(appId)}/unshare`, { scopeKind: place.kind, scopeId: place.id }).catch(async (e) => {
    if (!(e instanceof HostError && e.status === 404)) throw e;
    for (const id of now.open) await takeBack(place, id);
    return undefined;
  });
  return (r?.stillSharedBy ?? []).map((u) => u.name || u.email || "Someone else");
}

/** The other apps in a place that go by the name this one would have there: one of them to say and to show, and how many there are. */
export interface NameTaken { id: string; by: string; mine: boolean; about: string; count: number }
/**
 * Whether people in this place would have two apps with one name. Read from the list of apps that the Portal gives this person, so it
 * says nothing of an app they may not see. Nothing where this app is out there under that name already: its next version changes nothing.
 */
export function nameTakenIn(items: unknown, pkg: Pick<SharedPackage, "appId" | "name">, me: string): NameTaken | undefined {
  // The list has Mini's own store and the person's own uploads too: only what is shared with people counts.
  const here = rowsOf(items).filter((i) => ["workspace", "project", "org"].includes(String(i.scopeKind)) && !i.retired && typeof i.packageId === "string" && fold(String(i.name ?? "")) === fold(pkg.name));
  const first = here[0];
  if (!first || here.some((i) => i.packageId === pkg.appId)) return undefined;
  const by = first.publisher as Row | string | null | undefined, who = typeof by === "string" ? { name: by } : by;
  return { id: String(first.packageId), by: String(who?.name || "Somebody"), mine: who?.id === me, about: typeof first.description === "string" ? first.description.trim() : "", count: here.length };
}
/** The same, asked of the Portal. An app can be shared without knowing: a list that cannot be read says nothing. */
export async function nameTaken(pkg: Pick<SharedPackage, "appId" | "name">, place: SharePlace): Promise<NameTaken | undefined> {
  const q = new URLSearchParams({ org: place.org, workspace: bare(place.workspace), ...(place.kind === "project" ? { project: place.id } : {}) });
  const r = await api.portal<{ items?: unknown }>(place.account, "GET", `catalog?${q}`).catch(() => undefined);
  return nameTakenIn(r?.items, pkg, place.me);
}

/** "Ravi", "Ravi and Priya", "Ravi, Priya and 2 more". */
export function names(list: readonly { name: string }[]): string {
  const n = list.map((x) => x.name);
  return n.length < 2 ? n[0] ?? "" : n.length === 2 ? `${n[0]} and ${n[1]}` : n.length === 3 ? `${n[0]}, ${n[1]} and ${n[2]}` : `${n[0]}, ${n[1]} and ${n.length - 2} more`;
}
export const audience = (people: Member[] | null, place: SharePlace) => (people ? names(people) : `everyone in ${place.name}`);

/** The app keeps records its people can share (Builder gives such an app actions for shared records). */
export const keepsRecords = (manifest: { actions?: readonly { id: string }[] } | undefined): boolean => !!manifest?.actions?.some((a) => a.id.endsWith(".change-shared.v1"));

/** A file name every system takes: the app's name, without what a path or Windows refuses. */
const REFUSED = '\\/:*?"<>|';
export const fileName = (name: string) => {
  const kept = [...name].map((c) => (c < " " || REFUSED.includes(c) ? " " : c)).join("");
  const short = [...kept.replace(/\s+/g, " ").replace(/^[. ]+/, "")].slice(0, 60).join("");
  return `${short.replace(/[. ]+$/, "") || "App"}.minipkg`;
};
