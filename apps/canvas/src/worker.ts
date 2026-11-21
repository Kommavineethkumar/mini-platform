// Headless actions of Canvas. Runs in the host's QuickJS runtime. Today: the widget that shows what is on the canvas, read from the
// same `storage.kv` keys the app writes through its collab room (see widgets.ts). It never reads or writes the shared room's server.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { READ_CAP, boardPrefixes, boardsWidget, summarizeBoard, type Board, type CanvasWidget } from "./widgets";

export type CanvasActions = {
  "canvas.widget.boards.v1": { input: Record<string, never> | undefined; output: CanvasWidget };
};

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
});
