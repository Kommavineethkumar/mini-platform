// Browser identities (Prompt 33, docs/design/browser-project-identities.md). A tab belongs to exactly one identity:
// the personal profile, a project profile (one per Portal project), the agent's store or a private session. Each
// identity is its own engine store (`personal`, `project-<key>`, `agent`, `private`), so cookies, site storage,
// permissions and history never cross between them. Pure functions: the UI and pages.ts call them.
import type { Tab } from "./types";

/** A project profile the person made. `key` is the engine store's key (`project-<key>`); it never changes. */
export interface ProjectProfile {
  key: string;
  /** The Portal project it is for. */
  projectId: string;
  name: string;
  orgName?: string;
  createdAt: number;
}

export type Identity =
  | { kind: "personal" }
  | { kind: "project"; key: string }
  | { kind: "agent" }
  | { kind: "private" };

export const PERSONAL: Identity = { kind: "personal" };
export const STORE_PREFIX = "project-";
const KEY_MAX = 32;

/**
 * The store key of a project: its id made safe for a folder name (`a-z`, `0-9`, `-`), then a hash of the exact id, at most
 * 32 characters. The Browser's profile list is kept per workspace but engine stores are per computer, so the key comes from
 * the id alone: the same project always has the same store, and two ids that read alike ("prj_a", "prj-A") never share one.
 */
export function projectKey(projectId: string): string | null {
  if (!projectId) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < projectId.length; i++) h = Math.imul(h ^ projectId.charCodeAt(i), 0x01000193) >>> 0;
  const tag = h.toString(36);
  const slug = projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, KEY_MAX - tag.length - 1).replace(/-+$/g, "");
  return slug ? `${slug}-${tag}` : tag;
}

export const validKey = (k: string) => /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(k);

/** The identity of a tab. Private and agent tabs are never in a project profile. */
export function identityOf(tab: Pick<Tab, "private" | "agent" | "profile">): Identity {
  if (tab.private) return { kind: "private" };
  if (tab.agent) return { kind: "agent" };
  const key = tab.profile?.startsWith(STORE_PREFIX) ? tab.profile.slice(STORE_PREFIX.length) : null;
  return key && validKey(key) ? { kind: "project", key } : PERSONAL;
}

/** The engine store of an identity (what `create` and the host's history are told). */
export function storeOf(id: Identity): string {
  return id.kind === "project" ? STORE_PREFIX + id.key : id.kind;
}

/** `Tab.profile` for an identity: only project identities carry one. */
export const profileField = (id: Identity): string | undefined => (id.kind === "project" ? STORE_PREFIX + id.key : undefined);

export const sameIdentity = (a: Identity, b: Identity) => storeOf(a) === storeOf(b);

export interface IdentityLabel {
  /** Short text for the chip: "Personal", "Acme launch", "Agent", "Private". */
  label: string;
  /** One line that says where site state is kept. */
  detail: string;
  kind: Identity["kind"];
  /** The profile is gone (deleted or never made on this computer): the tab does not open until the person decides. */
  missing?: boolean;
}

export function labelOf(id: Identity, profiles: ProjectProfile[]): IdentityLabel {
  switch (id.kind) {
    case "personal": return { kind: "personal", label: "Personal", detail: "Your personal profile: its own cookies, site data and history." };
    case "agent": return { kind: "agent", label: "Agent", detail: "The agent's profile: separate from yours; you can see and stop what it does." };
    case "private": return { kind: "private", label: "Private", detail: "Private: nothing is kept after the private tabs close." };
    case "project": {
      const p = profiles.find((x) => x.key === id.key);
      if (!p) return { kind: "project", label: "Missing project profile", detail: "This tab's project profile is not on this computer.", missing: true };
      return { kind: "project", label: p.name, detail: `Project profile for ${p.name}${p.orgName ? ` (${p.orgName})` : ""}: sign-ins and site data stay in this project.` };
    }
  }
}

/**
 * The project's plain name for a tab in a project profile, for text that leaves the Browser (the agent's tab list, the
 * Markdown export). Null for personal, private and agent tabs, and when the profile list could not be read (`profiles` null),
 * so a tab is never called "Missing project profile" just because the list failed to load.
 */
export function profileNameOf(tab: Pick<Tab, "private" | "agent" | "profile">, profiles: ProjectProfile[] | null): string | null {
  if (tab.private || tab.agent || !profiles) return null;
  const id = identityOf(tab);
  return id.kind === "project" ? labelOf(id, profiles).label : null;
}

// ---------------------------------------------------------------- where a link opens

/** A link to open: from another app (`open.url`), a deep link that names a project, or a page in a tab. */
export interface LinkRequest {
  url: string;
  /** The project the link is for (`open.url` data `project: {id, name?}`). */
  project?: { id: string; name?: string } | null;
  /** The tab it came from (a link or pop-up in a page): it opens in the same identity. */
  opener?: Identity | null;
}

export type LinkPlan =
  | { open: Identity; why: string }
  | { ask: { projectId: string; projectName?: string; reason: "no_profile" | "unsupported" }; why: string };

/**
 * Where a link opens. The rules, in order:
 * 1. A link that names a project opens in that project's profile, and if there is none here the person is asked
 *    (make the profile, or open it in Personal on purpose). It never falls back to another profile's accounts.
 * 2. A link from a page opens in the page's own identity (private stays private, the agent's stays the agent's).
 * 3. Anything else opens in the personal profile.
 * `projectsSupported` is false when this engine cannot keep a project profile apart (macOS before 14).
 */
export function planLink(req: LinkRequest, profiles: ProjectProfile[], projectsSupported = true): LinkPlan {
  if (req.project?.id) {
    // By the project's id, never by the key: two ids can make the same key, and a near match is another project's accounts.
    const p = profiles.find((x) => x.projectId === req.project!.id);
    if (!projectsSupported) return { ask: { projectId: req.project.id, projectName: req.project.name, reason: "unsupported" }, why: "This computer cannot keep a project profile apart." };
    if (p) return { open: { kind: "project", key: p.key }, why: `The link is for ${p.name}.` };
    return { ask: { projectId: req.project.id, projectName: req.project.name, reason: "no_profile" }, why: "The link is for a project that has no profile here yet." };
  }
  if (req.opener) return { open: req.opener, why: "Links open in the profile of the page they came from." };
  return { open: PERSONAL, why: "Links from other apps open in your personal profile." };
}

/** `open.url` data → a link request (`{url, project?: {id, name?}}`; `project` may also be a bare id). */
export function linkOfIntent(data: unknown, url: string): LinkRequest {
  const d = (data ?? {}) as { project?: unknown };
  const p = d.project;
  if (typeof p === "string" && p) return { url, project: { id: p } };
  if (p && typeof p === "object" && typeof (p as { id?: unknown }).id === "string" && (p as { id: string }).id) {
    const name = (p as { name?: unknown }).name;
    return { url, project: { id: (p as { id: string }).id, ...(typeof name === "string" && name ? { name } : {}) } };
  }
  return { url };
}

// ---------------------------------------------------------------- history per profile

/**
 * The history a tab may suggest from: its own profile's visits only. A project tab never suggests personal pages (or another
 * project's), a personal or agent tab never suggests a project's, and a private tab suggests none.
 */
export function historyFor<T extends { profile?: string }>(list: readonly T[], tab: Pick<Tab, "private" | "agent" | "profile"> | null | undefined): T[] {
  if (!tab) return list.filter((h) => !h.profile);
  const id = identityOf(tab);
  if (id.kind === "private") return [];
  const store = id.kind === "project" ? STORE_PREFIX + id.key : undefined;
  return list.filter((h) => (h.profile || undefined) === store);
}

// ---------------------------------------------------------------- reopening Mini

/** A tab coming back after Mini reopens: it opens in its own profile, or waits when that profile is gone. */
export function restorePlan(tab: Pick<Tab, "private" | "agent" | "profile">, profiles: ProjectProfile[]): { open: Identity } | { hold: string } {
  const id = identityOf(tab);
  if (id.kind === "project" && !profiles.some((p) => p.key === id.key)) {
    return { hold: "This tab belonged to a project profile that is not on this computer. It stays closed so it does not open with another profile's accounts." };
  }
  return { open: id };
}

// ---------------------------------------------------------------- choosing a profile with the keyboard

export interface PickerState { index: number; open: boolean }

/** The identities the picker offers for a new tab, in order: Personal, then each project profile by name. */
export function pickerChoices(profiles: ProjectProfile[]): Identity[] {
  return [PERSONAL, ...[...profiles].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ kind: "project", key: p.key }) as Identity)];
}

/**
 * One key in the profile picker: arrows and Home/End move, Enter or Space choose, Escape closes, 1–9 choose directly.
 * Returns the next state and, when the person chose, the index chosen.
 */
export function pickerKey(s: PickerState, key: string, count: number): { state: PickerState; chose?: number; handled: boolean } {
  if (!s.open) {
    if (key === "Enter" || key === " " || key === "ArrowDown") return { state: { index: s.index, open: true }, handled: true };
    return { state: s, handled: false };
  }
  const at = (i: number) => ({ index: (i + count) % count, open: true });
  switch (key) {
    case "ArrowDown": return { state: at(s.index + 1), handled: true };
    case "ArrowUp": return { state: at(s.index - 1), handled: true };
    case "Home": return { state: at(0), handled: true };
    case "End": return { state: at(count - 1), handled: true };
    case "Enter": case " ": return { state: { index: s.index, open: false }, chose: s.index, handled: true };
    case "Escape": return { state: { index: s.index, open: false }, handled: true };
    default:
      if (/^[1-9]$/.test(key) && Number(key) <= count) return { state: { index: Number(key) - 1, open: false }, chose: Number(key) - 1, handled: true };
      return { state: s, handled: false };
  }
}

// ---------------------------------------------------------------- switching and clearing

/**
 * Switching the profile new tabs use. Open tabs never move: each keeps its own profile (its signed-in pages would
 * otherwise reload signed in as someone else). Returns the tabs that stay in another profile, for the note.
 */
export function switchDefault(tabs: Pick<Tab, "id" | "private" | "agent" | "profile">[], to: Identity): { default: Identity; others: string[] } {
  return { default: to, others: tabs.filter((t) => !t.private && !t.agent && !sameIdentity(identityOf(t), to)).map((t) => t.id) };
}

/**
 * Clearing one project profile: its tabs close first (a page keeps what it has in memory), then the engine deletes the
 * store's site data and the host deletes the profile's history. Personal, agent and private are never cleared here.
 */
export function clearPlan(key: string, tabs: Pick<Tab, "id" | "private" | "agent" | "profile">[]): { store: string; closeTabs: string[] } | null {
  if (!validKey(key)) return null;
  const store = STORE_PREFIX + key;
  return { store, closeTabs: tabs.filter((t) => !t.private && !t.agent && t.profile === store).map((t) => t.id) };
}

/** A new project profile for a Portal project (null when the project id makes no key, or the project already has one). */
export function newProfile(project: { id: string; name: string; orgName?: string }, profiles: ProjectProfile[], now: number): ProjectProfile | null {
  if (profiles.some((p) => p.projectId === project.id)) return null;
  const key = projectKey(project.id);
  if (!key || !validKey(key) || profiles.some((p) => p.key === key)) return null;
  return { key, projectId: project.id, name: project.name.trim() || project.id, ...(project.orgName ? { orgName: project.orgName } : {}), createdAt: now };
}

/** Stored profiles, cleaned (unknown shapes and bad keys dropped, one per key). */
export function readProfiles(v: unknown): ProjectProfile[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: ProjectProfile[] = [];
  for (const p of v as Partial<ProjectProfile>[]) {
    if (!p || typeof p.key !== "string" || !validKey(p.key) || seen.has(p.key) || typeof p.projectId !== "string" || typeof p.name !== "string") continue;
    seen.add(p.key);
    out.push({ key: p.key, projectId: p.projectId, name: p.name, ...(typeof p.orgName === "string" ? { orgName: p.orgName } : {}), createdAt: typeof p.createdAt === "number" ? p.createdAt : 0 });
  }
  return out;
}
