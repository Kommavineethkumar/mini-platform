// "Move or copy to another workspace" (docs/design/move-work.md), the steps. The app's worker in each workspace does its own part
// (sdk/types/moveWork.ts says which and in what order) and Mini's window asks them, as the person. What a team shares is read and written
// here for them, in the app's own rooms, so the Portal decides what this person may do in either place.
import type { Context } from "@mini/types";
import { type MoveParcel, type MoveStep, moveAction, newMoveToken, readMoveParcel, readNeeds, readWrites, type RoomRows, type RoomWrite } from "@mini/types/moveWork";
import { parseSharedKey } from "@mini/types/sharedItem";
import { api, explain, req } from "../api/client";
import { scopeFor } from "../state/collabScope";
import { readTeamRoom, teamRoomPath } from "../state/coreRooms";
import { endGoing, forgetMoved, goingAs, noteGoing, noteMoved } from "../state/moveWork";
import { contexts } from "../state/store";

/** As many as the Portal takes at once. */
const OPS_AT_ONCE = 50;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function scopeOf(at: Context) {
  const tree = contexts.peek(), scope = tree && scopeFor({ ...tree, active: at });
  if (!scope || scope.kind === "personal") throw new Error("Mini couldn’t find that workspace. Try again.");
  return scope;
}
async function roomsOf(app: string, at: Context, needs: readonly { room: string; ids?: string[] }[]): Promise<RoomRows> {
  const scope = scopeOf(at), out: RoomRows = {};
  for (const { room, ids } of needs) {
    const rows = await readTeamRoom(scope, app, room);
    out[room] = rows.filter((r) => r.value !== undefined && (!ids || ids.includes(r.id))).map(({ id, value, seq }) => ({ id, value, seq }));
  }
  return out;
}
/** Every one of them is in, or this throws. */
async function write(app: string, at: Context, writes: readonly RoomWrite[]): Promise<void> {
  if (!writes.length) return;
  const scope = scopeOf(at);
  for (const { room, ops } of writes) for (let i = 0; i < ops.length; i += OPS_AT_ONCE) {
    const path = teamRoomPath(scope, app, room, "/ops");
    if (!path) throw new Error("Mini couldn’t find that workspace. Try again.");
    const part = ops.slice(i, i + OPS_AT_ONCE);
    const said = await req<{ applied?: unknown[]; rejected?: unknown[] } | null>("POST", path, { session: "move", ops: part });
    if (said?.rejected?.length || said?.applied?.length !== part.length) throw new Error("Someone changed it at the same moment. Try again.");
  }
}

/** One step, in one workspace: asked again with the team's entries when the app needs them. */
export async function step(app: string, what: MoveStep, context: Context, input: object): Promise<Record<string, unknown>> {
  const ask = async (more: object) => {
    const r = await api.invoke({ action: moveAction(app, what), input: { ...input, ...more }, context });
    if (r.status !== "ok") throw Object.assign(new Error("error" in r ? r.error.message : "The app did not answer."), { code: "error" in r ? r.error.code : undefined });
    return isObj(r.output) ? r.output : {};
  };
  const first = await ask({}), needs = readNeeds(first);
  const out = needs ? await ask({ rooms: await roomsOf(app, context, needs) }) : first;
  const writes = readWrites(out.writes);
  if (!writes) throw new Error("The app did not answer.");
  await write(app, context, writes);
  return out;
}

export async function giveOf(app: string, from: Context, key: string): Promise<MoveParcel> {
  const p = readMoveParcel(await step(app, "give", from, { key }));
  if (!p) throw new Error("Mini couldn’t read it. Try again.");
  return p;
}

export interface Went { key: string; title: string; token: string; /** It left the first place. */ left: boolean; /** Why it did not, when it was to. */ why?: string }

/**
 * Take it there and, for a move, away from here. Throws while nothing has changed for the person: the thing is where it was. Once it is
 * there this never throws: a move that can't take it away here says so, and the thing is in both places.
 */
export async function carry(app: string, p: MoveParcel, from: Context, to: Context, o: { team: boolean; move: boolean }): Promise<Went> {
  const same = { app, key: p.key, mark: p.mark, from, to, team: o.team }, token = goingAs(same)?.token ?? newMoveToken();
  noteGoing({ ...same, token });
  let there: { key: string; title: string };
  try {
    const out = await step(app, "take", to, { token, from, parcel: { key: p.key, title: p.title, kind: p.kind, body: p.body }, ...(o.team ? { team: true } : {}) });
    const key = parseSharedKey(out.key);
    if (!key) throw new Error("The app did not answer.");
    there = { key, title: typeof out.title === "string" && out.title ? out.title : p.title };
  } catch (e) {
    // Whatever part of it got there goes again. When even that is not answered, the token stays, and the next try finds that part.
    await step(app, "untake", to, { key: "", token, ...(o.team ? { team: true } : {}) }).then(() => endGoing(token), () => {});
    throw e;
  }
  if (!o.move) { endGoing(token); return { ...there, token, left: false }; }
  try {
    // Kept first: a window that closes right after the last step still knows where it went.
    noteMoved({ app, key: p.key, title: p.title, from, to, toKey: there.key });
    await step(app, "leave", from, { key: p.key, mark: p.mark, token });
    endGoing(token);
    return { ...there, token, left: true };
  } catch (e) {
    // It may have left with only the answer lost, so it is asked back: a thing that never left is as it was.
    await step(app, "back", from, { key: p.key, token }).catch(() => {});
    forgetMoved(app, from, p.key);
    endGoing(token);
    return { ...there, token, left: false, why: explain(e) };
  }
}

/** Undo: back here first, and only then out of there. Says what is true at the end, or null when all is as it was. */
export async function undoCarry(app: string, p: Pick<MoveParcel, "key" | "title">, from: Context, to: Context, went: Went, team: boolean, place: string): Promise<string | null> {
  if (went.left) {
    try { await step(app, "back", from, { key: p.key, token: went.token }); } catch (e) { return `${explain(e)} It is still in ${place}.`; }
    forgetMoved(app, from, p.key);
  }
  try { await step(app, "untake", to, { key: went.key, token: went.token, ...(team ? { team: true } : {}) }); return null; } catch (e) { return went.left ? `It is back here. ${explain(e)}` : explain(e); }
}
