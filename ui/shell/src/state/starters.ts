// Starting a team's empty workspace or project with a set of first items (docs/design/project-starters.md): whether to offer it, the
// dialog, and the way back. This part is always there and small; what makes and takes back the items is starterMake.ts, read when
// it is needed. The sets are starterSets.ts.
//
// The offer is one card on Home, for a place where nobody has made anything yet and only to someone who may. It is worked out once
// per place, and an answer, or a place that turned out to be in use, is remembered on this computer.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { api, req } from "../api/client";
import { scopeFor } from "./collabScope";
import { readCoreRoom, teamRoomPath } from "./coreRooms";
import { teamPlace } from "./homeTeamStore";
import { bare } from "./inboxLogic";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { STARTER_APPS } from "./starterApps";
import type { Made } from "./starterMake";
import { appById, connection, contexts, toast } from "./store";

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function stored<T>(key: string, read: (v: unknown) => T, none: T): T {
  try { const raw = ls?.getItem(key); return raw ? read(JSON.parse(raw)) : none; } catch { return none; }
}
function store(key: string, v: unknown): void {
  try { if (v === null) ls?.removeItem(key); else ls?.setItem(key, JSON.stringify(v)); } catch { /* kept for this window */ }
}

// ---------------------------------------------------------------- the dialog

/** Whose place the dialog is for; null when it is closed. */
export const starterSheet = signal<CollabScope | null>(null);
/** Someone who may only look has nothing to start. */
export const canStart = computed(() => activeTeamScope.value?.capabilities.canWrite === true);
/** Sets are the workspace's, also when a project's shape is saved: someone who manages a project may only look at its workspace. */
export const canKeepSet = computed(() => {
  const tree = contexts.value;
  return canStart.value && !!tree && scopeFor({ ...tree, active: { ...tree.active, project: undefined } }, "team")?.capabilities.canWrite === true;
});
export function openStarters(scope = activeTeamScope.peek()): void { if (scope?.capabilities.canWrite) starterSheet.value = scope; }
export const closeStarters = (): void => { starterSheet.value = null; };
/** Whose shape is being saved as a set (frame/KeepShapeDialog.tsx); null when that dialog is closed. */
export const shapeSheet = signal<CollabScope | null>(null);
export function openShape(scope = activeTeamScope.peek()): void { if (scope && canKeepSet.peek()) shapeSheet.value = scope; }
export const closeShape = (): void => { shapeSheet.value = null; };
/** The story so far (frame/StoryDialog.tsx), which anybody in the place may read. */
export const storySheet = signal<CollabScope | null>(null);
export function openStory(scope = activeTeamScope.peek()): void { if (scope?.self) storySheet.value = scope; }
export const closeStory = (): void => { storySheet.value = null; };
/** "the project Launch", "the workspace Design". */
export const placeName = (s: CollabScope): string => s.label.project ?? s.label.workspace;
export const placeWord = (s: CollabScope): string => (s.kind === "project" ? "project" : "workspace");

/** An app of a set that can be used here; its items are left out otherwise. */
export const starterAppHere = (id: string): boolean => appById.value.get(id)?.enabled === true;

// ---------------------------------------------------------------- who started this place

/** The entry of the room `starters` that says a set was used here. A teammate wrote it: read as someone else's word. */
export const STARTED_ID = "place";
export interface Started { set: string; name: string; by: { id: string; name: string }; at: number; seq: number; value: unknown }
export async function readStarted(scope: CollabScope): Promise<Started | null> {
  const e = (await readCoreRoom(scope, "starters"))?.entries.find((x) => x.id === STARTED_ID);
  if (!e) return null;
  const v = isObj(e.value) ? e.value : {}, line = (x: unknown, max: number) => (typeof x === "string" ? x.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, max) : "");
  return { set: line(v.set, 60), name: line(v.name, 60) || "a set", by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, at: typeof v.at === "number" && Number.isFinite(v.at) ? Math.min(v.at, Date.now()) : e.at, seq: e.seq, value: e.value };
}

// ---------------------------------------------------------------- the offer

const DONE_KEY = "mini.starters.done.v1";
/** Places with an answer, the latest last. */
const DONE_MAX = 60;
const readDone = (): string[] => stored(DONE_KEY, (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []), []);
let done = readDone();
/** This place is not asked about again on this computer. */
export function settle(place: string | null): void {
  if (!place) return;
  done = [...readDone().filter((p) => p !== place), place].slice(-DONE_MAX);
  store(DONE_KEY, done);
  if (offered.peek() === place) offered.value = null;
}
/** The place that was found empty. */
const offered = signal<string | null>(null);
/** The scope to offer a set to: the place in front, when it is the one that was found empty. */
export const starterOffer = computed<CollabScope | null>(() => (offered.value !== null && offered.value === teamPlace() ? activeTeamScope.value : null));

const sizeOf = async (scope: CollabScope, app: string, room: string): Promise<number> => {
  const path = teamRoomPath(scope, app, room), doc = path ? await req<{ entries?: Record<string, { tomb?: boolean }> }>("GET", path) : null;
  return Object.values(doc?.entries ?? {}).filter((e) => e?.tomb !== true).length;
};
/** The Portal's address of the place, for its board. */
export const placePath = (s: CollabScope): string => (s.kind === "project" ? `projects/${encodeURIComponent(bare(s.projectId))}` : `workspaces/${encodeURIComponent(bare(s.workspaceId))}`);

const asked = new Set<string>();
/** Find out, once per window, whether anybody has made anything in the place in front. Reads only; a failure just asks again later. */
export const lookForOffer = (): Promise<void> => { const it = findOffer(); looking = Promise.all([looking, it]).then(() => {}); return it; };
/** What has been asked so far is answered: a line that comes after this one waits for it. */
export const offerKnown = (): Promise<void> => looking;
let looking: Promise<void> = Promise.resolve();
async function findOffer(): Promise<void> {
  const scope = activeTeamScope.peek(), place = teamPlace();
  if (!scope?.account || !place || !scope.capabilities.canWrite || connection.peek() !== "online" || asked.has(place) || done.includes(place)) return;
  if (!Object.values(STARTER_APPS).some((a) => appById.peek().get(a.id)?.enabled)) return;
  asked.add(place);
  try {
    const board = await api.portal<{ tasks?: unknown[] }>(scope.account, "GET", `${placePath(scope)}/board`);
    let used = !!board?.tasks?.length;
    // One after another, so a place in use is known after one question.
    used ||= (await sizeOf(scope, STARTER_APPS.note.id, "notes")) > 0;
    used ||= (await readStarted(scope)) !== null;
    used ||= ((await readCoreRoom(scope, "shelf"))?.entries.length ?? 0) > 0;
    if (used) settle(place); else if (!done.includes(place)) offered.value = place;
  } catch { asked.delete(place); }
}
/** A teammate has started the place while the card was up. */
export function startedElsewhere(ev: MiniEvent): void {
  const scope = starterOffer.peek();
  if (scope && ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) settle(teamPlace());
}

// ---------------------------------------------------------------- the way back

const MADE_KEY = "mini.starters.made.v1";
/** How long the command bar offers to take a set out again. */
export const UNDO_MS = 24 * 3_600_000;
const readMade = (): Made | null => stored(MADE_KEY, (v) => (isObj(v) && v.v === 1 && typeof v.at === "number" && Array.isArray(v.tasks) && Array.isArray(v.rooms) ? (v as unknown as Made) : null), null);
export const lastMade = signal<Made | null>(readMade());
export function rememberMade(m: Made | null): void { lastMade.value = m; store(MADE_KEY, m); }
/** The set this person made in the place in front, while it can still be taken out. */
export const undoable = computed<Made | null>(() => {
  const m = lastMade.value;
  return m && m.place === teamPlace() && Date.now() - m.at < UNDO_MS ? m : null;
});
let undoing = false;
/** Take the items out again, saying what stays because someone has worked on it. */
export async function undoStarter(scope: CollabScope, made: Made): Promise<void> {
  if (undoing) return;
  undoing = true;
  try {
    const { takeBack, takenWords } = await import("./starterMake");
    const r = await takeBack(scope, made);
    if (lastMade.peek()?.at === made.at) rememberMade(r.failed.length ? { ...made, ...r.rest } : null);
    toast(takenWords(r), { ...(r.failed.length ? { icon: "warn", action: "Try again", onAction: () => { void undoStarter(scope, { ...made, ...r.rest }); } } : {}), ...(r.left.length ? { ttl: 10_000 } : {}) });
  } catch { toast("Mini cannot reach your team right now, so nothing was taken out. Try again when you are connected.", { icon: "warn" }); }
  finally { undoing = false; }
}

/** For tests: forget everything this window holds. */
export function resetStartersForTests(): void { starterSheet.value = null; shapeSheet.value = null; storySheet.value = null; offered.value = null; asked.clear(); done = readDone(); lastMade.value = readMade(); }
