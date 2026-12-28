// Click to edit (docs/design/builder-click-to-edit.md): a part of the app picked on the stage is changed there by hand, its words,
// its look and what a press on it does, with no model. This module is where those changes meet the app's own page:
//
//   words      stand in place, in the markup (or, for words the script puts on the page, in the one string that holds them).
//   look       is one rule per part in one block, `<style data-mini-hand>`, with the part's plain name above each rule. A part of
//              the markup is found by its id or by a `data-hand` name put on its tag; a part the script draws (a row of a list) is
//              found by where rows of its kind are, so the rule holds for all of them.
//   behavior   is a few attributes on the part's tag (`data-hand-press`, `data-hand-to`, `data-hand-ask`), read by one fixed
//              handler of Mini's (app/press.ts). A person never writes code, and none is written for them.
//
// Every place is an offset of an open tag in the page (`markSource` tells the preview which element is which tag), so an edit lands
// on the tag that was pressed and on no other. Every value is checked here before it is written, wherever it came from.
// Pure: no DOM, no Preact.
import { sanitize } from "./app/sanitize";
import { attrsOf, editStyles, isHex, onAccent, styleElements } from "./app/look";

export const HAND_ATTR = "data-mini-hand";
export const MARK_ATTR = "data-hand";
export const PRESS_ATTR = "data-hand-press";
export const TO_ATTR = "data-hand-to";
export const CLOSED_ATTR = "data-hand-closed";
export const ASK_ATTR = "data-hand-ask";
/** The offset of a tag, on the element the preview makes of it. In the preview only, and gone before the app's script runs. */
export const SOURCE_ATTR = "data-mini-src";

export const MAX_HAND_WORDS = 300;

// ---- the page as tags -------------------------------------------------------------------------------

export interface Tag { at: number; end: number; name: string; close: boolean }

const TAG = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
/** What is inside these is not markup a person sees as parts. */
const WHOLE = new Set(["script", "style", "textarea", "title", "template", "noscript", "svg"]);

/** Every tag of the page's body, in order; what is inside a script, a style, a template or a drawing is passed over. */
export function tagsOf(page: string): Tag[] {
  const out: Tag[] = [];
  let whole: string | null = null;
  for (const m of page.matchAll(TAG)) {
    const name = m[1]?.toLowerCase();
    if (!name) continue;
    const close = m[0][1] === "/";
    if (whole) { if (close && name === whole) { whole = null; if (name === "svg" || name === "textarea") out.push({ at: m.index, end: m.index + m[0].length, name, close }); } continue; }
    out.push({ at: m.index, end: m.index + m[0].length, name, close });
    if (!close && WHOLE.has(name) && !m[0].endsWith("/>")) whole = name;
  }
  const body = out.findIndex((t) => t.name === "body" && !t.close);
  if (body >= 0) return out.slice(body);
  const head = out.findIndex((t) => t.name === "head" && t.close);
  return out.slice(head + 1);
}

const UNMARKED = new Set(["html", "head", "body", "script", "style", "template", "noscript", "title", "meta", "link"]);

/** The page with every tag of its body carrying its own offset, for the preview. It adds no line, so error lines stay true. */
export function markSource(page: string): string {
  let out = "", at = 0;
  for (const t of tagsOf(page)) {
    if (t.close || UNMARKED.has(t.name)) continue;
    const after = t.at + 1 + t.name.length;
    out += `${page.slice(at, after)} ${SOURCE_ATTR}="${t.at}"`;
    at = after;
  }
  return out + page.slice(at);
}

const tagAt = (tags: readonly Tag[], at: number) => tags.findIndex((t) => t.at === at && !t.close);
const attrsAt = (page: string, t: Tag) => attrsOf(page.slice(t.at + 1 + t.name.length, t.end - 1));
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", middot: "·", rarr: "→", larr: "←", times: "×" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? all;
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, "&quot;");

/** The pieces of text that stand right inside the element whose tag is at `i`, in order. */
function piecesOf(page: string, tags: readonly Tag[], i: number): { start: number; end: number; text: string }[] {
  const own = tags[i];
  if (!own || VOID.has(own.name) || own.name === "svg") return [];
  const out: { start: number; end: number; text: string }[] = [];
  const open: string[] = [];
  let from = own.end;
  const take = (to: number) => {
    if (open.length) return;
    // A comment or a script inside the element is no text of it.
    const text = squash(decode(page.slice(from, to)));
    if (text && !page.slice(from, to).includes("<")) out.push({ start: from, end: to, text });
  };
  for (let k = i + 1; k < tags.length; k++) {
    const t = tags[k] as Tag;
    take(t.at);
    from = t.end;
    if (t.close) {
      const was = open.lastIndexOf(t.name);
      if (was >= 0) open.length = was; else if (t.name === own.name || !open.length) return out;
    } else if (!open.length && t.name === own.name && ["li", "p", "option", "td", "tr"].includes(t.name)) return out;
    else if (!VOID.has(t.name) && !page.slice(t.at, t.end).endsWith("/>")) open.push(t.name);
  }
  return out;
}

// ---- who writes the words -----------------------------------------------------------------------------

const SCRIPTS = /<script\b(?![^>]*\btype\s*=\s*["']?(?:application\/json|text\/mini))[^>]*>([\s\S]*?)<\/script/gi;
const quoted = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the app's script writes over what is in the element with this id: words put into the page there would not last. */
function writtenByScript(page: string, id: string | undefined, text: string, what = "(?:textContent|innerText|innerHTML)"): boolean {
  const set = `\\s*(?:[?!]?\\.${what}\\s*(?:=(?!=)|\\+=)${what.includes("textContent") ? "|[?!]?\\.(?:replaceChildren|append)\\s*\\(" : ""})`;
  for (const [, code = ""] of page.matchAll(SCRIPTS)) {
    if (text && new RegExp(`\\.${what}\\s*=(?!=)[^;\\n]*(["'\`])${quoted(text)}\\1`).test(code)) return true;
    if (!id) continue;
    // It keeps the page's own words when it starts and writes those back, so what the page says is what shows.
    if (what.includes("textContent") && new RegExp(`[=:]\\s*(?:\\$|[\\w.]+)\\(["'\`]#?${quoted(id)}["'\`]\\)[?!]?\\.(?:textContent|innerText)(?:\\.trim\\(\\))?\\s*[,;}\\n]`).test(code)) return false;
    const got = `["'\`]#?${quoted(id)}["'\`]\\s*\\)`;
    if (new RegExp(got + set).test(code)) return true;
    for (const m of code.matchAll(new RegExp(`([A-Za-z_$][\\w$]*)\\s*[=:]\\s*[^;,\\n]*?${got}`, "g"))) {
      if (new RegExp(`(?<![\\w$])${quoted(m[1] as string)}${set}`).test(code)) return true;
    }
    if (/^[A-Za-z_$][\w$]*$/.test(id) && new RegExp(`(?<![\\w$])${quoted(id)}${set}`).test(code)) return true;
  }
  return false;
}

/** Where the script holds these words as words to show, once and nowhere else: between two tags it draws, or set as a text. */
function inScript(page: string, words: string): { start: number; end: number; how: "tag" | '"' | "'" | "`" } | null {
  const want = squash(words);
  if (!/\p{L}/u.test(want)) return null;
  const all = [...page.matchAll(new RegExp(quoted(want).replace(/ /g, "\\s+"), "g"))].map((m) => ({ at: m.index, end: m.index + m[0].length }));
  // The same words anywhere else (an option that is saved, a test in the code) may be what the app goes by, so then it is left alone.
  if (all.length !== 1) return null;
  const { at, end } = all[0] as { at: number; end: number };
  const code = [...page.matchAll(SCRIPTS)].find((m) => at > m.index && end < m.index + m[0].length);
  if (!code) return null;
  const before = page.slice(Math.max(0, at - 200), at), after = page.slice(end, end + 40);
  if (/<[a-z][^<>]*>\s*$/i.test(before) && !/=>\s*$/.test(before) && /^\s*<\/?[a-z]/i.test(after)) return { start: at, end, how: "tag" };
  const q = /\.(?:textContent|innerText|placeholder|title)\s*=\s*(["'`])$/.exec(before)?.[1] as '"' | "'" | "`" | undefined;
  return q && after.startsWith(q) ? { start: at, end, how: q } : null;
}

/** What the script may hold instead: nothing that ends its string, starts another or runs. */
function forScript(words: string, how: "tag" | '"' | "'" | "`"): string | null {
  if (/[\\`]|\$\{/.test(words)) return null;
  if (how === "tag") return escapeText(words).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  return /[<>]/.test(words) ? null : words.split(how).join(`\\${how}`);
}

/** Who writes a piece of text: the page itself, the app's code (the same words every time), or the app as it runs, from what it keeps. */
export type Writer = "page" | "code" | "app";

export function writerOf(page: string, src: number | null, n: number, text: string): Writer {
  const want = squash(text);
  if (src !== null) {
    const tags = tagsOf(page), i = tagAt(tags, src);
    if (i >= 0 && piecesOf(page, tags, i)[n]?.text === want) {
      const id = attrsAt(page, tags[i] as Tag).get("id");
      // A lone figure in a part with a name of its own is what the app worked out.
      if (!writtenByScript(page, id, want) && (/\p{L}/u.test(want) || !id)) return "page";
      return "app";
    }
  }
  return inScript(page, want) ? "code" : "app";
}

// ---- looks ------------------------------------------------------------------------------------------------

export type Align = "start" | "center" | "end";
export type Width = "fit" | "half" | "full";
export interface HandLook {
  /** A colour of the app by its name (`var(--accent)`), a person's own as `#rrggbb`, or none. */
  color?: string;
  background?: string;
  size?: number;
  weight?: number;
  /** Room inside the part, and around it. */
  pad?: number;
  around?: number;
  corners?: number;
  align?: Align;
  width?: Width;
  hidden?: true;
}

export const LOOK_RANGE = { size: [10, 72], weight: [300, 800], pad: [0, 64], around: [0, 96], corners: [0, 999] } as const;
const ALIGNS: readonly string[] = ["start", "center", "end"], WIDTHS: readonly string[] = ["fit", "half", "full"];
/** A color that lets what is behind it through (#rrggbbaa): a soft background, on which the words of the page still read, light or dark. */
export const isSoft = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{8}$/i.test(v);
export const isColour = (v: unknown): v is string => typeof v === "string" && (isHex(v) || v === "transparent" || /^var\(--[a-z][\w-]{0,40}\)$/i.test(v));

/** Only what is a look: any value out of its range, or of another kind, is left out. */
export function cleanLook(v: unknown): HandLook {
  if (typeof v !== "object" || v === null) return {};
  const o = v as Record<string, unknown>, out: HandLook = {};
  if (isColour(o.color) && o.color !== "transparent") out.color = o.color.toLowerCase() === o.color || !isHex(o.color) ? o.color : o.color.toLowerCase();
  if (isColour(o.background) || isSoft(o.background)) out.background = o.background.startsWith("#") ? o.background.toLowerCase() : o.background;
  for (const k of ["size", "weight", "pad", "around", "corners"] as const) {
    const n = o[k], [min, max] = LOOK_RANGE[k];
    if (typeof n === "number" && Number.isFinite(n) && n >= min && n <= max) out[k] = Math.round(n);
  }
  if (typeof o.align === "string" && ALIGNS.includes(o.align)) out.align = o.align as Align;
  if (typeof o.width === "string" && WIDTHS.includes(o.width)) out.width = o.width as Width;
  if (o.hidden === true) out.hidden = true;
  return out;
}

/** What the rule needs to know of the part, so the same choice does the same for each kind. */
export interface Shape { button?: boolean; flex?: boolean; inline?: boolean; /** The background is far from the page's own, so the page's color is what reads on it. */ flip?: boolean }

/** The words of a rule. Everything in it comes from the checked look; `!important` because a hand change outranks the app's own style. */
export function lookCss(input: HandLook, shape: Shape = {}): string {
  const look = cleanLook(input), out: string[] = [];
  const set = (prop: string, value: string) => out.push(`${prop}: ${value} !important;`);
  // An own colour is named first and then used, as the app's other colours are (check.ts asks for that).
  const colour = (prop: string, name: string, value: string) => { if (value.startsWith("#")) { out.push(`${name}: ${value};`); set(prop, `var(${name})`); } else set(prop, value); };
  if (look.background) {
    colour("background", "--hand-fill", look.background);
    if (shape.button) set("border-color", look.background.startsWith("#") ? "var(--hand-fill)" : look.background);
    if (!look.color && look.background !== "transparent" && !isSoft(look.background)) {
      out.push(`--hand-ink: ${isHex(look.background) ? onAccent(look.background) : /--(accent|danger)\)$/.test(look.background) ? "var(--on-accent)" : shape.flip || /--(text|muted)\)$/.test(look.background) ? "var(--page)" : "var(--text)"};`);
      set("color", "var(--hand-ink)");
    }
  }
  if (look.color) colour("color", "--hand-color", look.color);
  if (look.size !== undefined) set("font-size", `${look.size}px`);
  if (look.weight !== undefined) set("font-weight", String(look.weight));
  if (look.pad !== undefined) set("padding", shape.button ? `${Math.round(look.pad / 2)}px ${look.pad}px` : `${look.pad}px`);
  if (look.around !== undefined) set("margin-block", `${look.around}px`);
  if (look.corners !== undefined) set("border-radius", `${look.corners}px`);
  if (look.align) { set("text-align", look.align); if (shape.flex) set("justify-content", look.align); }
  if (look.width) {
    if (shape.inline) set("display", "inline-block");
    set("width", { fit: "fit-content", half: "50%", full: "100%" }[look.width]);
    set("max-width", "100%");
    set("flex", "0 1 auto");
  }
  if (look.hidden) set("display", "none");
  return out.join(" ");
}

/** The look a rule says, read back from its words; what it cannot read it leaves out. */
export function readLookCss(css: string): HandLook {
  const got = new Map<string, string>();
  for (const d of css.split(";")) { const i = d.indexOf(":"); if (i > 0) got.set(d.slice(0, i).trim(), d.slice(i + 1).replace(/!important/, "").trim()); }
  const own = (v: string | undefined) => (v === "var(--hand-fill)" ? got.get("--hand-fill") : v === "var(--hand-color)" ? got.get("--hand-color") : v === "var(--hand-ink)" ? undefined : v);
  const num = (k: string) => { const m = /(\d+)(?:px)?$/.exec(got.get(k) ?? ""); return m ? Number(m[1]) : undefined; };
  const width = got.get("width");
  return cleanLook({
    color: own(got.get("color")), background: own(got.get("background")), size: num("font-size"), weight: num("font-weight"), pad: num("padding"), around: num("margin-block"),
    corners: num("border-radius"), align: got.get("text-align"), width: width === "fit-content" ? "fit" : width === "50%" ? "half" : width === "100%" ? "full" : undefined,
    hidden: got.get("display") === "none" ? true : undefined,
  });
}

export interface HandRule { sel: string; name: string; look: HandLook; css: string }
const RULE = /\/\*\s*([^*]*?)\s*\*\/\s*([^{}/]+?)\s*\{([^{}]*)\}/g;

const blockOf = (html: string) => styleElements(html).find((el) => attrsOf(el.attrs).has(HAND_ATTR));

/** The looks that were changed by hand, in the order they were made. */
export function handRules(html: string): HandRule[] {
  return [...(blockOf(html)?.css ?? "").matchAll(RULE)].map((m) => ({ name: m[1] ?? "", sel: squash(m[2] ?? ""), look: readLookCss(m[3] ?? ""), css: squash(m[3] ?? "") }));
}

const nameText = (s: string) => squash(s.replace(/[*/<>{}\\]/g, " ")).slice(0, 60);
const blockText = (rules: readonly Pick<HandRule, "name" | "sel" | "css">[]) =>
  rules.length ? `<style ${HAND_ATTR}>\n${rules.map((r) => `/* ${nameText(r.name) || "Part"} */\n${r.sel} { ${r.css} }`).join("\n")}\n</style>` : "";

function putRules(html: string, rules: readonly Pick<HandRule, "name" | "sel" | "css">[]): string {
  const text = blockText(rules);
  if (blockOf(html)) { let first = true; return editStyles(html, (el) => { if (!attrsOf(el.attrs).has(HAND_ATTR)) return null; const put = first ? text : ""; first = false; return put; }); }
  if (!text) return html;
  const bridge = styleElements(html).find((el) => attrsOf(el.attrs).has("data-mini-bridge"))?.start ?? html.search(/<\/head\s*>/i);
  return bridge < 0 ? text + html : `${html.slice(0, bridge)}${text}\n${html.slice(bridge)}`;
}

// ---- changes ---------------------------------------------------------------------------------------------

/** A part: the tag it is (`rel` empty), or where the script draws parts of its kind, inside a tag. Without a tag, inside the body. */
export interface At { src: number | null; rel: string }
/** Steps from a tag to parts of a kind: `> li.item > span:nth-of-type(2)`. */
const REL = /^(?: > [a-z][a-z0-9-]{0,30}(?:\.[A-Za-z_][\w-]{0,40}){0,3}(?::nth-of-type\(\d{1,3}\))?){1,14}$/;
export const isAt = (v: unknown): v is At => {
  const o = v as At | null;
  return typeof o === "object" && o !== null && (o.src === null || (Number.isInteger(o.src) && o.src >= 0)) && typeof o.rel === "string" && (o.rel === "" ? o.src !== null : REL.test(o.rel));
};

/** What a press on a part does, when it is not what the app has for it. */
export interface Press {
  does?: "screen" | "link" | "toggle";
  /** The screen's name, or the web address. */
  to?: string;
  /** The part that a press shows or hides, and its plain name. */
  target?: { src: number; name: string };
  /** The part it shows starts out hidden. */
  closed?: boolean;
  /** Asked before anything else happens. */
  ask?: string;
}

/** The attributes of a tag that can be changed by hand, and what each may hold. A null takes it away. */
const HAND_ATTRS: Record<string, (v: string) => boolean> = {
  placeholder: () => true, "aria-label": () => true, alt: () => true, title: () => true, value: () => true,
  required: (v) => v === "", checked: (v) => v === "", selected: (v) => v === "",
  type: (v) => ["text", "email", "tel", "url", "search"].includes(v),
  inputmode: (v) => ["numeric", "decimal"].includes(v),
};
export type AttrName = "placeholder" | "aria-label" | "alt" | "title" | "value" | "required" | "checked" | "selected" | "type" | "inputmode";

export type HandOp =
  | { k: "look"; at: At; name: string; look: HandLook; shape: Shape }
  | { k: "words"; src: number; n: number; before: string; after: string }
  | { k: "code"; before: string; after: string }
  | { k: "attr"; src: number; attr: AttrName; value: string | null }
  | { k: "press"; src: number; name: string; press: Press };

/** Two changes of the same thing have the same key: the later one stands. */
export function opKey(op: HandOp): string {
  if (op.k === "look") return `look ${op.at.src ?? ""}${op.at.rel}`;
  if (op.k === "words") return `words ${op.src} ${op.n}`;
  if (op.k === "code") return `code ${op.before}`;
  return op.k === "attr" ? `attr ${op.src} ${op.attr}` : `press ${op.src}`;
}
export const putOp = (ops: readonly HandOp[], op: HandOp): HandOp[] => [...ops.filter((o) => opKey(o) !== opKey(op)), op];

/** A web address the app may offer to open: whole, with https or http, and no sign-in in it. "example.com" gets its https. */
export function webAddress(typed: string): string | null {
  const t = typed.trim();
  if (!t || /\s/.test(t) || t.length > 2000) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[\w.-]+:\d/.test(t) ? t : `https://${t}`);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && /\.|^localhost$/.test(u.hostname) ? u.href : null;
  } catch { return null; }
}

const tidy = (v: string) => squash(v).slice(0, MAX_HAND_WORDS);

const ATTRIBUTE = /\s*([^\s"'>/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g;
/** The open tag with these attributes set, or taken away (null). Everything else in it stays as it was written. */
function withAttrs(tag: string, name: string, set: ReadonlyMap<string, string | null>): string {
  const from = 1 + name.length, last = tag.endsWith("/>") ? 2 : 1;
  const left = new Map(set);
  let rest = tag.slice(from, -last).replace(ATTRIBUTE, (whole, key: string) => {
    const k = key.toLowerCase();
    if (!set.has(k)) return whole;
    const v = left.get(k);
    left.delete(k);
    return v === null || v === undefined ? "" : ` ${k}${v === "" ? "" : `="${escapeAttr(v)}"`}`;
  });
  for (const [k, v] of left) if (v !== null && set.has(k)) rest = `${rest.trimEnd()} ${k}${v === "" ? "" : `="${escapeAttr(v)}"`}`;
  return tag.slice(0, from) + rest + tag.slice(-last);
}

const slug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
const SIMPLE_ID = /^[A-Za-z][\w-]*$/;

/** What the preview shows at once, on the page as it runs: the same changes, by tag. */
export interface LiveHand {
  css: string;
  marks: { src: number; mark: string }[];
  words: { src: number; n: number; after: string }[];
  code: { before: string; after: string }[];
  attrs: { src: number; name: string; value: string | null }[];
}
export interface HandResult { html: string; live: LiveHand; /** Changes that found no place in the page any more. */ lost: HandOp[] }

/** The page as it is stored and as the preview runs it: the offsets of a part are offsets of this. */
export const pageOf = (html: string): string => sanitize(html).html;

/** Writes the changes into the page. `page` is `pageOf` of the app; what comes back is a page to keep. */
export function applyHand(page: string, ops: readonly HandOp[]): HandResult {
  const tags = tagsOf(page);
  const sets = new Map<number, Map<string, string | null>>();
  const cuts: { start: number; end: number; text: string }[] = [];
  const live: LiveHand = { css: "", marks: [], words: [], code: [], attrs: [] };
  const lost: HandOp[] = [];
  const set = (at: number, name: string, value: string | null) => { const m = sets.get(at) ?? new Map(); m.set(name, value); sets.set(at, m); };
  const opens = tags.filter((t) => !t.close);
  const ids = opens.map((t) => attrsAt(page, t).get("id")), marks = new Set(opens.map((t) => attrsAt(page, t).get(MARK_ATTR)).filter(Boolean) as string[]);
  const given = new Map<number, string>();
  /** How a rule or a press finds the tag: `#id`, else the name on it, which it gets here if it has none. */
  const refOf = (src: number, name: string): string | null => {
    const i = opens.findIndex((t) => t.at === src);
    if (i < 0) return null;
    const id = ids[i];
    if (id && SIMPLE_ID.test(id) && ids.filter((x) => x === id).length === 1) return `#${id}`;
    const has = given.get(src) ?? attrsAt(page, opens[i] as Tag).get(MARK_ATTR);
    if (has && SIMPLE_ID.test(has)) return has;
    const base = slug(name) || (opens[i] as Tag).name, start = /^[a-z]/.test(base) ? base : `part-${base}`;
    let mark = start;
    for (let k = 2; marks.has(mark); k++) mark = `${start}-${k}`;
    marks.add(mark); given.set(src, mark);
    set(src, MARK_ATTR, mark);
    live.marks.push({ src, mark });
    return mark;
  };
  const selOf = (ref: string) => (ref.startsWith("#") ? ref : `[${MARK_ATTR}="${ref}"]`);

  const rules = handRules(page);
  const own = (blockOf(page)?.css ?? "").replace(RULE, "").trim();
  for (const op of ops) {
    if (op.k === "look") {
      const ref = op.at.src === null ? "" : refOf(op.at.src, op.name);
      if (ref === null || !isAt(op.at)) { lost.push(op); continue; }
      const sel = `html body${ref ? ` ${selOf(ref)}` : ""}${op.at.rel}`, css = lookCss(op.look, op.shape), i = rules.findIndex((r) => r.sel === sel);
      if (!css) { if (i >= 0) rules.splice(i, 1); }
      else if (i >= 0) rules[i] = { ...(rules[i] as HandRule), css, look: op.look };
      else rules.push({ sel, name: op.name, css, look: op.look });
    } else if (op.k === "words") {
      const i = tagAt(tags, op.src), piece = i < 0 ? undefined : piecesOf(page, tags, i)[op.n], after = tidy(op.after);
      if (!piece || piece.text !== squash(op.before) || !after) { lost.push(op); continue; }
      const seg = page.slice(piece.start, piece.end);
      cuts.push({ start: piece.start, end: piece.end, text: `${/^\s*/.exec(seg)?.[0] ?? ""}${escapeText(after)}${/\s*$/.exec(seg)?.[0] ?? ""}` });
      live.words.push({ src: op.src, n: op.n, after });
    } else if (op.k === "code") {
      const where = inScript(page, op.before), text = where && forScript(tidy(op.after), where.how);
      if (!where || !text) { lost.push(op); continue; }
      cuts.push({ start: where.start, end: where.end, text });
      live.code.push({ before: squash(op.before), after: tidy(op.after) });
    } else if (op.k === "attr") {
      const value = op.value === null ? null : tidy(op.value);
      if (tagAt(tags, op.src) < 0 || !(op.attr in HAND_ATTRS) || (value !== null && !HAND_ATTRS[op.attr]?.(value))) { lost.push(op); continue; }
      set(op.src, op.attr, value);
      live.attrs.push({ src: op.src, name: op.attr, value });
    } else {
      if (tagAt(tags, op.src) < 0) { lost.push(op); continue; }
      const p = op.press;
      let to: string | null = p.does === "link" ? webAddress(p.to ?? "") : p.does === "screen" ? tidy(p.to ?? "").slice(0, 40) || null : null;
      if (p.does === "toggle" && p.target) { const ref = refOf(p.target.src, p.target.name); to = ref; }
      const does = p.does && to ? p.does : null;
      set(op.src, PRESS_ATTR, does);
      set(op.src, TO_ATTR, does ? to : null);
      set(op.src, CLOSED_ATTR, does === "toggle" && p.closed ? "" : null);
      set(op.src, ASK_ATTR, tidy(p.ask ?? "") || null);
    }
  }
  for (const [at, attrs] of sets) {
    const t = opens.find((x) => x.at === at) as Tag;
    cuts.push({ start: t.at, end: t.end, text: withAttrs(page.slice(t.at, t.end), t.name, attrs) });
  }
  let html = page;
  for (const c of cuts.sort((a, b) => b.start - a.start)) html = html.slice(0, c.start) + c.text + html.slice(c.end);
  live.css = rules.map((r) => `${r.sel} { ${r.css} }`).join("\n");
  html = putRules(html, rules);
  // Words a model may have added to the block that are no rule of ours stay in it.
  if (own && !/[<]/.test(own)) html = editStyles(html, (el) => (attrsOf(el.attrs).has(HAND_ATTR) ? `<style${el.attrs}>${el.css.trimEnd()}\n${own}\n</style>` : null));
  return { html: pageOf(html), live, lost };
}

/** The place of a tag after `applyHand`, which writes in tags and texts and never adds or takes out one. */
export function sameTag(from: string, to: string, src: number): number | null {
  const a = tagsOf(from), b = tagsOf(to), i = tagAt(a, src), t = b[i];
  return i >= 0 && a.length === b.length && t && t.name === a[i]?.name && !t.close ? t.at : null;
}

/** What a press on this tag does by hand, as its attributes say. */
export function readPress(page: string, src: number): Press {
  const tags = tagsOf(page), i = tagAt(tags, src);
  if (i < 0) return {};
  const a = attrsAt(page, tags[i] as Tag), does = a.get(PRESS_ATTR), to = decode(a.get(TO_ATTR) ?? ""), ask = decode(a.get(ASK_ATTR) ?? "");
  const base = ask ? { ask } : {};
  if (does === "screen" && to) return { ...base, does, to };
  if (does === "link" && webAddress(to)) return { ...base, does, to };
  if (does !== "toggle") return base;
  const t = tags.find((x) => !x.close && (to.startsWith("#") ? attrsAt(page, x).get("id") === to.slice(1) : attrsAt(page, x).get(MARK_ATTR) === to));
  return t ? { ...base, does, target: { src: t.at, name: to.replace(/^#/, "").replace(/-/g, " ") }, ...(a.has(CLOSED_ATTR) ? { closed: true } : {}) } : base;
}

/** The look a part has by hand now. */
export function lookAt(page: string, at: At): HandLook {
  const rules = handRules(page);
  if (at.src === null) return rules.find((r) => r.sel === `html body${at.rel}`)?.look ?? {};
  const t = tagsOf(page).find((x) => x.at === at.src && !x.close);
  if (!t) return {};
  const a = attrsAt(page, t), refs = [a.get("id") ? `#${a.get("id")}` : "", a.get(MARK_ATTR) ? `[${MARK_ATTR}="${a.get(MARK_ATTR)}"]` : ""].filter(Boolean);
  return rules.find((r) => refs.some((ref) => r.sel === `html body ${ref}${at.rel}`))?.look ?? {};
}

/** Whether what the person types would last as a field's starting value: not when the script sets it. */
export function startsWith(page: string, src: number): boolean {
  const t = tagsOf(page).find((x) => x.at === src && !x.close);
  return t !== undefined && !writtenByScript(page, attrsAt(page, t).get("id"), "", "(?:value|checked)");
}

// ---- what was changed ---------------------------------------------------------------------------------------

export interface HandMade { key: string; name: string; what: string; hidden: boolean }
const LOOK_WORDS: Record<keyof HandLook, string> = { color: "text color", background: "background", size: "size", weight: "weight", pad: "room inside", around: "room around", corners: "corners", align: "alignment", width: "width", hidden: "hidden" };
const list = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const lookWords = (look: HandLook): string => (look.hidden ? "Hidden" : capital(list((Object.keys(look) as (keyof HandLook)[]).map((k) => LOOK_WORDS[k]))));

/** Every look and press that was given by hand and still stands, for the list of them. */
export function handMade(html: string): HandMade[] {
  const presses = tagsOf(html).filter((t) => !t.close).flatMap((t) => {
    const a = attrsAt(html, t);
    if (!a.has(PRESS_ATTR) && !a.has(ASK_ATTR)) return [];
    const to = decode(a.get(TO_ATTR) ?? ""), does = a.get(PRESS_ATTR);
    const what = [does === "screen" ? `opens ${to}` : does === "link" ? `opens ${to.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}` : does === "toggle" ? "shows or hides a part" : "", a.has(ASK_ATTR) ? "asks first" : ""].filter(Boolean);
    const i = tagsOf(html).findIndex((x) => x.at === t.at), words = piecesOf(html, tagsOf(html), i)[0]?.text ?? decode(a.get("aria-label") ?? "");
    return [{ key: `press ${t.at}`, name: `${t.name === "button" ? "Button" : t.name === "a" ? "Link" : "Part"}${words ? `: ${words}` : ""}`, what: capital(list(what)), hidden: false }];
  });
  return [...handRules(html).map((r) => ({ key: `look ${r.sel}`, name: r.name, what: lookWords(r.look), hidden: r.look.hidden === true })), ...presses];
}

/** The page without one of them. */
export function putBack(html: string, key: string): string {
  if (key.startsWith("look ")) return pageOf(putRules(html, handRules(html).filter((r) => `look ${r.sel}` !== key)));
  const page = pageOf(html);
  return applyHand(page, [{ k: "press", src: Number(key.slice(6)), name: "", press: {} }]).html;
}

/** The step's words in the chat, and what Builder says it did. */
export function handSays(ops: readonly HandOp[], nameOf: (op: HandOp) => string): { ask: string; say: string } {
  const by = new Map<string, Set<string>>();
  for (const op of ops) {
    const name = nameOf(op), what = by.get(name) ?? new Set<string>();
    if (op.k === "look") for (const w of Object.keys(op.look).length ? (Object.keys(op.look) as (keyof HandLook)[]).map((k) => LOOK_WORDS[k]) : ["look put back"]) what.add(w);
    else what.add(op.k === "press" ? "what a press does" : op.k === "attr" ? { placeholder: "hint", value: "starting value", checked: "starting value", selected: "starting value", required: "whether it must be filled in", type: "what it takes", inputmode: "what it takes", "aria-label": "name", alt: "description", title: "tip" }[op.attr] : "words");
    by.set(name, what);
  }
  const names = [...by.keys()];
  const ask = names.length === 1 ? `Change ${names[0]} by hand` : `Change ${names.length} parts by hand`;
  const lines = [...by].slice(0, 4).map(([name, what]) => `${capital(name.replace(/^the /, ""))}: ${list([...what])}.`);
  return { ask, say: `${lines.join(" ")}${by.size > 4 ? ` And ${by.size - 4} more.` : ""}` };
}

/** The looks of a part, for its copy: the same rules under the copy's own ids and names. */
export function copyRules(html: string, ids: ReadonlyMap<string, string>, marks: ReadonlyMap<string, string>): string {
  const rules = handRules(html), more = rules.flatMap((r) => {
    const sel = r.sel.replace(/#([A-Za-z][\w-]*)/, (all, id: string) => (ids.has(id) ? `#${ids.get(id)}` : all)).replace(/\[data-hand="([^"]*)"\]/, (all, m: string) => (marks.has(m) ? `[${MARK_ATTR}="${marks.get(m)}"]` : all));
    return sel === r.sel ? [] : [{ ...r, sel }];
  });
  return more.length ? pageOf(putRules(html, [...rules, ...more])) : html;
}

/** The page after these parts were taken out: no look or press by hand is for a part that is gone. */
export function dropRules(html: string, ids: ReadonlySet<string>, marks: ReadonlySet<string>): string {
  const rules = handRules(html), left = rules.filter((r) => { const id = /^html body #([\w-]+)/.exec(r.sel)?.[1], m = /^html body \[data-hand="([^"]*)"\]/.exec(r.sel)?.[1]; return !(id && ids.has(id)) && !(m && marks.has(m)); });
  let out = left.length < rules.length ? putRules(html, left) : html;
  for (const t of tagsOf(out).filter((x) => !x.close).reverse()) {
    const a = attrsAt(out, t), to = a.get(PRESS_ATTR) === "toggle" ? a.get(TO_ATTR) ?? "" : "";
    if (to && (to.startsWith("#") ? ids.has(to.slice(1)) : marks.has(to))) out = out.slice(0, t.at) + withAttrs(out.slice(t.at, t.end), t.name, new Map([[PRESS_ATTR, null], [TO_ATTR, null], [CLOSED_ATTR, null]])) + out.slice(t.end);
  }
  return out === html ? html : pageOf(out);
}

// ---- after the model's next change ------------------------------------------------------------------------------

/**
 * What was made by hand in `was` and is missing from `now`, put back: a model that writes the page again tends to leave the block
 * and the names on the tags out. A tag is known again by its id, or by being the only one of its kind with the same words. What the
 * model changed on purpose (a rule it rewrote, a part it took away) stays as the model has it.
 */
export function carryHand(was: string, now: string): string {
  const rules = handRules(was), before = tagsOf(was);
  const carried = before.map((t, i) => ({ t, i, a: t.close ? new Map<string, string>() : attrsAt(was, t) })).filter((x) => [...x.a.keys()].some((k) => k === MARK_ATTR || k.startsWith(`${MARK_ATTR}-`)));
  if (!rules.length && !carried.length) return now;
  let html = now;
  const cuts: { t: Tag; set: Map<string, string | null> }[] = [];
  const tags = tagsOf(html), opens = tags.map((t, i) => ({ t, i })).filter((x) => !x.t.close);
  const wordsAt = (page: string, ts: readonly Tag[], i: number) => piecesOf(page, ts, i).map((p) => p.text).join(" ");
  const have = new Set(opens.map((x) => attrsAt(html, x.t).get(MARK_ATTR)));
  for (const { t, i, a } of carried) {
    const mark = a.get(MARK_ATTR), id = a.get("id"), words = wordsAt(was, before, i), cls = a.get("class") ?? "";
    const same = opens.filter((x) => x.t.name === t.name && !cuts.some((c) => c.t === x.t));
    const one = <T,>(l: T[]) => (l.length === 1 ? l[0] : undefined);
    const to = (mark ? one(same.filter((x) => attrsAt(html, x.t).get(MARK_ATTR) === mark)) : undefined)
      ?? (id ? one(same.filter((x) => attrsAt(html, x.t).get("id") === id)) : undefined)
      ?? (mark && have.has(mark) ? undefined : one(same.filter((x) => (words ? wordsAt(html, tags, x.i) === words : cls !== "" && (attrsAt(html, x.t).get("class") ?? "") === cls))))
      // The only one of its kind before and now, with other words: the page's one heading, say.
      ?? (before.filter((x) => !x.close && x.name === t.name).length === 1 && !(mark && have.has(mark)) && opens.filter((x) => x.t.name === t.name).length === 1 ? one(same) : undefined);
    if (!to) continue;
    const has = attrsAt(html, to.t), set = new Map<string, string | null>();
    // A tag that still has one of them was seen by the model, so what it has now is meant.
    if ([...has.keys()].some((k) => k === MARK_ATTR || k.startsWith(`${MARK_ATTR}-`))) continue;
    for (const [k, v] of a) if (k === MARK_ATTR || k.startsWith(`${MARK_ATTR}-`)) set.set(k, decode(v));
    cuts.push({ t: to.t, set });
  }
  for (const c of cuts.sort((x, y) => y.t.at - x.t.at)) html = html.slice(0, c.t.at) + withAttrs(html.slice(c.t.at, c.t.end), c.t.name, c.set) + html.slice(c.t.end);
  if (rules.length && !blockOf(now)) html = putRules(html, rules);
  return html;
}

/** What the model is told when the page has changes made by hand. */
export const HAND_TEXT = `MADE BY HAND: this person changed parts of the page themselves. Their looks are the rules in <style ${HAND_ATTR}>, found by an id or by ${MARK_ATTR} on a tag, and ${PRESS_ATTR}, ${TO_ATTR}, ${CLOSED_ATTR} and ${ASK_ATTR} on a tag say what a press on it does (Mini runs them). Keep that block and those attributes as they are, unless the change is about that part.`;
export const hasHand = (html: string): boolean => html.includes(HAND_ATTR) || html.includes(`${MARK_ATTR}-`);

/** The changes at their places in another version of the page (a model's change landed meanwhile): a tag that is still there, once. */
export function moveOps(ops: readonly HandOp[], from: string, to: string): { ops: HandOp[]; lost: number } {
  const a = tagsOf(from), b = tagsOf(to);
  const place = (src: number): number | null => {
    const i = tagAt(a, src);
    if (i < 0) return null;
    const t = a[i] as Tag, raw = from.slice(t.at, t.end), id = attrsAt(from, t).get("id"), words = piecesOf(from, a, i)[0]?.text;
    const same = b.map((x, k) => ({ x, k })).filter(({ x }) => !x.close && x.name === t.name && (id ? attrsAt(to, x).get("id") === id : to.slice(x.at, x.end) === raw));
    const got = same.length > 1 ? same.filter(({ k }) => piecesOf(to, b, k)[0]?.text === words) : same;
    return got.length === 1 ? (got[0]?.x.at ?? null) : null;
  };
  const out: HandOp[] = [];
  for (const op of ops) {
    if (op.k === "code") { out.push(op); continue; }
    if (op.k === "look") { if (op.at.src === null) { out.push(op); continue; } const src = place(op.at.src); if (src !== null) out.push({ ...op, at: { ...op.at, src } }); continue; }
    const src = place(op.src);
    if (src === null) continue;
    if (op.k === "press" && op.press.target) { const target = place(op.press.target.src); if (target === null) continue; out.push({ ...op, src, press: { ...op.press, target: { ...op.press.target, src: target } } }); }
    else out.push({ ...op, src });
  }
  return { ops: out, lost: ops.length - out.length };
}

// ---- the app's own colours --------------------------------------------------------------------------------------

/** The kit's colours by their plain names, and after them the colours the app named itself. */
const KIT_COLOURS: readonly (readonly [name: string, label: string])[] = [
  ["--accent", "Accent"], ["--accent-soft", "Soft accent"], ["--text", "Text"], ["--muted", "Quiet text"], ["--card", "Card"], ["--page", "Page"], ["--border", "Line"], ["--danger", "Warning"],
];
export interface PaletteName { name: string; label: string }
export function paletteOf(html: string): PaletteName[] {
  const out = KIT_COLOURS.map(([name, label]) => ({ name, label }));
  for (const el of styleElements(html)) {
    const a = attrsOf(el.attrs);
    if (a.has(HAND_ATTR) || a.has("data-mini-bridge") || a.has("data-mini-style")) continue;
    for (const m of el.css.matchAll(/(--[a-z][\w-]{0,40})\s*:\s*(?:#[0-9a-f]{3,8}\b|(?:rgb|hsl|oklch|oklab|color-mix)a?\()/gi)) {
      const name = m[1] as string;
      if (out.length < 14 && !out.some((p) => p.name === name) && !/^--(on-|hand-)/.test(name)) out.push({ name, label: capital(name.slice(2).replace(/[-_]+/g, " ")) });
    }
  }
  return out;
}
