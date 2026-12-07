// Headless actions of Builder. Runs in the host's QuickJS runtime. Today: the Drafts widget, read from the same `storage.kv` keys
// the app writes (persist.ts). It reads the project list and at most MAX_ROWS drafts, and never writes.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { MAX_ROWS, PROJECTS_KEY, draftsWidget, projectKey, projectRows, type BuilderWidget } from "./widgets";

export type BuilderActions = {
  "builder.widget.drafts.v1": { input: Record<string, never> | undefined; output: BuilderWidget };
};

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
/** The drafts in one round trip (the host answers `{ values }`, leaving out keys it has nothing for). */
const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> =>
  keys.length ? ((await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys }))?.values ?? {}) : {};

export default defineWorker<BuilderActions>({
  async "builder.widget.drafts.v1"(_input, ctx) {
    const rows = projectRows(await get(ctx, PROJECTS_KEY));
    const shown = rows.slice(0, MAX_ROWS);
    // A failed read leaves every summary out, as a failed `get` did for its own row: the list itself still shows.
    const values = await getMany(ctx, shown.map((r) => projectKey(r.id))).catch((): Record<string, unknown> => ({}));
    const drafts: Record<string, unknown> = {};
    for (const r of shown) drafts[r.id] = values[projectKey(r.id)] ?? null;
    return draftsWidget(rows, drafts);
  },
});
