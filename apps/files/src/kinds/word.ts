// The words of a Word document as blocks a page can be made of: headings, paragraphs with their numbers as Word writes them ("4.2",
// "(a)"), bullets, tables, notes at the foot. Layout is left behind. Reads through pack.ts; makes no HTML.
import { attr, clean, first, flag, kids, PackError, type Pack, type Rel, relId } from "./pack";

export interface Run { text: string; b?: true; i?: true; u?: true; s?: true; /** Raised (a note's number) or lowered. */ v?: "sup" | "sub"; /** Where a link would lead: shown, never followed. */ to?: string; /** Said for something that is not drawn. */ gone?: true }
export type Block =
  | { t: "heading"; level: number; mark?: string; runs: Run[] }
  | { t: "para"; runs: Run[] }
  /** One line of a list: `mark` is its number as Word writes it, or nothing for a bullet. */
  | { t: "item"; level: number; mark?: string; runs: Run[] }
  | { t: "table"; rows: Cell[][] }
  /** Words in a frame of their own (a text box). */
  | { t: "box"; blocks: Block[] };
export interface Cell { head?: true; across?: number; down?: number; blocks: Block[] }
export interface WordDoc { blocks: Block[]; notes: { mark: string; blocks: Block[] }[]; words: number; /** Lines that did not fit. */ cut: boolean; hidden: boolean; changes: boolean }

export const MAX_BLOCKS = 6000;
const MAX_DEEP = 6, MAX_ACROSS = 60;

type Look = { b?: boolean; i?: boolean; hidden?: boolean };
interface Style { base?: string; /** A table style that makes something of its first row. */ firstRow?: true; heading?: number; title?: boolean; numId?: string; level?: number; look: Look }
interface Level { fmt: string; text: string; start: number; legal: boolean; /** The paragraph style that is this level, whoever names no level. */ style?: string }

const lookOf = (pr: Element | undefined): Look => {
  const b = flag(first(pr, "b")), i = flag(first(pr, "i")), hidden = flag(first(pr, "vanish"));
  return { ...(b === undefined ? {} : { b }), ...(i === undefined ? {} : { i }), ...(hidden === undefined ? {} : { hidden }) };
};

/** The styles, each with what it takes from the ones it is based on. */
function readStyles(root: Element | undefined): (id: string | undefined) => Style {
  const own = new Map<string, Style>(), whole = new Map<string, Style>();
  for (const el of kids(root, "style")) {
    const id = attr(el, "styleId");
    if (!id) continue;
    // Word keeps these names in English in every language, whatever the menu shows.
    const name = (attr(first(el, "name"), "val") ?? "").toLowerCase(), numbered = /^heading (\d)$/.exec(name), pPr = first(el, "pPr"), out = attr(first(pPr, "outlineLvl"), "val"), numPr = first(pPr, "numPr");
    const level = Number(attr(first(numPr, "ilvl"), "val") ?? Number.NaN), look = lookOf(first(el, "rPr"));
    own.set(id, {
      base: attr(first(el, "basedOn"), "val"), look, ...(kids(el, "tblStylePr").some((part) => attr(part, "type") === "firstRow") ? { firstRow: true as const } : {}),
      ...(numbered ? { heading: Number(numbered[1]) } : name === "title" ? { title: true } : out && /^[0-5]$/.test(out) ? { heading: Number(out) + 1 } : {}),
      ...(numPr ? { numId: attr(first(numPr, "numId"), "val"), ...(level >= 0 ? { level } : {}) } : {}),
    });
  }
  const find = (id: string, seen: number): Style => {
    const known = whole.get(id);
    if (known) return known;
    const me = own.get(id);
    if (!me) return { look: {} };
    const base = me.base && seen < 12 ? find(me.base, seen + 1) : undefined;
    // A heading looks bold by being a heading: only what a style adds to its base counts.
    const made: Style = { ...base, ...Object.fromEntries(Object.entries(me).filter(([, v]) => v !== undefined)), look: { ...base?.look, ...me.look } };
    whole.set(id, made);
    return made;
  };
  return (id) => id ? find(id, 0) : { look: {} };
}

const letters = (n: number): string => { const s = String.fromCharCode(97 + ((n - 1) % 26)); return s.repeat(Math.min(5, Math.floor((n - 1) / 26) + 1)); };
const roman = (n: number): string => {
  let out = "";
  for (const [value, sign] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) while (n >= value) { out += sign; n -= value; }
  return out;
};
/** A number as a list writes it. */
export function counted(n: number, fmt: string): string {
  if (n < 1 || n > 9999) return String(n);
  switch (fmt) {
    case "lowerLetter": return letters(n);
    case "upperLetter": return letters(n).toUpperCase();
    case "lowerRoman": return roman(n);
    case "upperRoman": return roman(n).toUpperCase();
    case "decimalZero": return String(n).padStart(2, "0");
    default: return String(n);
  }
}

/** Counts every numbered line in the order of the page, as Word does. */
function makeNumbers(root: Element | undefined): (numId: string, level: number | undefined, styleId: string | undefined) => { level: number; mark?: string } | undefined {
  const levelOf = (el: Element): Level => ({ fmt: attr(first(el, "numFmt"), "val") ?? "decimal", text: attr(first(el, "lvlText"), "val") ?? "", start: Number(attr(first(el, "start"), "val") ?? 1) || 0, legal: flag(first(el, "isLgl")) === true, style: attr(first(el, "pStyle"), "val") });
  const lists = new Map<string, Map<number, Level>>(), nums = new Map<string, { list: string; own: Map<number, Level>; from: Map<number, number> }>();
  for (const el of kids(root, "abstractNum")) lists.set(attr(el, "abstractNumId") ?? "", new Map(kids(el, "lvl").map((lvl) => [Number(attr(lvl, "ilvl") ?? 0), levelOf(lvl)])));
  for (const el of kids(root, "num")) {
    const own = new Map<number, Level>(), from = new Map<number, number>();
    for (const over of kids(el, "lvlOverride")) {
      const at = Number(attr(over, "ilvl") ?? 0), lvl = first(over, "lvl"), start = attr(first(over, "startOverride"), "val");
      if (lvl) own.set(at, levelOf(lvl));
      if (start !== undefined) from.set(at, Number(start) || 0);
    }
    nums.set(attr(el, "numId") ?? "", { list: attr(first(el, "abstractNumId"), "val") ?? "", own, from });
  }
  const counts = new Map<string, number[]>(), begun = new Set<string>();
  return (numId, asked, styleId) => {
    const num = nums.get(numId), level = asked ?? (styleId && [...(lists.get(num?.list ?? "") ?? [])].find(([, lvl]) => lvl.style === styleId)?.[0]) ?? 0;
    if (!num || typeof level !== "number" || !(level >= 0 && level <= 8)) return undefined;
    const at = (l: number) => num.own.get(l) ?? lists.get(num.list)?.get(l), mine = at(level);
    if (!mine) return undefined;
    // Several lists may share one count; a list with a start of its own begins again there.
    const count = counts.get(num.list) ?? [];
    counts.set(num.list, count);
    if (!begun.has(numId)) { begun.add(numId); for (const [l, start] of num.from) count[l] = start - 1; }
    for (let l = 0; l < level; l++) count[l] ??= at(l)?.start ?? 1;
    count[level] = (count[level] ?? mine.start - 1) + 1;
    count.length = level + 1;
    if (mine.fmt === "bullet" || mine.fmt === "none") return mine.fmt === "none" && mine.text && !/%\d/.test(mine.text) ? { level, mark: clean(mine.text) } : { level };
    const mark = clean(mine.text.slice(0, 80).replace(/%(\d)/g, (_, k: string) => { const l = Number(k) - 1; return l > level ? "" : counted(count[l] ?? 1, mine.legal ? "decimal" : at(l)?.fmt ?? "decimal"); })).trim();
    return mark ? { level, mark } : { level };
  };
}

const SKIP = new Set(["pPr", "rPr", "tcPr", "tblPr", "trPr", "tblGrid", "sdtPr", "sdtEndPr", "instrText", "delText", "delInstrText", "rt", "Fallback", "fldData"]);
const same = (a: Run, b: Run) => a.b === b.b && a.i === b.i && a.u === b.u && a.s === b.s && a.v === b.v && a.to === b.to && a.gone === b.gone;
/** Runs that look alike become one, and the ends lose their spaces. */
export function tidyRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const text = clean(run.text), last = out.at(-1);
    if (!text) continue;
    if (last && same(last, run)) last.text += text; else out.push({ ...run, text });
  }
  const start = out[0], end = out.at(-1);
  if (start) start.text = start.text.replace(/^[ \t]+/, "");
  if (end) end.text = end.text.replace(/\s+$/, "");
  return out.filter((run) => run.text);
}
export const runsText = (runs: readonly Run[]): string => runs.map((run) => run.text).join("");

export async function readWord(pack: Pack): Promise<WordDoc> {
  const main = pack.has("word/document.xml") ? "word/document.xml" : [...(await pack.rels("")).values()].find((rel) => rel.type === "officeDocument")?.part;
  const body = main ? first(await pack.xml(main), "body") : undefined;
  if (!main || !body) throw new PackError("damaged");
  const folder = main.slice(0, main.lastIndexOf("/") + 1), rels = await pack.rels(main);
  /** A part that only adds to the page: without it, or with one that is damaged, the words still show. */
  const extra = (name: string) => pack.xml(folder + name).catch(() => undefined);
  const style = readStyles(await extra("styles.xml")), number = makeNumbers(await extra("numbering.xml"));
  const doc: WordDoc = { blocks: [], notes: [], words: 0, cut: false, hidden: false, changes: false };
  const wanted: { mark: string; kind: "footnote" | "endnote"; id: string }[] = [];
  let left = MAX_BLOCKS;

  const words = (p: Element, base: Look, links: ReadonlyMap<string, Rel>, boxes: Element[]): Run[] => {
    const out: Run[] = [];
    const walk = (el: Element, look: Omit<Run, "text">) => {
      for (const c of kids(el)) {
        const name = c.localName;
        if (SKIP.has(name)) continue;
        if (name === "del" || name === "moveFrom") { doc.changes = true; continue; }
        if (name === "ins" || name === "moveTo") doc.changes = true;
        if (name === "t") out.push({ ...look, text: c.textContent ?? "" });
        else if (name === "tab") out.push({ ...look, text: "\t" });
        else if (name === "br" || name === "cr") { const type = attr(c, "type"); if (type !== "page" && type !== "column") out.push({ ...look, text: "\n" }); }
        else if (name === "noBreakHyphen") out.push({ ...look, text: "\u2011" });
        else if (name === "footnoteReference" || name === "endnoteReference") {
          const id = attr(c, "id"), mark = String(wanted.length + 1);
          if (id) { wanted.push({ mark, kind: name === "footnoteReference" ? "footnote" : "endnote", id }); out.push({ text: mark, v: "sup" }); }
        } else if (name === "r") {
          const pr = first(c, "rPr"), full = { ...base, ...style(attr(first(pr, "rStyle"), "val")).look, ...lookOf(pr) }, v = attr(first(pr, "vertAlign"), "val");
          if (full.hidden) { if ((c.textContent ?? "").trim()) doc.hidden = true; continue; }
          walk(c, { ...look, ...(full.b ? { b: true } : {}), ...(full.i ? { i: true } : {}), ...(flag(first(pr, "u")) && !look.to ? { u: true } : {}), ...(flag(first(pr, "strike")) || flag(first(pr, "dstrike")) ? { s: true } : {}),
            ...(v === "superscript" ? { v: "sup" } : v === "subscript" ? { v: "sub" } : {}) });
        } else if (name === "hyperlink") {
          const to = links.get(relId(c) ?? "")?.outside;
          walk(c, to && /^(https?|mailto|tel):/i.test(to) ? { ...look, to: clean(to).slice(0, 300) } : look);
        } else if (name === "drawing" || name === "pict") {
          const inside = [...Array.from(c.getElementsByTagName("*")).filter((e) => e.localName === "txbxContent")];
          if (inside.length) boxes.push(...inside);
          else {
            const alt = Array.from(c.getElementsByTagName("*")).find((e) => e.localName === "docPr"), said = clean(attr(alt, "descr") ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
            out.push({ text: said ? `[Picture: ${said}]` : "[Picture]", gone: true });
          }
        } else walk(c, look);
      }
    };
    walk(p, {});
    return tidyRuns(out);
  };

  const blocksOf = (el: Element, links: ReadonlyMap<string, Rel>, deep: number): Block[] => {
    const out: Block[] = [];
    for (const c of kids(el)) {
      if (left <= 0) { doc.cut = true; break; }
      const name = c.localName;
      if (name === "p") {
        const pPr = first(c, "pPr"), styleId = attr(first(pPr, "pStyle"), "val"), s = style(styleId), numPr = first(pPr, "numPr"), boxes: Element[] = [];
        const numId = attr(first(numPr, "numId"), "val") ?? s.numId, ilvl = attr(first(numPr, "ilvl"), "val"), level = ilvl === undefined ? s.level : Number(ilvl);
        const outline = attr(first(pPr, "outlineLvl"), "val"), heading = s.heading ?? (outline && /^[0-5]$/.test(outline) ? Number(outline) + 1 : undefined);
        const runs = words(c, s.look, links, boxes), list = numId && numId !== "0" && (runs.length || boxes.length) ? number(numId, level, styleId) : undefined;
        if (runs.length) {
          left--;
          doc.words += runsText(runs.filter((run) => !run.gone)).split(/\s+/).filter(Boolean).length;
          if (heading || s.title) out.push({ t: "heading", level: s.title ? 1 : Math.min(6, heading ?? 1), ...(list?.mark ? { mark: list.mark } : {}), runs });
          else if (list) out.push({ t: "item", ...list, runs });
          else out.push({ t: "para", runs });
        }
        if (deep < MAX_DEEP) for (const box of boxes) { const inside = blocksOf(box, links, deep + 1); if (inside.length) out.push({ t: "box", blocks: inside }); }
      } else if (name === "tbl") { if (deep < MAX_DEEP) { const table = tableOf(c, links, deep + 1); if (table) out.push(table); } }
      else if (name === "del" || name === "moveFrom") doc.changes = true;
      // Whatever only wraps paragraphs (a content control, an insertion, a choice between two forms) is looked through.
      else if (!SKIP.has(name) && name !== "sectPr" && deep < 40) out.push(...blocksOf(c, links, deep));
    }
    return out;
  };

  const tableOf = (tbl: Element, links: ReadonlyMap<string, Rel>, deep: number): Block | undefined => {
    const rows: Cell[][] = [], open: (Cell | undefined)[] = [], tblPr = first(tbl, "tblPr"), use = first(tblPr, "tblLook");
    // A first row counts as headings when the table's style says so and the table uses that part of it.
    const headed = !!style(attr(first(tblPr, "tblStyle"), "val")).firstRow && (/^(1|true)$/.test(attr(use, "firstRow") ?? "") || (Number.parseInt(attr(use, "val") ?? "0", 16) & 0x20) !== 0);
    // Rows may sit in a content control, and so may cells.
    const each = (el: Element, name: string): Element[] => kids(el).flatMap((c) => c.localName === name ? [c] : /^(sdt|sdtContent|ins|customXml)$/.test(c.localName) ? each(c, name) : []);
    for (const tr of each(tbl, "tr")) {
      if (left <= 0) { doc.cut = true; break; }
      const head = flag(first(tr, "trPr", "tblHeader")) === true || (headed && !rows.length), row: Cell[] = [];
      let at = Number(attr(first(tr, "trPr", "gridBefore"), "val") ?? 0) || 0;
      if (at > 0 && at < MAX_ACROSS) row.push({ ...(at > 1 ? { across: at } : {}), blocks: [] });
      for (const tc of each(tr, "tc")) {
        if (at >= MAX_ACROSS) break;
        const pr = first(tc, "tcPr"), across = Math.min(MAX_ACROSS, Math.max(1, Number(attr(first(pr, "gridSpan"), "val") ?? 1) || 1)), merge = first(pr, "vMerge"), above = open[at];
        if (merge && attr(merge, "val") !== "restart" && above) above.down = (above.down ?? 1) + 1;
        else {
          const cell: Cell = { ...(head ? { head: true as const } : {}), ...(across > 1 ? { across } : {}), blocks: blocksOf(tc, links, deep) };
          row.push(cell);
          open[at] = merge ? cell : undefined;
        }
        at += across;
      }
      left--;
      rows.push(row);
    }
    return rows.some((row) => row.some((cell) => cell.blocks.length)) ? { t: "table", rows } : undefined;
  };

  doc.blocks = blocksOf(body, rels, 0);
  for (const kind of ["footnote", "endnote"] as const) {
    if (!wanted.some((note) => note.kind === kind)) continue;
    const root = await extra(`${kind}s.xml`), links = await pack.rels(`${folder}${kind}s.xml`).catch(() => new Map<string, Rel>()), byId = new Map(kids(root, kind).map((el) => [attr(el, "id"), el]));
    // A note may itself point at a note: those already asked for are enough.
    for (const note of wanted.slice()) { const el = note.kind === kind ? byId.get(note.id) : undefined; if (el) doc.notes.push({ mark: note.mark, blocks: blocksOf(el, links, 1) }); }
  }
  doc.notes.sort((a, b) => Number(a.mark) - Number(b.mark));
  return doc;
}

/** The whole document as plain words, with its numbers and with tabs between the cells of a table. */
export function wordText(doc: WordDoc): string {
  const lines = (blocks: readonly Block[]): string[] => blocks.flatMap((b) => {
    if (b.t === "table") return [b.rows.map((row) => row.map((cell) => lines(cell.blocks).join(" ").replace(/[\t\n]+/g, " ")).join("\t")).join("\n")];
    if (b.t === "box") return lines(b.blocks);
    const text = runsText(b.runs);
    if (b.t === "item") return [`${"  ".repeat(b.level)}${b.mark ?? "\u2022"} ${text}`];
    return [b.t === "heading" && b.mark ? `${b.mark} ${text}` : text];
  });
  const flow = (blocks: readonly Block[]) => { let out = ""; const all = blocks.map((b) => ({ t: b.t, text: lines([b]).join("\n") })); all.forEach((one, i) => { out += `${i ? one.t === "item" && all[i - 1]?.t === "item" ? "\n" : "\n\n" : ""}${one.text}`; }); return out; };
  return [flow(doc.blocks), ...doc.notes.map((note) => `${note.mark} ${flow(note.blocks)}`)].filter(Boolean).join("\n\n");
}
