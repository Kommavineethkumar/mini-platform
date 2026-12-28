// What a change left out that nobody asked to lose (docs/design/builder-keeps-the-rest.md). A follow-up change is written by a
// model over the whole file, and nothing in it says what the model dropped on the way: a view, a button, what a button does, a
// field people filled in, the app's own styles. This compares the page before and after, sets aside what the ask itself takes
// out, and names the rest, for the engine to have put back once (engine.ts) and for the person to be told of what stayed out.
// Read from the text of the two pages, so it runs in the worker too. Pure: no DOM, no code of the app runs.
import { HAND_ATTR } from "../hand";
import { jobsOf } from "./jobs";
import { lossesBetween } from "./keeps";
import { attrsOf, styleElements } from "./look";
import { appNow } from "./plan";
import { toolsOf } from "./tools";

export interface Lost {
  kind: "view" | "saved" | "tool" | "job" | "control" | "part" | "dead" | "look";
  /** What the person had, for a sentence: "the “Export” button". */
  what: string;
  /** What is wrong, for the model, which has the file as it was in front of it. */
  told: string;
  /** What the parts around it are called, so a whole panel that went is named once. */
  within?: readonly string[];
}

// ---- reading a page -------------------------------------------------------------------------------

interface Piece {
  tag: string;
  /** Its words: a button's text, a field's label. "" for a part known only by its id. */
  text: string;
  id: string;
  /** Its `data-` attributes, which say what it is for when it has no id. */
  data: string;
  /** The attributes as written, to see whether it was wired another way. */
  attrs: string;
  /** The parts around it, and itself when it holds others: a view, a panel, a dialog. */
  within: readonly Holder[];
}
/** `names`: what its view, its label, its id and its heading call it. */
interface Holder { tag: string; id: string; names: string[]; headed: boolean }

interface Page { markup: string; script: string; pieces: Piece[]; ids: Set<string>; literals: Set<string> }

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", middot: "·", hellip: "…", times: "×" };
const plain = (html: string): string =>
  html.replace(/<(select|textarea|script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&(#?\w+);/g, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m).replace(/\s+/g, " ").trim();
const same = (s: string): string => s.toLowerCase().replace(/[\s…]+/g, " ").trim();
/** An id or a name in code as words: "export-csv", "exportCsv". */
const words = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^\p{L}\p{N}]+/gu, " ").toLowerCase().trim();

const NAMED = new Set(["button", "summary", "label", "legend", "a", "h1", "h2", "h3", "h4"]);
const ENTRY = new Set(["input", "select", "textarea"]);
const HOLDS = new Set(["section", "dialog", "form", "fieldset", "aside", "details", "article", "nav", "div"]);
const PANELS = new Set(["section", "dialog", "aside", "article", "fieldset", "details"]);
const PRESSED = new Set(["button", "summary", "a", "input", "select", "textarea", "form", "dialog", "details"]);
const MAX_TEXT = 60;
const TAG = /<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;

const cache = new Map<string, Page>();
function read(html: string): Page {
  const had = cache.get(html);
  if (had) return had;
  const scripts: string[] = [];
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_, attrs: string, body: string) => {
      // The declarations (tables, tools) are read by their own readers; only code says what is wired.
      if (!/\btype\s*=\s*["']?(?:application\/json|text\/mini)/i.test(attrs) && !/\bdata-mini-tables\b/i.test(attrs)) scripts.push(body);
      return " ";
    })
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ");
  const script = scripts.join("\n");
  const pieces: Piece[] = [];
  const ids = new Set<string>();
  const open: Holder[] = [];
  let label = { text: "", end: 0 };
  TAG.lastIndex = 0;
  for (let m = TAG.exec(markup); m; m = TAG.exec(markup)) {
    const tag = (m[2] ?? "").toLowerCase();
    if (m[1]) {
      const at = HOLDS.has(tag) ? open.map((o) => o.tag).lastIndexOf(tag) : -1;
      if (at >= 0) open.length = at;
      continue;
    }
    const attrs = attrsOf(m[3] ?? ""), id = attrs.get("id") ?? "";
    if (id) ids.add(id);
    const text = clipText(NAMED.has(tag) ? textFrom(markup, TAG.lastIndex, tag) || (attrs.get("aria-label") ?? "") : (attrs.get("aria-label") ?? (ENTRY.has(tag) ? (m.index < label.end ? label.text : attrs.get("placeholder")) : "") ?? ""));
    if (tag === "label") label = { text, end: markup.indexOf("</label", TAG.lastIndex) };
    const data = [...attrs].filter(([k]) => k.startsWith("data-") && k !== HAND_ATTR).map(([k, v]) => `${k}=${v}`).sort().join(" ");
    if (HOLDS.has(tag)) open.push({ tag, id, names: [attrs.get("data-tab") ?? "", attrs.get("aria-label") ?? "", words(id)].filter(Boolean), headed: false });
    if (text || id) {
      pieces.push({ tag, text, id, data, attrs: (m[3] ?? "").trim(), within: [...open] });
    }
    // The first heading in a panel is what people call the panel, and the box it stands in.
    if (/^h[1-4]$/.test(tag) && text) open.forEach((o, i) => { if (!o.headed && (i === open.length - 1 || PANELS.has(o.tag))) { o.names.push(text); o.headed = true; } });
  }
  // Buttons the script writes: rows of a list, a menu made when it opens. Words worked out while it runs are not known here.
  for (const m of script.matchAll(/<button\b((?:"[^"]*"|'[^']*'|[^"'>])*)>([^<$`{}]{1,60})<\/button>/gi)) {
    const attrs = m[1] ?? "", text = clipText(plain(m[2] ?? ""));
    if (text) pieces.push({ tag: "button", text, id: "", data: [...attrs.matchAll(/\b(data-[\w-]+)(?==|\s|$)/g)].map((d) => d[1]).sort().join(" "), attrs, within: [] });
  }
  const literals = new Set([...script.matchAll(/"((?:[^"\\\n]|\\.){1,60})"|'((?:[^'\\\n]|\\.){1,60})'|`([^`$\n]{1,60})`/g)].map((m) => same(m[1] ?? m[2] ?? m[3] ?? "")));
  const page: Page = { markup, script, pieces, ids, literals };
  if (cache.size > 3) cache.clear();
  cache.set(html, page);
  return page;
}

const clipText = (s: string): string => (s.length > MAX_TEXT ? "" : s);
function textFrom(markup: string, from: number, tag: string): string {
  const end = markup.toLowerCase().indexOf(`</${tag}`, from);
  return end < 0 || end - from > 2000 ? "" : plain(markup.slice(from, end));
}

const exact = (id: string): string => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const inScript = (script: string, id: string): boolean => new RegExp(`["'\`#]${exact(id)}(?![\\w-])`).test(script);
/** Whether the script itself makes an element with this id: `id="x"` in what it writes, `el.id = "x"`, `{ id: "x" }`. */
const madeIn = (script: string, id: string): boolean => new RegExp(`\\bid["']?\\s*[=:,]\\s*\\\\?["'\`]${exact(id)}["'\`\\\\]`).test(script);

// ---- what the ask itself takes out ------------------------------------------------------------------

const TAKES = /\b(?:remov\w*|delet\w*|drop\w*|hid(?:e|es|ing|den)|get(?:ting)?\s+rid|tak(?:e|es|ing)\b.{0,60}?\b(?:out|away|off)|without|no\s+longer|no\s+more|(?:do|does)(?:n'?t|\s+not)\s+(?:need|want|use)|no\s+need|replac\w*|swap\w*|instead|merg\w*|combin\w*|renam\w*|call\s+(?:it|them)|turn\w*\s+into|chang\w*|convert\w*|split\w*|cut\w*|shorten\w*|reword\w*|clear\s+out|strip\w*)\b/i;
const KEEPS = /\b(?:keep|leave|stays?|retain)\b/i;
/** The person starts again, or wants little left: what goes is what they asked for. */
const AFRESH = /\b(?:start(?:ing)?\s+(?:over|again|fresh)|from\s+scratch|redo\s+(?:it|everything|the\s+(?:whole|entire))|everything\s+(?:else\s+)?(?:except|but)|(?:remove|delete|drop|hide)\s+(?:everything|all)\s+(?:else|other|the\s+rest)|nothing\s+(?:else|but))\b/i;
const SMALL_WORDS = new Set(["the", "a", "an", "of", "to", "and", "or", "in", "on", "for", "with", "this", "that", "your", "my", "is", "it", "new"]);

const stem = (w: string): string => (w.length > 4 ? w.replace(/(?:ies|y)$/, "i").replace(/(?:es|s)$/, "") : w.length > 3 ? w.replace(/s$/, "") : w);
const allWords = (s: string): string[] => words(s).split(" ").filter(Boolean).map(stem);
/** The words that tell one name from another. A button called "New" has no other. */
const wordsOf = (s: string): string[] => {
  const all = allWords(s), telling = all.filter((w) => !SMALL_WORDS.has(w));
  return telling.length ? telling : all;
};

/** The sentences of the ask and its plan that take something out, as sets of words. */
function taken(said: string): Set<string>[] {
  return said.split(/[.;!?\n]+|\bbut\b|,?\s+(?:and\s+)?(?=\b(?:keep|leave)\b)/i).filter((s) => TAKES.test(s) && !KEEPS.test(s)).map((s) => new Set(allWords(s)));
}
/** Whether one of `names` is said in a sentence that takes something out: every word of a short name, most of a long one. */
const isTaken = (asked: readonly Set<string>[], names: readonly string[]): boolean =>
  names.some((name) => {
    const w = wordsOf(name);
    if (w.length === 0) return false;
    const need = w.length <= 2 ? w.length : Math.ceil(w.length * 0.6);
    return asked.some((sentence) => w.filter((x) => sentence.has(x)).length >= need);
  });

/** Said of how the app looks, so a changed style is what was asked for. */
export const ABOUT_LOOK = /#[0-9a-f]{3,6}\b|\b(?:look(?:s|ing)?|design|redesign|styl\w+|theme|colou?r\w*|palette|fonts?|typeface|bigger|smaller|larger|wider|narrower|taller|shorter|compact|spacious|airy|bold|padding|margin|spac\w+|round\w*|shadow|dark\w*|light\w*|bright\w*|warm\w*|calm\w*|modern|pretty|prettier|nicer|beautiful|clean\w*|tidy|polish\w*|layout|align\w*|cent(?:re|er)\w*|red|rust|orange|amber|yellow|gold(?:en)?|lime|green|olive|mint|teal|turquoise|cyan|blue|navy|indigo|violet|purple|pink|rose|coral|brown|beige|cream|gr[ae]y|silver|black|white)\b/i;

// ---- the app's own styles ---------------------------------------------------------------------------

/** The kit, the bridge, the style and what the person changed by hand are written by code, and are put back by code. */
const NOT_OWN = ["data-mini-app-kit", "data-mini-bridge", "data-mini-style", HAND_ATTR] as const;
const LOOK_PROPERTY = /^(?:color|background(?:-color|-image)?|border(?:-(?:color|radius|top|bottom|left|right|width))?|box-shadow|font(?:-(?:family|size|weight))?|letter-spacing|fill|stroke)$/;

type Rules = Map<string, Map<string, string>>;
function rulesOf(html: string): Rules {
  const rules: Rules = new Map();
  for (const el of styleElements(html)) {
    const attrs = attrsOf(el.attrs);
    if (!NOT_OWN.some((name) => attrs.has(name))) readRules(el.css.replace(/\/\*[\s\S]*?\*\//g, ""), "", rules);
  }
  return rules;
}
function readRules(css: string, context: string, into: Rules): void {
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open < 0) return;
    let depth = 1, i = open + 1;
    for (; i < css.length && depth > 0; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    const head = css.slice(css.lastIndexOf(";", open) >= at ? css.lastIndexOf(";", open) + 1 : at, open).replace(/\s+/g, " ").trim(), body = css.slice(open + 1, i - 1);
    at = i;
    if (/^@(?:media|supports|container|layer)\b/i.test(head)) readRules(body, `${context}${head.toLowerCase()} `, into);
    else if (head) {
      const set = /^@/.test(head) ? new Map([["", body.replace(/\s+/g, " ").trim()]]) : declarations(body);
      for (const one of head.split(/,(?![^(]*\))/)) {
        const key = `${context}${one.replace(/\s*([>+~])\s*/g, "$1").trim()}`, had = into.get(key);
        into.set(key, had ? new Map([...had, ...set]) : set);
      }
    }
  }
}
const declarations = (body: string): Map<string, string> =>
  new Map(body.split(/;(?![^(]*\))/).map((d) => d.split(/:([\s\S]*)/)).filter((d) => d[0]?.trim() && d[1] !== undefined).map((d) => [(d[0] ?? "").trim().toLowerCase(), (d[1] ?? "").replace(/\s+/g, " ").trim()]));

/** Below this, a rule more or less is part of doing the change. */
const MIN_LOOK_CHANGES = 3;
const MAX_RULES_TOLD = 12;

function lostLook(before: string, after: string, now: Page): Lost | null {
  const was = rulesOf(before), is = rulesOf(after);
  if (was.size === 0) return null;
  const used = (selector: string) => [...selector.replace(/^(?:@[^{]*? )?/, "").matchAll(/[.#]([a-z_][\w-]*)/gi)].every(([, name]) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(now.markup) || new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(now.script));
  const told: string[] = [];
  let weight = 0;
  for (const [key, set] of was) {
    const other = is.get(key);
    const write = (d: Iterable<[string, string]>) => `${key} { ${[...d].map(([p, v]) => (p ? `${p}: ${v}` : v)).join("; ")} }`;
    if (!other) {
      if (!used(key)) continue;
      told.push(write(set));
      // One rule that draws a whole card counts for more than a hover.
      weight += Math.min(3, Math.ceil(set.size / 3));
      continue;
    }
    const moved = [...set].filter(([p, v]) => (LOOK_PROPERTY.test(p) || p.startsWith("--")) && other.get(p) !== v);
    if (moved.length === 0) continue;
    told.push(write(moved));
    weight += moved.some(([p]) => p.startsWith("--")) ? MIN_LOOK_CHANGES : 1;
  }
  if (weight < MIN_LOOK_CHANGES) return null;
  return {
    kind: "look",
    what: "the look of some parts",
    told: `The app's own styles changed, though the change is not about its look. These were there and are gone or read another way now:\n${told.slice(0, MAX_RULES_TOLD).join("\n")}${told.length > MAX_RULES_TOLD ? `\n(and ${told.length - MAX_RULES_TOLD} more)` : ""}`,
  };
}

// ---- the comparison ---------------------------------------------------------------------------------

const FIELDS = new Set(["label", "input", "select", "textarea", "legend"]);
const isTab = (c: Piece): boolean => /\brole\s*=\s*["']?tab\b/i.test(c.attrs);
const kindWord = (tag: string): string => (tag === "a" ? "link" : FIELDS.has(tag) ? "field" : /^h\d$/.test(tag) ? "part" : tag === "button" ? "button" : "part");
const quoted = (s: string): string => `“${s}”`;
const partCalled = (heading: string): string => `the ${quoted(heading)} part`;
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

export interface AskedFor {
  /** The person's words, with the plan of the change when it has one. */
  said: string;
  /** The change moved the app to another layout or style, so its look is meant to differ. */
  restyled?: boolean;
}

/** What `before` had that `after` has not, leaving out what the ask takes out. Empty when the rest of the app is all there. */
export function lostBetween(before: string, after: string, { said, restyled }: AskedFor): Lost[] {
  if (before === after || AFRESH.test(said)) return [];
  const asked = taken(said), was = read(before), now = read(after), out: Lost[] = [];
  const add = (kind: Lost["kind"], what: string, told: string, within?: readonly string[]) => { if (!out.some((l) => l.told === told)) out.push({ kind, what, told, ...(within?.length ? { within } : {}) }); };

  const viewsOf = (p: Page) => [...p.markup.matchAll(/<section\b[^>]*\bdata-tab=["']([^"'<>]{1,40})["']/gi)].map((m) => m[1] ?? "");
  const views = new Set(viewsOf(now).map(same)), goneViews = viewsOf(was).filter((v) => !views.has(same(v)));
  for (const v of goneViews) if (!isTaken(asked, [v])) add("view", `the ${v} view`, `The view "${v}" is gone.`);

  for (const loss of lossesBetween(before, after)) {
    const [field = "", table = ""] = [...loss.keep.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
    // A list that was asked to go takes its fields with it, and a field is asked for by its own name.
    if (!isTaken(asked, [field.replace(/^app:/, ""), ...(/^Keep the table/.test(loss.keep) ? [table] : [])])) add("saved", lower(loss.what), `What people saved would no longer be read: ${lower(loss.what)}. ${loss.keep}`);
  }
  const tools = new Set(toolsOf(after).map((t) => t.id)), jobs = new Set(jobsOf(after).map((j) => j.id));
  for (const t of toolsOf(before)) if (!tools.has(t.id) && !isTaken(asked, [t.title, t.id])) add("tool", `what Mini's Agent could do: ${lower(t.title)}`, `The tool "${t.id}" is gone.`);
  for (const j of jobsOf(before)) if (!jobs.has(j.id) && !isTaken(asked, [j.title, j.id])) add("job", `the scheduled job ${quoted(j.title)}`, `The scheduled job "${j.id}" is gone.`);

  const keyOf = (c: Piece) => `${isTab(c) ? "tab:" : ""}${same(c.text)}`; // a tab is not the heading it opens
  const count = (p: Page) => { const n = new Map<string, number>(); for (const c of p.pieces) if (c.text) n.set(keyOf(c), (n.get(keyOf(c)) ?? 0) + 1); return n; };
  const had = count(was), has = count(now);
  const fresh = now.pieces.filter((c) => c.text && !had.has(keyOf(c)));
  const lately = new Set(now.ids);
  const goneView = new Set(goneViews.map(same));
  // A part that is still there does not excuse what went from inside it.
  const there = new Set([...now.pieces.flatMap((p) => p.within.flatMap((h) => h.names)).map(same), ...views]);
  const left = (h: Holder) => (h.id ? !lately.has(h.id) && !madeIn(now.script, h.id) : h.names.length > 0 && !h.names.some((n) => there.has(same(n))));
  const seen = new Set<string>();
  // The same tag with other words, between the same neighbours: it was reworded where it stands.
  const known = (p: Piece | undefined) => (p ? `${p.tag}#${p.id}:${same(p.text)}` : "");
  const spots = new Set(now.pieces.map((p, i) => [known(now.pieces[i - 1]), `${p.tag} ${p.attrs}`, known(now.pieces[i + 1])].join("\n")));
  const reworded = (c: Piece, i: number) => spots.has([known(was.pieces[i - 1]), `${c.tag} ${c.attrs}`, known(was.pieces[i + 1])].join("\n"));
  for (const [i, c] of was.pieces.entries()) {
    const key = keyOf(c), names = [c.text, words(c.id)].filter(Boolean), holders = c.within.filter(left), within = holders.flatMap((h) => h.names), inside = c.within.at(-1)?.names.at(-1);
    // Inside a part that was asked to go, or in a view already named above.
    if (within.some((w) => goneView.has(same(w))) || isTaken(asked, [...names, ...within])) continue;
    const label = c.text ? `the ${quoted(c.text)} ${isTab(c) ? "tab" : kindWord(c.tag)}` : "";
    if (c.id && lately.has(c.id)) {
      // Still on the page, but what its code did is not there any more.
      const twin = now.pieces.find((x) => x.id === c.id);
      if (PRESSED.has(c.tag) && inScript(was.script, c.id) && !inScript(now.script, c.id) && twin?.attrs === c.attrs)
        add("dead", c.text ? `what the ${quoted(c.text)} ${kindWord(c.tag)} does` : `what ${words(c.id)} does`, `The ${c.tag} with id "${c.id}"${c.text ? ` ("${c.text}")` : ""} is still there, but the script that used it is gone.`);
      continue;
    }
    if (c.id && madeIn(now.script, c.id)) continue; // the script makes it now
    if (!c.text) {
      // Said of the outermost part only: what was in it went with it.
      if (inScript(was.script, c.id) && !holders.some((h) => h.id && h.id !== c.id)) add("part", "", `The ${c.tag} with id "${c.id}", which the script filled in, is gone${inside ? ` (it was in "${inside}")` : ""}.`, within);
      continue;
    }
    if (seen.has(key) || (has.get(key) ?? 0) >= (had.get(key) ?? 0) || (now.literals.has(key) && !was.literals.has(key))) continue;
    // One of several buttons with the same words, and none of them known by an id: the others still do it.
    if ((has.get(key) ?? 0) > 0 && !c.id) continue;
    const w = wordsOf(c.text);
    if (fresh.some((f) => kindWord(f.tag) === kindWord(c.tag) && ((c.data !== "" && f.data === c.data) || (w.length > 0 && w.filter((x) => wordsOf(f.text).includes(x)).length >= Math.max(1, w.length / 2)))) || reworded(c, i)) continue; // said in other words now
    seen.add(key);
    add(/^h\d$/.test(c.tag) ? "part" : "control", label, `The ${c.tag} "${c.text}"${c.id ? ` (id "${c.id}")` : ""} is gone${inside ? ` (it was in "${inside}")` : ""}.`, within);
  }

  if (!restyled && !ABOUT_LOOK.test(said)) {
    const look = lostLook(before, after, now);
    if (look) out.push(look);
  }
  return out;
}

/** The most that one request for putting things back lists. */
const MAX_TOLD = 20;
export const lostForModel = (lost: readonly Lost[]): string =>
  [...lost.slice(0, MAX_TOLD).map((l) => `- ${l.told}`), ...(lost.length > MAX_TOLD ? [`- and ${lost.length - MAX_TOLD} more like these`] : [])].join("\n");

const MAX_SAID = 4;
/**
 * What the person is told of, in a few words each, the largest first. `settled`: the model looked and says that the change needs
 * it so. Then only what a person would look for is named, and no longer how a part is drawn or wired.
 */
export function lostForPeople(lost: readonly Lost[], settled = false): string[] {
  const order: Lost["kind"][] = ["view", "saved", "tool", "job", "control", "dead", "part", "look"];
  // A panel that went with all that was in it is one thing to the person.
  const panels = lost.filter((l) => l.kind === "part" && l.what).map((l) => l.what), panelOf = (l: Lost) => panels.find((p) => p !== l.what && l.within?.some((w) => p === partCalled(w)));
  const whole = new Set(lost.map(panelOf).filter(Boolean));
  const at = (l: Lost) => (whole.has(l.what) ? 1 : order.indexOf(l.kind));
  const all = [...new Set(lost.filter((l) => l.what && !panelOf(l) && !(settled && ["dead", "part", "look"].includes(l.kind) && !whole.has(l.what))).sort((a, b) => at(a) - at(b)).map((l) => l.what))];
  return all.length > MAX_SAID ? [...all.slice(0, MAX_SAID - 1), `${all.length - MAX_SAID + 1} more things`] : all;
}

// ---- what is there, for the prompt ------------------------------------------------------------------

const MAX_LISTED = 40;
/** The parts of the app a change leaves alone unless it names them, one line for each kind. "" for a page with none. */
export function partsNow(html: string): string {
  const { pieces } = read(html);
  const named = (test: (tag: string) => boolean) => [...new Map(pieces.filter((p) => p.text && test(p.tag)).map((p) => [same(p.text), p.text])).values()].slice(0, MAX_LISTED).join(" | ");
  const holds = appNow(html).split("\n").slice(1);
  const buttons = named((t) => t === "button" || t === "summary"), entries = named((t) => FIELDS.has(t)), heads = named((t) => /^h[1-4]$/.test(t));
  return [...holds, heads && `Headings: ${heads}`, buttons && `Buttons: ${buttons}`, entries && `Fields and filters: ${entries}`].filter(Boolean).join("\n");
}
