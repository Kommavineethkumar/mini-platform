// `action.ui_invoke`: the host asks the shell to run a UI-handled action inside an app view and report back.
// Open frames of the app are tried best-first (state/uiFrames.ts); a frame without a handler answers `not_found`
// and the next one is tried. Only when none handled it is a hidden instance of the handler view mounted.
import type { Context, ErrorCode, MiniEvent } from "@mini/types";
import type { FrameCommandReply } from "../state/bridgeMsg";
import { api, explain } from "../api/client";
import { appById, contexts, focused, hiddenFrames, hooks, layout, openView } from "../state/store";
import { shellAppActions } from "../state/nativeAppMenu";
import { columnSlots } from "../state/layout";
import { mountedFrames, visibleFrames } from "../state/frames";
import { hiddenViewFor, isNoHandler, orderFrames, saysNoHandler } from "../state/uiFrames";
import { AGAIN_MS, callFrame, frameById, framesOf, starting, waitReady, type FrameCtx } from "./bridge";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
let n = 0;

/** How long a hidden copy that ran an action stays mounted after its last call. */
export const HIDDEN_IDLE_MS = 5 * 60_000;
/** How long a hidden copy that failed to start lingers before it is dropped. */
const HIDDEN_FAILED_MS = 5000;
const hiddenTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Calls a view is at work on now, by its frame: a hidden copy is not let go under one, however long that takes. */
const working = new Map<string, number>();
async function atWork<T>(ctx: FrameCtx, run: () => Promise<T>): Promise<T> {
  const id = ctx.itemId;
  working.set(id, (working.get(id) ?? 0) + 1);
  try { return await run(); } finally {
    const left = (working.get(id) ?? 1) - 1;
    if (left) working.set(id, left); else working.delete(id);
  }
}

/** (Re)start the timer that unmounts hidden copy `id`; each new call pushes it back. */
function retireHiddenLater(id: string, ms: number) {
  clearTimeout(hiddenTimers.get(id));
  hiddenTimers.set(id, setTimeout(() => {
    if (working.has(id)) { retireHiddenLater(id, ms); return; }
    hiddenTimers.delete(id);
    hiddenFrames.value = hiddenFrames.value.filter((h) => h.id !== id);
  }, ms));
}

/** The app's open frames with the view and slot each one shows. A frame out of the layout (parked, docked under the top bar
 *  or hidden for one call) ranks as "hidden" but keeps its own view (`mountedFrames`), so a parked copy of the right view wins. */
function locate(appId: string) {
  return framesOf(appId).map((ctx) => {
    const item = layout.value.items.find((i) => i.id === ctx.itemId);
    if (item) return { ctx, instance: ctx.itemId, viewId: item.viewId, slot: item.slot as string, ready: ctx.ready };
    return { ctx, instance: ctx.itemId, viewId: mountedFrames.value.get(ctx.itemId)?.item.viewId ?? "", slot: "hidden", ready: ctx.ready };
  });
}

/** Mount a hidden instance of `viewId` and wait for its frame. */
async function mountHidden(appId: string, viewId: string): Promise<{ ctx: FrameCtx | null; hiddenId: string }> {
  const id = `h_${Date.now().toString(36)}${++n}`;
  hiddenFrames.value = [...hiddenFrames.value, { id, appId, viewId }];
  return { ctx: await readyFrame(id), hiddenId: id };
}

async function readyFrame(id: string, requireVisible = false): Promise<FrameCtx | null> {
  for (let i = 0; i < 160; i++) {
    const ctx = frameById(id);
    if (ctx && (!requireVisible || visibleFrames.value.has(id))) return (await waitReady(ctx, 8000)) ? ctx : null;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

/** Run `action` in a view, asking one that only just opened again until it has registered what it answers. */
async function callOnceUp(ctx: FrameCtx, ms: number, action: string, input: unknown, task: string | undefined, meta: Meta): Promise<FrameCommandReply> {
  for (;;) {
    const res = await callFrame(ctx, action, input, ms, task, meta);
    if (res.handled || !saysNoHandler(res.error) || !starting(ctx)) return res;
    await new Promise((r) => setTimeout(r, AGAIN_MS));
  }
}

/** As long as the host waits for the answer (crates/mini-host/src/dispatch.rs `ui_timeout`): what the action says it can need. */
const answerTime = (declared?: number) => Math.max(30_000, Math.min(600_000, declared ?? 0));

type Meta = { actor?: unknown; context?: unknown };

function sameContext(context: Context | undefined, requested: unknown): boolean {
  if (!context || !requested || typeof requested !== "object") return false;
  const want = requested as Partial<Context>;
  return context.workspace === want.workspace && context.account === want.account && context.org === want.org && context.project === want.project;
}

async function answer(appId: string, action: string, input: unknown, task: string | undefined, meta: Meta): Promise<{ res: FrameCommandReply; hiddenId?: string; warm?: boolean }> {
  const requested = meta.context ?? contexts.value?.active;
  const matching = () => locate(appId).filter((frame) => sameContext(frame.ctx.context, requested));
  const app = appById.value.get(appId);
  const views = app?.manifest.views ?? [];
  const viewIds = views.map((v) => v.id);
  const def = app?.manifest.actions.find((a) => a.id === action) as { view?: string; timeoutMs?: number } | undefined;
  const handlerView = def?.view;
  const ms = answerTime(def?.timeoutMs);
  const opts = { handlerView, mainView: hiddenViewFor(viewIds), preferredInstance: focused.value?.appId === appId ? focused.value.id : undefined };
  if (action === "editor.open.v1" && input && typeof input === "object" && "review" in input) {
    if (!sameContext(contexts.value?.active, requested)) throw new Error("Open the action's workspace or project before running it.");
    const viewId = hiddenViewFor(viewIds, handlerView);
    const candidates = layout.value.items.filter((item) => item.appId === appId && item.viewId === viewId);
    const visible = candidates.find((item) => item.id === opts.preferredInstance && visibleFrames.value.has(item.id))
      ?? candidates.find((item) => visibleFrames.value.has(item.id));
    // A pane already in a column may still be mounting when a second review arrives.
    const pane = columnSlots(layout.value).find((item) => item?.appId === appId && item.viewId === viewId);
    const id = visible?.id ?? pane?.id ?? openView({
      appId, viewId, slot: "pane", placement: "beside",
      newInstance: candidates.some((item) => item.slot === "pane"),
    });
    const ctx = id && await readyFrame(id, true);
    if (!ctx || !visibleFrames.value.has(ctx.itemId)) throw new Error("The Editor review pane is not visible.");
    if (!sameContext(ctx.context, requested)) throw new Error("The workspace changed before the app could run the action.");
    const res = await callFrame(ctx, action, input, ms, task, meta);
    if (!res.error && !visibleFrames.value.has(ctx.itemId)) throw new Error("The Editor review pane is no longer visible.");
    return { res };
  }
  const tried = new Set<string>();
  /** Views that only just opened and said no: asked again once every other has been. */
  const again = new Set<string>();
  let refused: FrameCommandReply | undefined;
  for (;;) {
    const next = orderFrames(matching(), opts).find((f) => !tried.has(f.ctx.itemId));
    if (!next) {
      if (!again.size) break;
      await new Promise((r) => setTimeout(r, AGAIN_MS));
      for (const id of again) tried.delete(id);
      again.clear();
      continue;
    }
    tried.add(next.ctx.itemId);
    if (!(await waitReady(next.ctx, 8000)) || !sameContext(next.ctx.context, requested)) continue;
    const res = await atWork(next.ctx, () => callFrame(next.ctx, action, input, ms, task, meta));
    if (!res.handled && isNoHandler(res.error)) {
      refused = res;
      if (saysNoHandler(res.error) && starting(next.ctx)) again.add(next.ctx.itemId);
      continue;
    }
    // A hidden copy that answered stays warm for the next call, so its pages (an agent's background tabs) live on.
    return next.slot === "hidden" ? { res, hiddenId: next.instance, warm: true } : { res };
  }
  // Nobody open handled it. Mount the handler view hidden, unless an open frame of that very view already said no.
  const want = hiddenViewFor(viewIds, handlerView);
  if (!sameContext(contexts.value?.active, requested)) throw new Error("Open the action's workspace or project before running it.");
  const alreadyAsked = matching().some((f) => f.viewId === want && tried.has(f.ctx.itemId));
  if (!want || !app?.manifest.entry?.ui || alreadyAsked) {
    if (refused) return { res: refused };
    throw new Error(`${app?.manifest.name ?? "The app"} did not start in time.`);
  }
  const h = await mountHidden(appId, want);
  if (!h.ctx) throw Object.assign(new Error(`${app.manifest.name} did not start in time.`), { hiddenId: h.hiddenId });
  if (!sameContext(h.ctx.context, requested)) {
    throw Object.assign(new Error("The workspace changed before the app could run the action."), { hiddenId: h.hiddenId });
  }
  const { ctx } = h;
  return { res: await atWork(ctx, () => callOnceUp(ctx, ms, action, input, task, meta)), hiddenId: h.hiddenId, warm: true };
}

export async function runUiInvoke(ev: MiniEvent) {
  const invocation = str(ev.invocation) ?? str(ev.id);
  const action = str(ev.action);
  if (!invocation || !action) return;
  const input = ev.input ?? ev.args;
  const task = str(ev.task) ?? str((ev.actor as { runId?: unknown } | undefined)?.runId);
  let hiddenId: string | undefined;
  let warm = false;
  try {
    const appId = str(ev.appId) ?? str(ev.app) ?? (shellAppActions.value.find((a) => a.id === action) ?? (await api.actions()).find((a) => a.id === action))?.appId;
    if (!appId) throw new Error("No app provides that action.");
    const meta: Meta = { actor: typeof ev.actor === "object" && ev.actor ? ev.actor : undefined, context: typeof ev.context === "object" && ev.context ? ev.context : undefined };
    const out = await answer(appId, action, input, task, meta);
    hiddenId = out.hiddenId;
    warm = out.warm === true;
    const res = out.res;
    // The SDK's own words for "no such handler" name the action by its id: say it plainly instead.
    if (saysNoHandler(res.error)) await api.uiResult(invocation, { error: { code: "not_found", message: `${appById.value.get(appId)?.manifest.name ?? "The app"} could not do that from the view that is open.` } });
    else if (res.error) await api.uiResult(invocation, { error: { code: ((res.error.code as ErrorCode) ?? "worker_error"), message: res.error.message ?? "The action failed." } });
    else await api.uiResult(invocation, { output: res.output });
  } catch (e) {
    hiddenId = (e as { hiddenId?: string }).hiddenId ?? hiddenId;
    await api.uiResult(invocation, { error: { code: "internal", message: explain(e) } }).catch(() => {});
  } finally {
    if (hiddenId) retireHiddenLater(hiddenId, warm ? HIDDEN_IDLE_MS : HIDDEN_FAILED_MS);
  }
}

export function installUiInvoke() { hooks.uiInvoke = (ev) => { void runUiInvoke(ev); }; }
