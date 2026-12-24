// Phone as a remote hand (Labs, core `labs.remotehand`; docs/design/mini-vision/mobile.html#remote-hand), the part the shell and
// the SDK share: what a remote click would reach, whether the remote hand may press it, and the press itself.
//
// The paired phone's pad moves the person's own second cursor inside Mini. A tap is a remote click. Before any remote click is
// dispatched, the shell looks at what is under the point (in its own document, or, inside an app frame, by asking the frame with
// `hand.at` and reading the `hand.target` answer) and decides with `handVerdict`. Only then does it press (`pressAt` in its own
// document, or `hand.press` with the target's signature, which the frame checks again before it presses, answering `hand.done`).
//
// The remote hand is a pointer, never a key. It can refuse an agent request (Don't allow), but it never presses a control that
// approves, sends, pays, deletes, allows, grants, signs or submits: an approval card's verbs other than Don't allow, anything
// marked `data-mini-hand="refuse"`, a danger control, a form's submit or reset, a file picker, a control that changes a choice or a
// setting (so it can never change what the agent may do), a link that leaves Mini, a page inside a pane, and any control whose
// name says one of those verbs. Nothing here can widen that: there is no marker that lets
// the hand press more. While a press is dispatched, the document carries `data-mini-hand-press`, so a control can tell where a
// click came from (the kit's approval card ignores every verb but Don't allow then).

/** The attribute a control or region carries when the remote hand must never press it. Its only value is "refuse". */
export const HAND_MARK = "data-mini-hand";
/** Set on the document element for the length of one remote press. */
export const HAND_PRESS_ATTR = "data-mini-hand-press";
/** Words of a name kept in a target and a refusal (a long label is cut). */
export const HAND_NAME_MAX = 80;
/** Coordinates the bridge accepts, in CSS pixels of the frame's viewport. */
const COORD = 100_000;

/** What a remote click at a point would reach, as the shell decides on it. Only plain facts: nothing of the page's text but the control's name. */
export interface HandTarget {
  /** Tag of the control the press reaches, lower case; of the element under the point when nothing there can be pressed. */
  tag: string;
  role: string;
  /** An input's or a button's type, lower case, or "". */
  type: string;
  /** The control's name: aria-label, the text of aria-labelledby, its title, its text or value. Cut to HAND_NAME_MAX. */
  name: string;
  /** Something that takes a press: a button, link, field, a role that acts, a label. */
  interactive: boolean;
  /** A field the press would put a caret in. */
  editable: boolean;
  /** Inside an approval card (the kit's `.mini-approval`, or anything marked `data-mini-approval`). */
  approval: boolean;
  /** The nearest `data-decision` ("deny", "once", "task", "always", …) or "". */
  decision: string;
  /** It or a parent carries `data-mini-hand="refuse"`. */
  marked: boolean;
  /** A danger control: class `danger`, `data-danger`, or `data-tone="danger"`. */
  danger: boolean;
  /** A form's submit or reset (a button inside a form defaults to submit). */
  submit: boolean;
  /** A file picker (it would open the system's file dialog). */
  file: boolean;
  /** A control that changes a choice or a setting: a checkbox, switch, radio, select, slider, or a toggle button (aria-pressed or
   * aria-checked). Refused, so the hand can never change what the agent may do. */
  choice: boolean;
  /** A link that leaves Mini: another origin, another scheme, a new window or a download. */
  away: boolean;
  /** A page or plug-in inside the pane (iframe, frame, webview, embed, object). */
  nested: boolean;
  disabled: boolean;
  /** Inside a question that holds the window until it is answered (`role="alertdialog"`, or `aria-modal="true"`): only its no
   * is pressed. Left out by a frame built before this field: read as false. */
  modal?: boolean;
}

export type HandRefusal = "approval" | "decision" | "marked" | "danger" | "submit" | "file" | "choice" | "away" | "nested" | "words" | "modal";
export type HandVerdict =
  | { ok: true; act: "click" | "caret" | "none" }
  | { ok: false; why: HandRefusal; say: string };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const fin = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const isSeq = (v: unknown): v is number => Number.isInteger(v) && fin(v, 0, Number.MAX_SAFE_INTEGER);

/** One line of plain words: control and format characters out, runs of space to one, cut to `max`. */
export function handWords(raw: unknown, max = HAND_NAME_MAX): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff ? " " : ch;
  }
  const one = out.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max).trimEnd() : one;
}

// ---------------------------------------------------------------- the verdict (pure)

/**
 * Verbs the remote hand never presses, matched as whole words of a control's name: approving and allowing, sending and sharing,
 * paying and buying, deleting and clearing, signing and submitting, installing and trusting. Deliberately wide: a refused press
 * costs a reach for the Mac, a wrong one cannot be taken back.
 */
const RISKY_VERBS = [
  "allow", "approve", "grant", "always", "accept", "agree", "confirm", "authorise", "authorize", "consent", "trust", "send", "resend",
  "share", "publish", "post", "reply", "forward", "pay", "payment", "buy", "purchase", "checkout", "order", "subscribe", "transfer",
  "donate", "delete", "remove", "erase", "trash", "discard", "destroy", "wipe", "empty", "clear", "forget", "revoke", "pair", "unpair",
  "disconnect", "uninstall", "install", "reset", "sign", "submit", "unlock", "remember", "access", "permission", "connect", "enable",
  "invite", "join",
  // A plain yes to a question the hand cannot read, and what an agent's leash, trust line or run is answered with.
  "yes", "ok", "okay", "continue", "proceed", "keep", "renew", "extend", "raise", "restore", "overwrite", "replace", "run", "execute",
  "update", "upgrade", "apply", "save",
] as const;
/** A verb and its plain endings (share, shares, shared, sharing; reply, replies, replied, replying). */
function forms(v: string): string[] {
  const out = [v, `${v}s`, `${v}es`, `${v}ed`, `${v}ing`];
  if (v.endsWith("e")) out.push(`${v}d`, `${v.slice(0, -1)}ing`);
  if (v.endsWith("y")) out.push(`${v.slice(0, -1)}ies`, `${v.slice(0, -1)}ied`);
  if (/[^aeiou][aeiou][^aeiouwxy]$/.test(v)) out.push(`${v}${v.slice(-1)}ed`, `${v}${v.slice(-1)}ing`);
  return out;
}
const RISKY = new RegExp(`\\b(?:${RISKY_VERBS.flatMap(forms).join("|")})\\b|ask again|without asking|full auto|turn on|switch on`, "i");
/** A whole name that only says no: pressing it refuses, which the remote hand may do. */
const ONLY_NO = /^(?:(?:don['’]t|do not|never) (?:allow|connect)(?: this| it)?|deny|refuse|reject|decline|not now|no|no thanks|cancel|dismiss|close)$/i;

/** A name cut for a sentence ("Allow once needs your hand on the Mac."). */
const shortName = (name: string) => (name.length > 32 ? `${name.slice(0, 31).trimEnd()}…` : name);
const needs = (t: HandTarget, fallback: string) => `${t.name ? `“${shortName(t.name)}”` : fallback} needs your hand on your computer.`;

/** Whether a name says no and nothing else (Don't allow, Deny, Cancel). */
export const saysOnlyNo = (name: string): boolean => ONLY_NO.test(handWords(name).replace(/[.!]+$/, ""));

/** Whether the remote hand may press this target, and what the press does. Pure: the shell and the SDK both call it. */
export function handVerdict(t: HandTarget): HandVerdict {
  if (t.nested) return { ok: false, why: "nested", say: "Pages inside a pane need your hand on your computer." };
  // A control that only says no (Don't allow, Deny, Cancel), or an approval card's own Don't allow, may be pressed anywhere.
  const denies = t.interactive && (t.decision === "deny" || saysOnlyNo(t.name));
  // Inside an approval card nothing but its no is pressed, not even its text (a card's own handlers are its business).
  if (t.approval && !denies) return { ok: false, why: "approval", say: needs(t, t.interactive ? "Approving" : "The approval card") };
  if (t.decision && t.decision !== "deny") return { ok: false, why: "decision", say: needs(t, "Approving") };
  if (t.marked) return { ok: false, why: "marked", say: needs(t, "That control") };
  // A question that holds the window (a confirm, an install review, a pairing prompt): the hand may say no to it, nothing else.
  if (t.modal && !denies) return { ok: false, why: "modal", say: needs(t, "Answering that") };
  // Not a control the hand recognises (text, a picture, or a div with its own click handler): still refused when its own short
  // name says one of the verbs, or it is styled as danger, since a handler on it could do what it says.
  if (!t.interactive) {
    if (t.danger) return { ok: false, why: "danger", say: needs(t, "That control") };
    if (!saysOnlyNo(t.name) && RISKY.test(t.name)) return { ok: false, why: "words", say: needs(t, "That control") };
    return { ok: true, act: "click" };
  }
  if (t.disabled) return { ok: true, act: "none" };
  if (t.decision === "deny") return { ok: true, act: "click" };
  if (t.danger) return { ok: false, why: "danger", say: needs(t, "That control") };
  if (t.file) return { ok: false, why: "file", say: "Choosing a file needs your hand on your computer." };
  if (t.choice) return { ok: false, why: "choice", say: `Changing ${t.name ? `“${shortName(t.name)}”` : "a setting"} needs your hand on your computer.` };
  if (t.submit) return { ok: false, why: "submit", say: needs(t, "Submitting a form") };
  if (t.away) return { ok: false, why: "away", say: "That link opens outside Mini, so it needs your hand on your computer." };
  if (!denies && RISKY.test(t.name)) return { ok: false, why: "words", say: needs(t, "That control") };
  return { ok: true, act: t.editable ? "caret" : "click" };
}

/** A target's signature: the press goes ahead only if what is at the point still has it (nothing swapped in under the cursor). */
export const handSignature = (t: HandTarget): string =>
  [t.tag, t.role, t.type, t.decision, t.approval ? 1 : 0, t.editable ? 1 : 0, t.danger ? 1 : 0, t.submit ? 1 : 0, t.choice ? 1 : 0, t.modal ? 1 : 0, t.name].join("|");

// ---------------------------------------------------------------- reading the DOM

const PRESSABLE = [
  "button", "a[href]", "input", "select", "textarea", "summary", "label", "[contenteditable='']", "[contenteditable='true']", "[contenteditable='plaintext-only']",
  "[role='button']", "[role='link']", "[role='menuitem']", "[role='menuitemcheckbox']", "[role='menuitemradio']", "[role='checkbox']",
  "[role='radio']", "[role='switch']", "[role='tab']", "[role='option']", "[role='textbox']",
].join(",");
const CHOICE_ROLES = new Set(["checkbox", "switch", "radio", "option", "menuitemcheckbox", "menuitemradio", "slider", "combobox", "spinbutton", "listbox", "radiogroup"]);
const CHOICE_INPUTS = new Set(["checkbox", "radio", "range", "color"]);
const NESTED = new Set(["iframe", "frame", "webview", "embed", "object", "portal"]);
const TEXT_INPUT = new Set(["", "text", "search", "email", "url", "tel", "password", "number", "date", "time", "datetime-local", "month", "week"]);
const APPROVAL = ".mini-approval, [data-mini-approval]";
const MODAL = '[role="alertdialog"], [aria-modal="true"]';
/** How much of a control's name is read for a refused verb (the name kept and shown is HAND_NAME_MAX). */
const FULL_NAME_MAX = 2000;

const attr = (el: Element, name: string) => el.getAttribute(name) ?? "";

/** The control a press on `hit` reaches: itself or its nearest pressable parent; a label stands for its control. */
export function controlOf(hit: Element): Element | null {
  const c = hit.closest(PRESSABLE);
  if (c && c.tagName.toLowerCase() === "label") {
    const ctl = (c as HTMLLabelElement).control;
    if (ctl) return ctl;
  }
  return c;
}

const nameOf = (el: Element, doc: Document | null): string => handWords(fullNameOf(el, doc));

/** The whole name, uncut: what is judged for a verb the cut name no longer shows. */
function fullNameOf(el: Element, doc: Document | null): string {
  const label = attr(el, "aria-label");
  if (label.trim()) return handWords(label, FULL_NAME_MAX);
  const by = attr(el, "aria-labelledby").split(/\s+/).filter(Boolean).map((id) => doc?.getElementById(id)?.textContent ?? "").join(" ");
  if (by.trim()) return handWords(by, FULL_NAME_MAX);
  const tag = el.tagName.toLowerCase();
  if (tag === "input") {
    const i = el as HTMLInputElement;
    const labels = i.labels ? Array.from(i.labels).map((l) => l.textContent ?? "").join(" ") : "";
    const type = (i.type || "").toLowerCase();
    const own = type === "submit" || type === "button" || type === "reset" ? i.value : "";
    return handWords(own || labels || attr(el, "title") || attr(el, "placeholder"), FULL_NAME_MAX);
  }
  return handWords(el.textContent || attr(el, "title"), FULL_NAME_MAX);
}

/** A control whose name runs past what is kept, with one of the refused verbs only in the part cut off. */
function hidesVerb(el: Element, doc: Document | null): boolean {
  const full = fullNameOf(el, doc);
  return full.length > HAND_NAME_MAX && RISKY.test(full) && !RISKY.test(handWords(full));
}

function leaves(a: Element, doc: Document | null): boolean {
  const href = attr(a, "href").trim();
  if (a.hasAttribute("download")) return true;
  const target = attr(a, "target").trim().toLowerCase();
  if (target && target !== "_self") return true;
  if (!href || href.startsWith("#")) return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  if (!scheme) return href.startsWith("//");
  if (scheme !== "http" && scheme !== "https") return true;
  try { return new URL(href).origin !== (doc?.location?.origin ?? ""); } catch { return true; }
}

function isDanger(el: Element): boolean {
  if (el.classList.contains("danger")) return true;
  if (el.hasAttribute("data-danger") && attr(el, "data-danger") !== "false") return true;
  return attr(el, "data-tone") === "danger" || attr(el, "data-variant") === "danger";
}

/**
 * The name of something that is not a control the hand recognises: its own label or title, else its text when that is short
 * (a long text is prose, not a button), else, for a picture or an empty element, the nearest labelled parent's label.
 */
function looseName(hit: Element, doc: Document | null): string {
  const own = attr(hit, "aria-label").trim() || attr(hit, "title").trim();
  if (own) return handWords(own);
  const text = (hit.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text) return text.length <= HAND_NAME_MAX ? handWords(text) : "";
  const labelled = hit.parentElement?.closest("[aria-label], [title]");
  return labelled ? nameOf(labelled, doc) : "";
}

/** Describe what a press on `hit` would reach. */
export function describeTarget(hit: Element): HandTarget {
  const doc = hit.ownerDocument;
  const nested = NESTED.has(hit.tagName.toLowerCase());
  const ctl = nested ? null : controlOf(hit);
  const el = ctl ?? hit;
  const tag = el.tagName.toLowerCase();
  const type = tag === "input" || tag === "button" ? (attr(el, "type") || (tag === "button" ? "submit" : "")).toLowerCase() : "";
  const inForm = !!el.closest("form") || el.hasAttribute("form");
  const ce = el.hasAttribute("contenteditable") ? attr(el, "contenteditable").toLowerCase() : null;
  const editable = !!ctl && ((tag === "input" && TEXT_INPUT.has(type)) || tag === "textarea" || ce === "" || ce === "true" || ce === "plaintext-only"
    || attr(el, "role") === "textbox");
  const decisionEl = hit.closest("[data-decision]");
  return {
    tag,
    role: attr(el, "role").toLowerCase(),
    type,
    name: ctl ? nameOf(el, doc) : looseName(hit, doc),
    interactive: !!ctl,
    editable,
    approval: !!hit.closest(APPROVAL) || !!el.closest(APPROVAL),
    decision: decisionEl ? handWords(attr(decisionEl, "data-decision"), 24) : "",
    marked: !!hit.closest(`[${HAND_MARK}="refuse"]`) || !!el.closest(`[${HAND_MARK}="refuse"]`) || (!!ctl && hidesVerb(el, doc)),
    danger: isDanger(el),
    submit: !!ctl && (((tag === "button" || tag === "input") && (type === "submit" || type === "reset" || type === "image") && (tag === "input" || inForm))),
    file: tag === "input" && type === "file",
    choice: !!ctl && (tag === "select" || (tag === "input" && CHOICE_INPUTS.has(type)) || CHOICE_ROLES.has(attr(el, "role").toLowerCase())
      || el.hasAttribute("aria-pressed") || el.hasAttribute("aria-checked")),
    away: tag === "a" && leaves(el, doc),
    nested,
    disabled: !!ctl && ((el as HTMLButtonElement).disabled === true || attr(el, "aria-disabled") === "true"),
    modal: !!hit.closest(MODAL),
  };
}

/** What a press at (x, y) of `doc`'s viewport would reach, or null when nothing is there. */
export function describeAt(doc: Document, x: number, y: number): HandTarget | null {
  const hit = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(x, y) : null;
  return hit ? describeTarget(hit) : null;
}

// ---------------------------------------------------------------- the press

export type HandDoneWhy = "none" | "changed" | "refused";
export interface HandPressResult { done: boolean; act?: "click" | "caret" | "none"; why?: HandDoneWhy; say?: string }

function placeCaret(doc: Document, el: Element, x: number, y: number): void {
  const h = el as HTMLElement;
  if (doc.activeElement !== h && !h.contains(doc.activeElement)) h.focus?.({ preventScroll: true });
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea") {
    const f = el as HTMLInputElement;
    try { const n = f.value.length; f.setSelectionRange?.(n, n); } catch { /* a type without a caret */ }
    return;
  }
  const d = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const sel = doc.getSelection?.();
  if (!sel) return;
  const pos = d.caretPositionFromPoint?.(x, y);
  const range = pos && el.contains(pos.offsetNode) ? (() => { const r = doc.createRange(); r.setStart(pos.offsetNode, pos.offset); return r; })() : d.caretRangeFromPoint?.(x, y) ?? null;
  if (range && el.contains(range.startContainer)) { range.collapse(true); sel.removeAllRanges(); sel.addRange(range); }
}

function fire(el: Element, type: string, x: number, y: number) {
  const view = el.ownerDocument?.defaultView;
  const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, buttons: type.endsWith("down") ? 1 : 0, detail: 1, view };
  const P = (view as (Window & { PointerEvent?: typeof PointerEvent }) | null)?.PointerEvent;
  const M = view?.MouseEvent ?? MouseEvent;
  el.dispatchEvent(type.startsWith("pointer") && P ? new P(type, { ...init, pointerId: 1, pointerType: "mouse", isPrimary: true }) : new M(type.replace("pointer", "mouse"), init));
}

/**
 * Press at (x, y) of `doc`'s viewport for the remote hand: only when what is there still has the signature `expect` (when
 * given) and `handVerdict` lets it. A click is pointerdown, mousedown, pointerup, mouseup and click at the point; a field
 * also takes focus and a caret. The document carries `data-mini-hand-press` while the events go out.
 */
export function pressAt(doc: Document, x: number, y: number, expect?: string): HandPressResult {
  const hit = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(x, y) : null;
  if (!hit) return { done: false, why: "none" };
  const t = describeTarget(hit);
  if (expect !== undefined && handSignature(t) !== expect) return { done: false, why: "changed" };
  const v = handVerdict(t);
  if (!v.ok) return { done: false, why: "refused", say: v.say };
  if (v.act === "none") return { done: true, act: "none" };
  const el = (t.interactive ? controlOf(hit) : null) ?? hit;
  const root = doc.documentElement;
  root?.setAttribute(HAND_PRESS_ATTR, "");
  // Clicks reach only Mini's own panes: while the press is dispatched, nothing it sets off may open another window or app.
  const view = doc.defaultView as (Window & { open: Window["open"] }) | null;
  const open = view?.open;
  if (view) view.open = () => null;
  try {
    fire(hit, "pointerdown", x, y);
    fire(hit, "mousedown", x, y);
    if (t.interactive && !t.editable) (el as HTMLElement).focus?.({ preventScroll: true });
    fire(hit, "pointerup", x, y);
    fire(hit, "mouseup", x, y);
    fire(hit, "click", x, y);
    if (v.act === "caret") placeCaret(doc, el, x, y);
  } finally {
    root?.removeAttribute(HAND_PRESS_ATTR);
    if (view && open) view.open = open;
  }
  return { done: true, act: v.act };
}

/** Whether a remote-hand press is being dispatched in `doc` now (a control may refuse to act on it). */
export const handPressing = (doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean =>
  !!doc?.documentElement?.hasAttribute(HAND_PRESS_ATTR);

// ---------------------------------------------------------------- the bridge (shell ⇄ app frame)

/** Shell → app `hand.at {x, y, seq}` and `hand.press {x, y, seq, expect}`: a point in the frame's viewport. */
export function parseHandAt(d: unknown): { x: number; y: number; seq: number } | null {
  if (!isObj(d) || !fin(d.x, -COORD, COORD) || !fin(d.y, -COORD, COORD) || !isSeq(d.seq)) return null;
  return { x: d.x, y: d.y, seq: d.seq };
}
export function parseHandPress(d: unknown): { x: number; y: number; seq: number; expect: string } | null {
  const at = parseHandAt(d);
  if (!at || !isObj(d) || typeof d.expect !== "string" || d.expect.length > 400) return null;
  return { ...at, expect: d.expect };
}

/** A target read back from a frame: every field checked; anything malformed and the message is dropped. */
export function parseHandTarget(v: unknown): HandTarget | null {
  if (!isObj(v)) return null;
  const str = (k: string, max: number) => (typeof v[k] === "string" && (v[k] as string).length <= max ? handWords(v[k], max) : null);
  const tag = str("tag", 32), role = str("role", 32), type = str("type", 32), name = str("name", HAND_NAME_MAX), decision = str("decision", 24);
  if (tag === null || role === null || type === null || name === null || decision === null || !/^[a-z][a-z0-9-]*$/.test(tag)) return null;
  const flags = ["interactive", "editable", "approval", "marked", "danger", "submit", "file", "choice", "away", "nested", "disabled"] as const;
  if (flags.some((k) => typeof v[k] !== "boolean")) return null;
  if (v.modal !== undefined && typeof v.modal !== "boolean") return null;
  const b = (k: (typeof flags)[number]) => v[k] as boolean;
  return {
    tag, role, type, name, decision,
    interactive: b("interactive"), editable: b("editable"), approval: b("approval"), marked: b("marked"), danger: b("danger"),
    submit: b("submit"), file: b("file"), choice: b("choice"), away: b("away"), nested: b("nested"), disabled: b("disabled"),
    modal: v.modal === true,
  };
}

/** App → shell `hand.target {seq, target}`: what is at the point the shell asked about, or `target: null`. */
export interface HandTargetMessage { type: "hand.target"; seq: number; target: HandTarget | null }
export function parseHandTargetMessage(d: unknown): HandTargetMessage | null {
  if (!isObj(d) || !isSeq(d.seq)) return null;
  if (d.target === null) return { type: "hand.target", seq: d.seq, target: null };
  const target = parseHandTarget(d.target);
  return target ? { type: "hand.target", seq: d.seq, target } : null;
}

/** App → shell `hand.done {seq, done, act?, why?, say?}`: what the press did. */
export interface HandDoneMessage { type: "hand.done"; seq: number; done: boolean; act?: "click" | "caret" | "none"; why?: HandDoneWhy; say?: string }
const ACTS = ["click", "caret", "none"] as const;
const WHYS = ["none", "changed", "refused"] as const;
export function parseHandDoneMessage(d: unknown): HandDoneMessage | null {
  if (!isObj(d) || !isSeq(d.seq) || typeof d.done !== "boolean") return null;
  const act = ACTS.find((a) => a === d.act);
  const why = WHYS.find((w) => w === d.why);
  const say = handWords(d.say, 160);
  return { type: "hand.done", seq: d.seq, done: d.done, ...(act ? { act } : {}), ...(why ? { why } : {}), ...(say ? { say } : {}) };
}
