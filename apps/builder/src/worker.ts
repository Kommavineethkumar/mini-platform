// Headless actions of Builder. Runs in the host's QuickJS runtime. Today: the Drafts widget, read from the same `storage.kv` keys
// the app writes (persist.ts). It reads the project list and at most MAX_ROWS drafts, and never writes.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { MAX_ROWS, PROJECTS_KEY, draftsWidget, projectKey, projectRows, type BuilderWidget } from "./widgets";

export type BuilderActions = {
  "builder.widget.drafts.v1": { input: Record<string, never> | undefined; output: BuilderWidget };
};

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;

export default defineWorker<BuilderActions>({
  async "builder.widget.drafts.v1"(_input, ctx) {
    const rows = projectRows(await get(ctx, PROJECTS_KEY));
    const shown = rows.slice(0, MAX_ROWS);
    const drafts: Record<string, unknown> = {};
    await Promise.all(shown.map(async (r) => { drafts[r.id] = await get(ctx, projectKey(r.id)).catch(() => null); }));
    return draftsWidget(rows, drafts);
  },
});
