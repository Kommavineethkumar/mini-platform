// From the page to its code (the Browser's Labs `labsPartCode`): which lines of the workspace draw one part of a page. The Browser
// hands over how the page names that part (apps/browser/src/partcode/core.ts `PagePart`): its file when a development build says
// it, and its id, classes, words and labels, which are looked for here. Pure: files and the search are handed in.
//
// What crosses is untrusted. A file is only a name to look for among the workspace's own files, and words are only searched.
import type { FileGroup, SearchResult } from "../search";

export interface Named { tag: string; id?: string; classes?: string[] }
export interface PagePart extends Named {
  url: string;
  text?: string;
  attrs: Record<string, string>;
  up: Named[];
  parts: string[];
  file?: { path: string; line?: number; column?: number };
  rect?: { x: number; y: number; w: number; h: number };
  view?: { w: number; h: number };
}

const str = (v: unknown, max: number): string => (typeof v === "string" && v.length <= max && !/\p{Cc}/u.test(v) ? v : "");
const strs = (v: unknown, max: number, n: number): string[] => (Array.isArray(v) ? v.slice(0, n).map((x) => str(x, max)).filter(Boolean) : []);
const at = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : undefined);
const box = (v: unknown, keys: readonly string[]): boolean => !!v && typeof v === "object" && keys.every((k) => Number.isFinite((v as Record<string, unknown>)[k]));

function named(v: unknown): Named | null {
  const o = v as Record<string, unknown> | null, tag = o && typeof o === "object" ? str(o.tag, 41) : "";
  if (!o || !/^[a-z][a-z0-9-]*$/.test(tag)) return null;
  const id = str(o.id, 100), classes = strs(o.classes, 80, 16);
  return { tag, ...(id ? { id } : {}), ...(classes.length ? { classes } : {}) };
}

/** `params.part`, checked. Null when it is not one. */
export function parsePart(raw: unknown): PagePart | null {
  const own = named(raw), o = raw as Record<string, unknown>;
  if (!own || !/^https?:\/\/\S+$/.test(str(o.url, 2048))) return null;
  const attrs: Record<string, string> = {};
  if (o.attrs && typeof o.attrs === "object") for (const [k, v] of Object.entries(o.attrs).slice(0, 16)) { const s = str(v, 200); if (s) attrs[k] = s; }
  const f = o.file as Record<string, unknown> | undefined, path = f && typeof f === "object" ? str(f.path, 1000) : "";
  const text = str(o.text, 200);
  return {
    ...own, url: o.url as string, attrs, up: (Array.isArray(o.up) ? o.up : []).slice(0, 4).map(named).filter((x) => x !== null), parts: strs(o.parts, 60, 5),
    ...(text ? { text } : {}),
    ...(path ? { file: { path, ...(at(f?.line) ? { line: at(f?.line) } : {}), ...(at(f?.column) ? { column: at(f?.column) } : {}) } } : {}),
    ...(box(o.rect, ["x", "y", "w", "h"]) && box(o.view, ["w", "h"]) ? { rect: o.rect as PagePart["rect"], view: o.view as PagePart["view"] } : {}),
  };
}

// ---------------------------------------------------------------- the file a build names

/**
 * Which workspace file a build's path is. Builds say a full path, one from the project's folder ("src/Hero.tsx") or one from the
 * site's root ("/src/Hero.tsx"), and the project can be any folder of the workspace: the file whose path ends with the most of it.
 * More than one when several are as good: two projects side by side can both have a "src/App.tsx".
 */
export function builtFiles(path: string, files: readonly string[]): string[] {
  const want = path.split("/").filter(Boolean);
  let best: string[] = [], most = 0;
  for (const f of files) {
    const have = f.split("/");
    let n = 0;
    while (n < have.length && n < want.length && have[have.length - 1 - n] === want[want.length - 1 - n]) n++;
    // All of one of the two has to fit, so "admin/src/Hero.tsx" is never taken for "shop/src/Hero.tsx".
    if (!n || (n < have.length && n < want.length)) continue;
    if (n > most) { best = [f]; most = n; } else if (n === most) best.push(f);
  }
  return best;
}

// ---------------------------------------------------------------- what to look for

export interface Clue { say: "id" | "test id" | "label" | "words" | "class" | "address" | "part"; find: string; weight: number; /** One of what it stands in, not of its own: it says where, and not how it is styled. */ around?: boolean }
/** Classes of a utility framework ("mt-4", "text-sm", "md:flex", "bg-red-500") stand on half the lines of a project and are nobody's name. */
const VALUE = "(?:\\d.*|px|full|auto|none|screen|min|max|fit|xs|sm|md|lg|xl|base|left|right|top|bottom|center|start|end|between|around|evenly|stretch|baseline|middle|hidden|visible|scroll|clip|x|y|[xy]-\\S+|cover|contain|solid|dashed|dotted|white|black|transparent|current|inherit|primary|secondary|muted|foreground|background|accent|destructive|(?:foreground|muted|primary|secondary|card|popover|accent)-foreground|[a-z]+-\\d{2,3}(?:\\/\\d+)?|thin|light|normal|medium|semibold|bold|extrabold|tight|snug|relaxed|loose|wide|wider|tighter|pointer|default|words|all|in|out|in-out|colors|opacity|transform|shadow|disc|decimal)";
const UTILITY = new RegExp(`^(?:.*:.+|.*\\[.+\\].*|!.+|-?(?:m|p|mx|my|mt|mr|mb|ml|ms|me|px|py|pt|pr|pb|pl|ps|pe|w|h|gap|gap-x|gap-y|top|left|right|bottom|inset|z|order|col|row|cols|text|bg|border|border-[trblxy]|rounded|rounded-[trbl]{1,2}|shadow|font|leading|tracking|opacity|ring|outline|space-x|space-y|divide|divide-x|divide-y|min-w|min-h|max-w|max-h|size|basis|grow|shrink|flex|grid|grid-cols|grid-rows|col-span|row-span|duration|ease|delay|scale|rotate|translate-x|translate-y|origin|from|via|to|fill|stroke|items|justify|content|self|place-items|place-content|overflow|overflow-x|overflow-y|object|cursor|select|align|whitespace|break|list|animate|transition|line-clamp|backdrop-blur|blur|d|fs|fw|g|gx|gy|col-[a-z]{2})-${VALUE}|flex|flex-(?:row|col|wrap|nowrap)(?:-reverse)?|grid|block|inline|inline-block|inline-flex|hidden|relative|absolute|fixed|sticky|static|container|row|col|truncate|underline|uppercase|italic|active|open|show|disabled|selected|current|rounded|border|shadow|transition|grow|shrink|group|peer|btn|sr-only|antialiased)$`);
/** Names a build made up ("css-1x2y3z", "Hero_title__a8Fz2", "svelte-1tky8bj", "data-v-…"): the part a person wrote, or nothing. */
export function writtenClass(c: string): string {
  const css = /^[A-Za-z0-9]+[_-]+([A-Za-z][\w-]*?)(?:__|--)[A-Za-z0-9_-]{5,8}$/.exec(c);
  if (css?.[1]) return css[1];
  if (/^(?:css|sc|svelte|jsx|jss|emotion|astro|e)-[A-Za-z0-9]+$/.test(c)) return "";
  if (/^_([A-Za-z][\w-]*)_[a-z0-9]{4,6}_\d+$/.test(c)) return c.replace(/^_([A-Za-z][\w-]*)_[a-z0-9]{4,6}_\d+$/, "$1"); // CSS modules under Vite
  return /\d/.test(c) && /^[A-Za-z0-9]{6,}$/.test(c) && /[A-Z]/.test(c) ? "" : c;
}
const usable = (list: readonly string[] | undefined): string[] => [...new Set((list ?? []).map(writtenClass))].filter((c) => c.length > 2 && !UTILITY.test(c));
/** An id that counts ("item-42", ":r1:", "headlessui-menu-3") is made while the page runs. */
const usableId = (id: string | undefined): string => (id && id.length > 1 && !/^:|:$|\d{2,}|[-_]\d+$|«|^radix|^headlessui|^react-aria/.test(id) ? id : "");

/** What to search the workspace for, the surest first; at most eight, because each is a search. */
export function cluesOf(p: PagePart): Clue[] {
  const out: Clue[] = [], add = (say: Clue["say"], find: string | undefined, weight: number, around = false) => { if (find && find.length > 1 && !out.some((c) => c.find === find)) out.push({ say, find, weight, ...(around ? { around } : {}) }); };
  for (const k of ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa"]) add("test id", p.attrs[k], 60);
  add("id", usableId(p.id), 50);
  add("label", p.attrs["aria-label"], 34); add("label", p.attrs.placeholder, 34); add("label", p.attrs.alt, 30);
  // Words the code writes in one piece: a sentence is cut where a value could have been put in it.
  const words = p.text ? (p.text.length > 60 ? p.text.slice(0, 60).replace(/\s+\S*$/, "") : p.text) : "";
  add("words", /[\p{L}]{2}/u.test(words) ? words : "", words.length > 24 ? 40 : 30);
  add("label", p.attrs.title, 24);
  for (const c of usable(p.classes).slice(0, 3)) add("class", c, 22);
  const link = p.attrs.href || p.attrs.src;
  add("address", link && link.length > 3 && !/^https?:\/\/[^/]+\/?$/.test(link) ? link.replace(/^.*\/(?=[^/]+\.[a-z0-9]{2,5}$)/i, "") : undefined, 16);
  add("label", p.attrs.name, 14);
  if (out.length < 3) for (const u of p.up) { add("id", usableId(u.id), 12, true); for (const c of usable(u.classes).slice(0, 1)) add("class", c, 9, true); }
  return out.slice(0, 8);
}

// ---------------------------------------------------------------- where it is

export interface Place { path: string; line: number; column: number; /** The line's own text. */ text: string }
export interface Found {
  /** The lines that draw it, the likeliest first. */
  drawn: Place[];
  /** The rules that style it. */
  styled: Place[];
  /** The list of texts its words come from. */
  words: Place[];
  /** The page itself said where; otherwise it is the best match. */
  sure: boolean;
}
const STYLE = /\.(?:css|scss|sass|less|styl|pcss|postcss)$/i;
const LIST = /\.(?:json|jsonc|json5|ya?ml|po|pot|properties|strings|arb|resx|xliff?|ftl|toml|csv)$/i;
const TEST = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|cypress|spec|fixtures)\/|\.(?:test|spec|stories|cy|e2e|snap)\./i;
const MADE = /(?:^|\/)(?:dist|build|out|\.next|\.nuxt|\.svelte-kit|coverage|public\/build|vendor|storybook-static)\/|\.min\.|\.map$|(?:^|\/)(?:package-lock|pnpm-lock|yarn)\b/i;
const PROSE = /\.(?:md|markdown|txt|log|rst|svg)$/i;
const LISTED = /(?:^|\/)(?:locales?|i18n|lang|langs|messages|translations|intl)\//i;
const NEAR = 6;

interface Hit { path: string; line: number; column: number; text: string; clue: Clue }
const hitsOf = (clue: Clue, groups: readonly FileGroup[]): Hit[] =>
  groups.flatMap((g) => g.hits.map((h) => ({ path: g.path, line: h.line, column: h.col, text: h.text, clue })));

/** Whether a class or an id stands on a line as a name of its own, and not inside a longer one ("card" in "discard" or "card-title"). */
const asName = (text: string, name: string): boolean => {
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) if (!/[\w-]/.test(text[i - 1] ?? " ") && !/[\w-]/.test(text[i + name.length] ?? " ")) return true;
  return false;
};
const isRule = (text: string, name: string): boolean => new RegExp(`[.#]${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text);
const styleIn = (path: string, text: string, name: string): boolean => (STYLE.test(path) || /\.(?:vue|svelte|astro|html?)$/i.test(path)) && isRule(text, name);

/** The places the searches found, weighed: more of its names close together is likelier, and a name found everywhere says little. */
export function weigh(p: PagePart, searched: readonly { clue: Clue; groups: readonly FileGroup[] }[]): Omit<Found, "sure"> {
  const drawing: (Hit & { by: number })[] = [], styled = new Map<string, Place & { by: number }>(), words: Place[] = [];
  for (const { clue, groups } of searched) {
    const name = clue.say === "class" || clue.say === "id";
    const all = hitsOf(clue, groups).filter((h) => !MADE.test(h.path) && (!name || asName(h.text, clue.find)));
    const drawn = all.filter((h) => {
      if (name && styleIn(h.path, h.text, clue.find)) {
        if (clue.around) return false;
        const key = `${h.path}:${h.line}`, was = styled.get(key), plain = new RegExp(`^\\s*[\\w]*[.#]${clue.find}\\s*(?:,|\\{|$)`).test(h.text) ? 2 : 0;
        styled.set(key, { path: h.path, line: h.line, column: h.column, text: h.text, by: (was?.by ?? 0) + clue.weight + plain });
        return false;
      }
      if (LIST.test(h.path) || (LISTED.test(h.path) && clue.say !== "class")) { if (clue.say === "words" || clue.say === "label") words.push({ path: h.path, line: h.line, column: h.column, text: h.text }); return false; }
      return !STYLE.test(h.path) && !PROSE.test(h.path);
    });
    for (const h of drawn) drawing.push({ ...h, by: clue.weight / Math.sqrt(drawn.length) * (TEST.test(h.path) ? 0.25 : 1) });
  }
  const files = new Map<string, typeof drawing>();
  for (const h of drawing) files.set(h.path, [...(files.get(h.path) ?? []), h]);
  const spots: { place: Place; score: number }[] = [];
  for (const [path, hits] of files) {
    const own = path.replace(/^.*\//, "").replace(/\..*$/, ""), part = p.parts.indexOf(own);
    const taken = new Set<number>();
    const scored = hits.map((h) => {
      // Each name counts once, however often it is close by.
      const near = new Map<string, number>();
      for (const o of hits) { const d = Math.abs(o.line - h.line); if (d <= NEAR) near.set(o.clue.find, Math.max(near.get(o.clue.find) ?? 0, o.by * (1 - d / (NEAR * 2)))); }
      let score = [...near.values()].reduce((a, b) => a + b, 0);
      if (new RegExp(`<${p.tag}\\b`, "i").test(h.text)) score *= 1.3;
      if (part >= 0) score *= part === 0 ? 1.5 : 1.25;
      return { h, score };
    }).sort((a, b) => b.score - a.score || a.h.line - b.h.line);
    for (const { h, score } of scored) {
      if ([...taken].some((l) => Math.abs(l - h.line) <= NEAR)) continue;
      taken.add(h.line);
      spots.push({ place: { path, line: h.line, column: h.column, text: h.text }, score });
    }
  }
  spots.sort((a, b) => b.score - a.score || a.place.path.localeCompare(b.place.path));
  const top = spots[0]?.score ?? 0;
  const strip = ({ path, line, column, text }: Place): Place => ({ path, line, column, text });
  return {
    drawn: spots.filter((s) => s.score >= 5 && s.score >= top * 0.3).slice(0, 6).map((s) => s.place),
    styled: [...styled.values()].sort((a, b) => b.by - a.by || a.path.localeCompare(b.path) || a.line - b.line).slice(0, 4).map(strip),
    words: words.slice(0, 3),
  };
}

/** `"signup.cta": "Sign up"` or `cta: Sign up`: the name a list of texts gives the words, to look for in the code. */
export function keyOf(text: string): string {
  const m = /^\s*["']?([A-Za-z_][\w.-]{2,80})["']?\s*[:=]/.exec(text);
  return m?.[1] ?? "";
}

/**
 * The line the element opens on, from a line that holds one of its names: its words and its classes often stand below the tag.
 * Looks back a few lines for the tag, or for one of its components.
 */
export function openingLine(lines: readonly string[], line: number, p: PagePart): number {
  const tag = new RegExp(`<(?:${[p.tag, ...p.parts.slice(0, 1)].map((t) => t.replace(/[^\w-]/g, "")).join("|")})\\b`, "i");
  for (let n = line; n >= Math.max(1, line - 8); n--) {
    const t = lines[n - 1] ?? "";
    // Another element closed on the way up: what is above is not this one's.
    if (n < line && /<\/[\w.-]+>\s*$|\/>\s*$/.test(t)) return line;
    if (tag.test(t)) return n;
  }
  return line;
}
/** The last line of the element that opens on `line`, as far as the lines themselves show it; at most thirty. */
export function closingLine(lines: readonly string[], line: number): number {
  const open = lines[line - 1] ?? "", indent = open.length - open.trimStart().length;
  if (!open.trim() || /<\/[\w.-]+>\s*[,;)]*\s*$|\/>\s*[,;)}]*\s*$/.test(open)) return line;
  for (let n = line + 1; n <= Math.min(lines.length, line + 30); n++) {
    const t = lines[n - 1] ?? "";
    if (!t.trim()) continue;
    const at = t.length - t.trimStart().length;
    if (at < indent) return n - 1;
    if (at === indent) { if (/^\s*(?:<\/|\/>)/.test(t)) return n; if (!/^\s*(?:>|\)|\}|\])/.test(t)) return n - 1; }
  }
  return line;
}

/** The last line of the style rule that opens on `line`. */
export function ruleEnd(lines: readonly string[], line: number): number {
  let depth = 0, opened = false;
  for (let n = line; n <= Math.min(lines.length, line + 60); n++) {
    for (const c of lines[n - 1] ?? "") { if (c === "{") { depth++; opened = true; } else if (c === "}") depth--; }
    if (opened && depth <= 0) return n;
  }
  return line;
}

export interface FindDeps {
  /** Every file of the workspace, by path. */
  files: () => Promise<readonly string[]>;
  search: (query: string) => Promise<SearchResult | null>;
}
/**
 * Look for a part in the workspace. Null when the ask was overtaken. `known` hears the place as soon as the page's own word for it
 * is one file and one line, before anything is searched.
 */
export async function findPart(p: PagePart, deps: FindDeps, known: (at: Place) => void = () => {}): Promise<Found | null> {
  const clues = cluesOf(p), searched: { clue: Clue; groups: FileGroup[] }[] = [];
  const built = p.file ? builtFiles(p.file.path, await deps.files()) : [];
  if (built.length === 1 && built[0] && p.file?.line) known({ path: built[0], line: p.file.line, column: p.file.column ?? 1, text: "" });
  // What a package or a build holds draws nothing that a person here wrote.
  const search = async (q: string) => { const r = await deps.search(q); return r && { ...r, groups: r.groups.filter((g) => !/(?:^|\/)(?:node_modules|dist|\.next|\.svelte-kit|\.git)\//.test(g.path)) }; };
  // One search after another: each reads the files that hold it, and the host is shared.
  for (const clue of clues) {
    const r = await search(clue.find);
    if (!r) return null;
    searched.push({ clue, groups: r.groups });
  }
  let found = weigh(p, searched);
  // Several projects with a file of that name: the one its own words are in.
  const said = built.length > 1 ? found.drawn.find((d) => built.includes(d.path))?.path : built[0];
  // The words stand in a list of texts and the code only names them: look for that name.
  if (!found.drawn.length && !said) {
    const key = found.words.map((w) => keyOf(w.text)).find(Boolean);
    if (key) {
      const clue: Clue = { say: "words", find: key, weight: 30 }, r = await search(key);
      if (!r) return null;
      const again = weigh(p, [...searched, { clue, groups: r.groups }]);
      found = { ...again, words: found.words };
    }
  }
  if (!said) return { ...found, sure: false };
  // A build that names only the file: the best line the search found in there, else its top.
  const here = found.drawn.find((d) => d.path === said);
  const place: Place = p.file?.line ? { path: said, line: p.file.line, column: p.file.column ?? 1, text: "" } : here ?? { path: said, line: 1, column: 1, text: "" };
  return { ...found, drawn: [place, ...found.drawn.filter((d) => d !== here && !(d.path === place.path && Math.abs(d.line - place.line) <= NEAR))].slice(0, 6), sure: true };
}

// ---------------------------------------------------------------- words

const TAG_WORDS: Record<string, string> = {
  a: "Link", button: "Button", img: "Picture", svg: "Icon", input: "Field", textarea: "Field", select: "List", label: "Label", nav: "Menu", header: "Header", footer: "Footer",
  h1: "Heading", h2: "Heading", h3: "Heading", h4: "Heading", h5: "Heading", h6: "Heading", p: "Text", span: "Text", strong: "Text", em: "Text", li: "List item", ul: "List", ol: "List", table: "Table", td: "Cell", th: "Cell", tr: "Row", form: "Form", video: "Video", section: "Section", main: "Section", article: "Section",
};
/** "Button" and "Start free", as the card's title says the part. */
export function partName(p: PagePart): { kind: string; name: string } {
  const own = p.text || p.attrs["aria-label"] || p.attrs.alt || p.attrs.placeholder || p.attrs.title || "";
  const name = own || (usableId(p.id) ? `#${p.id}` : usable(p.classes)[0] ? `.${usable(p.classes)[0]}` : "");
  return { kind: TAG_WORDS[p.tag] ?? "Part", name: name.length > 48 ? `${name.slice(0, 47).trimEnd()}…` : name };
}
/** "localhost:5173/pricing". */
export const pageName = (url: string): string => { try { const u = new URL(url); return `${u.host}${u.pathname === "/" ? "" : u.pathname}`; } catch { return url; } };
