// Putting a snippet or symbol at the cursor (flow SRC-11; CONTRACT § 5, "Inserting text at the cursor"). The person opens the
// command palette while typing in a pane, picks a snippet or a symbol, and it lands where they were typing instead of on the
// clipboard. The shell cannot reach into a sandboxed frame, so it asks the pane's app: shell → app `command text.insert {text}`.
// The app puts the text at the caret of the field that has focus in its document (an input, a textarea or an editable
// region; never a password field, a read-only or a disabled one) and answers `{inserted}`. With no such field it inserts
// nothing and answers `{inserted: false}`, and the shell copies instead, as it always did.
//
// `keep` is for a text tool, whose text is the selected text changed: a selection is reported without the spaces and line breaks
// at its ends, so the field, which has them, puts them back around the new text ("ends"), or only the line breaks ("breaks").
// `was` comes with it too: the selected text the new one was made from. Where something else is selected by now (the person went on,
// or the text changed under them) the field is left alone and the answer is `{inserted: false}`. Without `was` nothing is compared.
//
// Only the person's own pick in the palette sends it: no manifest can declare it (action ids end in a version), so the host
// never routes it, and the SDK refuses one that carries an invocation, a task or an actor (a run's call). Shared by the SDK,
// which inserts, and the shell, which asks.

/** Shell → app: insert this text at the caret of the focused field. */
export const TEXT_INSERT = "text.insert";

/** The most text one request may carry. */
export const TEXT_INSERT_MAX = 20_000;

/** What stays of the text being replaced: the spaces and line breaks at its ends, or only the line breaks there. */
export type TextInsertKeep = "ends" | "breaks";
export interface TextInsertRequest { text: string; keep?: TextInsertKeep; /** The selected text it takes the place of: only that is written over. */ was?: string }
export interface TextInsertAnswer { inserted: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The args checked: a string of 1 to TEXT_INSERT_MAX characters. Null otherwise. */
export function parseTextInsertRequest(v: unknown): TextInsertRequest | null {
  if (!isObj(v) || typeof v.text !== "string") return null;
  if (!v.text || v.text.length > TEXT_INSERT_MAX) return null;
  return { text: v.text, ...(v.keep === "ends" || v.keep === "breaks" ? { keep: v.keep } : {}), ...(typeof v.was === "string" && v.was.trim() ? { was: v.was } : {}) };
}

/** The app's answer read strictly: only `inserted: true` counts. */
export function parseTextInsertAnswer(v: unknown): TextInsertAnswer {
  return { inserted: isObj(v) && v.inserted === true };
}

/** Input types that take text at a caret (`setRangeText` works on these; `email` and `number` throw in some engines). */
const TEXT_TYPES = new Set(["", "text", "search", "url", "tel"]);

type Field = HTMLInputElement | HTMLTextAreaElement;

/** A text input or a textarea that takes typing: never a password field, a read-only or disabled one. */
export function isTextBox(el: Element | null | undefined): el is Field {
  if (!el) return false;
  if (el.tagName === "TEXTAREA") return !(el as HTMLTextAreaElement).readOnly && !(el as HTMLTextAreaElement).disabled;
  if (el.tagName !== "INPUT") return false;
  const i = el as HTMLInputElement;
  return TEXT_TYPES.has((i.getAttribute("type") ?? "").toLowerCase()) && !i.readOnly && !i.disabled;
}

/** An editable region (contenteditable). */
export function isEditableRegion(el: Element | null | undefined): el is HTMLElement {
  if (!el || el.tagName === "INPUT" || el.tagName === "TEXTAREA") return false;
  const h = el as HTMLElement;
  if (h.isContentEditable === true) return true;
  const v = h.getAttribute?.("contenteditable");
  return v === "" || v === "true" || v === "plaintext-only";
}

/** A field that may take text at its caret: a text box or an editable region. */
export const isTypingField = (el: Element | null | undefined): boolean => isTextBox(el) || isEditableRegion(el);

/** `text` with what stays of `selected`, the text it takes the place of. */
export function keepingEnds(selected: string, text: string, keep?: TextInsertKeep): string {
  if (!keep || !selected.trim()) return text;
  const some = (s: string) => (keep === "ends" ? s : s.replace(/[^\r\n]+/g, ""));
  return some(/^\s*/.exec(selected)?.[0] ?? "") + text + some(/\s*$/.exec(selected)?.[0] ?? "");
}

/** Whether `now` is still the text `was`. A page's own selection breaks its lines in other places than a range does, so spaces are not compared. */
const sameText = (now: string, was: string): boolean => now.replace(/\s+/g, "") === was.replace(/\s+/g, "");

/** Where the caret was in a field, kept before something else took focus. */
export type SavedCaret = { start: number; end: number } | Range | null | undefined;

function inputEvent(el: Element, text: string): Event {
  const win = el.ownerDocument?.defaultView as (Window & typeof globalThis) | null | undefined;
  const IE = win?.InputEvent ?? (typeof InputEvent === "function" ? InputEvent : undefined);
  const E = win?.Event ?? Event;
  return IE ? new IE("input", { bubbles: true, inputType: "insertText", data: text }) : new E("input", { bubbles: true });
}

/** The browser's own insert, which keeps the field's undo history. False where the engine does not do it. */
function nativeInsert(doc: Document, text: string): boolean {
  try { return typeof doc.execCommand === "function" && doc.execCommand("insertText", false, text) === true; } catch { return false; }
}

/**
 * Put `text` at the caret of `el` (replacing what is selected there), with the caret after it, and tell the page with an
 * `input` event, as typing would. `saved` is where the caret was when focus left the field (else its current place, else its
 * end), and `keep` what stays of the text it replaces. With `was`, only that text is replaced: anything else selected there now
 * stays as it is. Focuses the field first. True when the text is in.
 */
export function insertAtCaret(el: Element, given: string, saved?: SavedCaret, keep?: TextInsertKeep, was?: string): boolean {
  let text = given;
  if (!text || !el.isConnected) return false;
  const doc = el.ownerDocument;
  try {
    if (isTextBox(el)) {
      const len = el.value.length;
      const at = saved && !("collapse" in saved) ? saved : null;
      const start = Math.min(at?.start ?? el.selectionStart ?? len, len);
      const end = Math.max(start, Math.min(at?.end ?? el.selectionEnd ?? start, len));
      if (was && el.value.slice(start, end).trim() !== was.trim()) return false;
      el.focus({ preventScroll: true });
      el.setSelectionRange(start, end);
      const before = el.value;
      text = keepingEnds(before.slice(start, end), text, keep);
      if (doc.activeElement === el && nativeInsert(doc, text) && el.value !== before) return true;
      el.value = before; // an engine that half did it: start again from what was there
      el.setRangeText(text, start, end, "end");
      el.setSelectionRange(start + text.length, start + text.length); // some engines leave the caret at the very end
      el.dispatchEvent(inputEvent(el, text));
      return true;
    }
    if (isEditableRegion(el)) {
      const sel = doc.getSelection?.() ?? doc.defaultView?.getSelection?.() ?? null;
      el.focus({ preventScroll: true });
      let range: Range | null = saved && "collapse" in saved && el.contains(saved.commonAncestorContainer) ? saved.cloneRange() : null;
      if (!range && sel && sel.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer)) range = sel.getRangeAt(0).cloneRange();
      if (!range) { range = doc.createRange(); range.selectNodeContents(el); range.collapse(false); }
      if (sel) { sel.removeAllRanges(); sel.addRange(range); }
      if (was && !sameText(range.toString(), was) && !(sel && sameText(sel.toString(), was))) return false;
      const before = el.innerHTML;
      text = keepingEnds(range.toString(), text, keep);
      if (nativeInsert(doc, text) && el.innerHTML !== before) return true;
      range.deleteContents();
      const node = doc.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      if (sel) { sel.removeAllRanges(); sel.addRange(range); }
      el.dispatchEvent(inputEvent(el, text));
      return true;
    }
  } catch { /* a field that would not take it */ }
  return false;
}

/** The element that has focus in `doc`, through open shadow roots. */
export function focusedIn(doc: Document): Element | null {
  let a: Element | null = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a && a !== doc.body && a !== doc.documentElement ? a : null;
}
