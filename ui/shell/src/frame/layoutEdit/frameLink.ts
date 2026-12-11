// The layout editor's link to app frames (CONTRACT § 5, "Layout editing"; docs/design/layout-editor/DESIGN.md § Bridge).
//
// Frames are cross-origin sandboxed iframes: the shell never touches their DOM. Each frame's own edit runtime (sdk/js/src/layoutEdit.ts)
// draws the in-app overlay; the shell tells it what to show and hears back what the person did:
//
//   shell → app  layoutEdit.apply {overrides}           outside edit mode: when the frame is ready, and whenever what applies changes
//                layoutEdit.enter {mode, scope, overrides} / mode / scope / overrides / patch / select / exit   while editing
//   app → shell  layoutEdit.ready / selected / change / regions / key   (validated in state/bridgeMsg.ts; `key` Mod+Shift+L toggles the Look panel)
//   Browser only  layoutEdit.sitesWanted / siteRevert / siteEdit / page   (phase 3, websites)
//
// The scope reaches each frame in the frame's own coordinates (`frameScopeFor`, from the iframe's box in the shell). Loaded with the
// state at boot: applying never needs the editor's components.
import { effect } from "@preact/signals";
import { QUICK_STYLE_KEY, isShellRegion, type FrameScope, type Overrides, type Rect } from "@mini/types/layoutEdit";
import { allFrames, handleCentrally, onFrameReady, post, type FrameCtx } from "../bridge";
import { activeWorkspaceId, appById, layout, winH, winW } from "../../state/store";
import {
  appliedAppOverrides, confirmScope, draftAppOverrides, draftSiteOverrides, editMode, frameScopeFor, frameSupport, framesEditing, handleLayoutEditKey, history, hooks, patchRegion,
  patchRegions, phase, revertSite, saved, scope, selection, setScope, startEdit, type Selection,
} from "../../state/layoutEdit";
import { BROWSER_APP } from "../../state/layoutEditSites";
import { toggleQuickStyleFromFrame } from "../../state/quickStyle";
import type { LayoutEditToApp } from "@mini/types/layoutEdit";

/** The Browser's page session (phase 3): whether the page was told `enter`, and the site it answered for (known from its first message). */
interface PageSent { editing: boolean; mode?: string; overrides?: string; site?: string }
interface Sent { editing: boolean; apply?: string; mode?: string; scope?: string; overrides?: string; sites?: string; page?: PageSent }
const sent = new WeakMap<FrameCtx, Sent>();

const esc = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));
function rectOf(el: Element | null | undefined): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}
/** Where a frame sits in the shell (the iframe's box; no access to its document is needed). */
export function frameRect(itemId: string): Rect {
  return rectOf(typeof document === "undefined" ? null : document.querySelector(`iframe[data-item="${esc(itemId)}"]`)) ?? { x: 0, y: 0, w: 0, h: 0 };
}
const chromeRect = (id: string): Rect | null => (typeof document === "undefined" ? null : rectOf(document.querySelector(id === "shell.sidebar" ? ".sidebar" : ".topband")));

export function scopeForFrame(ctx: FrameCtx): FrameScope {
  const s = scope.peek();
  return frameScopeFor(s, ctx.itemId, frameRect(ctx.itemId), s.kind === "pane" && s.itemId.startsWith("shell.") ? chromeRect(s.itemId) : null);
}

/** Bring one frame up to date: the edit session while editing, otherwise the overrides that apply. Sends only what changed. */
export function syncFrame(ctx: FrameCtx) {
  if (!ctx.ready) return;
  const st = sent.get(ctx) ?? { editing: false };
  if (framesEditing.peek()) {
    const overrides: Overrides = draftAppOverrides(ctx.appId);
    const fs = scopeForFrame(ctx);
    const [o, s, m] = [JSON.stringify(overrides), JSON.stringify(fs), editMode.peek()];
    if (!st.editing) {
      post(ctx, { type: "layoutEdit.enter", mode: m, scope: fs, overrides });
      Object.assign(st, { editing: true, mode: m, scope: s, overrides: o, apply: undefined });
    } else {
      if (st.mode !== m) { post(ctx, { type: "layoutEdit.mode", mode: m }); st.mode = m; }
      if (st.scope !== s) { post(ctx, { type: "layoutEdit.scope", scope: fs }); st.scope = s; }
      if (st.overrides !== o) { post(ctx, { type: "layoutEdit.overrides", overrides }); st.overrides = o; }
    }
  } else {
    const left = st.editing;
    if (left) { post(ctx, { type: "layoutEdit.exit" }); Object.assign(st, { editing: false, mode: undefined, scope: undefined, overrides: undefined, apply: undefined }); }
    const overrides = appliedAppOverrides(ctx.appId);
    const a = JSON.stringify(overrides);
    // A frame that never had anything applied needs no empty message; one that had, or that just left editing (whose draft must
    // not linger), hears what applies, `{}` included (Original, another workspace).
    if (left || (st.apply !== a && !(st.apply === undefined && a === "{}"))) { post(ctx, { type: "layoutEdit.apply", overrides }); }
    st.apply = a;
  }
  if (ctx.appId === BROWSER_APP) syncBrowser(ctx, st);
  sent.set(ctx, st);
}

const toPage = (ctx: FrameCtx, msg: LayoutEditToApp) => post(ctx, { type: "layoutEdit.page", msg });
/** Is this Browser frame's active page being edited: Pane scope on its pane while editing. */
const pageInScope = (ctx: FrameCtx) => {
  const s = scope.peek();
  return phase.peek() === "editing" && s.kind === "pane" && s.itemId === ctx.itemId;
};

/** The first-party Browser: what applies to websites, and the live page session (PHASE3.md "Proposed messages"). */
function syncBrowser(ctx: FrameCtx, st: Sent) {
  const s = saved.peek();
  const sites = JSON.stringify([s.sites, s.enabled, s.workspaces]);
  if (st.sites !== sites) { post(ctx, { type: "layoutEdit.sites", sites: s.sites, enabled: s.enabled, workspaces: s.workspaces }); st.sites = sites; }
  const pg: PageSent = st.page ?? { editing: false };
  if (pageInScope(ctx)) {
    const m = editMode.peek();
    // Until the page says which site it is, it gets nothing of the draft (the Browser, not the page, names the site).
    const overrides = pg.site ? draftSiteOverrides(pg.site) : {};
    const o = JSON.stringify(overrides);
    if (!pg.editing) {
      toPage(ctx, { type: "layoutEdit.enter", mode: m, scope: { kind: "all" }, overrides });
      Object.assign(pg, { editing: true, mode: m, overrides: o });
    } else {
      if (pg.mode !== m) { toPage(ctx, { type: "layoutEdit.mode", mode: m }); pg.mode = m; }
      if (pg.overrides !== o) { toPage(ctx, { type: "layoutEdit.overrides", overrides }); pg.overrides = o; }
    }
  } else if (pg.editing) {
    toPage(ctx, { type: "layoutEdit.exit" });
    Object.assign(pg, { editing: false, mode: undefined, overrides: undefined, site: undefined });
    const cur = selection.peek();
    if (cur?.owner === "site" && cur.itemId === ctx.itemId) selection.value = null;
  }
  st.page = pg;
}

/** Clear a selection held by another frame or page before a new one takes it. */
function dropOther(cur: Selection | null, itemId: string, owner: "app" | "site") {
  if (!cur || cur.owner === "shell" || (cur.itemId === itemId && cur.owner === owner)) return;
  hooks.select(cur.itemId, null, cur.owner === "site");
}
export const syncAllFrames = () => { for (const c of allFrames()) syncFrame(c); };

const appName = (appId: string) => appById.peek().get(appId)?.manifest.name ?? appId;

let wired = false;
/** `editor: false` in pop-out and runtime windows: they apply My layout, but editing happens in the main window. */
export function wireFrameLink(o: { editor?: boolean } = {}) {
  const editor = o.editor !== false;
  if (wired) return;
  wired = true;
  // A new document (first load or a reload) starts from nothing: whatever the old one was told no longer holds.
  onFrameReady((ctx) => {
    sent.delete(ctx);
    if (ctx.itemId in frameSupport.peek()) { const { [ctx.itemId]: _gone, ...rest } = frameSupport.peek(); frameSupport.value = rest; } // a new document answers anew
    syncFrame(ctx);
  });
  effect(() => {
    // Everything that changes what a frame is told, or where it sits.
    void phase.value; void framesEditing.value; void editMode.value; void scope.value; void history.value; void saved.value; void activeWorkspaceId.value;
    void layout.value; void winW.value; void winH.value;
    syncAllFrames();
  });
  hooks.select = (itemId, id, page) => {
    for (const c of allFrames()) {
      if (c.itemId !== itemId || !c.ready) continue;
      const msg: LayoutEditToApp = id === null ? { type: "layoutEdit.select" } : { type: "layoutEdit.select", id }; // no id = select nothing
      if (page) { if (c.appId === BROWSER_APP && sent.get(c)?.page?.editing) toPage(c, msg); }
      else post(c, msg);
    }
  };
  hooks.patch = (itemId, id, patch, page) => {
    for (const c of allFrames()) {
      if (c.itemId !== itemId || !c.ready || !framesEditing.peek()) continue;
      if (page) { if (c.appId === BROWSER_APP && sent.get(c)?.page?.editing) toPage(c, { type: "layoutEdit.patch", id, patch }); }
      else post(c, { type: "layoutEdit.patch", id, patch });
    }
  };

  // Phase 3: websites in the Mini Browser. Only the first-party Browser's frame speaks for them; anything else is dropped.
  handleCentrally("layoutEdit.sitesWanted", (ctx) => {
    if (ctx.appId !== BROWSER_APP) return;
    const st = sent.get(ctx);
    if (st) st.sites = undefined;
    syncFrame(ctx);
  });
  handleCentrally("layoutEdit.siteRevert", (ctx, msg) => { if (ctx.appId === BROWSER_APP && editor) void revertSite(msg.site); });
  // Flow BRW-23: Page actions › "Change This Site's Layout…" starts the same edit mode as ⇧⌘E, already in Pane scope on that Browser pane
  // (the scope bar is skipped: the person picked the pane by using its menu). Only from the Browser's own frame, and only while not editing.
  handleCentrally("layoutEdit.siteEdit", (ctx) => {
    if (ctx.appId !== BROWSER_APP || !editor || phase.peek() !== "off") return;
    if (!layout.peek().items.some((i) => i.id === ctx.itemId)) return;
    startEdit();
    setScope({ kind: "pane", itemId: ctx.itemId });
    confirmScope();
  });
  handleCentrally("layoutEdit.page", (ctx, msg) => {
    if (ctx.appId !== BROWSER_APP || !editor) return;
    const st = sent.get(ctx);
    const pg = st?.page;
    if (!st || !pg?.editing || phase.peek() !== "editing") return; // no page session was started for this frame
    if (pg.site !== msg.site) {
      // The first word from the page (or a new site after a navigation): the draft for that site goes to it.
      pg.site = msg.site;
      pg.overrides = undefined;
      const cur = selection.peek();
      if (cur?.owner === "site" && cur.itemId === ctx.itemId) selection.value = null;
      syncFrame(ctx);
    }
    const m = msg.msg;
    const site = msg.site;
    switch (m.type) {
      case "layoutEdit.selected": {
        const cur = selection.peek();
        if (!m.region) { if (cur?.owner === "site" && cur.itemId === ctx.itemId) selection.value = null; return; }
        dropOther(cur, ctx.itemId, "site");
        selection.value = { owner: "site", site, itemId: ctx.itemId, region: { ...m.region, owner: site } };
        return;
      }
      case "layoutEdit.change": patchRegion({ owner: "site", site }, m.id, { ...m.patch }); return;
      case "layoutEdit.changes": patchRegions({ owner: "site", site }, m.changes.map((c) => ({ id: c.id, patch: { ...c.patch } }))); return;
      case "layoutEdit.key": if (m.combo === "Escape") handleLayoutEditKey("Escape"); return;
      default: return; // ready, regions: nothing to do
    }
  });

  handleCentrally("layoutEdit.ready", (ctx) => { frameSupport.value = { ...frameSupport.value, [ctx.itemId]: { ...frameSupport.value[ctx.itemId] } }; });
  handleCentrally("layoutEdit.regions", (ctx, msg) => { frameSupport.value = { ...frameSupport.value, [ctx.itemId]: { count: msg.count } }; });
  handleCentrally("layoutEdit.key", (_ctx, msg) => {
    // ⌘⇧L is the Look panel's, not the editor's: it works in every window (pop-outs and runtime windows too), and only from an app frame.
    if (msg.combo === QUICK_STYLE_KEY) { toggleQuickStyleFromFrame(); return; }
    if (editor) handleLayoutEditKey(msg.combo);
  });
  handleCentrally("layoutEdit.selected", (ctx, msg) => {
    if (phase.peek() !== "editing") return;
    const cur = selection.peek();
    if (!msg.region) { if (cur?.owner === "app" && cur.itemId === ctx.itemId) selection.value = null; return; }
    if (isShellRegion(msg.region.id)) return; // an app never names the shell's regions
    dropOther(cur, ctx.itemId, "app");
    // The runtime names the owner by app id; the shell shows the app's name from its manifest, keyed by the sender (never what the frame claims).
    selection.value = { owner: "app", appId: ctx.appId, itemId: ctx.itemId, region: { ...msg.region, owner: appName(ctx.appId) } };
  });
  handleCentrally("layoutEdit.change", (ctx, msg) => {
    if (phase.peek() !== "editing" || isShellRegion(msg.id)) return;
    // Keyed by the sender's app id; the new overrides then reach every frame of that app (the effect above).
    patchRegion({ owner: "app", appId: ctx.appId }, msg.id, { ...msg.patch });
  });
  handleCentrally("layoutEdit.changes", (ctx, msg) => {
    if (phase.peek() !== "editing") return;
    // One undo step for all of them (a reorder moves every sibling).
    patchRegions({ owner: "app", appId: ctx.appId }, msg.changes.filter((c) => !isShellRegion(c.id)).map((c) => ({ id: c.id, patch: { ...c.patch } })));
  });
}
