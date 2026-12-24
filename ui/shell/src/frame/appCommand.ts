// Send a shell → app `command` to an app's best open frame (CONTRACT § 5), for things the person does in core UI
// that belong to an app: top-bar status items (`status.click`, `status.menu {id}`). Frames are tried best-first
// (state/uiFrames.ts: one on screen before one out of sight, the one used last before the others, main view first,
// sidebar-panel last); a frame that answers `not_found` or does not answer
// passes it on. With no frame open, the app's main view is opened first (the person clicked its item).
import { callFrame, frameById, framesOf, post, waitReady, type FrameCtx } from "./bridge";
import { sameContext } from "../state/contextSwitch";
import { parked } from "../state/frames";
import { activeContext, appById, focused, hiddenFrames, layout, openView, toast } from "../state/store";
import { isNoHandler, orderFrames } from "../state/uiFrames";
import { onScreen, usedRank } from "../state/viewsUsed";

function locate(appId: string) {
  // Only frames of the workspace in front: one kept warm from another, or shown beside it (D103), has other rows and other data.
  return framesOf(appId).filter((ctx) => !ctx.context || !activeContext.value || sameContext(ctx.context, activeContext.value)).map((ctx) => {
    const item = layout.value.items.find((i) => i.id === ctx.itemId);
    const used = usedRank(ctx.itemId);
    if (item) return { ctx, viewId: item.viewId, slot: item.slot as string, ready: ctx.ready, seen: onScreen(ctx.itemId), used };
    const viewId = hiddenFrames.value.find((x) => x.id === ctx.itemId)?.viewId ?? parked.value.find((p) => p.item.id === ctx.itemId)?.item.viewId ?? "";
    return { ctx, viewId, slot: "hidden", ready: ctx.ready, used };
  });
}

async function frameFor(itemId: string, ms = 8000): Promise<FrameCtx | null> {
  for (let i = 0; i < ms / 50; i++) {
    const c = frameById(itemId);
    if (c) return (await waitReady(c, ms)) ? c : null;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

/** Pane shortcuts are notifications. A Browser view consumes them through mini.on("command"). */
export async function notifyView(itemId: string, name: string): Promise<void> {
  let ctx = frameById(itemId);
  if (!ctx?.ready) {
    ctx = (await frameFor(itemId)) ?? undefined;
    const target = focused.value ?? layout.value.items.find((item) => item.slot !== "sidebar-panel");
    if (target?.id !== itemId) return;
    if (!ctx || ctx !== frameById(itemId)) {
      toast("This view is not ready yet.");
      return;
    }
  }
  if (!appById.value.get(ctx.appId)?.enabled) return;
  post(ctx, { type: "command", name, args: {} });
}

/**
 * Resolves with the app's answer (`output`), or null when no frame took it. `sayIfUnheard` tells the person when nothing
 * took it, for a press that would otherwise vanish (an app with no view to open, or a view that did not answer).
 */
export async function appCommand(appId: string, name: string, args: unknown = {}, opts: { open?: boolean; timeoutMs?: number; sayIfUnheard?: boolean } = {}): Promise<unknown> {
  const app = appById.value.get(appId);
  if (!app || !app.enabled) return null;
  const mainView = app.manifest.views[0]?.id;
  const tried = new Set<string>();
  const attempt = async (): Promise<{ done: boolean; out: unknown }> => {
    for (;;) {
      const next = orderFrames(locate(appId), { mainView }).find((f) => !tried.has(f.ctx.itemId));
      if (!next) return { done: false, out: null };
      tried.add(next.ctx.itemId);
      if (!(await waitReady(next.ctx, 4000))) continue;
      const res = await callFrame(next.ctx, name, args, opts.timeoutMs ?? 2500);
      if (isNoHandler(res.error) || res.error?.code === "timeout") continue;
      if (res.error) { toast(res.error.message ?? `${app.manifest.name} could not do that.`, { private: true, icon: "warn" }); return { done: true, out: null }; }
      return { done: true, out: res.output ?? null };
    }
  };
  const unheard = () => {
    if (opts.sayIfUnheard) toast(`${app.manifest.name} did not answer. Try again.`, { icon: "warn" });
    return null;
  };
  const first = await attempt();
  if (first.done) return first.out;
  if (opts.open === false || !mainView || !app.manifest.entry?.ui) return unheard();
  // Nobody open took it: show the app's main view and ask it.
  const id = openView({ appId, viewId: mainView });
  if (!id) return unheard();
  await frameFor(id);
  const second = await attempt();
  return second.done ? second.out : unheard();
}
