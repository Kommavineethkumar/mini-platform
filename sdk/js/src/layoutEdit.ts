// Layout editor, the in-app runtime (docs/design/layout-editor/DESIGN.md § Bridge). Transport-agnostic: give it a document and a
// `send`, feed it the shell's messages. Normal mode costs one `<style>` (the person's overrides) and one key listener (⌘⇧E and ⌘⇧L, which
// the shell cannot see inside a frame). Edit mode (`layoutEdit.enter`) lives in ./layoutEditEditor. No bridge import here: the
// Mini browser reuses this module on web pages with its own transport (see ./layoutEditIife).
import { EDIT_MODES, isRegionId, overridesCss, sanitizeOverrides } from "@mini/types/layoutEdit";
import type { EditMode, FrameScope, LayoutEditFromApp, LayoutEditKey, LayoutEditToApp, Overrides } from "@mini/types/layoutEdit";
import { EditSession } from "./layoutEditEditor";
import { STYLE_ID, makeSheet } from "./layoutEditCss";
import { measureClient } from "./layoutEditDiscover";
import type { Measure } from "./layoutEditDiscover";

export { discoverRegions, regionInfo, makeSelectorFor, resolvesTo, measureClient } from "./layoutEditDiscover";
export type { Discovery, Region, Measure } from "./layoutEditDiscover";
export { STYLE_ID as LAYOUT_EDIT_STYLE_ID } from "./layoutEditCss";

export interface LayoutEditRuntimeOptions {
  doc: Document;
  send(msg: LayoutEditFromApp): void;
  /** `RegionInfo.owner`: the app's name (default "app"). A function so it can be known later than the runtime starts. */
  owner?: string | (() => string);
  /** Override the platform guess for `Mod` (⌘ on macOS, Ctrl elsewhere). */
  mac?: boolean;
  /** How boxes are measured (default `getBoundingClientRect`). Tests without layout pass their own. */
  measure?: Measure;
  /**
   * Ignore synthetic (`!isTrusted`) pointer, mouse, touch and key events, so a page cannot drive the editor with `dispatchEvent`.
   * The page-script build (`layout-edit.iife`) turns it on; SDK apps are the app's own code and leave it off.
   */
  trustedOnly?: boolean;
}
export interface LayoutEditRuntime {
  handle(msg: LayoutEditToApp): void;
  /** True between `layoutEdit.enter` and `layoutEdit.exit`. */
  readonly editing: boolean;
  destroy(): void;
}

const isMacPlatform = (doc: Document) => {
  const nav = doc.defaultView?.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  const p = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p);
};

/** One of the shell's keys, from a keydown. `editing` adds the keys only edit mode forwards. */
export function layoutEditKey(e: KeyboardEvent, mac: boolean, editing: boolean): LayoutEditKey | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const key = (e.key || "").toLowerCase();
  // `code` too: Shift changes `key` ("E") and some layouts move letters.
  if (mod && e.shiftKey && !e.altKey && (key === "e" || e.code === "KeyE")) return "Mod+Shift+E";
  // The Look panel can not open while the editor runs, and edit mode swallows every key itself, so it is a normal-mode key only.
  if (!editing && mod && e.shiftKey && !e.altKey && (key === "l" || e.code === "KeyL")) return "Mod+Shift+L";
  if (!editing) return null;
  if (mod && !e.altKey && (key === "z" || e.code === "KeyZ")) return e.shiftKey ? "Mod+Shift+Z" : "Mod+Z";
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === "Escape") return "Escape";
  if (e.key === "Delete" || e.key === "Backspace") return "Delete";
  if (e.key === "Enter") return "Enter";
  return null;
}

const isScope = (s: unknown): s is FrameScope => {
  if (!s || typeof s !== "object") return false;
  const o = s as { kind?: unknown; rect?: Record<string, unknown> };
  if (o.kind === "all" || o.kind === "none") return true;
  return o.kind === "rect" && !!o.rect && ["x", "y", "w", "h"].every((k) => typeof o.rect![k] === "number" && Number.isFinite(o.rect![k]));
};
const scopeOf = (s: unknown): FrameScope => (isScope(s) ? (s.kind === "rect" ? { kind: "rect", rect: { x: s.rect.x, y: s.rect.y, w: s.rect.w, h: s.rect.h } } : { kind: s.kind }) : { kind: "all" });
const modeOf = (m: unknown): EditMode => (EDIT_MODES.includes(m as EditMode) ? (m as EditMode) : "ghost");

export function createLayoutEditRuntime(opts: LayoutEditRuntimeOptions): LayoutEditRuntime {
  const { doc } = opts;
  const send = (m: LayoutEditFromApp) => { try { opts.send(m); } catch (e) { console.error("[mini] layoutEdit send failed", e); } };
  const owner = () => (typeof opts.owner === "function" ? opts.owner() : opts.owner) || "app";
  const mac = opts.mac ?? isMacPlatform(doc);
  const measure = opts.measure ?? measureClient;
  const trustedOnly = opts.trustedOnly === true;
  let base: Overrides = {};
  let session: EditSession | null = null;
  let css = "";
  let waitingForHead = false;
  let destroyed = false;

  // ---------------------------------------------------------------- the one stylesheet
  const sheet = makeSheet(doc, STYLE_ID);
  const flush = () => {
    if (destroyed) return;
    if (sheet.set(css) || waitingForHead) return;
    waitingForHead = true;
    doc.addEventListener("DOMContentLoaded", () => { waitingForHead = false; flush(); }, { once: true });
  };
  const writeCss = (next: string) => { if (next === css) return; css = next; flush(); };

  // ---------------------------------------------------------------- ⌘⇧E and ⌘⇧L in normal mode (edit mode catches every key itself)
  // ⌘⇧L toggles the shell's Look panel. A held key (`repeat`) is one press, so it never flickers the panel. A website's page build
  // (`trustedOnly`) does not forward it and leaves the key to the page: the Browser relay would drop it anyway (PAGE_KEYS).
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented || session || (trustedOnly && !e.isTrusted)) return;
    const combo = layoutEditKey(e, mac, false);
    if (combo === "Mod+Shift+L" && trustedOnly) return;
    if (combo === "Mod+Shift+E" || combo === "Mod+Shift+L") {
      e.preventDefault();
      if (!e.repeat) send({ type: "layoutEdit.key", combo });
    }
  };
  doc.addEventListener("keydown", onKey, true);

  const exit = () => { if (!session) return; session.destroy(); session = null; writeCss(overridesCss(base, "html")); };

  function handle(msg: LayoutEditToApp) {
    if (destroyed || !msg || typeof msg !== "object") return;
    const m = msg as LayoutEditToApp & Record<string, unknown>;
    switch (m.type) {
      case "layoutEdit.apply":
        base = sanitizeOverrides(m.overrides);
        if (!session) writeCss(overridesCss(base, "html"));
        return;
      case "layoutEdit.enter": {
        const overrides = sanitizeOverrides(m.overrides);
        if (session) { session.setMode(modeOf(m.mode)); session.setScope(scopeOf(m.scope)); session.setOverrides(overrides); return; }
        if (!doc.defaultView || !doc.documentElement) return;
        session = new EditSession({ doc, send, owner, measure, writeCss, trustedOnly, keyOf: (e) => layoutEditKey(e, mac, true) }, modeOf(m.mode), scopeOf(m.scope), overrides);
        session.draw();
        return;
      }
      case "layoutEdit.mode": session?.setMode(modeOf(m.mode)); return;
      case "layoutEdit.scope": session?.setScope(scopeOf(m.scope)); return;
      case "layoutEdit.overrides": session?.setOverrides(sanitizeOverrides(m.overrides)); return;
      case "layoutEdit.patch":
        if (session && isRegionId(m.id) && m.patch && typeof m.patch === "object") session.patch(m.id, m.patch as Record<string, unknown>);
        return;
      case "layoutEdit.select": {
        // `id` omitted = select nothing (a stray `null` reads the same).
        const id = (m as { id?: unknown }).id;
        if (session && (id === undefined || id === null || isRegionId(id))) session.select(typeof id === "string" ? id : null);
        return;
      }
      case "layoutEdit.exit": exit(); return;
    }
  }

  return {
    handle,
    get editing() { return !!session; },
    destroy() {
      if (destroyed) return;
      exit();
      doc.removeEventListener("keydown", onKey, true);
      css = "";
      sheet.remove();
      destroyed = true;
    },
  };
}

/** The shell → app message types, for a transport that routes by type. */
export const LAYOUT_EDIT_TO_APP_TYPES = ["layoutEdit.apply", "layoutEdit.enter", "layoutEdit.mode", "layoutEdit.scope", "layoutEdit.overrides", "layoutEdit.patch", "layoutEdit.select", "layoutEdit.exit"] as const;

/** What `connectLayoutEdit` needs from a transport (the SDK's `Bridge` fits). */
export interface LayoutEditTransport {
  on(type: string, cb: (m: Record<string, unknown> & { type: string }) => void): () => void;
  post(type: string, payload?: Record<string, unknown>): void;
}
export interface LayoutEditConnection {
  runtime: LayoutEditRuntime;
  /** Tell the shell this document supports editing (`layoutEdit.ready`). Call once the shell is listening (after `init`). */
  announce(): void;
  dispose(): void;
}
/** Wire a runtime to a transport. Handlers are registered at once, so an `apply` right behind `init` is never dropped. */
export function connectLayoutEdit(t: LayoutEditTransport, opts: Omit<LayoutEditRuntimeOptions, "send">): LayoutEditConnection {
  const runtime = createLayoutEditRuntime({ ...opts, send: ({ type, ...rest }) => t.post(type, rest as Record<string, unknown>) });
  const offs = LAYOUT_EDIT_TO_APP_TYPES.map((type) => t.on(type, (m) => {
    const { mini: _p, id: _i, re: _r, ...rest } = m as Record<string, unknown>;
    // `id` is the envelope's request id elsewhere, but `layoutEdit.patch`/`select` carry a region id under the same name.
    const id = type === "layoutEdit.patch" || type === "layoutEdit.select" ? m.id : undefined;
    runtime.handle({ ...rest, ...(id !== undefined ? { id } : {}), type } as LayoutEditToApp);
  }));
  let announced = false;
  return {
    runtime,
    announce() { if (!announced) { announced = true; t.post("layoutEdit.ready", { supported: true }); } },
    dispose() { for (const off of offs) off(); runtime.destroy(); },
  };
}
