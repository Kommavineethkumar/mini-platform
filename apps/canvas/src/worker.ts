// Headless actions of Canvas. Runs in the host's QuickJS runtime. The board kits on this device (kits.ts), and the widget that shows what is on the canvas, read from the
// same `storage.kv` keys the app writes through its collab room (see widgets.ts). It never reads or writes the shared room's server.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { BoardKit } from "@mini/boardkit";
import type { LauncherAnswer } from "@mini/types/launcher";
import { boardsFound, boardsKey, readBoards as readOwnBoards } from "./boards";
import { chatBoard } from "./chatBoard";
import { chatRooms, goneKey } from "./chatGone";
import { type BrokenKit, type KitStore, listKits, removeKit, saveKit, useKit } from "./kits";
import { READ_CAP, boardPrefixes, boardsWidget, summarizeBoard, type Board, type CanvasWidget } from "./widgets";

export type CanvasActions = {
  "canvas.widget.boards.v1": { input: Record<string, never> | undefined; output: CanvasWidget };
  "canvas.launcher.boards.v1": { input: { query?: string; id?: string }; output: LauncherAnswer };
  "canvas.board.forget.v1": { input: { session: string }; output: { forgotten: boolean } };
  "canvas.kit.save.v1": { input: { kit: unknown; use?: boolean }; output: { saved: boolean; id?: string; problems?: string[] } };
  "canvas.kit.list.v1": { input: { inUse?: boolean } | undefined; output: { kits: BoardKit[]; using: string | null; broken?: BrokenKit[] } };
  "canvas.kit.use.v1": { input: { id?: string | null } | undefined; output: { using: string | null } };
  "canvas.kit.remove.v1": { input: { id: string }; output: { removed: boolean } };
};

const kitStore = (ctx: WorkerCtx): KitStore => ({
  get: async (key) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined,
  set: (key, value) => ctx.cap("storage.kv", "set", { key, value }),
  remove: (key) => ctx.cap("storage.kv", "delete", { key }),
  keys: async (prefix) => ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => k.startsWith(prefix)),
});

/** The most keys one `deleteMany` takes. */
const DELETE_MAX = 500;

/** Everything this device keeps of a deleted chat's board: the board, the live board's books for it and its kept moments. */
async function forgetChatBoard(ctx: WorkerCtx, board: string): Promise<boolean> {
  let forgotten = false;
  for (const prefix of chatRooms(board)) {
    const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).filter((k) => k.startsWith(prefix));
    for (let i = 0; i < keys.length; i += DELETE_MAX) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(i, i + DELETE_MAX) });
    forgotten ||= keys.length > 0;
  }
  await ctx.cap("storage.kv", "set", { key: goneKey(board), value: Date.now() }); // a pane that still shows it may write it again
  return forgotten;
}

async function readBoards(ctx: WorkerCtx): Promise<Board[]> {
  const listed = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "collab/v1/" });
  const keys = listed?.keys ?? [];
  const out: Board[] = [];
  for (const { prefix, kind } of boardPrefixes(keys).slice(0, 4)) {
    const entryKeys = keys.filter((k) => k.startsWith(`${prefix}/canvas/e/`));
    const read = await Promise.all(entryKeys.slice(0, READ_CAP).map(async (k) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: k }))?.value ?? null));
    out.push(summarizeBoard(kind, read, entryKeys.length));
  }
  return out;
}

export default defineWorker<CanvasActions>({
  async "canvas.widget.boards.v1"(_input, ctx) {
    return boardsWidget(await readBoards(ctx));
  },
  /** The boards the person made in this workspace, by name, for the launcher. */
  async "canvas.launcher.boards.v1"(_input, ctx) {
    return boardsFound(readOwnBoards(await kitStore(ctx).get(boardsKey(ctx.context.workspace))));
  },
  /** The Agent deleted a chat or a bot: its board goes too. Only the Agent app itself may ask, never an agent's run or another app. */
  async "canvas.board.forget.v1"(input, ctx) {
    const actor = ctx.actor as { kind?: unknown; appId?: unknown } | undefined;
    if (actor?.kind !== "app" || actor.appId !== "dev.mini.agent") throw Object.assign(new Error("Only the Agent forgets a chat's board, when the chat is deleted."), { code: "forbidden" });
    const board = chatBoard(input?.session);
    if (!board) throw Object.assign(new Error("session must be a chat's id"), { code: "invalid_input" });
    return { forgotten: await forgetChatBoard(ctx, board) };
  },
  async "canvas.kit.save.v1"(input, ctx) { return saveKit(kitStore(ctx), input?.kit, input?.use === true); },
  async "canvas.kit.list.v1"(input, ctx) { return listKits(kitStore(ctx), input?.inUse === true); },
  async "canvas.kit.use.v1"(input, ctx) { return useKit(kitStore(ctx), input?.id); },
  async "canvas.kit.remove.v1"(input, ctx) { return removeKit(kitStore(ctx), input?.id); },
});
