// The words of PowerPoint slides, in the order of the show: a title, the lines under it, tables and the speaker's notes. A slide
// that is left out of the show is named as hidden. Reads through pack.ts; makes no HTML.
import { attr, clean, first, kids, PackError, type Pack, relId } from "./pack";

export type SlidePart = { t: "lines"; lines: { text: string; level: number }[] } | { t: "table"; rows: string[][]; /** The first row holds headings. */ head: boolean };
export interface Slide { n: number; title: string; parts: SlidePart[]; notes: string[]; hidden: boolean; /** Pictures, charts and drawings that are not shown. */ pictures: number; damaged?: true }
export interface Deck { slides: Slide[]; /** Slides past the ones read. */ more: number }
export const MAX_SLIDES = 300;

const SKIP = new Set(["pPr", "rPr", "endParaRPr", "Fallback", "bodyPr", "lstStyle"]);
function words(el: Element): string {
  let out = "";
  for (const c of kids(el)) {
    if (SKIP.has(c.localName)) continue;
    out += c.localName === "t" ? c.textContent ?? "" : c.localName === "br" ? "\n" : c.localName === "tab" ? "\t" : words(c);
  }
  return out;
}
const said = (el: Element) => clean(words(el)).trim();
/** A shape's own block of facts (`nvSpPr`, `nvPicPr`…). */
const facts = (el: Element) => kids(el).find((c) => /^nv/.test(c.localName));
/** Hidden with the eye in PowerPoint's own list of shapes. */
const unseen = (el: Element) => /^(1|true)$/i.test(attr(first(facts(el), "cNvPr"), "hidden") ?? "");
/** What a shape stands for: a title, a body, the date at the foot. Only a shape made from the layout has one. */
const role = (el: Element) => { const ph = first(facts(el), "nvPr", "ph"); return ph ? attr(ph, "type") ?? "body" : undefined; };

function readSlide(root: Element): Pick<Slide, "title" | "parts" | "pictures"> {
  const parts: SlidePart[] = [], tree = first(root, "cSld", "spTree");
  let title = "", pictures = 0;
  const lines = (body: Element | undefined) => {
    const all = kids(body, "p").map((p) => ({ text: said(p), level: Math.min(4, Number(attr(first(p, "pPr"), "lvl") ?? 0) || 0) })).filter((line) => line.text);
    if (all.length) parts.push({ t: "lines", lines: all });
  };
  const walk = (el: Element | undefined, deep: number) => {
    for (const c of kids(el)) {
      if (unseen(c)) continue;
      switch (c.localName) {
        case "sp": {
          const what = role(c), body = first(c, "txBody");
          if (what && /^(sldNum|dt|ftr|hdr)$/.test(what)) break;
          if (!title && (what === "title" || what === "ctrTitle")) title = kids(body, "p").map(said).filter(Boolean).join(" ").replace(/\s+/g, " ");
          else lines(body);
          break;
        }
        case "pic": pictures++; break;
        case "graphicFrame": {
          const table = first(c, "graphic", "graphicData", "tbl");
          if (!table) { pictures++; break; }
          const rows = kids(table, "tr").slice(0, 200).map((tr) => kids(tr, "tc").slice(0, 40).map((tc) => kids(first(tc, "txBody"), "p").map(said).filter(Boolean).join("\n")));
          if (rows.some((row) => row.some(Boolean))) parts.push({ t: "table", rows, head: /^(1|true)$/i.test(attr(first(table, "tblPr"), "firstRow") ?? "") });
          break;
        }
        case "grpSp": case "AlternateContent": case "Choice": if (deep < 20) walk(c, deep + 1); break;
        default:
      }
    }
  };
  walk(tree, 0);
  return { title, parts, pictures };
}

export async function readDeck(pack: Pack): Promise<Deck> {
  const main = pack.has("ppt/presentation.xml") ? "ppt/presentation.xml" : [...(await pack.rels("")).values()].find((rel) => rel.type === "officeDocument")?.part;
  const root = main ? await pack.xml(main) : undefined;
  if (!main || !root) throw new PackError("damaged");
  const rels = await pack.rels(main), listed = kids(first(root, "sldIdLst"), "sldId").flatMap((el) => rels.get(relId(el) ?? "")?.part ?? []);
  const parts = listed.length ? listed : pack.numbered("ppt/slides", "slide"), slides: Slide[] = [];
  for (const [i, part] of parts.slice(0, MAX_SLIDES).entries()) {
    try {
      const slide = await pack.xml(part);
      if (!slide) continue;
      const notesPart = [...(await pack.rels(part)).values()].find((rel) => rel.type === "notesSlide")?.part, notesRoot = notesPart ? await pack.xml(notesPart).catch(() => undefined) : undefined;
      const notes = kids(first(notesRoot, "cSld", "spTree"), "sp").filter((sp) => role(sp) === "body" && !unseen(sp)).flatMap((sp) => kids(first(sp, "txBody"), "p").map(said)).filter(Boolean);
      slides.push({ n: i + 1, ...readSlide(slide), notes, hidden: /^(0|false)$/i.test(attr(slide, "show") ?? "") });
    } catch (e) {
      // One slide that cannot be read does not take the others with it, unless the file as a whole is too much.
      if (!(e instanceof PackError) || e.problem !== "damaged") throw e;
      slides.push({ n: i + 1, title: "", parts: [], notes: [], hidden: false, pictures: 0, damaged: true });
    }
  }
  return { slides, more: Math.max(0, parts.length - MAX_SLIDES) };
}

export const slideText = (slide: Slide): string => [
  `Slide ${slide.n}${slide.title ? `: ${slide.title}` : ""}${slide.hidden ? " (hidden)" : ""}`,
  ...slide.parts.map((part) => part.t === "table" ? part.rows.map((row) => row.map((cell) => cell.replace(/\s+/g, " ")).join("\t")).join("\n") : part.lines.map((line) => `${"  ".repeat(line.level)}${line.text}`).join("\n")),
  ...(slide.notes.length ? [`Notes: ${slide.notes.join("\n")}`] : []),
].join("\n");
