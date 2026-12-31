// Can everyone use this app: with a keyboard and no mouse, with a screen reader, and with eyes that need clear colours?
// docs/design/builder-ease.md. The smoke run (smoke.ts) runs this in a frame of its own. It opens every screen, moves to each kind
// of control as the Tab key would and presses it as Enter would, in light and in dark, and writes down what a person who works that
// way would trip over: a row that only a mouse can open, a button that is only a cross, words too close in colour to their ground.
//
// The page's own help for this (easeHelp.ts) is part of the app and runs here as it runs for the person, so what is reported is what
// is left after it. Findings are warnings: the app works, and the engine (engine.ts) puts them right before it hands the app over.
//
// The frame never takes the keyboard from the person who is typing in Builder meanwhile. Which control has the focus is kept by the
// script itself, and the page is told what a browser would tell it. The rules for a focused control are read by giving it an
// attribute that the page's `:focus` rules are rewritten to.
//
// Like the smoke run it is a quality signal and not a security gate: the report comes from the app's own realm.
import { CLEAR_KINDS, clearMessage, isClear, MAX_KNOWN, MAX_KNOWN_CHARS } from "./clear";
import type { SmokeProblem } from "./engine";

export const EASE_PASS = "Keyboard, screen reader and contrast";
/** The kinds of finding, the ones that shut somebody out first. Those of the empty, waiting and failed screens (clear.ts) go the same way. */
export const EASE_KINDS = ["reach", "keys", "dialog", "name", "field", "contrast", "ring", "lost", "said", "state", "picture", "order", "heading", ...CLEAR_KINDS] as const;
export type EaseKind = (typeof EASE_KINDS)[number];
export type EaseTheme = "light" | "dark";
export interface EaseFinding {
  kind: EaseKind;
  /** What a person would call the part: its words, or what it is. */
  what: string;
  /** The screen or the dialog it is in; empty on the first. */
  where: string;
  /** Its own opening tag, for whoever looks for it in the file. */
  tag: string;
  /** More of the fault, in a few words. */
  note?: string;
  /** Contrast: what it is, what it has to be, and in which themes. */
  ratio?: number;
  need?: number;
  themes?: EaseTheme[];
  /** A selector for the part and those drawn like it, and how many of them there are. */
  sel?: string;
  reach?: number;
  /**
   * Colours that would read well there, in every theme it was too faint in: a colour variable, or how much of its own colour to
   * keep in a mix with the text colour ("--danger 80"), so what is red stays red, or a
   * fixed colour for a fixed ground. "solid": its own colour, not see-through.
   */
  ok?: string[];
  /** How many of the parts `sel` finds were too faint, and whether it is the words of an empty field or of a drawing. */
  hits?: number;
  part?: "placeholder" | "fill";
  /** Words beside a field with no name, and the sign on a button with none. */
  near?: string;
  glyph?: string;
  inForm?: boolean;
}
export interface EaseReport {
  findings: EaseFinding[];
  /** How much was looked at. */
  screens: number;
  controls: number;
  pressed: number;
  texts: number;
  /** The words on the app's screens, from the look at it with its sample records (clear.ts). */
  said?: string[];
}
export type EaseMode = { kind: "ease" };

export interface EaseConfig {
  channel: string;
  settleMs: number;
  /** Wait after a press, so a redraw and the page's help are done. */
  stepMs: number;
  /** Most screens opened, controls pressed on each, and findings reported. */
  screens: number;
  presses: number;
  most: number;
  /** Stop pressing after this long, so the report is always sent before the frame's deadline. */
  budgetMs: number;
}
export const EASE_LIMITS = { screens: 8, presses: 14, most: 80, budgetMs: 8000 } as const;
/** Colours that follow light and dark, in the order they are tried for words that are too faint. */
const TEXT_VARS = ["--muted", "--text", "--on-accent"] as const;
/** Colours that say something: words in one of them keep some of it. */
const TONE_VARS = ["--danger", "--accent"] as const;
/** On a ground that is the same in light and in dark, words have one colour too. */
const PLAIN_INKS = ["#1b1b1f", "#ffffff"] as const; // style-ok: words on a ground the app painted in one fixed colour
const OK = /^(?:solid|--[a-z][a-z-]{0,30}|#[0-9a-f]{6}|(?:--[a-z][a-z-]{0,30}|#[0-9a-f]{6}) (?:85|70|55|40))$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A selector the frame may hand out: classes or an id, with a tag, and one part in it. It goes into a style rule. */
const SEL = /^(?:[a-z][a-z0-9-]*)?(?:[.#][A-Za-z_][\w-]*)+(?: [a-z][a-z0-9-]*)?$/;

/** Checks and trims a report. It comes from the app's realm, so nothing in it is trusted. */
export function readEase(data: unknown): EaseReport | undefined {
  if (!isRecord(data) || !Array.isArray(data.findings)) return undefined;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const num = (v: unknown, max = 1e5) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v * 10) / 10)) : 0);
  const findings = data.findings.slice(0, EASE_LIMITS.most).filter(isRecord).flatMap((f): EaseFinding[] => {
    const kind = EASE_KINDS.find((k) => k === f.kind);
    if (!kind) return [];
    const sel = text(f.sel, 200), themes = (Array.isArray(f.themes) ? f.themes : []).filter((t): t is EaseTheme => t === "light" || t === "dark").slice(0, 2);
    const ok = (Array.isArray(f.ok) ? f.ok : []).filter((v): v is string => typeof v === "string" && OK.test(v)).slice(0, 8);
    return [{
      kind, what: text(f.what, 60) || "part", where: text(f.where, 60), tag: text(f.tag, 240),
      ...(text(f.note, 120) ? { note: text(f.note, 120) } : {}),
      ...(kind === "contrast" ? { ratio: num(f.ratio, 21), need: f.need === 3 ? 3 : 4.5, themes, hits: num(f.hits) } : {}),
      ...(f.part === "placeholder" || f.part === "fill" ? { part: f.part } : {}),
      ...(SEL.test(sel) ? { sel, reach: num(f.reach) } : {}),
      ...(ok.length ? { ok } : {}),
      ...(text(f.near, 40) ? { near: text(f.near, 40) } : {}), ...(text(f.glyph, 4) ? { glyph: text(f.glyph, 4) } : {}), ...(f.inForm === true ? { inForm: true } : {}),
    }];
  });
  return { findings, screens: num(data.screens), controls: num(data.controls), pressed: num(data.pressed), texts: num(data.texts), ...(Array.isArray(data.said) ? { said: data.said.slice(0, MAX_KNOWN).map((t) => text(t, MAX_KNOWN_CHARS)).filter(Boolean) } : {}) };
}

export const easeCode = (kind: EaseKind): string => `${isClear(kind) ? "clear" : "ease"}.${kind}`;
const RANK = new Map<EaseKind, number>(EASE_KINDS.map((k, i) => [k, i]));
/** The findings, the worst first. */
export const byWeight = (all: readonly EaseFinding[]): EaseFinding[] => [...all].sort((a, b) => (RANK.get(a.kind) ?? 0) - (RANK.get(b.kind) ?? 0) || (a.ratio ?? 0) - (b.ratio ?? 0));

const q = (s: string) => `"${s}"`;
/** One finding for whoever repairs the app: what is wrong, where, and what puts it right. */
export function easeMessage(f: EaseFinding): string {
  const at = `${f.where ? ` (${f.where})` : ""}`;
  const note = f.note ? ` ${f.note}` : "";
  if (isClear(f.kind)) return clearMessage(f);
  switch (f.kind) {
    case "reach": return `${q(f.what)}${at} can be pressed with a mouse only. Make it a <button>, or put a <button> with the same action in it.`;
    case "keys": return `${q(f.what)}${at} can be reached with Tab, but Enter and Space do nothing on it. Make it a real <button>.`;
    case "dialog": return `The dialog ${q(f.what)}${at} does not work from the keyboard:${note || " it does not open or close."} Use <dialog class="dialog"> with showModal() and close().`;
    case "name": return `A ${f.note || "button"}${at} has no name a screen reader can say${f.glyph ? `: it shows only ${q(f.glyph)}` : ""}. Give it an aria-label with what it does.`;
    case "field": return `A field${f.near ? ` beside ${q(f.near)}` : ""}${at} has no label. Put it in a <label>, or give it an aria-label.`;
    case "contrast": return `${q(f.what)}${at} is hard to read${f.themes?.length === 1 ? ` in ${f.themes[0]} mode` : ""}: ${f.ratio} to 1, and it needs ${f.need}. Use var(--text) or var(--muted) on the page and on cards, and var(--on-accent) on accent fills.`;
    case "ring": return `${q(f.what)}${at} looks the same when the keyboard is on it. Take away the outline:none, or give :focus-visible a 2px outline in var(--accent).`;
    case "lost": return `After ${q(f.what)}${at} is pressed with the keyboard, the page draws again and the person's place is lost. Put the focus back on the same button, or on what came in its place.`;
    case "said": return `The message ${q(f.what)}${at} appears without a word to a screen reader. Give the element that holds it role="status" (role="alert" for an error), and keep it in the page.`;
    case "state": return `${q(f.what)}${at} does not say its state:${note}`;
    case "picture": return `A ${f.note || "drawing"}${at} has no words for people who cannot see it. Give it role="img" and an aria-label with what it shows, or aria-hidden="true" when it is only for looks.`;
    case "order": return `${q(f.what)}${at} has a tabindex above 0, so Tab jumps about. Use tabindex="0", or none on a button.`;
    case "heading": return `The screen${at} has no heading. Give it an <h1> with its name.`;
  }
}

/** The findings as problems for the engine, each once, the worst first. Warnings: the app runs. */
export function easeProblems(report: Pick<EaseReport, "findings">): SmokeProblem[] {
  return byWeight(report.findings).map((f) => ({ code: easeCode(f.kind), severity: "warn", message: easeMessage(f) }));
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** One line for the list of checks. */
export function easeLine(r: EaseReport): string {
  const did = `${count(r.screens, "screen")}, ${count(r.controls, "control")} and ${count(r.texts, "piece")} of text, in light and in dark`;
  if (r.findings.length === 0) return `Looked at ${did}. Everything can be reached and pressed with the keyboard, has a name and can be read.`;
  return `Looked at ${did}. ${byWeight(r.findings).slice(0, 5).map(easeMessage).join(" ")}${r.findings.length > 5 ? ` And ${r.findings.length - 5} more.` : ""}`;
}

/** The script of the frame, called with the window and the app's store. `tabsOf` is screens.ts `screenTabs`, as source. */
export const easeScript = (cfg: EaseConfig, tabsOf: string): string => `function(w,s){(${easeInFrame.toString()})(w,s,${JSON.stringify({ ...cfg, vars: TEXT_VARS, tones: TONE_VARS, inks: PLAIN_INKS })},(${tabsOf}))}`;

/**
 * Serialised into the frame: runs in the app's realm, after the runtime and before the app's script. It uses nothing from this
 * module.
 */
function easeInFrame(
  win: Window & typeof globalThis,
  _store: unknown,
  cfg: EaseConfig & { vars: readonly string[]; tones: readonly string[]; inks: readonly string[] },
  tabsOf: (doc: Document, max: number) => HTMLElement[],
) {
  const doc = win.document;
  win.confirm = () => true;
  win.alert = () => undefined;
  win.prompt = () => null;
  win.print = () => undefined;
  const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const wait = (ms: number) => new Promise<void>((done) => { win.setTimeout(done, ms); });
  const css = (el: Element, part?: string) => win.getComputedStyle(el, part);
  const shown = (el: Element) => {
    if (!el.isConnected || el.closest("[data-mini-jobs], dialog:not([open])")) return false;
    for (let n: Element | null = el; n; n = n.parentElement) if ((n as HTMLElement).hidden || css(n).display === "none" || Number.parseFloat(css(n).opacity) === 0) return false;
    return css(el).visibility !== "hidden";
  };

  // ---- which parts have a press of their own, as the app says it ----
  const pressed = new Set<Element>();
  const heard = new WeakMap<EventTarget, Set<string>>();
  const listen = win.EventTarget.prototype.addEventListener;
  win.EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, how?: boolean | AddEventListenerOptions) {
    const on = this ?? win;
    if (fn) {
      const had = heard.get(on) ?? new Set<string>();
      had.add(type);
      heard.set(on, had);
      if (type === "click" && (on as Node).nodeType === 1) pressed.add(on as Element);
    }
    return listen.call(on, type, fn, how);
  };

  // ---- the focus, kept here ----
  const NATIVE = "button, a[href], input, select, textarea, summary";
  const CAN = `${NATIVE}, [tabindex], [contenteditable=""], [contenteditable="true"], audio[controls], video[controls], iframe`;
  const AT = "data-mini-at";
  let at: Element | null = null;
  const open = () => Array.from(doc.querySelectorAll<HTMLDialogElement>("dialog[open]")).filter((d) => modal.has(d)).pop() ?? null;
  const modal = new Map<Element, Element | null>();
  const enabled = (el: Element) => !(el as HTMLButtonElement).disabled && !el.closest("[inert]") && !el.closest("fieldset[disabled]");
  const focusable = (el: Element) => el.matches(CAN) && enabled(el) && shown(el) && (!open() || open()?.contains(el) === true);
  const tell = (el: Element, type: string, other: Element | null) => {
    for (const [name, bubbles] of type === "in" ? [["focus", false], ["focusin", true]] as const : [["blur", false], ["focusout", true]] as const) el.dispatchEvent(new win.FocusEvent(name, { bubbles, relatedTarget: other }));
  };
  const move = (to: Element | null) => {
    if (to === at) return;
    const was = at;
    was?.removeAttribute(AT);
    at = null;
    if (was?.isConnected) tell(was, "out", to);
    at = to;
    if (!to) return;
    to.setAttribute(AT, "");
    tell(to, "in", was);
  };
  const focus = function (this: Element) { if (focusable(this)) move(this); };
  const blur = function (this: Element) { if (at === this) move(null); };
  for (const proto of [win.HTMLElement.prototype, win.SVGElement.prototype]) {
    proto.focus = focus as typeof proto.focus;
    proto.blur = blur as typeof proto.blur;
  }
  const active = () => { if (at && (!at.isConnected || !shown(at))) { at.removeAttribute(AT); at = null; } return at; };
  Object.defineProperty(doc, "activeElement", { configurable: true, get: () => active() ?? doc.body });
  const dialog = win.HTMLDialogElement?.prototype;
  if (dialog) {
    const showModal = dialog.showModal, close = dialog.close;
    const back = (d: Element) => {
      if (!modal.has(d)) return;
      const to = modal.get(d);
      modal.delete(d);
      if (to?.isConnected && focusable(to)) move(to); else if (at && d.contains(at)) move(null);
    };
    dialog.showModal = function (this: HTMLDialogElement) {
      const from = active();
      showModal.call(this);
      modal.set(this, from);
      move(this.querySelector("[autofocus]") ?? Array.from(this.querySelectorAll(CAN)).find((el) => focusable(el) && (el as HTMLElement).tabIndex >= 0) ?? null);
    };
    dialog.close = function (this: HTMLDialogElement, value?: string) { close.call(this, value); back(this); };
    // Told a moment after it closed: one that was opened again since is not the one that closed.
    listen.call(doc, "close", (e) => { if (e.target instanceof win.Element && !(e.target as HTMLDialogElement).open) back(e.target); }, true);
  }
  // The page's `:focus` rules hold for the attribute as well, and what the browser itself draws comes first.
  const drawn = new WeakMap<Element, string>();
  const ground = () => {
    if (!doc.getElementById("mini-ease-ring")) {
      const own = doc.createElement("style");
      own.id = "mini-ease-ring";
      own.textContent = `:where([${AT}]){outline:auto 1px}`;
      doc.head.prepend(own);
      const still = doc.createElement("style");
      still.id = "mini-ease-still";
      // Nothing moves while it is measured: a colour on its way to another one reads as neither.
      // style-ok: stops the motion of a copy that is only measured
      still.textContent = "*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:1ms!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}";
      doc.head.append(still);
    }
  };
  ground();
  // A frame nobody sees draws no frames in some browsers: what opened with a fade would stay at the faint start of it, however short.
  const rest = () => { for (const a of doc.getAnimations?.() ?? []) try { a.finish(); } catch { /* one without an end */ } };
  const rules = () => {
    for (const s of Array.from(doc.querySelectorAll("style"))) {
      const was = s.textContent ?? "";
      if (s.id.startsWith("mini-ease") || drawn.get(s) === was || !was.includes(":focus")) continue;
      s.textContent = was.replace(/:focus-within/g, `:is(:focus-within,:has([${AT}]),[${AT}])`).replace(/:focus(?:-visible)?(?![\w-])/g, `[${AT}]`);
      drawn.set(s, s.textContent);
    }
  };

  // ---- names, as a screen reader works them out ----
  const FIELD = "input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]), select, textarea";
  const GLYPHS = /^[\s×✕✖╳⨯⋯⋮…☰≡✓✔✎✏🗑⚙▶◀▲▼►◄▸▾▴◂›‹»«→←↑↓⟳↻↺⟲★☆♥♡•·●○]+$/u;
  const named = (el: Element): string => {
    const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => tidy(id ? doc.getElementById(id)?.textContent : "")).join(" ").trim();
    if (by) return by;
    const own = tidy(el.getAttribute("aria-label"));
    if (own) return own;
    if (el.matches(FIELD)) {
      const labels = Array.from((el as HTMLInputElement).labels ?? []).map((l) => tidy(Array.from(l.childNodes).filter((n) => !(n instanceof win.Element && (n === el || n.contains(el) && n.matches("select, textarea")))).map((n) => n.textContent).join(" "))).join(" ").trim();
      return labels || tidy(el.getAttribute("title")) || tidy(el.getAttribute("placeholder"));
    }
    if (el.matches("input")) return tidy((el as HTMLInputElement).value) || tidy(el.getAttribute("alt")) || (/submit|reset/.test((el as HTMLInputElement).type) ? "Send" : "");
    let words = "";
    const read = (n: Node) => {
      if (n.nodeType === 3) { words += ` ${n.textContent}`; return; }
      if (!(n instanceof win.Element) || n.getAttribute("aria-hidden") === "true" || (n as HTMLElement).hidden || n.matches("script, style, template")) return;
      const label = tidy(n.getAttribute("aria-label"));
      if (label) { words += ` ${label}`; return; }
      if (n.matches("img")) { words += ` ${n.getAttribute("alt") ?? ""}`; return; }
      if (n.matches("svg")) { words += ` ${n.querySelector("title")?.textContent ?? ""}`; return; }
      if (css(n).display === "none") return;
      n.childNodes.forEach(read);
    };
    el.childNodes.forEach(read);
    return tidy(words) || tidy(el.getAttribute("title"));
  };
  const words = (el: Element) => (named(el) || tidy(el.textContent) || tidy(el.id.replace(/[-_]+/g, " ")) || el.tagName.toLowerCase()).slice(0, 60);
  const IDENT = /^[A-Za-z_][\w-]*$/;
  const STATE = /^(?:is-|has-|js-)|^(?:active|selected|open|on|off|done|current|hidden|visible|dragging)$/;
  const ownSel = (el: Element) => {
    const classes = Array.from(el.classList).filter((c) => IDENT.test(c) && !STATE.test(c)).slice(0, 3);
    return classes.length ? `${el.tagName.toLowerCase()}.${classes.join(".")}` : IDENT.test(el.id) ? `#${el.id}` : "";
  };
  const selOf = (el: Element) => {
    if (ownSel(el)) return ownSel(el);
    for (let n = el.parentElement, i = 0; n && n !== doc.body && i < 4; n = n.parentElement, i++) if (ownSel(n)) return `${ownSel(n)} ${el.tagName.toLowerCase()}`;
    return "";
  };
  const tagOf = (el: Element) => { const c = el.cloneNode(false) as Element; c.removeAttribute(AT); return c.outerHTML.replace(/<\/[^>]*>$/, "").slice(0, 240); };

  type Found = Record<string, unknown> & { kind: string; key: string; themes?: string[]; ok?: string[]; ratio?: number; hits?: number };
  const found = new Map<string, Found>();
  const add = (kind: string, el: Element, where: string, more: Record<string, unknown> = {}, by = selOf(el) || `${el.tagName}|${words(el)}`) => {
    const key = `${kind}|${by}`, had = found.get(key);
    if (had) return had;
    if (found.size >= cfg.most) return undefined;
    const sel = selOf(el);
    let reach = 0;
    try { reach = sel ? doc.querySelectorAll(sel).length : 0; } catch { /* a class name no selector can hold */ }
    const one: Found = { kind, key, what: words(el), where, tag: tagOf(el), ...(sel ? { sel, reach } : {}), ...more };
    found.set(key, one);
    return one;
  };

  // ---- colours ----
  type Rgba = [number, number, number, number];
  const known = new Map<string, Rgba | null>();
  let pen: CanvasRenderingContext2D | null | undefined;
  const colour = (v: string): Rgba | null => {
    const had = known.get(v);
    if (had !== undefined) return had;
    let out: Rgba | null = null;
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v.trim());
    if (m) out = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4])];
    else if (v && v !== "none") {
      // Any other way to write a colour (oklch, color-mix): what the browser itself paints for it.
      if (pen === undefined) { const c = doc.createElement("canvas"); c.width = c.height = 1; pen = c.getContext("2d", { willReadFrequently: true }); }
      if (pen) {
        pen.clearRect(0, 0, 1, 1);
        pen.fillStyle = "rgba(0,0,0,0)"; // style-ok: read back by the canvas, never drawn
        pen.fillStyle = v;
        pen.fillRect(0, 0, 1, 1);
        const d = pen.getImageData(0, 0, 1, 1).data;
        out = [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, (d[3] ?? 0) / 255];
      }
    }
    known.set(v, out);
    return out;
  };
  const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i as 0] * top[3] + under[i as 0] * (1 - top[3])).concat(1) as Rgba;
  const lum = (c: Rgba) => {
    const ch = (x: number) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
  };
  const ratioOf = (a: Rgba, b: Rgba) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const up = (el: Element) => { const out: Element[] = []; for (let n: Element | null = el; n; n = n.parentElement) out.push(n); return out; };
  /** What may stand behind, from the nearest up: one colour, or each colour of a gradient. Null when a picture is there. */
  const behind = (chain: readonly Element[]): Rgba[] | null => {
    const layers: Rgba[][] = [];
    for (const n of chain) {
      if (/^(?:img|canvas|video|picture)$/i.test(n.tagName)) return null;
      const s = css(n), nth = (list: string, i: number) => { const all = list.split(","); return all[i % all.length] ?? ""; };
      // An arrow or a line drawn with a gradient stands beside the words and not under them.
      const image = s.backgroundImage.split(/,\s*(?=(?:none|url|image-set|element|(?:repeating-)?(?:linear|radial|conic)-gradient)\b)/)
        .filter((one, i) => one !== "none" && one !== "" && !(/no-repeat/.test(nth(s.backgroundRepeat, i)) && /^\s*\d+(?:\.\d+)?px/.test(nth(s.backgroundSize, i)))).join(", ");
      if (image) {
        if (/url\(|image-set|element\(/.test(image)) return null;
        const stops = (image.match(/(?:rgba?|color|oklch|oklab|hsla?)\([^()]*\)/g) ?? []).map(colour).filter((c): c is Rgba => c !== null);
        if (stops.length === 0) return null;
        // A ring for progress: its middle is filled by the first layer, or by a part of its own in front, and the words stand there.
        if (image.includes("conic-gradient")) {
          const disc = ["::before", "::after"].map((p) => { const q = css(n, p); return q.content && q.content !== "none" ? colour(q.backgroundColor) : null; }).find((c) => c && c[3] > 0.98);
          const middle = disc ?? (/^radial-gradient\(/.test(image) && (stops[0] as Rgba)[3] > 0.98 ? stops[0] : undefined);
          if (middle) { layers.push([middle]); break; }
        }
        layers.push(stops);
        if (stops.every((c) => c[3] > 0.98)) break;
      }
      const c = colour(s.backgroundColor);
      if (c && c[3] > 0) { layers.push([c]); if (c[3] > 0.98) break; }
    }
    const dark = css(doc.documentElement).colorScheme.includes("dark") && doc.documentElement.classList.contains("dark");
    let base: Rgba[] = [dark ? [18, 18, 18, 1] : [255, 255, 255, 1]];
    for (const layer of layers.reverse()) base = layer.flatMap((c) => base.map((b) => over(c, b))).slice(0, 24);
    return base;
  };
  /** The colour a piece of css stands for where the page is now. */
  const painted = (v: string): Rgba | null => {
    const dot = doc.createElement("i");
    dot.style.cssText = `position:absolute;visibility:hidden;color:${v}`;
    doc.body.append(dot);
    const c = colour(css(dot).color);
    dot.remove();
    return c;
  };
  const paintOf = (ok: string) => { const [c = "", part] = ok.split(" "); const own = c.startsWith("#") ? c : `var(${c})`; return part ? `color-mix(in srgb, ${own} ${part}%, var(--text))` : own; };
  const hits = new Map<object, Set<Element>>();
  /** Only the colours that read well on every part the rule would reach, in this theme: also those that had nothing wrong. */
  const settle = () => {
    for (const one of found.values()) {
      if (one.kind !== "contrast" || !one.ok?.length || typeof one.sel !== "string") continue;
      const parts = Array.from(doc.querySelectorAll(one.sel)).filter((el) => shown(el) && !el.closest(":disabled, [aria-disabled=true]")).slice(0, 24);
      const grounds = parts.flatMap((el) => { const back = el.closest("svg") ? null : behind(up(el)); return back ? [{ back, fade: up(el).reduce((n, x) => n * Number.parseFloat(css(x).opacity || "1"), 1) }] : []; });
      one.ok = one.ok.filter((v) => {
        const c = v === "solid" ? null : painted(paintOf(v));
        return c === null || grounds.every(({ back, fade }) => back.every((b) => ratioOf(over([c[0], c[1], c[2], c[3] * fade], b), b) >= Number(one.need)));
      });
    }
  };
  const CUT = "script, style, template, noscript, [data-mini-jobs], dialog:not([open])";
  let texts = 0;
  /** Words of a part with their colour: page text, the words of a chart, what a field holds, and what it says while it is empty. */
  const inks = (root: Element) => {
    const out: { el: Element; text: string; ink: string; size: number; weight: number; need?: number; part?: string }[] = [];
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (out.length >= 600) break;
      if (el.closest(CUT)) continue;
      const s = css(el);
      const push = (text: string, ink = s.color, need?: number, part?: string) => out.push({ el, text, ink, size: Number.parseFloat(s.fontSize), weight: Number(s.fontWeight), ...(need ? { need } : {}), ...(part ? { part } : {}) });
      if (el.matches("input, textarea, select")) {
        const f = el as HTMLInputElement;
        if (/^(?:checkbox|radio|range|color|hidden|file|image)$/.test(f.type) || !shown(el)) continue;
        const value = el.matches("select") ? tidy((el as HTMLSelectElement).selectedOptions[0]?.text) : tidy(f.value);
        if (value) push(value); else if (tidy(f.placeholder)) push(tidy(f.placeholder), css(el, "::placeholder").color, undefined, "placeholder");
        continue;
      }
      if (el.closest("select, svg, option")) {
        if (!/^(?:text|tspan)$/i.test(el.tagName) || (el.tagName.toLowerCase() === "text" && el.querySelector("tspan"))) continue;
        const r = el.getBoundingClientRect();
        if (tidy(el.textContent) && shown(el) && r.width > 2) push(tidy(el.textContent), s.fill, undefined, "fill");
        continue;
      }
      const text = tidy(Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" "));
      const r = el.getBoundingClientRect();
      // Words for screen readers alone are kept in a box of a pixel.
      if (r.width <= 2 || r.height <= 2 || !shown(el)) continue;
      if (text) push(text);
      // A button that is only a drawing: its lines have to stand out as large words do.
      else if (el.matches("button, a[href], [role=button]") && !tidy(el.textContent) && el.querySelector("svg")) push(words(el), css(el.querySelector("svg") as Element).color, 3);
    }
    return out;
  };
  const measure = (root: Element, where: string, theme: string) => {
    const all = inks(root);
    if (theme === "light") texts += all.length;
    for (const { el, text, ink: said, size, weight, need: asked, part } of all) {
      if (el.closest(":disabled, [aria-disabled=true], [inert], [aria-hidden=true]") || (!asked && !/[\p{L}\p{N}]/u.test(text))) continue;
      const s = css(el);
      // Crossed out is meant to stand back; words filled with a picture have no one colour; a stroke round the words holds them.
      // style-ok: what the browser says for clear, compared and not drawn
      if (up(el).slice(0, 4).some((n) => css(n).textDecorationLine.includes("line-through")) || s.getPropertyValue("-webkit-text-fill-color") === "rgba(0, 0, 0, 0)") continue;
      if (el.closest("svg") && !asked && s.stroke !== "none" && s.stroke !== "" && s.paintOrder.startsWith("stroke")) continue;
      const ink = colour(said);
      if (!ink) continue;
      const fade = up(el).reduce((n, x) => n * Number.parseFloat(css(x).opacity || "1"), 1);
      const need = asked ?? (size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5);
      const read = (c: Rgba, back: readonly Rgba[], by = fade) => Math.min(...back.map((b) => ratioOf(over([c[0], c[1], c[2], c[3] * by], b), b)));
      const first = behind(up(el));
      if (!first || (read(ink, first) >= need && !el.closest("svg"))) continue;
      // Looked at where it stands: what is behind it may be a part that does not hold it (a bar under its number).
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      const stack = doc.elementsFromPoint(Math.min(win.innerWidth - 2, Math.max(1, r.left + Math.min(r.width / 2, 40))), r.top + r.height / 2);
      const i = stack.indexOf(el);
      // Under a bar that stays in place, or cut off: what a drawing has there can't be told.
      if (i < 0 && el.closest("svg")) continue;
      const under = i >= 0 ? stack.slice(i + 1) : [];
      // In a drawing the shape right under the words is their ground.
      const shape = el.closest("svg") ? under.find((n) => /^(?:rect|circle|ellipse|path|polygon|line|polyline)$/i.test(n.tagName) && (css(n).fill !== "none" || Number.parseFloat(css(n).strokeWidth) >= 6)) : undefined;
      // A thick line under the words is a ground too: the arc of a dial.
      const line = shape && css(shape).stroke !== "none" && Number.parseFloat(css(shape).strokeWidth) >= 6 && css(shape).fill === "none";
      const fill = shape ? colour(line ? css(shape).stroke : css(shape).fill) : null;
      const base = i >= 0 ? behind([el, ...under.filter((n) => !/^(?:rect|circle|ellipse|path|polygon|line|polyline|g)$/i.test(n.tagName))]) : first;
      if (!base) continue;
      const strong = fill ? fill[3] * Number.parseFloat(css(shape as Element).fillOpacity || "1") * Number.parseFloat(css(shape as Element).opacity || "1") : 0;
      const back = fill ? base.map((b) => over([fill[0], fill[1], fill[2], strong], b)) : base;
      const ratio = read(ink, back);
      if (ratio >= need - 0.05) continue;
      const same = (c: Rgba | null) => c !== null && [0, 1, 2].every((n) => Math.abs((c[n as 0] ?? 0) - ink[n as 0]) <= 1);
      const strongest = Math.max(ink[0], ink[1], ink[2]), weakest = Math.min(ink[0], ink[1], ink[2]);
      const hex = `#${[ink[0], ink[1], ink[2]].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
      // A colour that says something keeps as much of itself as can be read. Grey words take the page's own quiet colour.
      const tone = ink[3] < 0.98 || strongest - weakest < 40 ? "" : cfg.tones.find((v) => same(painted(`var(${v})`))) ?? hex;
      const reads = (v: string) => { const c = painted(paintOf(v)); return c !== null && c[3] > 0.9 && read(c, back) >= need; };
      const own = Number.parseFloat(s.opacity || "1");
      const ok = [
        ...(own < 1 && own > 0 && read(ink, back, fade / own) >= need ? ["solid"] : []),
        ...(tone ? [85, 70, 55, 40].map((n) => `${tone} ${n}`) : []).filter(reads), ...cfg.vars.filter(reads), ...cfg.inks.filter(reads),
      ];
      const key = `${selOf(el) || text}${part ? `|${part}` : ""}`;
      const one = add("contrast", el, where, { what: text.slice(0, 60), ratio: Math.floor(ratio * 10) / 10, need, themes: [theme], ok, ...(part ? { part } : {}) }, key);
      if (!one) continue;
      const those = hits.get(one) ?? new Set<Element>();
      those.add(el);
      hits.set(one, those);
      one.hits = those.size;
      if (!one.themes?.includes(theme)) one.themes?.push(theme);
      one.ok = (one.ok ?? []).filter((v) => ok.includes(v));
      one.ratio = Math.min(one.ratio ?? 21, Math.floor(ratio * 10) / 10);
    }
  };

  // ---- what stands on a screen or in a dialog ----
  const ROLES = "[role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=radio], [role=option]";
  const NEEDS: Record<string, string> = { checkbox: "aria-checked", switch: "aria-checked", radio: "aria-checked", tab: "aria-selected", slider: "aria-valuenow" };
  let controls = 0;
  const LOOKS = ["outlineStyle", "outlineWidth", "outlineColor", "boxShadow", "borderTopColor", "borderBottomColor", "borderTopWidth", "backgroundColor", "backgroundImage", "color", "textDecorationLine", "transform", "filter", "stroke", "strokeWidth", "fill"] as const;
  const face = (el: Element) => [el, el.parentElement, el.parentElement?.parentElement, (el as HTMLInputElement).labels?.[0], el.nextElementSibling, ...Array.from(el.querySelectorAll("*")).slice(0, 8)].filter((n): n is Element => Boolean(n))
    .flatMap((n) => ["", "::before", "::after"].map((part) => { const s = css(n, part || undefined); return LOOKS.map((k) => (k.startsWith("outline") && (s.outlineStyle === "none" || Number.parseFloat(s.outlineWidth) === 0) ? "" : s[k])).join(";"); })).join("|");
  const survey = (root: Element, where: string) => {
    for (const el of Array.from(root.querySelectorAll(CAN))) {
      if (!shown(el) || (el as HTMLInputElement).type === "hidden") continue;
      const r = (el.matches("input[type=checkbox], input[type=radio], input[type=file]") ? el.closest("label") ?? el : el).getBoundingClientRect();
      if (r.width <= 1 && r.height <= 1) continue;
      controls += 1;
      const tab = el.getAttribute("tabindex");
      if (tab !== null && Number(tab) > 0) add("order", el, where);
      if (!enabled(el)) continue;
      const name = named(el), role = el.getAttribute("role") ?? "";
      const isField = el.matches(FIELD);
      if (isField && !/\p{L}|\p{N}/u.test(name)) {
        const prev = el.previousElementSibling ?? el.parentElement?.previousElementSibling;
        const cell = el.closest("td");
        const head = cell ? tidy(cell.closest("table")?.querySelectorAll("thead th")[Array.prototype.indexOf.call(cell.parentElement?.children ?? [], cell)]?.textContent) : "";
        const near = head || (prev && !prev.querySelector(CAN) ? tidy(prev.textContent) : "");
        add("field", el, where, { near: near.slice(0, 40), what: near.slice(0, 40) || (el as HTMLInputElement).type || "field" }, tagOf(el).replace(/\s(?:id|value|name|data-[\w-]+)="[^"]*"/g, ""));
      } else if (!isField && el.matches(`button, a[href], input, summary, ${ROLES}`) && (!name || (GLYPHS.test(name) && !tidy(el.getAttribute("aria-label"))))) {
        add("name", el, where, { note: el.matches("a, [role=link]") ? "link" : "button", glyph: name.slice(0, 4), inForm: Boolean(el.closest("dialog, [role=dialog], form")) }, tagOf(el).replace(/\s(?:id|value|name|data-[\w-]+)="[^"]*"/g, ""));
      }
      const need = NEEDS[role];
      if (need && !el.hasAttribute(need) && !el.matches("input")) add("state", el, where, { note: `a part with role="${role}" needs ${need}, kept up to date.` });
      if (el.closest("[aria-hidden=true]") && (el as HTMLElement).tabIndex >= 0) add("state", el, where, { note: "it is inside aria-hidden, so Tab stops on something a screen reader does not mention." });
      // Where the keyboard is has to be seen.
      if ((el as HTMLElement).tabIndex >= 0 && !el.matches("iframe") && !(el === at)) {
        const plain = face(el);
        el.setAttribute(AT, "");
        const same = face(el) === plain;
        el.removeAttribute(AT);
        if (same) add("ring", el, where);
      }
    }
    // Parts that answer a mouse and nothing else.
    const box = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
    const hand = (el: Element) => css(el).cursor === "pointer";
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (el.closest(`${CUT}, svg[aria-hidden=true]`) || el.matches(`${CAN}, label, option, html, body, form, dialog, use, symbol, defs`)) continue;
      const own = (pressed.has(el) || typeof (el as HTMLElement).onclick === "function");
      // A pointer that starts here: the app says it can be pressed, wherever it listens.
      const starts = hand(el) && !(el.parentElement && hand(el.parentElement));
      if ((!own && !starts) || !shown(el) || !box(el)) continue;
      if (own && !starts && !hand(el)) continue;
      if (el.closest(`${CAN}, label`)) continue;
      // In a list or a table that the arrow keys walk through, only one part takes Tab.
      const inner = Array.from(el.querySelectorAll(CAN)).filter(shown);
      if (inner.length > 0 && (heard.get(el)?.has("keydown") || typeof (el as HTMLElement).onkeydown === "function" || el.matches("svg"))) continue;
      const mine = tidy(el.textContent);
      const main = tidy(el.querySelector("strong, h2, h3, b")?.textContent) || mine;
      if (inner.some((n) => n.matches("input[type=checkbox], input[type=radio]") || (tidy(n.textContent) && (main.startsWith(tidy(n.textContent)) || tidy(n.textContent).includes(main.slice(0, 40)) || named(n).includes(main.slice(0, 40)))))) continue;
      if (inner.length === 0 && el.querySelector("label input")) continue;
      add("reach", el, where, { what: (main || words(el)).slice(0, 60) });
    }
    // Pictures that carry something.
    for (const el of Array.from(root.querySelectorAll("img, svg, canvas, [role=img]"))) {
      if (!shown(el) || el.closest(`${CUT}, [aria-hidden=true], button, a, summary, label, [role=button], [role=presentation], [role=none]`) || el.parentElement?.closest("svg, [role=img]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) continue;
      if (el.matches("img") && el.hasAttribute("alt")) continue;
      if (tidy(el.getAttribute("aria-label")) || tidy(el.getAttribute("aria-labelledby")) || tidy(el.querySelector(":scope > title")?.textContent) || tidy(el.getAttribute("title"))) continue;
      // The words of a drawing are read out one by one, and so are the parts in it that take a press: that is enough to go by.
      if (el.matches("canvas") ? tidy(el.textContent) : el.querySelector("[tabindex], [role=button], [aria-label]")) continue;
      add("picture", el, where, { note: el.matches("img") ? "picture" : "drawing" });
    }
    for (const el of Array.from(root.querySelectorAll("[role=slider], [role=progressbar], [role=checkbox], [role=switch]"))) if (shown(el) && !el.matches("input") && el.getAttribute("role") === "slider" && !el.hasAttribute("aria-valuenow")) add("state", el, where, { note: "a slider needs aria-valuenow, kept up to date." });
  };
  const themed = (theme: string) => { doc.documentElement.classList.toggle("dark", theme === "dark"); doc.documentElement.classList.toggle("light", theme !== "dark"); doc.documentElement.dataset.theme = theme; known.clear(); };
  const look = async (root: Element, where: string) => {
    rules();
    rest();
    survey(root, where);
    for (const theme of ["light", "dark"]) { themed(theme); await wait(15); rest(); measure(root, where, theme); }
    if ([...found.values()].some((f) => f.kind === "contrast")) for (const theme of ["dark", "light"]) { themed(theme); await wait(15); settle(); }
    themed("light");
  };

  // ---- pressing, as the keyboard does ----
  const key = (el: Element, k: string) => {
    const init = { key: k, code: k === " " ? "Space" : k, bubbles: true, cancelable: true };
    const went = el.dispatchEvent(new win.KeyboardEvent("keydown", init));
    return { went, up: () => el.dispatchEvent(new win.KeyboardEvent("keyup", init)) };
  };
  /** Enter on what has the focus. True when anything heard it. */
  const enter = (el: HTMLElement) => {
    let clicked = false;
    const hear = () => { clicked = true; };
    listen.call(win, "click", hear, true);
    const { went, up: lift } = key(el, "Enter");
    if (went && el.isConnected && el.matches("button, a[href], summary, input[type=button], input[type=submit], input[type=reset]")) el.click();
    if (el.isConnected) lift();
    win.removeEventListener("click", hear, true);
    return clicked || !went;
  };
  const BOXES = "dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]";
  /** What covers the page and says nothing about it: a dialog to the eye alone. */
  const covers = (el: Element) => { const r = el.getBoundingClientRect(); return css(el).position === "fixed" && css(el).pointerEvents !== "none" && r.width * r.height > win.innerWidth * win.innerHeight * 0.6 && Boolean(el.querySelector(CAN)); };
  const overlays = () => Array.from(doc.querySelectorAll<HTMLElement>("body *")).filter((el) => (el.matches(BOXES) || (covers(el) && !el.querySelector(BOXES) && !el.closest(BOXES))) && shown(el));
  const menus = () => Array.from(doc.querySelectorAll<HTMLElement>(".menu-list, [role=menu]")).filter(shown);
  const notes = () => Array.from(doc.querySelectorAll<HTMLElement>("body *")).filter((el) => css(el).position === "fixed" && tidy(el.textContent) && !el.closest(`${CUT}, dialog, [role=dialog], nav, header, [aria-modal]`) && !el.querySelector("input, select, textarea") && shown(el));
  /** Something round it hears keys: arrows move it, say, and Enter has nothing to add. */
  const keyed = (el: Element) => up(el).some((n) => n !== doc.body && n !== doc.documentElement && (heard.get(n)?.has("keydown") || typeof (n as HTMLElement).onkeydown === "function"));
  const signature = (el: Element) => `${ownSel(el) || el.tagName}|${el.closest("li, tr, article, .item, .tile, .list") ? tidy(el.getAttribute("aria-label") ?? el.textContent).split(" ")[0] : words(el)}`;
  const GONE = /delete|remove|clear|reset|erase|discard/i;
  const pressable = () => Array.from(doc.querySelectorAll<HTMLElement>(`button, summary, input[type=button], input[type=submit], ${ROLES}, [tabindex="0"]`)).filter((el) => focusable(el) && !el.matches(FIELD) && !el.closest("[data-mini-jobs]"));
  let presses = 0;
  const began = Date.now();
  const late = () => Date.now() - began > cfg.budgetMs;
  const seen = new Set<string>();
  const looked = new Set<string>();
  const shut = async () => {
    for (const d of overlays()) if (typeof (d as HTMLDialogElement).close === "function" && (d as HTMLDialogElement).open) (d as HTMLDialogElement).close();
      else Array.from(d.querySelectorAll<HTMLElement>("button")).sort((a, b) => Number(/cancel|close|×|✕/i.test(words(b))) - Number(/cancel|close|×|✕/i.test(words(a))))[0]?.click();
    await wait(cfg.stepMs);
  };
  const boxName = (box: Element) => (tidy(box.getAttribute("aria-label")) || (box.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => tidy(id ? doc.getElementById(id)?.textContent : "")).join(" ").trim());
  const inBox = async (box: HTMLElement, by: HTMLElement, screen: string) => {
    const heading = tidy(box.querySelector("h1, h2, h3")?.textContent).slice(0, 40), name = boxName(box);
    const where = `in the dialog ${heading || name || `that ${words(by)} opens`}`;
    const id = ownSel(box) || heading;
    if (!box.matches(BOXES)) add("dialog", box, screen, { what: heading || words(by), note: "it covers the page, but nothing says that it is a dialog." }, `kind|${id}`);
    else if (!name) add("dialog", box, screen, { what: heading || words(by), note: "it has no name. Give it aria-labelledby with the id of its heading." }, `name|${id}`);
    const inside = active();
    if (!inside || !box.contains(inside)) add("dialog", box, screen, { what: heading || name || words(by), note: "the keyboard stays behind it when it opens." }, `in|${id}`);
    const sort = `${id}|${heading.replace(/\d+/g, "")}`;
    if (!looked.has(sort)) { looked.add(sort); await look(box, where); }
    // Escape: the browser closes a modal <dialog> unless the page says no; any other box has to hear the key.
    const target = active() ?? box;
    const { went } = key(target, "Escape");
    const own = box as HTMLDialogElement;
    if (went && modal.has(box) && box.isConnected && own.open && own.dispatchEvent(new win.Event("cancel", { cancelable: true }))) own.close();
    await wait(cfg.stepMs);
    if (box.isConnected && shown(box) && overlays().length === 1) add("dialog", box, screen, { what: heading || name || words(by), note: "Escape does not close it." }, `esc|${id}`);
    await shut();
    if (!active() && by.isConnected && shown(by) && !modal.has(box)) add("lost", by, screen);
  };
  /** Parts of the page that a press may bring up: a step, a screen of a tab list of its own, a panel. */
  const parts = () => new Set(Array.from(doc.querySelectorAll<HTMLElement>("section, article, form, main > *, main > * > div, [id]")).filter((el) => !el.closest(CUT) && el.childElementCount > 0 && shown(el)));
  const said = new Set<string>();
  const press = async (screen: string) => {
    for (let n = 0; n < cfg.presses && !late(); n++) {
      // What takes something away comes last: the rest needs it.
      const next = pressable().filter((el) => !el.closest("[role=tablist]") && !seen.has(`${screen}|${signature(el)}`)).sort((a, b) => Number(GONE.test(words(a))) - Number(GONE.test(words(b))))[0];
      if (!next) return;
      seen.add(`${screen}|${signature(next)}`);
      const before = new Set(overlays()), menusBefore = new Set(menus()), notesBefore = new Set(notes().map((el) => tidy(el.textContent))), partsBefore = parts();
      const state = () => ["aria-pressed", "aria-selected", "aria-checked", "aria-current"].map((a) => next.getAttribute(a)).join();
      const was = state();
      next.focus();
      // Some lists choose the part that the keyboard moves to: there is nothing left for Enter to do.
      const chosen = state() !== was || /true/.test(was);
      const name = words(next), tag = tagOf(next), sel = selOf(next);
      presses += 1;
      const heard = enter(next);
      if (!heard && !chosen && next.matches(ROLES) && !keyed(next)) add("keys", next, screen);
      await wait(cfg.stepMs);
      const box = overlays().find((d) => !before.has(d));
      if (box) { await inBox(box, next, screen); continue; }
      const menu = menus().find((d) => !menusBefore.has(d));
      if (menu) {
        if (!looked.has(`menu|${ownSel(menu)}`)) { looked.add(`menu|${ownSel(menu)}`); await look(menu, `in the menu of ${name}`); }
        key(active() ?? next, "Escape");
        await wait(cfg.stepMs);
        if (menu.isConnected && shown(menu)) { add("dialog", menu, screen, { what: name, note: "Escape does not close this menu." }, `esc|${ownSel(menu)}`); next.isConnected ? next.click() : doc.body.click(); await wait(cfg.stepMs); }
        else if (!active()) add("lost", next, screen);
        continue;
      }
      const fresh = notes().filter((el) => { const t = tidy(el.textContent); return !notesBefore.has(t) && t.length >= 4 && t.length <= 200; });
      // The page's own help says it a moment later.
      for (let n = 0; n < 6 && fresh.some((el) => !said.has(tidy(el.textContent))); n++) { await wait(cfg.stepMs); said.add(tidy(doc.querySelector("[data-mini-voice]")?.textContent)); }
      for (const el of fresh) {
        const text = tidy(el.textContent);
        if (said.has(text)) continue;
        if (!el.closest("[role=status], [role=alert], [role=log], [aria-live=polite], [aria-live=assertive], output") && !el.querySelector("[role=status], [role=alert], [aria-live=polite], [aria-live=assertive], output")) add("said", el, screen, { what: text.slice(0, 60) });
      }
      for (const el of parts()) {
        if (partsBefore.has(el) || looked.has(ownSel(el)) || !ownSel(el) || (el.parentElement && looked.has(ownSel(el.parentElement)))) continue;
        looked.add(ownSel(el));
        await look(el, `${screen ? `${screen}, ` : ""}after ${name}`);
      }
      // Its place: on the same part, or on what came instead of it. A part that went for good may leave it where the page says.
      // The page's own help gives it back a moment after the page drew again, which takes longer on a busy computer.
      for (let n = 0; n < 5 && !active(); n++) await wait(cfg.stepMs);
      if (!active()) {
        const had = found.get(`lost|${sel || name}`);
        if (!had) { const one = add("lost", next, screen, { what: name, tag, ...(sel ? { sel } : {}) }, sel || name); if (one) one.what = name; }
      }
    }
  };

  const run = async () => {
    const nameOf = (t: Element) => tidy(t.textContent).slice(0, 40);
    const names = tabsOf(doc, cfg.screens).map(nameOf);
    let count = 0;
    for (const [i, screen] of (names.length ? names : [""]).entries()) {
      const go = async () => { const tab = tabsOf(doc, cfg.screens).find((t) => nameOf(t) === screen); if (tab && tab.getAttribute("aria-selected") !== "true") { tab.click(); await wait(cfg.stepMs * 2); } };
      const where = i === 0 ? "" : `on ${screen}`;
      if (screen) await go();
      win.scrollTo?.(0, 0);
      count += 1;
      await look(doc.body, where);
      const heads = Array.from(doc.querySelectorAll("h1, h2, [role=heading]")).filter((h) => shown(h) && !h.closest("dialog"));
      if (heads.length === 0) add("heading", doc.body, where, { what: screen || "page", tag: "<body>", sel: "", reach: 0 }, `heading|${screen}`);
    }
    for (const [i, screen] of (names.length ? names : [""]).entries()) {
      if (late()) break;
      const tab = tabsOf(doc, cfg.screens).find((t) => nameOf(t) === screen);
      if (tab && tab.getAttribute("aria-selected") !== "true") { tab.click(); await wait(cfg.stepMs * 2); }
      await press(i === 0 ? "" : `on ${screen}`);
      await shut();
    }
    return count;
  };
  const report = (screens: number) => {
    const findings = [...found.values()].map(({ key: _key, ...f }) => f);
    const message = { type: "smoke-report", errors: [], warnings: [], ease: { findings, screens, controls, pressed: presses, texts } };
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(message) }, "*"); } catch { /* the frame is gone */ }
  };
  const begin = () => { win.setTimeout(() => { run().then(report, () => report(1)); }, cfg.settleMs); };
  if (doc.readyState === "complete") begin(); else listen.call(win, "load", begin, { once: true });
}
