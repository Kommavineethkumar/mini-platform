// Arrange parts by hand (docs/design/builder-click-to-edit.md, "Arrange"): a part of the app's own markup is moved among the parts beside
// it, copied, taken out, or gets a new part after it. The page itself is written anew, so every offset after the change is another one:
// whoever asks goes on with the page and the offset that come back.
//
// A part that the app's script goes by is never moved, copied or taken out (`whyFixed`). It is told by the ids, classes and names the
// script looks up, on the part and on all that is inside it; where that cannot be known, the answer is that it stays.
// Pure: no DOM, no Preact.
import { attrsOf } from "./app/look";
import { copyRules, dropRules, MARK_ATTR, pageOf, type Tag, tagsOf, TO_ATTR } from "./hand";

export type NewPart = "heading" | "text" | "button" | "divider" | "note";
export const NEW_PARTS: readonly { kind: NewPart; label: string; icon: string }[] = [
  { kind: "heading", label: "Heading", icon: "text" }, { kind: "text", label: "Text", icon: "doc" }, { kind: "button", label: "Button", icon: "cursor" },
  { kind: "divider", label: "Divider", icon: "minus" }, { kind: "note", label: "Note", icon: "note" },
];
/** With the app's own kit and colors, so a new part looks like the ones it stands beside. */
const MARKUP: Record<NewPart, string> = {
  heading: "<h2>New heading</h2>",
  text: "<p>New text</p>",
  button: '<button type="button" class="button">New button</button>',
  divider: '<hr style="width:100%;margin:16px 0;border:0;border-top:1px solid var(--border)">',
  note: '<p style="margin:12px 0;padding:12px 14px;border-radius:10px;background:var(--accent-soft);color:var(--text)">New note</p>',
};

export type Arrange = { do: "move"; src: number; by: "up" | "down"; past: number } | { do: "copy"; src: number } | { do: "remove"; src: number } | { do: "add"; src: number; part: NewPart };
export interface Arranged { html: string; /** The part to go on with: the one that moved, the copy, the new one, or a neighbor of the one that is gone. */ src: number | null }

interface Node { at: number; openEnd: number; stop: number; name: string; parent: Node | null; kids: Node[]; /** Where it ends is not written, or something in it ends before it began. */ broken: boolean }

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
/** Never a part, and never taken along: what they hold is not markup. */
const DATA = new Set(["script", "style", "template", "title", "noscript"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "details", "dialog", "div", "dl", "fieldset", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"]);
/** What a new part may stand in. */
const HOLDS = new Set(["body", "div", "section", "main", "article", "aside", "form", "fieldset", "dialog", "details"]);

function nodesOf(page: string): Node[] {
  const all: Node[] = [], open: Node[] = [];
  for (const t of tagsOf(page) as Tag[]) {
    const top = open[open.length - 1];
    if (t.close) {
      const i = open.map((n) => n.name).lastIndexOf(t.name);
      if (i < 0) { if (top) top.broken = true; continue; }
      for (const n of open.slice(i + 1)) { n.broken = true; n.stop = t.at; }
      (open[i] as Node).stop = t.end;
      open.length = i;
      continue;
    }
    const n: Node = { at: t.at, openEnd: t.end, stop: t.end, name: t.name, parent: top ?? null, kids: [], broken: false };
    // A browser ends a paragraph where a block begins, whatever the page says.
    if (top?.name === "p" && BLOCK.has(t.name)) { top.broken = true; if (top.parent) top.parent.broken = true; }
    top?.kids.push(n);
    all.push(n);
    if (DATA.has(t.name)) { const m = new RegExp(`</${t.name}\\s*>`, "gi"); m.lastIndex = t.end; const end = m.exec(page); if (end) n.stop = end.index + end[0].length; else n.broken = true; }
    else if (!VOID.has(t.name) && !page.slice(t.at, t.end).endsWith("/>")) open.push(n);
  }
  for (const n of open) if (n.name !== "body" && n.name !== "html") n.broken = true;
  return all;
}
const inside = (n: Node): Node[] => [n, ...n.kids.flatMap(inside)];
const attrs = (page: string, n: Node) => attrsOf(page.slice(n.at + 1 + n.name.length, n.openEnd - 1));

// ---- what the script goes by ------------------------------------------------------------------------------

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script/gi;
const codeOf = (page: string) => [...page.matchAll(SCRIPT)].map((m) => m[2] ?? "").join("\n");
const safe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LOOKUP = /(?:querySelector(?:All)?|closest|matches|getElementsByTagName|\$\$?)\s*\(\s*(["'`])((?:(?!\1)[^\\\n])*)\1/g;

interface Compound { tag: string; ids: string[]; classes: string[]; names: string[] }
/** The parts of every selector in the code: `#list > .row[data-id]` has two. What is worked out as it runs may be anything. */
function lookups(code: string): Compound[] {
  const out: Compound[] = [];
  for (const m of code.matchAll(LOOKUP)) {
    const names: string[] = [], delegated = /^(?:closest|matches)/.test(m[0]);
    const text = (m[2] ?? "").replace(/\$\{[^}]*\}/g, "").replace(/\[\s*([\w-]+)[^\]]*\]/g, (_a, n: string) => `[${names.push(n.toLowerCase()) - 1}]`).replace(/::?[\w-]+(?:\([^)]*\))?/g, "");
    for (const one of text.split(/[\s>+~,]+/)) {
      const c: Compound = {
        tag: /^[a-z][\w-]*/i.exec(one)?.[0].toLowerCase() ?? "", ids: [...one.matchAll(/#([\w-]+)/g)].map((x) => x[1] as string),
        classes: [...one.matchAll(/\.([\w-]+)/g)].map((x) => x[1] as string), names: [...one.matchAll(/\[(\d+)\]/g)].map((x) => names[Number(x[1])] as string),
      };
      // "Is it a button that was pressed?" is asked of every button and goes by none of them.
      if ((c.tag && !delegated) || c.ids.length || c.classes.length || c.names.length) out.push(c);
    }
  }
  return out;
}

const FIELD = new Set(["input", "select", "textarea"]);
function neededBy(page: string, n: Node, code: string, looked: readonly Compound[]): boolean {
  const a = attrs(page, n), id = a.get("id"), classes = (a.get("class") ?? "").split(/\s+/).filter(Boolean), name = a.get("name");
  if (id && (new RegExp(`(?<![\\w-])${safe(id)}(?![\\w-])`).test(code) || [...code.matchAll(/["'`]#?([A-Za-z][\w-]*[-_])(?:["'`]\s*\+|\$\{)/g)].some((m) => id.startsWith(m[1] as string)))) return true;
  // A tab says which part it opens: `<button data-view="board">` for `<section id="board">`.
  if (id && [...page.matchAll(/\s(?:data-(?!hand)[\w-]+|aria-controls)\s*=\s*["']?#?([\w-]+)/g)].some((m) => m[1] === id)) return true;
  if (FIELD.has(n.name) && /\bFormData\b|\.elements\b/.test(code)) return true;
  if (name && new RegExp(`(?<![\\w-])${safe(name)}(?![\\w-])`).test(code)) return true;
  if (classes.some((c) => new RegExp(`(?:getElementsByClassName|classList\\.contains)\\(\\s*["'\`][^"'\`]*\\b${safe(c)}\\b`).test(code))) return true;
  for (const k of a.keys()) if (k.startsWith("data-") && !k.startsWith(MARK_ATTR) && new RegExp(`["'\`]${safe(k)}["'\`]|dataset\\.${k.slice(5).replace(/-([a-z])/g, (_x, l: string) => l.toUpperCase())}\\b`).test(code)) return true;
  return looked.some((c) => (!c.tag || c.tag === n.name) && c.ids.every((x) => x === id) && c.classes.every((x) => classes.includes(x)) && c.names.every((x) => a.has(x)));
}
/** The code goes by which part comes first, last or next. */
const BY_ORDER = /\.(?:children|childNodes|(?:first|last)(?:Element)?Child|(?:next|previous)(?:Element)?Sibling)\b/;

export const FIXED = {
  code: "Your app’s code uses this part, so it stays where it is.",
  shape: "This part is too closely tied to what is around it to be moved by hand.",
} as const;

/** Why a part cannot be moved, copied or taken out, in one sentence; null when it can. */
export function whyFixed(page: string, src: number): string | null {
  const nodes = nodesOf(page), n = nodes.find((x) => x.at === src);
  if (!n || !n.parent || n.name === "body" || n.name === "main" || DATA.has(n.name)) return FIXED.shape;
  const all = inside(n), code = codeOf(page), looked = lookups(code);
  if (all.some((x) => x.broken || DATA.has(x.name) || x.name === "iframe") || n.parent.broken || n.parent.kids.some((k) => k.broken)) return FIXED.shape;
  if (all.some((x) => neededBy(page, x, code, looked)) || (BY_ORDER.test(code) && n.parent.name !== "body" && neededBy(page, n.parent, code, looked))) return FIXED.code;
  // In the middle of a line of words, another order says something else.
  let from = n.parent.openEnd;
  for (const k of [...n.parent.kids, null]) {
    if (page.slice(from, k ? k.at : n.parent.stop).replace(/<!--[\s\S]*?-->|<\/[\w-]+\s*>/g, "").trim()) return FIXED.shape;
    if (k) from = k.stop;
  }
  return null;
}

// ---- the changes ---------------------------------------------------------------------------------------------

const TAGS = /<!--[\s\S]*?-->|<([a-zA-Z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const POINTS = ["for", "form", "list", "headers", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-details", "aria-activedescendant"];

/** A copy's own markup: no id or name of the first one is left in it, and what pointed inside the first points inside the copy. */
function copyOf(page: string, n: Node): { text: string; ids: Map<string, string>; marks: Map<string, string> } {
  const text = page.slice(n.at, n.stop), ids = new Map<string, string>(), marks = new Map<string, string>();
  const taken = { id: new Set<string>(), [MARK_ATTR]: new Set<string>() } as Record<string, Set<string>>;
  const each = (s: string, f: (a: ReadonlyMap<string, string>) => void) => { for (const m of s.matchAll(TAGS)) if (m[1]) f(attrsOf(m[2] ?? "")); };
  each(page, (a) => { for (const k of ["id", MARK_ATTR]) { const v = a.get(k); if (v) taken[k]?.add(v); } });
  const fresh = (k: string, v: string) => { const base = v.replace(/-\d+$/, ""); let i = 2; while (taken[k]?.has(`${base}-${i}`)) i++; taken[k]?.add(`${base}-${i}`); return `${base}-${i}`; };
  each(text, (a) => {
    const id = a.get("id"), mark = a.get(MARK_ATTR);
    if (id && !ids.has(id)) ids.set(id, fresh("id", id));
    if (mark && !marks.has(mark)) marks.set(mark, fresh(MARK_ATTR, mark));
  });
  const out = text.replace(TAGS, (whole, name?: string) => (!name ? whole : whole.replace(/(\s)([^\s"'>/=]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/g, (all, gap: string, key: string, eq: string, raw: string) => {
    const k = key.toLowerCase(), v = /^["']/.test(raw) ? raw.slice(1, -1) : raw, put = (x: string) => `${gap}${key}${eq}"${x}"`;
    if (k === "id") return put(ids.get(v) ?? v);
    if (k === MARK_ATTR) return put(marks.get(v) ?? v);
    if (k === TO_ATTR) return v.startsWith("#") && ids.has(v.slice(1)) ? put(`#${ids.get(v.slice(1))}`) : marks.has(v) ? put(marks.get(v) as string) : all;
    if (k === "for" && !ids.has(v)) return "";
    if (POINTS.includes(k)) return v.split(/\s+/).some((x) => ids.has(x)) ? put(v.split(/\s+/).map((x) => ids.get(x) ?? x).join(" ")) : all;
    if ((k === "href" || k === "xlink:href") && v.startsWith("#") && ids.has(v.slice(1))) return put(`#${ids.get(v.slice(1))}`);
    return /url\(#/.test(v) ? all.replace(/url\(#([\w-]+)\)/g, (u, x: string) => (ids.has(x) ? `url(#${ids.get(x)})` : u)) : all;
  })));
  return { text: out, ids, marks };
}

/** The start of the line a tag stands on, when nothing but spaces is before it. */
const indentOf = (page: string, at: number) => /(?:^|\n)([ \t]*)$/.exec(page.slice(Math.max(0, at - 200), at))?.[1];
/** Everything between is as long as it was, so a tag is found again by how many come before it. */
const again = (page: string, html: string, src: number | null): number | null => {
  if (src === null) return null;
  const i = tagsOf(page).findIndex((t) => t.at === src), a = tagsOf(page)[i], b = tagsOf(html)[i];
  return a && b && a.name === b.name && !b.close ? b.at : null;
};

/** Makes the change, or null when it may not or cannot be made. `page` is `pageOf` of the app. */
export function arrange(page: string, a: Arrange): Arranged | null {
  const n = nodesOf(page).find((x) => x.at === a.src);
  if (!n) return null;
  if (a.do !== "add" && whyFixed(page, a.src)) return null;
  const done = (html: string, src: number | null): Arranged => { const kept = pageOf(html); return { html: kept, src: again(html, kept, src) }; };
  const after = (at: Node, text: string): Arranged => {
    const pad = indentOf(page, at.at), gap = pad === undefined ? "" : `\n${pad}`;
    return done(page.slice(0, at.stop) + gap + text + page.slice(at.stop), at.stop + gap.length);
  };
  if (a.do === "add") {
    const code = codeOf(page), looked = lookups(code);
    let at: Node | null = n;
    // After the part, or after the nearest one around it that a new part may stand beside and the script does not fill.
    while (at?.parent && (at.broken || at.parent.broken || !HOLDS.has(at.parent.name) || (at.parent.name !== "body" && neededBy(page, at.parent, code, looked) && filled(page, at.parent, code)))) at = at.parent;
    return at?.parent ? after(at, MARKUP[a.part]) : null;
  }
  const kids = (n.parent as Node).kids, i = kids.indexOf(n);
  if (a.do === "copy") {
    const c = copyOf(page, n), got = after(n, c.text);
    const html = copyRules(got.html, c.ids, c.marks);
    return { html, src: again(got.html, html, got.src) };
  }
  if (a.do === "remove") {
    const near = kids.slice(i + 1).find((k) => !DATA.has(k.name)) ?? kids.slice(0, i).reverse().find((k) => !DATA.has(k.name)) ?? n.parent;
    // Its line goes with it.
    const pad = indentOf(page, n.at), from = pad === undefined ? n.at : Math.max(0, n.at - pad.length - 1);
    const next = near && near.at > n.at ? near.at - (n.stop - from) : near?.at ?? null;
    const got = done(page.slice(0, from) + page.slice(n.stop), near?.name === "body" ? null : next);
    const gone = inside(n).map((x) => attrs(page, x)), html = dropRules(got.html, new Set(gone.map((x) => x.get("id") ?? "").filter(Boolean)), new Set(gone.map((x) => x.get(MARK_ATTR) ?? "").filter(Boolean)));
    return { html, src: again(got.html, html, got.src) };
  }
  const past = kids.find((k) => k.at === a.past), j = past ? kids.indexOf(past) : -1;
  if (!past || (a.by === "up" ? j >= i : j <= i)) return null;
  const own = page.slice(n.at, n.stop), [first, last] = a.by === "up" ? [past, n] : [n, past];
  // The two trade places with what is between them left as it is.
  const between = page.slice(first.stop, last.at), other = page.slice(past.at, past.stop);
  if (Math.abs(i - j) === 1) return a.by === "up"
    ? done(page.slice(0, first.at) + own + between + other + page.slice(last.stop), first.at)
    : done(page.slice(0, first.at) + other + between + own + page.slice(last.stop), first.at + other.length + between.length);
  // Hidden parts between them stay with each other: only this one goes past.
  return a.by === "up"
    ? done(`${page.slice(0, past.at)}${own}\n${page.slice(past.at, n.at)}${page.slice(n.stop)}`, past.at)
    : done(`${page.slice(0, n.at)}${page.slice(n.stop, past.stop)}\n${own}${page.slice(past.stop)}`, past.stop - own.length + 1);
}

/** Whether the script puts parts of its own in this one, so what is added there would be written over. */
function filled(page: string, n: Node, code: string): boolean {
  const id = attrs(page, n).get("id");
  return !id || new RegExp(`["'\`]#?${safe(id)}["'\`]\\s*\\)\\s*[?!]?\\.(?:innerHTML|textContent|replaceChildren|append|prepend|insertAdjacentHTML)|(?<![\\w$])${safe(id)}\\.(?:innerHTML|textContent|replaceChildren)`).test(code) || new RegExp(`[=:]\\s*[^;,\\n]*["'\`]#?${safe(id)}["'\`]\\s*\\)\\s*[;,\\n]`).test(code);
}
