// Headless actions of Builder. Runs in the host's QuickJS runtime, whether or not Builder is open.
//   * The Drafts widget, read from the same `storage.kv` keys the app writes (persist.ts). It reads the project list and at most
//     MAX_ROWS drafts, and never writes.
//   * `builder.draft.create.v1`: a new draft from a sentence, or from a name and blocks (core/draftCreate.ts), kept under those
//     same keys so Builder opens on it. It writes a draft and nothing else: it does not install, export or publish.
//   * `builder.apps.list.v1` and `builder.app.change.v1`: the apps Builder keeps, and a change left with one of them for the person
//     to read and send (core/appChange.ts). Neither changes an app.
//   * `builder.app.take.v1` and `builder.app.copies.v1`: an app of the person's other workspace, kept here as a copy or as the next
//     version of the app that it belongs with (core/carry.ts), `builder.app.parcel.v1`: one of the apps here, to be copied so, and
//     `builder.app.move.v1`: what a move has beside that, and Undo (core/carryMove.ts). For Mini's own window only: any caller but the person is refused.
//   * `builder.starters.find.v1` and `builder.starter.use.v1`: the person's own starters and the ready-made apps, and a new app made from
//     one (core/ready/use.ts). It is kept in Builder as a draft is: no model takes part, and nothing is installed, shared or published.
//   * `builder.launcher.make.v1`: the same starters as a screen of Mini's launcher (core/ready/launcher.ts). Only reads.
//   * `builder.vibe.check.v1`: whether an app keeps to a style and its rules (core/vibe/action.ts). Asks the person's model; keeps nothing.
//   * `builder.app.check.v1`, `builder.app.fix.v1`: the vibe check of an app made here, and putting right what it finds (core/vibe/made.ts).
//     A fix is a new version in Builder. It installs, shares and publishes nothing.
//   * `builder.drawing.look.v1`: a picture of a drawing the Agent made, and what is wrong with it (core/draw/lookAction.ts). Keeps nothing.
import {
  type AddonCreateInput,
  type AddonCreateOutput,
  type AppBuildInput,
  type AppBuildOutput,
  type BuilderAppInspectOutput,
  type BuilderAppRenameOutput,
  type BuilderCapabilitiesOutput,
  type SetupCreateInput,
  type SetupCreateOutput,
  type ThemeCreateInput,
  type ThemeCreateOutput,
  buildBuilderApp,
  createAddon,
  createAgentSetup,
  createTheme,
  getBuilderApp,
  listBuilderCapabilities,
  renameBuilderApp,
} from "./core/builderActions";
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { offerData, type OffersData } from "@mini/sdk/offerData";
import { type AppChangeOutput, type AppRow, keepChange, listApps } from "./core/appChange";
import { createBuilderKit, listBuilderKits, undoBuilderKit, type BuilderKitCreateInput, type BuilderKitCreateOutput, type BuilderKitListInput, type BuilderKitListOutput, type BuilderKitUndoOutput } from "./core/kitActions";
import { localKitShelf } from "./core/kitShelf";
import { type CarryParcel, type CopiesInput, copiesOf, type CopyRow, type KvAll, parcelHere, personOnly, takeApp, type TakeInput, type TakeOutput } from "./core/carry";
import { moveStep, type MoveInput, type MoveOutput } from "./core/carryMove";
import { draftFromRequest, type DraftCreateInput, type DraftCreateOutput } from "./core/draftCreate";
import { lookAtDrawing, type DrawingLookInput, type DrawingLookOutput } from "./core/draw/lookAction";
import { addDraft, type KvLike } from "./core/persist";
import { makeScreen, type MakeInput, readyFound } from "./core/ready/launcher";
import { findStarters, ownStarters, teamStartersOf, type StarterUseInput, type StarterUseOutput, type StartersFindOutput, useStarter } from "./core/ready/use";
import { openTeamStarters, type TeamStarterBook } from "./core/teamStarters";
import { type MoldablePromoteInput, type MoldablePromoteOutput, promoteMoldable } from "./core/moldableExport";
import { type VibeCheckInput, checkFromRequest } from "./core/vibe/action";
import type { Ask, VibeResult } from "./core/vibe/check";
import { type Change, checkMade, fixMade, type MadeFix, type MadeVibe } from "./core/vibe/made";
import type { PlaceHost } from "./core/vibe/place";
import { runTurn } from "./core/app/engine";
import { type HostModel, hostModel, type SdkModel } from "./core/app/model";
import { uniqueId } from "./core/visual";
import type { LauncherAnswer } from "@mini/types/launcher";
import { appsFound, MAX_ROWS, PROJECTS_KEY, draftsWidget, madeRows, projectKey, projectRows, type BuilderWidget } from "./widgets";

export type BuilderActions = {
  "builder.widget.drafts.v1": { input: Record<string, never> | undefined; output: BuilderWidget };
  "builder.drawing.look.v1": { input: DrawingLookInput; output: DrawingLookOutput };
  "builder.draft.create.v1": { input: DraftCreateInput; output: DraftCreateOutput };
  "builder.starters.find.v1": { input: { find?: string } | undefined; output: StartersFindOutput };
  "builder.starter.use.v1": { input: StarterUseInput; output: StarterUseOutput };
  "builder.apps.list.v1": { input: { find?: string } | undefined; output: { apps: AppRow[]; more: number } };
  "builder.launcher.make.v1": { input: MakeInput | undefined; output: LauncherAnswer };
  "builder.launcher.apps.v1": { input: { query?: string }; output: LauncherAnswer };
  "builder.app.change.v1": { input: { app: string; change: string }; output: AppChangeOutput };
  "builder.app.take.v1": { input: TakeInput; output: TakeOutput };
  "builder.app.copies.v1": { input: CopiesInput; output: { copies: CopyRow[] } };
  "builder.app.parcel.v1": { input: { app: string }; output: CarryParcel };
  "builder.app.move.v1": { input: MoveInput; output: MoveOutput };
  "builder.vibe.check.v1": { input: VibeCheckInput; output: VibeResult };
  "builder.app.check.v1": { input: { app: string }; output: MadeVibe };
  "builder.app.fix.v1": { input: { app: string }; output: MadeFix };
  "builder.capabilities.list.v1": { input: Record<string, never> | undefined; output: BuilderCapabilitiesOutput };
  "builder.app.get.v1": { input: { app: string }; output: BuilderAppInspectOutput };
  "builder.app.rename.v1": { input: { app: string; name: string }; output: BuilderAppRenameOutput };
  "builder.setup.create.v1": { input: SetupCreateInput | undefined; output: SetupCreateOutput };
  "builder.addon.create.v1": { input: AddonCreateInput | undefined; output: AddonCreateOutput };
  "builder.theme.create.v1": { input: ThemeCreateInput | undefined; output: ThemeCreateOutput };
  "builder.app.build.v1": { input: AppBuildInput; output: AppBuildOutput };
  "builder.kit.list.v1": { input: BuilderKitListInput | undefined; output: BuilderKitListOutput };
  "builder.kit.create.v1": { input: BuilderKitCreateInput | undefined; output: BuilderKitCreateOutput };
  "builder.kit.undo.v1": { input: unknown; output: BuilderKitUndoOutput };
  "builder.moldable.promote.v1": { input: MoldablePromoteInput; output: MoldablePromoteOutput };
};

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
/** The drafts in one round trip (the host answers `{ values }`, leaving out keys it has nothing for). */
const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Record<string, unknown>> =>
  keys.length ? ((await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys }))?.values ?? {}) : {};
/** The app's `storage.kv`, as persist.ts reads and writes it. */
const kvOf = (ctx: WorkerCtx): KvLike => ({
  get: (key) => get(ctx, key),
  set: async (key, value) => { await ctx.cap("storage.kv", "set", { key, value }); },
  compareExchange: async (key, expected, next) => {
    const wrap = (value: unknown) => (value === undefined ? { present: false } : { present: true, value });
    try { return (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(next) }))?.swapped; }
    catch (e) { if (/has no operation.*compareExchange|unknown capability op/i.test((e as Error).message)) return undefined; throw e; }
  },
});

/** The same, and several values at once: all of them are kept, or none. */
const kvAll = (ctx: WorkerCtx): KvAll => ({ ...kvOf(ctx), delete: (key) => ctx.cap("storage.kv", "delete", { key }), setAll: async (entries) => { await ctx.cap("storage.kv", "setMany", { entries }); } });

/** The person's AI model as the reader of a vibe check, or null when there is none to ask. It gets no tools and nothing of theirs. */
async function modelOf(ctx: WorkerCtx): Promise<Ask | null> {
  const ready = await ctx.cap<{ models?: unknown[] }>("model", "models", {}).then((r) => (r?.models?.length ?? 0) > 0, () => false);
  if (!ready) return null;
  return async (system, user, maxTokens) => {
    const got = await ctx.cap<{ text?: string }>("model", "complete", { task: "vibe-check", system, messages: [{ role: "user", content: user }], maxTokens, temperature: 0, stream: false });
    return got?.text ?? "";
  };
}

/** The person's model as Builder's own window reaches it, one whole answer at a time. */
const modelHere = (ctx: WorkerCtx, task = "vibe-check"): HostModel => hostModel({
  async *complete(req) {
    const got = await ctx.cap<{ text?: string; stopReason?: string }>("model", "complete", { task, ...req, stream: false });
    yield { type: "text", text: got?.text ?? "" };
    yield { type: "done", ...(got?.stopReason ? { stopReason: got.stopReason } : {}) };
  },
  catalog: async () => ({ models: (await ctx.cap<{ models?: { id: string }[] }>("model", "models", {}))?.models ?? [] }),
} satisfies SdkModel);

/** Where the call was made, and the settings of that place. */
const placeHere = (ctx: WorkerCtx): PlaceHost => {
  const { account, org, workspace, project } = ctx.context, bare = (id: string) => id.split("/").pop() ?? id;
  return {
    where: () => (account && org ? { account, org: bare(org), workspace: bare(workspace), ...(project ? { project: bare(project) } : {}) } : null),
    request: async (method, address) => {
      const [, path, query] = /^\/api\/v1\/portal\/[^/]+\/([^?]+)\??(.*)$/.exec(address) ?? [];
      if (method !== "GET" || !path) throw new Error("Only the settings of this place are read here.");
      const r = await ctx.cap<{ status: number; body: unknown }>("portal.api", "request", { account, method, path, ...(query ? { query } : {}) });
      if (!(r?.status >= 200 && r.status < 300)) throw Object.assign(new Error("The Portal did not answer."), { status: r?.status });
      return r.body;
    },
    kv: { get: (key) => get(ctx, key), set: async () => { throw new Error("Nothing is set here."); } },
  };
};

/** Organisation-shared Builder starters for the active workspace, when in an organisation. */
const teamStartersHere = (ctx: WorkerCtx): TeamStarterBook => {
  const place = placeHere(ctx);
  return openTeamStarters({
    where: () => {
      const at = place.where();
      return at ? { account: at.account, org: at.org } : null;
    },
    request: (method, path) => place.request(method, path),
    kv: kvOf(ctx),
  });
};

/** One change by Builder's own engine. What the app may reach stays as it is: a change that asks for more is dropped. */
const changeHere = (ctx: WorkerCtx, model: HostModel): Change => async (draft, ask, style) => {
  const window = (await model.catalog()).contextWindow, no = async () => false;
  const r = await runTurn({
    draft, ask, model: model.complete, signal: new AbortController().signal, emit: () => {}, approve: no, approveUses: no,
    appNotes: { ...(draft.notes?.length ? { notes: draft.notes } : {}), style: { name: style.name, rules: style.rules } }, ...(window ? { contextWindow: window } : {}),
  });
  if (r.status === "failed") ctx.log("vibe fix did not come out", r.problems[0]?.code ?? "");
  return { draft: r.draft, kept: r.committed && r.status === "done" };
};

export default defineWorker<BuilderActions & OffersData>({
  async "builder.widget.drafts.v1"(_input, ctx) {
    const rows = madeRows(projectRows(await get(ctx, PROJECTS_KEY)));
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
  async "builder.starters.find.v1"(input, ctx) {
    return findStarters(kvOf(ctx), input, teamStartersHere(ctx));
  },
  async "builder.starter.use.v1"(input, ctx) {
    return useStarter(kvOf(ctx), input, teamStartersHere(ctx));
  },
  async "builder.launcher.make.v1"(input, ctx) {
    // A list of starters that cannot be read leaves the ready-made ones.
    const [own, team] = await Promise.all([ownStarters(kvOf(ctx)), teamStartersOf(teamStartersHere(ctx))]);
    return makeScreen(input, own ?? [], team ?? []);
  },
  async "builder.apps.list.v1"(input, ctx) {
    return listApps(kvOf(ctx), input);
  },
  async "builder.launcher.apps.v1"(input, ctx) {
    const [projects, own, team] = await Promise.all([get(ctx, PROJECTS_KEY), ownStarters(kvOf(ctx)), teamStartersOf(teamStartersHere(ctx))]);
    return readyFound(appsFound(madeRows(projectRows(projects))), input?.query, own ?? [], team ?? []);
  },
  async "builder.app.change.v1"(input, ctx) {
    return keepChange(kvOf(ctx), input);
  },
  async "builder.app.take.v1"(input, ctx) {
    personOnly(ctx.actor);
    return takeApp(kvAll(ctx), input, Date.now(), ctx.context);
  },
  async "builder.app.copies.v1"(input, ctx) {
    personOnly(ctx.actor);
    return copiesOf(kvOf(ctx), input);
  },
  async "builder.app.parcel.v1"(input, ctx) {
    personOnly(ctx.actor);
    return parcelHere(kvOf(ctx), input);
  },
  async "builder.app.move.v1"(input, ctx) {
    personOnly(ctx.actor);
    return moveStep(kvAll(ctx), input);
  },
  async "builder.vibe.check.v1"(input, ctx) {
    return checkFromRequest(input, await modelOf(ctx));
  },
  async "builder.app.check.v1"(input, ctx) {
    return checkMade(kvAll(ctx), placeHere(ctx), modelHere(ctx), input);
  },
  async "builder.app.fix.v1"(input, ctx) {
    const model = modelHere(ctx);
    return fixMade(kvAll(ctx), placeHere(ctx), model, changeHere(ctx, model), input);
  },
  async "builder.capabilities.list.v1"() {
    return listBuilderCapabilities();
  },
  async "builder.app.get.v1"(input, ctx) {
    return getBuilderApp(kvOf(ctx), input);
  },
  async "builder.app.rename.v1"(input, ctx) {
    return renameBuilderApp(kvOf(ctx), input);
  },
  async "builder.setup.create.v1"(input, ctx) {
    return createAgentSetup(kvOf(ctx), input, uniqueId());
  },
  async "builder.addon.create.v1"(input, ctx) {
    return createAddon(kvOf(ctx), input, uniqueId());
  },
  async "builder.theme.create.v1"(input, ctx) {
    const hasModel = await ctx.cap<{ models?: unknown[] }>("model", "models", {}).then((r) => (r?.models?.length ?? 0) > 0, () => false);
    return createTheme(kvOf(ctx), hasModel ? modelHere(ctx, "theme-make") : null, input, uniqueId());
  },
  async "builder.app.build.v1"(input, ctx) {
    const hasModel = await ctx.cap<{ models?: unknown[] }>("model", "models", {}).then((r) => (r?.models?.length ?? 0) > 0, () => false);
    return buildBuilderApp(kvOf(ctx), hasModel ? modelHere(ctx, "app-build") : null, input);
  },
  async "builder.kit.list.v1"(input, ctx) {
    return listBuilderKits(kvOf(ctx), input);
  },
  async "builder.kit.create.v1"(input, ctx) {
    return createBuilderKit(kvOf(ctx), input);
  },
  async "builder.kit.undo.v1"(input, ctx) {
    return undoBuilderKit(kvOf(ctx), input);
  },
  async "builder.moldable.promote.v1"(input, ctx) {
    return promoteMoldable(kvOf(ctx), input);
  },
  ...offerData({
    async apps(ctx) {
      const listed = await listApps(kvOf(ctx), {});
      return listed.apps.map((a) => ({
        id: a.draftId,
        name: a.name,
        about: a.about ?? "",
        version: a.version,
        published: a.published,
        unpublishedChanges: a.unpublishedChanges,
      }));
    },
    async kits(ctx) {
      const listed = await localKitShelf(kvOf(ctx)).list();
      return listed.kits.map((k) => ({
        id: k.id,
        name: k.name,
        active: k.id === listed.using,
        objects: k.objects?.length ?? 0,
        scenes: k.scenes?.length ?? 0,
      }));
    },
  }),
});
