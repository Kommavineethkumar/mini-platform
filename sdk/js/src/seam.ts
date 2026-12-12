import type { SeamCrossed, SeamCrossedKind, SeamCrossedVia, SeamPlace } from "@mini/types/seam";
import { parseSeamChanged, parseSeamCrossed, parseSeamLanding, parseSeamPlace } from "@mini/types/seam";

/**
 * Living seams (CONTRACT § 5, "Seam crossings"): tell the shell that something arrived in this app from outside it, so
 * it can draw the seam between the pane it came from and this one. Optional; nothing breaks without it.
 */
export interface SeamUi {
  /**
   * Call from your paste or drop handler when content arrives from outside the app: `mini.seam.crossed({ kind: "link" })`,
   * `mini.seam.crossed({ kind: "file", via: "drop" })`. Only the kind goes to the shell, never the content. At most one
   * call a second is sent (later ones in that second are dropped); the shell ignores it unless the Living seams lab is on.
   * `landing`, only when the app can take it back out, is the app's own token for where it put it (ids only, `SEAM_LANDING`):
   * the seam's ledger then offers Undo, and the person's press sends this frame `seam.undo { landing }`. Returns whether the
   * message was sent.
   */
  crossed(c: SeamCrossed): boolean;
  /**
   * Report a `paste` or `drop` event by its kind (`kindOfTransfer`), from inside the handler while its data can still be
   * read. Returns whether a message was sent. The shell decides whether it came from another Mini pane: it records a seam
   * only when another pane copied or started a drag since Mini last had the focus, so a paste from another program is not one.
   */
  report(e: ClipboardEvent | DragEvent): boolean;
  /**
   * Report every paste and drop in this document (or under `root`) that the app takes: one the app handled
   * (`preventDefault`), or text or a link that lands in an editable field. `skip` is asked at each one, with the event,
   * while its data can still be read: return true to leave it out (the Browser does while its tab in front is private,
   * the Agent for anything outside its message box). While a watch is on, it alone decides what this frame reports: the
   * drops the SDK reports by itself in every frame stop until it is stopped, so `watch(undefined, { skip: () => true })`
   * is how an app reports nothing. `landing`, for an app that can take back out what arrived (answering `seam.undo`), is
   * asked at each one it reports, before the app takes it (so the app can note how things were), and returns a function,
   * asked once the app has taken it, that gives the token for where it landed (or nothing). Returns a function that stops it.
   */
  watch(root?: Document | HTMLElement, opts?: SeamWatchOpts): () => void;
  /**
   * Say where in this app a copy or drag comes from, so the seam's ledger can bring the person back to it:
   * `mini.seam.place(() => ({ noteId }))`. `where` is asked at each copy or drag start and returns the view params that
   * show that place (`view.params`, which the app already takes), ids only (`SeamPlace`: no words, address or path), or
   * nothing. The shell hands it back to this pane only when the person presses "Go to where it came from". A later call
   * replaces the earlier one; returns a function that stops it.
   */
  place(where: () => SeamPlace | null | undefined): () => void;
  /**
   * A living source: name what a copy or drag lifts, so the seam can tell the person when it changes here.
   * `mini.seam.source((how) => token)` is asked at each copy, cut or drag start (`how`), and returns the app's own token for
   * that passage (ids only, the shape of a landing token), or nothing. Once the passage changes in the app, call
   * `mini.seam.changed(token)`. On the person's "Take the change" the shell sends this frame `seam.source { source }`, and
   * the app answers `{ ok: true, text }` with the passage as it is now. A later call replaces the earlier one; returns a
   * function that stops it.
   */
  source(name: (how: SeamLiftHow) => string | null | undefined): () => void;
  /** Say that the passage behind `source` changed here (`seam.changed`), nothing about how. Returns whether it was sent. */
  changed(source: string): boolean;
}

/** What started a lift, for `mini.seam.source`: a copy (or a Clipboard API write), a cut, or a drag. */
export type SeamLiftHow = "copy" | "cut" | "drag";

/** Options for `mini.seam.watch`. */
export interface SeamWatchOpts {
  skip?: (e: Event) => boolean;
  landing?: (e: Event) => (() => string | null | undefined) | null | undefined;
}

/** What the SDK itself uses, not part of `mini.seam`. */
export interface SeamAuto {
  /**
   * Report by itself every drop in `doc` that the app takes (drags between panes), the way `watch` would, while no watch
   * is on. The SDK installs it in every app frame next to `installSeamLift`; returns a function that stops it.
   */
  watchDrops(doc: Document | null | undefined): () => void;
  /** Where a copy or drag starts now, from the app's `place`, checked (`parseSeamPlace`); undefined when none. */
  placeNow(): SeamPlace | undefined;
  /** The app's source token for a lift starting now, from its `source`, checked (`parseSeamLanding`); undefined when none. */
  sourceNow(how: SeamLiftHow): string | undefined;
}

/** The fewest milliseconds between two messages a frame sends. The shell keeps the same limit. */
export const SEAM_CROSSED_INTERVAL_MS = 1000;

const LINK_RE = /^https?:\/\/\S+$/i;
const LINK_MAX = 2048;

/**
 * What kind of thing a paste or drop carries, or null when it carries none of the four (a private Browser tab's drag
 * carries only its ids). Reads the data inside the frame to tell a link from text; only the kind ever leaves it.
 */
export function kindOfTransfer(dt: DataTransfer | null | undefined): SeamCrossedKind | null {
  if (!dt) return null;
  const types = Array.from(dt.types ?? []);
  const files = Array.from(dt.files ?? []);
  const fileItems = Array.from(dt.items ?? []).filter((i) => i.kind === "file");
  if (files.length || fileItems.length || types.includes("Files")) {
    const mimes = files.length ? files.map((f) => f.type) : fileItems.map((i) => i.type);
    return mimes.length && mimes.every((m) => m.startsWith("image/")) ? "image" : "file";
  }
  if (types.some((t) => t.startsWith("image/"))) return "image";
  if (types.includes("text/uri-list")) return "link";
  let text = "";
  try { text = types.includes("text/plain") || !types.length ? dt.getData("text/plain").trim() : ""; } catch { /* protected */ }
  if (text) return text.length <= LINK_MAX && LINK_RE.test(text) ? "link" : "text";
  return types.includes("text/html") ? "text" : null;
}

/** An input, a textarea or contenteditable content that takes typing: a paste or drop of text there lands without the app doing anything. */
export function takesText(target: EventTarget | null | undefined): boolean {
  const el = target as (HTMLElement & { readOnly?: boolean; disabled?: boolean; type?: string }) | null;
  if (!el || typeof el.closest !== "function") return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return !el.readOnly && !el.disabled;
  if (tag === "INPUT") return !el.readOnly && !el.disabled && /^(text|search|url|email|tel|password|)$/i.test(el.type ?? "");
  return !!el.closest('[contenteditable]:not([contenteditable="false"])');
}

export function makeSeam(
  post: (payload: Record<string, unknown>) => void,
  now: () => number = Date.now,
  doc: () => Document | null | undefined = () => (globalThis as { document?: Document }).document,
  postChanged: (payload: Record<string, unknown>) => void = () => {},
): SeamUi & SeamAuto {
  let last = -Infinity;
  /** How many watches are on: while any is, the drops the SDK reports by itself are left to them. */
  let watching = 0;
  /** The app's `place`, if any. */
  let where: (() => SeamPlace | null | undefined) | null = null;
  /** The app's `source`, if any. */
  let naming: ((how: SeamLiftHow) => string | null | undefined) | null = null;
  const crossed = (c: SeamCrossed): boolean => {
    const m = parseSeamCrossed(c);
    if (!m) return false;
    const t = now();
    if (t - last < SEAM_CROSSED_INTERVAL_MS) return false;
    last = t;
    const out: Record<string, unknown> = m.via === "paste" ? { kind: m.kind } : { kind: m.kind, via: m.via };
    if (m.landing) out.landing = m.landing;
    post(out);
    return true;
  };
  const viaOf = (e: Event): SeamCrossedVia => (e.type === "drop" ? "drop" : "paste");
  const transferOf = (e: ClipboardEvent | DragEvent) => ("clipboardData" in e ? e.clipboardData : (e as DragEvent).dataTransfer);
  const winOf = (node: Document | HTMLElement | null | undefined) => (node && ("defaultView" in node ? node.defaultView : node.ownerDocument?.defaultView)) || null;
  /** One paste or drop: read its kind now, while the data can be read; report it once it is known whether the app took it. */
  const take = (win: Window, e: Event, landing?: SeamWatchOpts["landing"]) => {
    const kind = kindOfTransfer(transferOf(e as ClipboardEvent | DragEvent));
    if (!kind) return;
    const lands = (kind === "text" || kind === "link") && takesText(e.target);
    let after: (() => string | null | undefined) | null | undefined = null;
    try { after = landing?.(e); } catch { after = null; }
    win.setTimeout(() => {
      if (!e.defaultPrevented && !lands) return;
      let token: string | null = null;
      try { token = typeof after === "function" ? parseSeamLanding(after()) : null; } catch { token = null; }
      crossed(token ? { kind, via: viaOf(e), landing: token } : { kind, via: viaOf(e) });
    }, 0);
  };
  return {
    crossed,
    report(e) {
      const kind = kindOfTransfer(transferOf(e));
      return kind ? crossed({ kind, via: viaOf(e) }) : false;
    },
    watch(root, opts = {}) {
      const node = root ?? doc();
      const win = winOf(node);
      if (!node || !win) return () => {};
      const on = (e: Event) => { if (!opts.skip?.(e)) take(win, e, opts.landing); };
      node.addEventListener("paste", on, true);
      node.addEventListener("drop", on, true);
      watching++;
      let live = true;
      return () => {
        if (!live) return;
        live = false; watching--;
        node.removeEventListener("paste", on, true); node.removeEventListener("drop", on, true);
      };
    },
    place(fn) {
      where = typeof fn === "function" ? fn : null;
      const mine = where;
      return () => { if (where === mine) where = null; };
    },
    placeNow() {
      if (!where) return undefined;
      try { return parseSeamPlace(where()) ?? undefined; } catch { return undefined; }
    },
    source(fn) {
      naming = typeof fn === "function" ? fn : null;
      const mine = naming;
      return () => { if (naming === mine) naming = null; };
    },
    sourceNow(how) {
      if (!naming) return undefined;
      try { return parseSeamLanding(naming(how)) ?? undefined; } catch { return undefined; }
    },
    changed(source) {
      const m = parseSeamChanged({ source });
      if (!m) return false;
      postChanged({ source: m.source });
      return true;
    },
    watchDrops(d) {
      const win = winOf(d);
      if (!d || !win) return () => {};
      const on = (e: Event) => { if (!watching) take(win, e); };
      d.addEventListener("drop", on, true);
      return () => d.removeEventListener("drop", on, true);
    },
  };
}

// ---------------------------------------------------------------- what this frame lifted

/** Something that takes `seam.lifted` messages (the bridge). */
export interface SeamLiftTransport { post(type: string, payload?: Record<string, unknown>): void }

/** Whether the document has something selected that a copy would take. */
function hasSelection(doc: Document): boolean {
  const a = doc.activeElement as (HTMLInputElement | HTMLTextAreaElement | null);
  if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) {
    try { if (a.selectionStart != null && a.selectionEnd != null && a.selectionEnd > a.selectionStart) return true; } catch { /* input type without selection */ }
  }
  const s = doc.getSelection?.();
  return !!s && !s.isCollapsed && s.toString().length > 0;
}

/**
 * Call `onWrite` after every write through `navigator.clipboard` in `win` (`writeText`, `write`) that succeeds. Returns a
 * function that puts the methods back. The shell uses the same watch to forget an app's copy when it writes the clipboard itself.
 */
export function watchClipboardWrites(win: Window, onWrite: () => void): () => void {
  const clip = (win.navigator as Navigator | undefined)?.clipboard as (Clipboard & Record<string, unknown>) | undefined;
  if (!clip) return () => {};
  const undo: (() => void)[] = [];
  for (const name of ["writeText", "write"] as const) {
    const orig = clip[name] as ((...a: unknown[]) => Promise<void>) | undefined;
    if (typeof orig !== "function") continue;
    const own = Object.getOwnPropertyDescriptor(clip, name);
    const wrapped = function (this: unknown, ...a: unknown[]) {
      const p = orig.apply(clip, a);
      Promise.resolve(p).then(onWrite, () => {});
      return p;
    };
    try { Object.defineProperty(clip, name, { value: wrapped, configurable: true, writable: true }); } catch { continue; }
    undo.push(() => { try { if (own) Object.defineProperty(clip, name, own); else delete clip[name]; } catch { /* leave it */ } });
  }
  return () => { for (const u of undo.splice(0)) u(); };
}

/**
 * Tell the shell, through `t`, whenever this frame lifts something (CONTRACT § 5, "Seam crossings"): a copy or cut with
 * something selected or written by the app, a Clipboard API write, a drag that starts (and is not cancelled), and that
 * drag's end (once). Nothing about what is sent; a copy or drag start carries the app's place (`placeNow`, ids only) when
 * it gave one. The SDK installs this in every app frame; returns a function that stops it.
 */
export function installSeamLift(
  t: SeamLiftTransport,
  doc: Document | null | undefined,
  placeNow: () => SeamPlace | undefined = () => undefined,
  sourceNow: (how: SeamLiftHow) => string | undefined = () => undefined,
): () => void {
  const win = doc?.defaultView;
  if (!doc || !win) return () => {};
  /** The lift's message, with the app's place and source token (read when the lift happens) when it gave them. */
  const lifted = (via: "copy" | "drag", place: SeamPlace | undefined, source: string | undefined) =>
    t.post("seam.lifted", { via, ...(place ? { place } : {}), ...(source ? { source } : {}) });
  const copy = () => lifted("copy", placeNow(), sourceNow("copy"));
  const onCopy = (e: Event) => {
    const had = hasSelection(doc);
    const place = placeNow();
    const source = had ? sourceNow(e.type === "cut" ? "cut" : "copy") : undefined;
    win.setTimeout(() => { if (had || e.defaultPrevented) lifted("copy", place, source); }, 0);
  };
  let dragging = false;
  const onDragStart = (e: Event) => {
    const place = placeNow();
    const source = sourceNow("drag");
    win.setTimeout(() => { if (e.defaultPrevented) return; dragging = true; lifted("drag", place, source); }, 0);
  };
  const onDragEnd = () => { if (!dragging) return; dragging = false; t.post("seam.lifted", { via: "drag", ended: true }); };
  win.addEventListener("copy", onCopy, true);
  win.addEventListener("cut", onCopy, true);
  win.addEventListener("dragstart", onDragStart, true);
  win.addEventListener("dragend", onDragEnd, true);
  const stopWrites = watchClipboardWrites(win, copy);
  return () => {
    win.removeEventListener("copy", onCopy, true);
    win.removeEventListener("cut", onCopy, true);
    win.removeEventListener("dragstart", onDragStart, true);
    win.removeEventListener("dragend", onDragEnd, true);
    stopWrites();
  };
}
