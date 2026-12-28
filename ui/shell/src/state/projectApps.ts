// Which made apps belong to which project, kept live from the workspace's core room `projectapps` while a page shows it, and changed there
// (docs/design/library-made.md, "By project"). The room is the workspace's also with a project in front, so every project is seen from one place.
// Rules and shapes are in projectAppsModel.ts. A change is shown once the Portal took it: what a person sees is what the team sees.
import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { CollabScope, ContextsTree, MiniEvent } from "@mini/types";
import { HostError, explain } from "../api/client";
import { scopeFor } from "./collabScope";
import { readCoreRoom, roomClosed, writeCoreRoom } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { moved, moveOps, NO_PLACES, placesOf, plainId, realMoves, type Move, type Places, type ProjectName } from "./projectAppsModel";
import { selfWindowId } from "./runtimeBus";
import { contexts, eventTaps, toast } from "./store";
import { reachable } from "./teamShelf";

export const PROJECT_APPS = "projectapps";
/** `failed`: the Portal did not answer, and `places` is what was known before. `closed`: the workspace is not this person's to see. */
interface Room { status: "loading" | "ready" | "failed" | "closed"; places: Places }
const NONE: Room = { status: "loading", places: NO_PLACES };
const rooms = signal<ReadonlyMap<string, Room>>(new Map());
const put = (key: string, next: (was: Room) => Room): void => { rooms.value = new Map(rooms.peek()).set(key, next(rooms.peek().get(key) ?? NONE)); };

/** The whole workspace that a workspace or project is in, with the person's own role there; null when it is not in their account's list. */
export function workspaceOf(tree: ContextsTree | null | undefined, scope: Pick<CollabScope, "account" | "orgId" | "workspaceId">): CollabScope | null {
  if (!tree || !scope.account || !scope.orgId) return null;
  const s = scopeFor({ ...tree, active: { account: scope.account, org: scope.orgId, workspace: scope.workspaceId } }, "team");
  return s?.kind === "workspace" && s.capabilities.canRead ? s : null;
}
/** The workspace's own projects. One that another workspace shares with some people here is left out: the room is everyone's here, and that project isn't. */
const projectsIn = (tree: ContextsTree | null | undefined, scope: CollabScope): readonly ProjectName[] =>
  tree?.accounts.find((a) => a.id === scope.account)?.orgs.find((o) => o.id === scope.orgId)?.workspaces.find((w) => w.id === scope.workspaceId)?.projects.filter((p) => !p.sharedFrom) ?? [];

const reads = new Map<string, { again: boolean }>();
async function read(team: CollabScope): Promise<void> {
  const under = reads.get(team.key);
  if (under) { under.again = true; return; }
  const mine = { again: false };
  reads.set(team.key, mine);
  try {
    do {
      mine.again = false;
      try { const doc = await readCoreRoom(team, PROJECT_APPS); put(team.key, () => ({ status: "ready", places: placesOf(doc?.entries ?? []) })); }
      catch (e) { put(team.key, (was) => (roomClosed(e) ? { status: "closed", places: NO_PLACES } : { ...was, status: "failed" })); }
    } while (mine.again);
  } finally { reads.delete(team.key); }
}

export interface ProjectApps {
  places: Places;
  /** The workspace's own projects as this person's account lists them. */
  projects: readonly ProjectName[];
  /** The person can put apps into projects now. */
  may: boolean;
  /** The whole workspace, for a change; null when the person is only in the project. */
  team: CollabScope | null;
}
/** Live while whoever asks is on the page. */
export function useProjectApps(scope: CollabScope): ProjectApps {
  const tree = contexts.value, team = workspaceOf(tree, scope), projects = projectsIn(tree, scope), up = reachable(scope), key = team && projects.length ? team.key : undefined;
  useEffect(() => {
    if (!team || !key) return;
    const heard = (ev: MiniEvent) => {
      const missed = (ev.type === "portal.resync" && (!ev.account || ev.account === team.account)) || ev.type === "events.lagged";
      if (missed || (ev.type === "portal.collab.ops" && (ev.target as { id?: unknown } | undefined)?.id === `${CORE}/${PROJECT_APPS}` && eventIn(ev, team))) void read(team);
    };
    eventTaps.add(heard);
    void read(team);
    return () => { eventTaps.delete(heard); };
  }, [key, up]);
  const room = (key && rooms.value.get(key)) || NONE;
  return { places: room.places, projects, may: room.status === "ready" && up && !!team?.capabilities.canWrite, team };
}

const session = `projectapps-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
/** The Portal takes this many changes in one request. */
const OPS = 50;
function whyNot(e: unknown): string {
  if (e instanceof HostError) {
    if (e.status === 403) return "You can look at this workspace but not change it.";
    if (e.status === 413) return "This workspace cannot keep more apps in projects.";
    if (e.code !== "upstream_error") return explain(e);
  }
  return "Mini cannot reach your team right now. Try again when you are connected.";
}

/** Make these moves for the whole team; `said` is what the person reads after, with Undo. False when it did not go through, which they are told. */
export async function moveApps(team: CollabScope, moves: readonly Move[], said: string): Promise<boolean> {
  const real = realMoves(rooms.peek().get(team.key)?.places ?? NO_PLACES, moves), took: Move[] = [];
  let why = "";
  for (let i = 0; i < real.length && !why; i += OPS) {
    const part = real.slice(i, i + OPS);
    try {
      const r = await writeCoreRoom(team, PROJECT_APPS, session, moveOps(part)), not = new Set(r?.rejected.map((x) => x.i));
      if (!r || not.size) why = "Try again.";
      const went = r ? part.filter((_, k) => !not.has(k)) : [];
      took.push(...went);
      put(team.key, (was) => ({ ...was, places: moved(was.places, went) }));
    } catch (e) { why = whyNot(e); }
  }
  const undo = took.length ? { action: "Undo", undo: true, onAction: () => { void moveApps(team, took.map((m) => ({ ...m, on: !m.on })), "It is as it was."); } } : {};
  if (why) { toast(`${took.length ? "Not everything was saved." : "Not saved."} ${why}`, { icon: "warn", ...undo }); return false; }
  if (real.length) toast(said, undo);
  return true;
}
/** The project's name for a sentence. */
export const projectName = (projects: readonly ProjectName[], id: string | undefined): string | undefined => (id ? projects.find((p) => plainId(p.id) === plainId(id))?.name : undefined);

/** For tests: forget what this window holds. */
export function resetProjectAppsForTests(): void { rooms.value = new Map(); reads.clear(); }
