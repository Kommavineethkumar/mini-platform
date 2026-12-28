// The sets a team made from its own projects (docs/design/project-starters.md): read from and kept in the workspace's core room
// `starters`, beside the entry that says who started the workspace itself. Anybody who may add to the workspace may save a set there
// and take one out. What is kept of a project is shapeOf.ts.
import type { CollabScope } from "@mini/types";
import { collabScopeKey } from "@mini/types/collab";
import { HostError, api, explain, req } from "../api/client";
import { readCoreRoom, teamRoomPath, writeCoreRoom } from "./coreRooms";
import { parseList } from "./firstSteps";
import { SETS_MAX, parseSaved, savedValue, shapeOf, type SavedSet, type Shape } from "./shapeOf";
import { STARTER_APPS } from "./starterApps";
import type { StarterSet } from "./starterSets";
import { randomWord } from "./starterValues";
import { placePath } from "./starters";
import { parseShelfEntry, shelfOrder } from "./teamShelfLogic";
import { inOrder, parseAsk } from "./whoToAsk";

const PREFIX = "set-";
const session = `sets-${randomWord(12)}`;
export const newSetId = (): string => `${PREFIX}${randomWord(12)}`;

/** Why it did not go through, in words. */
export class NotSaved extends Error {}

/** The workspace a project is in; a workspace is its own. */
export const workspaceOf = (s: CollabScope): CollabScope => (s.kind !== "project" ? s : {
  ...s, kind: "workspace", projectId: undefined, sharedFrom: undefined, key: collabScopeKey("workspace", s), label: { workspace: s.label.workspace, ...(s.label.org ? { org: s.label.org } : {}) },
});

/** The team's sets, the newest first. */
export async function savedSets(scope: CollabScope): Promise<SavedSet[]> {
  const doc = await readCoreRoom(workspaceOf(scope), "starters");
  return (doc?.entries ?? []).filter((e) => e.id.startsWith(PREFIX)).flatMap((e) => parseSaved(e) ?? []).sort((a, b) => b.at - a.at);
}

const values = async (scope: CollabScope, app: string, room: string): Promise<[string, unknown][]> => {
  const path = teamRoomPath(scope, app, room), doc = path ? await req<{ entries?: Record<string, { value?: unknown; tomb?: boolean }> } | null>("GET", path) : null;
  return Object.entries(doc?.entries ?? {}).filter(([, e]) => e?.tomb !== true).map(([id, e]) => [id, e?.value]);
};
/** What is in the place now that a set could hold. Reads only. */
export async function readShape(scope: CollabScope): Promise<Shape> {
  const [board, notes, events, shapes, shelf, lists] = await Promise.all([
    api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`),
    values(scope, STARTER_APPS.note.id, "notes"), values(scope, STARTER_APPS.event.id, "schedule"), values(scope, STARTER_APPS.board.id, "canvas"),
    readCoreRoom(scope, "shelf"), readCoreRoom(scope, "starters"),
  ]);
  const kept = shelfOrder((shelf?.entries ?? []).flatMap((e) => parseShelfEntry(e) ?? [])).filter((e) => e.app === STARTER_APPS.note.id);
  return shapeOf({ board, notes, events, shapes, shelf: kept.map((e) => e.key), notesApp: STARTER_APPS.note.id, steps: (lists?.entries ?? []).flatMap((e) => parseList(e)?.steps ?? []), topics: (lists?.entries ?? []).flatMap((e) => inOrder(parseAsk(e)?.topics ?? [])) });
}

function why(e: unknown, scope: CollabScope): NotSaved {
  if (e instanceof NotSaved) return e;
  if (e instanceof HostError) {
    if (e.status === 403) return new NotSaved(`You can look at the workspace ${scope.label.workspace} but not add to it.`);
    if (e.status === 413) return new NotSaved("This set is too big to keep. Take out some of its notes.");
    if (e.code !== "upstream_error") return new NotSaved(explain(e));
  }
  return new NotSaved("Mini cannot reach your team right now. Try again when you are connected.");
}

/** Keep a set for everyone in the workspace. Throws `NotSaved` with the reason. */
export async function saveSet(scope: CollabScope, set: StarterSet): Promise<void> {
  const ws = workspaceOf(scope);
  try {
    if ((await savedSets(scope)).length >= SETS_MAX) throw new NotSaved(`${ws.label.workspace} keeps ${SETS_MAX} sets. Take one out first, in “Start with a set”.`);
    const r = await writeCoreRoom(ws, "starters", session, [{ op: "set", id: set.id, value: savedValue(set, ws.self?.name || "A teammate", Date.now()), ifSeq: 0 }]);
    if (!r?.applied.length) throw new NotSaved("The set was not kept. Try again.");
  } catch (e) { throw why(e, ws); }
}

/** Take a set out, if it is still as it was seen. False when somebody was first. */
export async function removeSet(scope: CollabScope, s: SavedSet): Promise<boolean> {
  const ws = workspaceOf(scope);
  try { return !!(await writeCoreRoom(ws, "starters", session, [{ op: "del", id: s.set.id, ifSeq: s.seq }]))?.applied.length; }
  catch (e) { throw why(e, ws); }
}
/** Put a set back as it was, with who saved it. */
export async function putSetBack(scope: CollabScope, s: SavedSet): Promise<void> {
  const ws = workspaceOf(scope);
  try { await writeCoreRoom(ws, "starters", session, [{ op: "set", id: s.set.id, value: s.value }]); }
  catch (e) { throw why(e, ws); }
}
