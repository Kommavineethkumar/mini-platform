// Headless actions of Builder. Runs in the host's QuickJS runtime, whether or not Builder is open.
//   * The Drafts widget, read from the same `storage.kv` keys the app writes (persist.ts). It reads the project list and at most
//     MAX_ROWS drafts, and never writes.
//   * `builder.draft.create.v1`: a new draft from a sentence, or from a name and blocks (core/draftCreate.ts), kept under those
//     same keys so Builder opens on it. It writes a draft and nothing else: it does not install, export or publish.
//   * `builder.apps.list.v1` and `builder.app.change.v1`: the apps Builder keeps, and a change left with one of them for the person
//     to read and send (core/appChange.ts). Neither changes an app.
//   * `builder.origin.apps.v1`: the apps made from what another app sent here, for that app alone (core/originApps.ts). It reads.
//   * `builder.drawing.look.v1`: a picture of a drawing the Agent made, and what is wrong with it (core/draw/lookAction.ts). Keeps nothing.
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type AppChangeOutput, type AppRow, keepChange, listApps } from "./core/appChange";
import { draftFromRequest, type DraftCreateInput, type DraftCreateOutput } from "./core/draftCreate";
import { lookAtDrawing, type DrawingLookInput, type DrawingLookOutput } from "./core/draw/lookAction";
import { mayAskOrigin, type OriginApp, originApps } from "./core/originApps";
import { addDraft, type KvLike } from "./core/persist";
import { uniqueId } from "./core/visual";
import { MAX_ROWS, PROJECTS_KEY, draftsWidget, projectKey, projectRows, type BuilderWidget } from "./widgets";

export type BuilderActions = {
  "builder.widget.drafts.v1": { input: Record<string, never> | undefined; output: BuilderWidget };
  "builder.drawing.look.v1": { input: DrawingLookInput; output: DrawingLookOutput };
  "builder.draft.create.v1": { input: DraftCreateInput; output: DraftCreateOutput };
  "builder.apps.list.v1": { input: { find?: string } | undefined; output: { apps: AppRow[]; more: number } };
  "builder.app.change.v1": { input: { app: string; change: string }; output: AppChangeOutput };
  "builder.origin.apps.v1": { input: { app: string; params: Record<string, string> }; output: { apps: OriginApp[] } };
};

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
/** The drafts in one round trip (the host answers `{ values }`, leaving out keys it has nothing for). */
const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> =>
  keys.length ? ((await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys }))?.values ?? {}) : {};
/** The app's `storage.kv`, as persist.ts reads and writes it. */
const kvOf = (ctx: WorkerCtx): KvLike => ({
  get: (key) => get(ctx, key),
  set: async (key, value) => { await ctx.cap("storage.kv", "set", { key, value }); },
});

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
  async "builder.drawing.look.v1"(input) {
    return lookAtDrawing(input);
  },
  async "builder.draft.create.v1"(input, ctx) {
    const { draft, output } = draftFromRequest(input, uniqueId());
    await addDraft(kvOf(ctx), draft);
    return output;
  },
  async "builder.apps.list.v1"(input, ctx) {
    return listApps(kvOf(ctx), input);
  },
  async "builder.app.change.v1"(input, ctx) {
    return keepChange(kvOf(ctx), input);
  },
  async "builder.origin.apps.v1"(input, ctx) {
    if (!mayAskOrigin(ctx.actor, input?.app, ctx.task)) throw Object.assign(new Error("Only the app that sent something to Builder can ask which apps were made from it."), { code: "forbidden" });
    return originApps(kvOf(ctx), input);
  },
});
