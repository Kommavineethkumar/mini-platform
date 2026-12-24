// Which open frame should answer a UI-handled action (`action.ui_invoke`)? Pure, so it is unit-tested.
//
// An app can have several views open at once (the Browser: a sidebar panel and the main view). Only some
// of them own the handler for a given action, so the shell tries candidates best-first and moves on when a
// frame answers `not_found` ("no handler").

export interface FrameCandidate {
  /** The view this frame shows (`manifest.views[].id`). */
  viewId: string;
  instance?: string;
  /** Where it is placed: pane, dock, sidebar-panel, full-page or hidden (mounted by the shell for one call). */
  slot: string;
  ready: boolean;
  /** False for a view in the layout that is out of sight (behind a column): it counts as hidden. Left out: not known. */
  seen?: boolean;
  /** How recently the person used it, 0 the latest; breaks ties between views that rank alike. */
  used?: number;
}

export interface OrderOpts {
  preferredInstance?: string;
  /** The view that declares the handler (`ActionDef.view`), if the manifest says so. */
  handlerView?: string;
  /** The app's main view: `views[0]`. */
  mainView?: string;
}

/** Lower is better. A declared handler view beats the main view; both beat anything in the sidebar panel. */
export function frameRank(c: FrameCandidate, o: OrderOpts): number {
  let r = 0;
  if (c.slot === "sidebar-panel") r += 100;
  else if (c.slot === "hidden" || c.seen === false) r += 50;
  if (o.handlerView && c.viewId !== o.handlerView) r += 200;
  if (o.mainView && c.viewId !== o.mainView) r += 10;
  if (!c.ready) r += 5;
  return r;
}

/** Candidates best-first. Stable: frames that rank equally, and were used alike, keep their open order. */
export function orderFrames<T extends FrameCandidate>(frames: readonly T[], o: OrderOpts = {}): T[] {
  return frames.map((f, i) => ({ f, i, r: frameRank(f, o) })).sort((a, b) => a.r - b.r || Number(b.f.instance === o.preferredInstance) - Number(a.f.instance === o.preferredInstance) || (a.f.used ?? 0) - (b.f.used ?? 0) || a.i - b.i).map((x) => x.f);
}

/** A frame that has no handler for the action says `not_found`; any other error is the real answer. */
export function isNoHandler(err: { code?: string } | undefined | null): boolean {
  return err?.code === "not_found";
}

/** The SDK's own answer for a name nothing in the view handles (sdk/js `mini.ts`); an app's `not_found` about the thing itself has other words. */
export function saysNoHandler(err: { code?: string; message?: string } | undefined | null): boolean {
  return isNoHandler(err) && !!err?.message?.startsWith("This view does not handle ");
}

/** The view to mount hidden when no open frame handled the action: the declared handler, else the first view. */
export function hiddenViewFor(viewIds: readonly string[], handlerView?: string): string | undefined {
  if (handlerView && viewIds.includes(handlerView)) return handlerView;
  return viewIds[0];
}
