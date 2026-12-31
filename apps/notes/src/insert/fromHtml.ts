// What was copied from a web page, a mail or a document, as a note writes it: headings, lists, links, bold words, quotes, code
// and tables. The page is only read, in a document of its own where nothing loads or runs; pictures are left out. Answers null
// when there is nothing the plain text would lose, so an ordinary paste stays one.
import { safeUrl } from "../core";
import { formulaIn, langOf, richIn } from "../rich/fromPage";

/** The longest page looked at: past it the text is pasted plain. */
export const HTML_MAX = 2_000_000;
/** Deeper than any page a person reads; past it only the words are taken. */
const DEEPEST = 200;

const SKIP = "script,style,head,title,meta,link,template,noscript,svg,img,picture,video,audio,canvas,iframe,object,select,textarea,button";
const BLOCK = "p,div,section,article,header,footer,main,aside,nav,figure,figcaption,address,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,table,tr,caption,hr,dl,dt,dd,details,summary,form,fieldset";

/** `line`: one line among others (a `div`), next to the ones around it; everything else stands clear of its neighbours. `item`: an item Word wrote as a paragraph or a list of its own, next to the other items. */
interface Piece { text: string; line: boolean; item?: true }
interface Marks { bold?: boolean; em?: boolean; struck?: boolean; link?: boolean; /** Inside a table: what is marked there does not make a paste a formatted one. */ cell?: boolean }

const styleOf = (el: Element): string => (el.getAttribute("style") ?? "").toLowerCase();
const weightOf = (el: Element): boolean | undefined => {
  const w = /font-weight:\s*(\w+)/.exec(styleOf(el))?.[1];
  return w === undefined ? undefined : /^bold/.test(w) || Number(w) >= 600;
};
const slantOf = (el: Element): boolean | undefined => {
  const s = /font-style:\s*(\w+)/.exec(styleOf(el))?.[1];
  return s === undefined ? undefined : s === "italic";
};
/** The level of a paragraph that Word means as an item of a list, from 0: it says so in its style alone. */
const wordLevel = (el: Element): number | null => {
  const level = el.tagName === "P" ? /mso-list:\s*l\d+\s+level(\d)/.exec(styleOf(el))?.[1] : undefined;
  return level === undefined ? null : Number(level) - 1;
};
/** How far in an item stands in a page Notes made, which has one flat list and says it in the item's style. */
const inwards = (li: Element): number => { const px = Number(/^margin-left:(\d+)px$/.exec(styleOf(li).trim())?.[1] ?? 0); return px % 18 ? 0 : Math.min(px / 18, 6); };
/** A box a mail or a document has no way to draw stands there as a character: Notes copies its own to-dos so, too. */
const DRAWN_BOX = /^([\u2610\u2611\u2612])[\ufe0e\ufe0f]?\s+/;
const hidden = (el: Element): boolean => el.matches(SKIP) || el.hasAttribute("hidden") || /display:\s*none/.test(styleOf(el));

/** `words` between `mark`s, which have to touch them; words over two lines, or that hold the mark themselves, stay plain. */
function between(words: string, mark: string): string {
  const inner = words.trim();
  if (!inner || inner.includes("\n") || inner.includes(mark.charAt(0))) return words;
  const at = words.indexOf(inner);
  return `${words.slice(0, at)}${mark}${inner}${mark}${words.slice(at + inner.length)}`;
}

/** Counted from the end: a pattern would look through a long run of empty lines once for each of them. */
function withoutEndLines(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 10) end--;
  return text.slice(0, end);
}

class Reader {
  /** Something a plain paste would lose was found, outside a table. */
  kept = false;
  /** How far each level of a list that Word writes as paragraphs has counted. */
  private counted: number[] = [];

  private mark(words: string, mark: string, c: Marks): string {
    const made = between(words, mark);
    if (made !== words && !c.cell) this.kept = true;
    return made;
  }

  /** Words in a line. A line break in the page is one here; every other run of space is one space. */
  inline(node: Node, c: Marks, deep = 0): string {
    if (node.nodeType === 3) return (node.textContent ?? "").replace(/\s+/g, " ");
    if (node.nodeType !== 1) return "";
    const el = node as Element, tag = el.tagName.toLowerCase();
    const tex = formulaIn(el);
    if (tex !== null) { if (!c.cell) this.kept = true; return ` $${tex.replace(/\s*\n\s*/g, " ")}$ `; }
    if (hidden(el)) return "";
    if (tag === "br") return "\n";
    if (deep > DEEPEST) return (el.textContent ?? "").replace(/\s+/g, " ");
    const words = (more: Marks = {}) => [...el.childNodes].map((n) => this.inline(n, { ...c, ...more }, deep + 1)).join("");
    if (tag === "code" || tag === "kbd" || tag === "samp") return this.mark((el.textContent ?? "").replace(/\s+/g, " "), "`", c);
    if (tag === "a" && !c.link) {
      const url = safeUrl(el.getAttribute("href")), label = words({ link: true });
      const said = label.trim();
      if (!url || !said) return label;
      if (said === url || said === url.replace(/^https?:\/\/|\/$/g, "") || said === url.replace(/\/$/, "")) return label.replace(said, () => url);
      if (!c.cell) this.kept = true;
      const at = label.indexOf(said);
      return `${label.slice(0, at)}[${said.replace(/\s*\n\s*/g, " ").replace(/\[/g, "(").replace(/\]/g, ")")}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})${label.slice(at + said.length)}`;
    }
    if (el.matches("span[data-wiki]")) {
      const title = this.tidy(el.textContent ?? "");
      if (title && title.length <= 200 && !/[[\]|\n]/.test(title)) { if (!c.cell) this.kept = true; return `[[${title}]]`; }
    }
    const bold = weightOf(el) ?? (tag === "b" || tag === "strong");
    const em = slantOf(el) ?? (tag === "i" || tag === "em");
    const struck = tag === "s" || tag === "del" || tag === "strike" || /line-through/.test(styleOf(el));
    // One mark at a time: a note has no way to write two on the same words.
    if (!c.bold && !c.em && !c.struck) {
      if (bold) return this.mark(words({ bold: true }), "**", c);
      if (em) return this.mark(words({ em: true }), "*", c);
      if (struck) return this.mark(words({ struck: true }), "~~", c);
    }
    return words();
  }

  private tidy(text: string): string { return text.replace(/ *\n */g, "\n").replace(/ {2,}/g, " ").trim(); }

  /** The pieces inside `el`, in order. */
  pieces(el: Element, c: Marks = {}, deep = 0): Piece[] {
    const out: Piece[] = [];
    let run = "";
    const line = el.tagName === "DIV" || el.tagName === "LI" || el.tagName === "BODY";
    const end = (always = false) => {
      const text = this.tidy(run);
      if (text || always) out.push({ text, line });
      run = "";
    };
    for (const n of el.childNodes) {
      const child = n.nodeType === 1 ? n as Element : null;
      const own = child && deep < DEEPEST ? this.rich(child, c, deep) : null;
      if (own !== null) { end(); if (own) out.push({ text: own, line: false }); continue; }
      if (child && hidden(child)) continue;
      // A bold or a link around whole paragraphs only holds them.
      if (child && deep < DEEPEST && (child.matches(BLOCK) || child.querySelector(BLOCK))) { end(); out.push(...this.block(child, c, deep + 1)); }
      else run += this.inline(n, c, deep);
    }
    // A line with nothing but a break in it is an empty line.
    end(el.tagName === "DIV" && out.length === 0 && run.includes("\n"));
    return out;
  }

  /** A box, a part that folds, a diagram or a formula of its own line (rich/fromPage.ts); null for anything else, "" for one with nothing in it. */
  private rich(el: Element, c: Marks, deep: number): string | null {
    const found = richIn(el);
    if (!found) return null;
    const text = found.k === "box" ? [`> [!${found.word}]${found.fold}${found.title ? ` ${this.tidy(found.title)}` : ""}`, ...(join(found.body.flatMap((b) => this.pieces(b, c, deep + 1))) || "").split("\n").filter((l, i, all) => l || all.length > 1 && i).map((l) => (l ? `> ${l}` : ">"))].join("\n") : found.text;
    if (text && !c.cell) this.kept = true;
    return text;
  }

  private block(el: Element, c: Marks, deep: number): Piece[] {
    const tag = el.tagName.toLowerCase();
    const one = (text: string): Piece[] => (text.trim() ? [{ text, line: false }] : []);
    const level = /^h([1-6])$/.exec(tag)?.[1];
    if (level) {
      const text = this.tidy(this.inline(el, { ...c, bold: true }, deep)).replace(/\n+/g, " ");
      if (text && !c.cell) this.kept = true;
      return one(text && `${"#".repeat(Number(level))} ${text}`);
    }
    if (tag === "ul" || tag === "ol") {
      // Word on the web writes every item as a list of its own, and its level beside it.
      const level = Number(el.firstElementChild?.getAttribute("data-aria-level")), own = level > 0;
      const items = this.items(el, c, deep, own ? Math.min(level, 9) - 1 : 0);
      if (items.length && !c.cell) this.kept = true;
      return items.length ? [{ text: items.join("\n"), line: false, ...(own ? { item: true as const } : {}) }] : [];
    }
    const item = wordLevel(el);
    if (item !== null) return this.wordItem(el, item, c, deep);
    // A table that is none here still has its cells apart, and each of its rows on a line.
    if (tag === "tr" && !el.querySelector(BLOCK)) {
      const text = [...el.children].filter((td) => !hidden(td)).map((td) => this.tidy(this.inline(td, c, deep))).filter(Boolean).join(" ");
      return text ? [{ text, line: true }] : [];
    }
    if (tag === "hr") return one("---");
    if (tag === "pre") {
      const text = withoutEndLines((el.textContent ?? "").replace(/\r\n?/g, "\n").replace(/^\n/, ""));
      const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
      if (text.trim() && !c.cell) this.kept = true;
      return one(text.trim() && `${fence}${langOf(el)}\n${text}\n${fence}`);
    }
    if (tag === "blockquote") {
      const text = join(this.pieces(el, c, deep));
      if (!text) return [];
      if (!c.cell) this.kept = true;
      return one(text.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n"));
    }
    if (tag === "table") {
      const table = this.table(el, deep);
      const caption = [...el.children].find((n) => n.tagName === "CAPTION" && !hidden(n));
      if (table) return [...(caption ? this.pieces(caption, c, deep + 1) : []), ...one(table)];
    }
    return this.pieces(el, c, deep);
  }

  /** A paragraph of Word's with its mark ("·", "o", "2.", "b)") in front, as an item of a list. */
  private wordItem(el: Element, level: number, c: Marks, deep: number): Piece[] {
    const own = el.cloneNode(true) as Element, sign = [...own.querySelectorAll("[style]")].find((s) => /mso-list:\s*ignore/.test(styleOf(s)));
    const mark = sign?.textContent?.trim() ?? "";
    sign?.remove();
    const text = this.tidy(this.inline(own, c, deep)).replace(/\n+/g, `\n${"  ".repeat(level + 1)}`);
    if (!text) return [];
    if (!c.cell) this.kept = true;
    this.counted.length = level + 1;
    const counts = /^\(?[\da-z]{1,5}[.)]$/i.test(mark), n = counts ? Number(/\d+/.exec(mark)?.[0] ?? (this.counted[level] ?? 0) + 1) : 0;
    this.counted[level] = n;
    const box = counts ? null : DRAWN_BOX.exec(text);
    return [{ text: `${"  ".repeat(level)}${counts ? `${n}.` : box ? `- [${box[1] === "\u2610" ? " " : "x"}]` : "-"} ${text.slice(box?.[0].length ?? 0)}`, line: false, item: true }];
  }

  /** The lines of a list, two spaces in for each level. */
  private items(list: Element, c: Marks, deep: number, level: number): string[] {
    const ordered = list.tagName === "OL";
    let n = Number(list.getAttribute("start") ?? 1) || 1;
    const out: string[] = [];
    if (deep > DEEPEST) return out;
    for (const li of list.children) {
      if (hidden(li)) continue;
      // Some documents put the inner list beside the item it belongs to, not in it.
      if (li.matches("ul,ol")) { out.push(...this.items(li, c, deep + 1, level + 1)); continue; }
      const inner: string[] = [];
      const own = li.cloneNode(true) as Element;
      for (const sub of [...own.querySelectorAll("ul,ol")]) {
        if (!own.contains(sub)) continue;
        inner.push(...this.items(sub, c, deep + 1, level + 1));
        sub.remove();
      }
      const box = own.querySelector('input[type="checkbox"]');
      const ticked = box ? box.hasAttribute("checked") : li.getAttribute("role") === "checkbox" ? li.getAttribute("aria-checked") === "true" : null;
      // A page Notes made writes the number of an item, and how far in it stands, beside its words.
      const marker = own.matches(".num") ? [...own.children].find((s) => s.matches("span.marker")) : undefined, said = Number.parseInt(marker?.textContent ?? "", 10);
      marker?.remove();
      const words = join(this.pieces(own, c, deep + 1)).split(/\n+/).filter(Boolean);
      const drawn = ticked === null ? DRAWN_BOX.exec(words[0] ?? "") : null, done = drawn ? drawn[1] !== "\u2610" : ticked;
      if (drawn) words[0] = (words[0] ?? "").slice(drawn[0].length);
      if (!words.length && !inner.length) continue;
      const indent = "  ".repeat(level + inwards(li));
      const mark = done === null ? (Number.isFinite(said) ? `${said}. ` : ordered ? `${n}. ` : "- ") : `- [${done ? "x" : " "}] `;
      n++;
      out.push(`${indent}${mark}${words[0] ?? ""}`, ...words.slice(1).map((w) => `${indent}  ${w}`), ...inner);
    }
    return out;
  }

  /** A table of words, or null for one a page or a mail uses to lay itself out. */
  private table(el: Element, deep: number): string | null {
    if (el.querySelector("table,ul,ol,blockquote,pre,h1,h2,h3,h4,h5,h6")) return null;
    const rows = laidOut([...el.querySelectorAll("tr")].map((tr) => [...tr.children].filter((td) => td.matches("td,th") && !hidden(td))));
    const width = rows[0]?.length ?? 0;
    if (rows.length < 2 || width < 2 || rows.some((r) => r.length !== width)) return null;
    const lines = rows.map((r) => `| ${r.map((td) => (td ? join(this.pieces(td, { cell: true }, deep + 1)) : "").replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")).join(" | ")} |`);
    return [lines[0], `|${" --- |".repeat(width)}`, ...lines.slice(1)].join("\n");
  }
}

/** Each row with its cells where they are seen: one that goes over several stands in the first, and the others are empty. */
function laidOut(rows: Element[][]): (Element | null)[][] {
  const out: (Element | null)[][] = rows.map(() => []), over = (td: Element, name: string, most: number): number => Math.min(most, Math.max(1, Number(td.getAttribute(name)) || 1));
  for (const [y, cells] of rows.entries()) {
    let x = 0;
    for (const td of cells) {
      while (out[y]?.[x] !== undefined) x++;
      const wide = over(td, "colspan", 100), high = over(td, "rowspan", rows.length - y);
      for (let dy = 0; dy < high; dy++) for (let dx = 0; dx < wide; dx++) { const row = out[y + dy]; if (row) row[x + dx] = dx || dy ? null : td; }
      x += wide;
    }
  }
  return out;
}

/** Lines stay next to each other; anything else has an empty line on both sides. */
function join(pieces: Piece[]): string {
  let out = "", was: Piece | undefined;
  for (const p of pieces) { out += (was ? ((was.line && p.line) || (was.item && p.item) ? "\n" : "\n\n") : "") + p.text; was = p; }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

/** Code from an editor comes as coloured lines in its own font: the plain text is what is wanted. */
const fromCodeEditor = (doc: Document): boolean => [...doc.body.querySelectorAll("[style]")].slice(0, 3).some((el) => /white-space:\s*pre/.test(styleOf(el)) && /monospace|menlo|monaco|consolas|courier/.test(styleOf(el)));

/** One line that is all bold, all a heading and so on: the words were wanted, not how the page dressed them. */
const DRESSED = /^(?:#{1,6} [^\n]*|(\*\*|\*|~~|`)[^\n*~`]*\1)$/;

/** Everything `body` says as Markdown, plain words too: for a page that becomes a whole note (bring/html.ts). */
export const markdownOf = (body: Element): string => join(new Reader().pieces(body));

/** The Markdown for copied `html`, or null when plain text says as much. */
export function markdownFromHtml(html: string): string | null {
  if (!html || html.length > HTML_MAX || typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc.body || fromCodeEditor(doc)) return null;
  const reader = new Reader();
  const text = join(reader.pieces(doc.body));
  return text && reader.kept && !DRESSED.test(text) ? text : null;
}
