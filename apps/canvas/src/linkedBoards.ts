// What a board is called, for links between items of different apps (developer/linked-items.md): its name and whose it is, never what
// is on it. As in "Used in" (usedIn.ts), board names are told to the person alone: an assistant gets none.
//
// `mine:<room>` is a board on this device: one the person made, or the first board of a personal workspace. A team's board has the
// key of its room (sharedBoard.ts), read from the copies this device keeps of the workspace or project in front. A chat's board has no
// name of its own to tell it by, so it is left out.
import type { WorkerCtx } from "@mini/sdk/worker";
import { linkedItems, mineKey, parseLinkedAsk, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import { COLLAB_LIMITS } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import { scopeHere } from "./usedIn";
import { BOARD_LABEL, ownBoards, ownBoardsKey, teamBoards, teamListKey } from "./widgets";

const KIND = "Drawing board", FIRST = "canvas";

const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> =>
  (keys.length ? (await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys }))?.values ?? {} : {});

/** The team's boards here. Once this person was taken off the place there are none, whatever is still kept of it. */
async function teams(ctx: WorkerCtx): Promise<LinkedItem[]> {
  const { key, kind } = scopeHere(ctx), at = `collab/v1/t/${key}`, off = (room: string) => `${at}/${room}/access-removed`;
  const list = teamListKey(at), first = `${at}/${FIRST}/meta`;
  const [seen, rows] = await Promise.all([
    getMany(ctx, [first, off(FIRST), off("canvas.boards")]),
    ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix: list, limit: COLLAB_LIMITS.roomEntries }),
  ]);
  if (seen[off(FIRST)] === true || seen[off("canvas.boards")] === true) return [];
  const entries = rows?.entries ?? [], others = teamBoards(entries.map((e) => e.key.slice(list.length)), entries.map((e) => e.value), entries.length);
  const closed = await getMany(ctx, others.map((b) => off(b.id)));
  const item = (id: string, title: string): LinkedItem => ({ key: id, title, kind: KIND, detail: "Team board" });
  return [...(seen[first] ? [item(FIRST, BOARD_LABEL[kind])] : []), ...others.filter((b) => closed[off(b.id)] !== true).map((b) => item(b.id, b.title))];
}

export async function linkedBoards(input: unknown, ctx: WorkerCtx): Promise<{ items: LinkedItem[] }> {
  const who = whoAsksLinked(ctx.actor, ctx.task);
  parseLinkedAsk(input);
  if (who === "assistant") return { items: [] };
  const team = isTeamWorkspace(ctx.context), key = ownBoardsKey(ctx.context.workspace);
  const [kept, shared] = await Promise.all([getMany(ctx, [key]), team ? teams(ctx) : []]);
  const mine = (id: string, title: string): LinkedItem => ({ key: mineKey(id), title, kind: KIND, detail: "On this device" });
  return linkedItems(input, [...ownBoards(kept[key], Infinity).map((b) => mine(b.id, b.title)), ...shared, ...(team ? [] : [mine(FIRST, BOARD_LABEL.personal)])]);
}
