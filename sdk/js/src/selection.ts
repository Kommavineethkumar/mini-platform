import type { Bridge } from "./bridge";
import type { IntentBack } from "@mini/types";
import { parseSeamPlace, type SeamPlace } from "@mini/types/seam";
import { parseIntentBack } from "./intents";

/** What the person has selected in an app frame (CONTRACT § 5, "Selection report"). Empty `text` means cleared. */
export interface SelectionReport {
  text: string;
  /** Bounding box in the frame's viewport, CSS pixels. */
  rect?: { x: number; y: number; w: number; h: number };
  /** The selection is inside an input, textarea or contenteditable. */
  editable?: boolean;
  /** For apps that report content the DOM listener cannot see (the Browser's native pages). */
  url?: string;
  title?: string;
  /** The content is private (a private window): only the fact is reported, never the text. */
  private?: boolean;
  /** The app can show where these words come from: the shell offers it beside the selection, and a press sends the app `SELECTION_WHERE`. */
  whereFrom?: boolean;
  /** The note these words can go into with one press (`@mini/sdk/readingNote`): the shell offers it by name beside the selection, and a press sends the app `SELECTION_ADD`. */
  addTo?: SelectionAddTo;
}

/** The note a selection can go into: its title, and whether other people read it. */
export interface SelectionAddTo { name: string; shared?: boolean }
export const ADD_TO_NAME_MAX = 80;
/** One line for a name on the card, or null when it names nothing. */
export function parseAddTo(raw: unknown): SelectionAddTo | null {
  const r = raw as { name?: unknown; shared?: unknown } | null | undefined;
  if (!r || typeof r !== "object" || typeof r.name !== "string") return null;
  const name = r.name.slice(0, 1000).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, ADD_TO_NAME_MAX);
  return name ? { name, ...(r.shared === true ? { shared: true } : {}) } : null;
}
/** The command an app that reported `addTo` gets when the person presses it. It carries nothing: the app has the selection, adds it and says so itself. */
export const SELECTION_ADD = "selection.add";

/** The command an app that reported `whereFrom` gets when the person asks where the selected words come from. It carries nothing: the app has the selection. */
export const SELECTION_WHERE = "selection.where";

/**
 * The command a view gets when the person presses "Send to…" beside words selected in it. It carries nothing: the app has the
 * selection. The report holds plain words; the app may answer with the same words as it keeps them (a checklist with its boxes, a
 * passage with its page), a name for them and the way back to them. An app that does not handle it sends the plain words.
 */
export const SELECTION_WORDS = "selection.words";
export interface SelectionWords { text: string; title?: string; back?: IntentBack }
const WORDS_MAX = 200_000, WORDS_TITLE_MAX = 300;

/** An answer to `selection.words` as a plain copy: text cut to 200,000 characters, a one-line title, a way back that is one. Null when it holds no words. */
export function parseSelectionWords(raw: unknown): SelectionWords | null {
  const v = raw as { text?: unknown; title?: unknown; back?: unknown } | null | undefined;
  if (typeof v !== "object" || !v || typeof v.text !== "string" || !v.text.trim()) return null;
  const title = typeof v.title === "string" ? v.title.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, WORDS_TITLE_MAX) : "";
  const back = parseIntentBack(v.back);
  return { text: v.text.slice(0, WORDS_MAX), ...(title ? { title } : {}), ...(back ? { back } : {}) };
}

export interface SelectionUi {
  /**
   * Tell the shell what is selected in content the SDK cannot see (a native page, a canvas). `null` or empty `text` means
   * cleared. With `private: true` the text is never sent. Selections in this document's own DOM are reported for you.
   */
  reportSelection(sel: SelectionReport | null): void;
  /**
   * Say where text selected in this document's own DOM is from: a page or document the app shows again as its own (a reading
   * mode). `fn` is asked when a selection is reported; its `url` and `title` go with the text, `null` adds nothing, and
   * `{ private: true }` keeps the text here (only the fact is reported), `whereFrom: true` says the app can show where the
   * words come from, and `addTo` names the note they can go into. When `fn` throws the selection counts as private.
   * One per app; returns a function that stops it.
   */
  selectionFrom(fn: SelectionFrom): () => void;
}

/** Where a selection in the app's own DOM is from. */
export interface SelectionOrigin { url?: string; title?: string; private?: boolean; whereFrom?: boolean; addTo?: SelectionAddTo }
export type SelectionFrom = (sel: { editable: boolean }) => SelectionOrigin | null | undefined;

/** The most text a report carries. */
export const SELECTION_MAX = 4000;
const DEBOUNCE_MS = 120;

/** The bridge payload for a report: trimmed and cut text, a rect only when it is sane, nothing but `{ text: "" }` when cleared or private. */
export function selectionPayload(sel: SelectionReport | null | undefined): Record<string, unknown> {
  if (!sel) return { text: "" };
  if (sel.private === true) return { text: "", private: true };
  const text = typeof sel.text === "string" ? sel.text.trim().slice(0, SELECTION_MAX) : "";
  if (!text) return { text: "" };
  const addTo = parseAddTo(sel.addTo);
  const r = sel.rect;
  const rect = r && [r.x, r.y, r.w, r.h].every((n) => typeof n === "number" && Number.isFinite(n)) && r.w >= 0 && r.h >= 0 ? { x: r.x, y: r.y, w: r.w, h: r.h } : undefined;
  return {
    text,
    ...(rect ? { rect } : {}),
    ...(sel.editable === true ? { editable: true } : {}),
    ...(typeof sel.url === "string" && sel.url ? { url: sel.url } : {}),
    ...(typeof sel.title === "string" && sel.title ? { title: sel.title } : {}),
    ...(sel.whereFrom === true ? { whereFrom: true } : {}),
    ...(addTo ? { addTo } : {}),
  };
}

const reporters = new WeakMap<Bridge, (sel: SelectionReport | null) => void>();

// ---------------------------------------------------------------- where the selection is (Living seams)
// A selection the person quotes across a seam (the Lasso card's "Quote into Notes on the right") should lead back to where it
// was made, as a copy does. So a report of selected text also carries the app's seam place (`mini.seam.place`), read when
// the report is made: the app's own view params for that place, ids only (`parseSeamPlace`: no words, address or path). Never
// for a cleared or private selection. The shell keeps it only with its Living seams lab on, and hands it back to this pane
// alone, on the person's press of "Go to where it came from".
const placers = new WeakMap<Bridge, () => SeamPlace | null | undefined>();

/** Read the app's seam place with every report of selected text on `bridge` (the SDK wires `mini.seam.placeNow`). Returns a function that stops it. */
export function selectionPlace(bridge: Bridge, where: () => SeamPlace | null | undefined): () => void {
  placers.set(bridge, where);
  return () => { if (placers.get(bridge) === where) placers.delete(bridge); };
}

/** `payload` with the app's place on `bridge`, when it has selected text and the app names one; never throws. */
function withPlace(bridge: Bridge, payload: Record<string, unknown>): Record<string, unknown> {
  const where = placers.get(bridge);
  if (!where || !payload.text || payload.private) return payload;
  let place: SeamPlace | null = null;
  try { place = parseSeamPlace(where()); } catch { place = null; }
  return place ? { ...payload, place } : payload;
}

const origins = new WeakMap<Bridge, SelectionFrom>();

/** A DOM selection with what the app says about where it is from. Fails closed: an app that cannot say keeps its text. */
function withOrigin(bridge: Bridge, sel: SelectionReport): SelectionReport {
  const from = origins.get(bridge);
  if (!from || !sel.text) return sel;
  try {
    const o = from({ editable: sel.editable === true });
    if (!o) return sel;
    return o.private === true ? { ...sel, private: true } : { ...sel, ...(o.url ? { url: o.url } : {}), ...(o.title ? { title: o.title } : {}), ...(o.whereFrom === true ? { whereFrom: true } : {}), ...(o.addTo ? { addTo: o.addTo } : {}) };
  } catch { return { ...sel, private: true }; }
}

const EMPTY_KEY = '{"text":""}';

/** One reporter per bridge, so the DOM listener and `reportSelection` share the "same as last time" check. */
function reporterFor(bridge: Bridge): (sel: SelectionReport | null) => void {
  let r = reporters.get(bridge);
  if (!r) {
    let last = "";
    r = (sel) => {
      if (!sel?.text) {
        if (last === EMPTY_KEY) return;
        const payload = withPlace(bridge, { text: "" });
        const key = payload.place ? JSON.stringify(payload) : EMPTY_KEY;
        if (key === last) return;
        last = key;
        bridge.post("selection", payload);
        return;
      }
      const payload = withPlace(bridge, selectionPayload(sel));
      const key = JSON.stringify(payload);
      if (key === last) return;
      last = key;
      bridge.post("selection", payload);
    };
    reporters.set(bridge, r);
  }
  return r;
}

export function makeSelection(bridge: Bridge): SelectionUi {
  return {
    reportSelection: (sel) => reporterFor(bridge)(sel),
    selectionFrom: (fn) => {
      origins.set(bridge, fn);
      return () => { if (origins.get(bridge) === fn) origins.delete(bridge); };
    },
  };
}

const isTextField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
const rectOf = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x, y: r.y, w: r.width, h: r.height });

/** Cheap O(1) check for whether any text is currently selected, without triggering layout (`getBoundingClientRect`). */
function hasNonEmptySelection(doc: Document): boolean {
  const active = doc.activeElement;
  if (isTextField(active)) {
    if (active.tagName === "INPUT" && (active as HTMLInputElement).type === "password") return false;
    const a = active.selectionStart, b = active.selectionEnd;
    if (typeof a === "number" && typeof b === "number") return a !== b;
  }
  const sel = doc.getSelection?.();
  return !!sel && sel.rangeCount > 0 && !sel.isCollapsed;
}

/** The document's current selection as a report. Password fields and collapsed selections read as cleared. */
export function readDomSelection(doc: Document): SelectionReport {
  const active = doc.activeElement;
  if (isTextField(active)) {
    if (active.tagName === "INPUT" && (active as HTMLInputElement).type === "password") return { text: "" };
    const a = active.selectionStart, b = active.selectionEnd;
    if (typeof a === "number" && typeof b === "number") {
      if (a === b) return { text: "" };
      return { text: active.value.slice(a, b), rect: rectOf(active.getBoundingClientRect()), editable: true };
    }
  }
  const sel = doc.getSelection?.();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return { text: "" };
  const text = sel.toString();
  if (!text.trim()) return { text: "" };
  const node = sel.anchorNode;
  const el = node && node.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  const editable = !!el && (el.closest?.("input, textarea, [contenteditable]:not([contenteditable=false])") != null || (el as HTMLElement).isContentEditable === true);
  return { text, rect: rectOf(sel.getRangeAt(0).getBoundingClientRect()), ...(editable ? { editable: true } : {}) };
}

/** Report this document's own selection to the shell. Returns a function that removes the listeners. Does nothing without a DOM. */
export function installSelection(bridge: Bridge, doc: Document | undefined | null): () => void {
  if (!doc || typeof doc.addEventListener !== "function") return () => {};
  const report = reporterFor(bridge);
  const win = doc.defaultView;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The selection went away since the last report. Selecting the same text again within the wait (a double-click on the same
  // word) would otherwise read as "nothing changed", and a panel the person closed would not come back.
  let gone = false;
  // True once we have ever reported non-empty text (or have not yet cleared), so collapsed typing/scrolling skips work in O(1).
  let hadSelection = true;
  // Text the person pressed Escape on. Keyboard focus is in this document, so the shell never sees that key: it is told the
  // selection is cleared, and the same selection is not offered again until it goes away or changes.
  let dismissed: string | null = null;
  // The one-line field the person has selected in themselves since it got the keyboard. A name an app selects when it opens for
  // renaming (all of it, or a file's without its ending; or one Tab lands on) is there to be typed over, not text to ask about: no
  // panel stands over it.
  let picked: Element | null = null;
  const selected = () => {
    if (!hasNonEmptySelection(doc)) return false;
    const el = doc.activeElement;
    return !(isTextField(el) && el.tagName === "INPUT" && el !== picked);
  };
  const onFocusIn = () => { picked = null; };
  const onMouseUp = () => { picked = doc.activeElement; now(); };
  // The person opened one of the app's own menus over the same words (a right-click, or a button that opens one): that menu is what
  // they are on now, so the shell's card goes and is not offered again for this selection, as after Escape.
  const dismiss = () => {
    try {
      if (!selected()) return;
      const sel = readDomSelection(doc);
      if (sel.text) { dismissed = sel.text; hadSelection = false; report(null); }
    } catch { /* nothing selected to dismiss */ }
  };
  const onClick = (e: Event) => { if ((e.target as Element | null)?.closest?.('[aria-haspopup]:not([aria-haspopup="false"])')) dismiss(); };
  const now = () => {
    try {
      if (!selected()) {
        dismissed = null;
        gone = false;
        if (!hadSelection) return;
        hadSelection = false;
        report(null);
        return;
      }
      const sel = readDomSelection(doc);
      if (gone || sel.text !== dismissed) dismissed = null;
      if (dismissed !== null) return;
      if (gone && sel.text) report(null);
      gone = false;
      hadSelection = !!sel.text;
      report(withOrigin(bridge, sel));
    } catch { /* a selection that cannot be read is not reported */ }
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(now, DEBOUNCE_MS); };
  const laterIfActive = () => { if (hadSelection || selected()) later(); };
  const changed = () => {
    try {
      if (!selected()) {
        gone = true;
        if (!hadSelection) return;
      }
    } catch { /* unreadable: nothing to note */ }
    later();
  };
  const onKeyDown = (e: Event) => {
    const k = e as KeyboardEvent;
    if (/^(Arrow|Home$|End$|Page)/.test(k?.key ?? "") ? k.shiftKey : (k?.ctrlKey || k?.metaKey) && k.key?.toLowerCase() === "a") picked = doc.activeElement;
    if (k?.key === "Escape") dismiss();
  };
  // A double or triple click always makes a selection afresh, even when the browser reports the collapse and the new
  // selection as one change.
  const onMouseDown = (e: Event) => { if (((e as MouseEvent)?.detail ?? 0) >= 2) gone = true; };
  doc.addEventListener("selectionchange", changed);
  doc.addEventListener("mousedown", onMouseDown);
  doc.addEventListener("keydown", onKeyDown);
  doc.addEventListener("mouseup", onMouseUp);
  doc.addEventListener("contextmenu", dismiss, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("focusin", onFocusIn);
  doc.addEventListener("keyup", now);
  // Scrolling and resizing move the box, so the rect is read again only when a selection exists.
  doc.addEventListener("scroll", laterIfActive, { capture: true, passive: true });
  win?.addEventListener("resize", laterIfActive);
  return () => {
    clearTimeout(timer);
    doc.removeEventListener("selectionchange", changed);
    doc.removeEventListener("mousedown", onMouseDown);
    doc.removeEventListener("keydown", onKeyDown);
    doc.removeEventListener("mouseup", onMouseUp);
    doc.removeEventListener("contextmenu", dismiss, true);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("focusin", onFocusIn);
    doc.removeEventListener("keyup", now);
    doc.removeEventListener("scroll", laterIfActive, true);
    win?.removeEventListener("resize", laterIfActive);
  };
}
