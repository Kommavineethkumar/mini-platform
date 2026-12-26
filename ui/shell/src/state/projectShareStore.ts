// Sharing one thing of a project with the team, the shell's side (labs.projects; docs/design/projects.md, "Sharing"). It only talks to
// the team's Portal while the lab is on and a team's project is open in the sidebar, and nothing is sent but on the person's press in
// the Share sheet. What the team has is read again when Portal says it changed. Nothing here reaches an app or the Agent.
import { batch, computed, effect, signal } from "@preact/signals";
import { api, explain, HostError } from "../api/client";
import { announce } from "./announce";
import { labProjects } from "./labSignals";
import { itemKey, type Project, type ProjectItem } from "./projects";
import { currentProject, enterProject, onlyYou, projects, projectsLocked, setShareOf, sharedKeys, teamProjects } from "./projectsStore";
import { bareId, NOTES_APP, PEEK_BYTES, pageBody, parseBody, parseShares, type ShareBody, type ShareDays, sharedItems, shareKind, type TeamShare } from "./projectShare";
import { activeContext, contexts, eventTaps, toast } from "./store";

const DAY = 86_400;
/** At most this many links are looked into, so a crowded project does not ask Portal for hundreds of things. */
const PEEKS = 40;

/** Where a share goes: the team's project, on the Portal of the account this workspace is from. */
export interface ShareTarget { account: string; org: string; project: string; name: string; me: string; workspace: string }
function targetOf(team: string | undefined): ShareTarget | null {
  const act = activeContext.value;
  if (!team || !act?.account || !act.org) return null;
  const a = contexts.value?.accounts.find((x) => x.id === act.account), org = a?.orgs.find((o) => o.id === act.org);
  const ws = org?.workspaces.find((w) => w.id === act.workspace), p = teamProjects.value.find((x) => x.id === team);
  return a && p ? { account: act.account, org: bareId(act.org), project: bareId(team), name: p.name, me: bareId(a.user.id ?? ""), workspace: ws?.name ?? "" } : null;
}
/** The team's project the sidebar shows, or null: a project of the person's own, a personal workspace, or someone else may be looking. */
export const shareTarget = computed<ShareTarget | null>(() => (labProjects.value && !projectsLocked.value && onlyYou.value ? targetOf(currentProject.value?.team) : null));

/** What the team has in the open project. `state` "off" is a Portal or a role that has no sharing for this person. */
export const teamShares = signal<{ key: string; state: "loading" | "ready" | "failed" | "off"; list: TeamShare[] }>({ key: "", state: "off", list: [] });
/** What was read of shared things, by id. A shared thing never changes, so one reading is enough. */
export const shareBodies = signal<ReadonlyMap<string, ShareBody>>(new Map());
const keyFor = (t: ShareTarget) => `${t.account}|${t.org}|${t.project}`;

async function readBody(t: Pick<ShareTarget, "account">, id: string): Promise<ShareBody> {
  const had = shareBodies.peek().get(id);
  if (had) return had;
  const r = await api.portal<{ content?: unknown }>(t.account, "GET", `snapshots/${encodeURIComponent(id)}`);
  const body = parseBody(r?.content);
  shareBodies.value = new Map(shareBodies.peek()).set(id, body);
  return body;
}

let turn = 0;
export async function loadShares(): Promise<void> {
  const t = shareTarget.peek();
  if (!t) return;
  const key = keyFor(t), mine = ++turn;
  if (teamShares.peek().key !== key) teamShares.value = { key, state: "loading", list: [] };
  try {
    const r = await api.portal<unknown>(t.account, "GET", `orgs/${encodeURIComponent(t.org)}/snapshots?kind=note&project=${encodeURIComponent(t.project)}&limit=100`);
    if (mine !== turn) return;
    const list = parseShares(r, t.project, t.me, Date.now());
    teamShares.value = { key, state: "ready", list };
    const want = list.filter((s) => s.bytes <= PEEK_BYTES && !shareBodies.peek().has(s.id)).slice(0, PEEKS);
    const next = async (): Promise<void> => { const s = want.shift(); if (!s || mine !== turn) return; await readBody(t, s.id).catch(() => {}); return next(); };
    await Promise.all([next(), next(), next(), next()]);
  } catch (e) {
    if (mine !== turn) return;
    const refused = e instanceof HostError && (e.status === 403 || e.status === 404);
    teamShares.value = { key, state: refused ? "off" : "failed", list: refused ? [] : teamShares.peek().list };
  }
}

// Opening a team's project reads what the team has in it; leaving it forgets that.
let shown = "";
effect(() => {
  if (!labProjects.value) { if (shown) forget(); return; }
  const t = shareTarget.value, key = t ? keyFor(t) : "";
  if (key === shown) return;
  if (!key) { forget(); return; }
  shown = key;
  void loadShares();
});
function forget() { shown = ""; turn++; batch(() => { teamShares.value = { key: "", state: "off", list: [] }; shareBodies.value = new Map(); }); }

let again: ReturnType<typeof setTimeout> | undefined;
eventTaps.add((ev: { type: string; [k: string]: unknown }) => {
  if (!shown || ev.type !== "portal.invalidate" || ev.account !== shareTarget.peek()?.account || !Array.isArray(ev.scopes) || !ev.scopes.includes("snapshots")) return;
  clearTimeout(again);
  again = setTimeout(() => void loadShares(), 150);
});

effect(() => {
  const p = shareTarget.value ? currentProject.value : null;
  const keys = p ? sharedItems(p, teamShares.value.list, shareBodies.value).map(itemKey) : [];
  const was = sharedKeys.peek();
  if (keys.length !== was.size || keys.some((k) => !was.has(k))) sharedKeys.value = new Set(keys);
});

// ---------------------------------------------------------------- the sheets

/** The Share sheet: which thing, and from which project. */
export const shareSheet = signal<{ project: string; item: ProjectItem } | null>(null);
/** A shared note that is open to read. */
export const readSheet = signal<TeamShare | null>(null);

/** The team's projects a thing of `p` can be shared in: the one it is, or for a project of the person's own any of the team's. */
export function targetsFor(p: Project): ShareTarget[] {
  if (!labProjects.value || projectsLocked.value || !onlyYou.value) return [];
  const act = activeContext.value, org = contexts.value?.accounts.find((a) => a.id === act?.account)?.orgs.find((o) => o.id === act?.org);
  if (org?.role === "guest") return [];
  return (p.team ? [p.team] : teamProjects.value.map((t) => t.id)).flatMap((id) => targetOf(id) ?? []);
}
export const canShare = (p: Project, i: ProjectItem): boolean => !!shareKind(i) && targetsFor(p).length > 0 && !(p.team && teamShares.value.state === "off");
export function openShare(p: Project, i: ProjectItem) { if (canShare(p, i)) shareSheet.value = { project: p.id, item: i }; }

/** The note as it is now, asked of Notes. Throws words to show. */
export async function readNote(id: string): Promise<{ title: string; text: string }> {
  const r = await api.invoke({ action: "notes.get.v1", input: { id } });
  const n = r.status === "ok" ? (r.output as { note?: { title?: unknown; text?: unknown } } | null)?.note : undefined;
  if (typeof n?.text !== "string") throw new Error("Notes can't find this note any more.");
  if (!n.text.trim()) throw new Error("This note is empty, so there is nothing to share yet.");
  return { title: typeof n.title === "string" ? n.title : "", text: n.text };
}

/** Plain words for what Portal answered. */
export function shareProblem(e: unknown): string {
  if (e instanceof HostError) {
    if ((e.detail as { code?: unknown } | undefined)?.code === "secrets_detected") return "This has something that looks like a password or key in it. Take that out, then share it.";
    if (e.status === 403) return "Your role in this team can't share things. An admin can change that.";
    if (/RetentionDays/.test(e.message)) return "Your organisation keeps shared things for less time than that. Pick a shorter time.";
    if (/limited to/.test(e.message)) return "This note is too long to share as a copy.";
  }
  return e instanceof Error && !(e instanceof HostError) && !(e instanceof TypeError) ? e.message : explain(e);
}

/** Send one thing to the team's project. `old` is the copy it takes the place of. Throws when it did not go. */
export async function shareNow(p: Project, i: ProjectItem, t: ShareTarget, days: ShareDays, content: ShareBody, old?: TeamShare): Promise<void> {
  const title = i.title.trim().slice(0, 120) || "Untitled";
  const r = await api.portal<{ snapshot?: { id?: unknown } }>(t.account, "POST", `orgs/${encodeURIComponent(t.org)}/snapshots`, {
    title, kind: "note", visibility: "org", projectId: t.project, expiresInSec: days * DAY, content: content.kind === "page" ? pageBody(content.url) : content.text,
  });
  const id = r?.snapshot?.id;
  if (typeof id === "string" && projects.peek().some((x) => x.id === p.id) && i.appId === NOTES_APP && p.team) setShareOf(p.id, itemKey(i), id);
  let left = false;
  if (old) await api.portal(t.account, "DELETE", `orgs/${encodeURIComponent(t.org)}/snapshots/${encodeURIComponent(old.id)}`).catch(() => { left = true; });
  announce(`Shared ${title} in ${t.name}`);
  const there = projects.peek().find((x) => x.team && bareId(x.team) === t.project);
  toast(left ? `Shared in ${t.name}. The older copy is still there too: stop sharing it in the list.` : `Shared in ${t.name}.`, { icon: "users", ...(there && there.id !== currentProject.peek()?.id ? { action: "Open it", onAction: () => enterProject(there.id) } : {}) });
  await loadShares();
}

/** Take one back. The team can't open it from then on; a copy someone saved for themselves stays theirs. */
export async function stopSharing(s: TeamShare): Promise<boolean> {
  const t = shareTarget.peek();
  if (!t || !s.mine) return false;
  try {
    await api.portal(t.account, "DELETE", `orgs/${encodeURIComponent(t.org)}/snapshots/${encodeURIComponent(s.id)}`);
  } catch (e) { toast(`${s.title} is still shared. ${shareProblem(e)}`, { icon: "warn" }); return false; }
  teamShares.value = { ...teamShares.peek(), list: teamShares.peek().list.filter((x) => x.id !== s.id) };
  announce(`Stopped sharing ${s.title}`);
  toast(`Stopped sharing ${s.title}. The team can't open it any more.`, { icon: "users" });
  return true;
}
/** What a shared thing is, read when the person opens it. */
export async function openBody(s: TeamShare): Promise<ShareBody> {
  const t = shareTarget.peek();
  if (!t) throw new Error("This project is not open any more.");
  return readBody(t, s.id);
}
