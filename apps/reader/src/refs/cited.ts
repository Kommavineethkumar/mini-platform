// Where a PDF first cites each entry of its reference list: "[12]", "[3, 7–9]", "(12)" where the PDF writes them so, "[Vas17]", or
// "Smith et al. (2019)" and "(Smith and Ray, 2019)". A place is given only when it can mean one entry: two works by one name in
// one year, told apart by nothing in the text, get none. Raised figures ("found¹²") look like any other figure in a PDF's text
// and are not taken for citations. Pure: no DOM, no SDK.
import type { ReadingModel } from "../reading/model";
import { breather, clipRound, partAt, sentenceAt, unitsOf, type Unit, type WorkOptions } from "../labs/units";
import type { RefSection } from "./entries";
import { familyOf, type RefParts } from "./parse";

/** A place in the PDF: its page and block, the words there, and the citation among them. */
export interface CitedAt { page: number; blockId: string; text: string; marks: [number, number][] }

const RUN = "\\d{1,4}(?:\\s*[,;–—-]\\s*\\d{1,4})*";
const SQUARE = new RegExp(`\\[(${RUN})(?:,\\s*(?:p|pp|Sec|Section|Ch|Chapter|Theorem|Fig)\\.?[^\\]]{0,20})?\\]`, "g"), ROUND = new RegExp(`\\((${RUN})\\)`, "g");
/** The numbers a citation names, a range opened: "3, 7–9". */
export function numbersIn(run: string): number[] {
  const out: number[] = [];
  for (const part of run.split(/[,;]/)) {
    const [a, b] = part.split(/[–—-]/).map((x) => Number(x.trim()));
    if (!Number.isFinite(a)) continue;
    if (b === undefined) out.push(a); else if (b > a && b - a < 60) for (let n = a; n <= b; n++) out.push(n);
  }
  return out;
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

interface Spot { u: Unit; start: number; end: number }

/** What of the text may cite the entries of section `k`: everything after the section before it, but for the lists themselves. */
function around(units: readonly Unit[], sections: readonly RefSection[], k: number): Unit[] {
  const own = (s: RefSection) => {
    const from = units.findIndex((u) => u.page === s.page && u.text.startsWith(s.heading.replace(/\s+/g, " ").trim()));
    const start = from >= 0 ? from : units.findIndex((u) => u.page >= s.page);
    let end = s.ended ? units.findIndex((u, i) => i > start && u.page >= s.last && u.text.startsWith((s.ended as string).replace(/\s+/g, " ").trim())) : -1;
    if (end < 0) end = s.ended ? units.findIndex((u, i) => i > start && u.page > s.last) : units.length;
    return [Math.max(0, start), end < 0 ? units.length : end] as const;
  };
  const [from, to] = own(sections[k]), before = k ? own(sections[k - 1])[1] : 0;
  return [...units.slice(before, from), ...(k === sections.length - 1 ? units.slice(to) : [])];
}

/** The first place each entry is cited, by section and entry; undefined where none is sure. */
export async function firstCited(model: ReadingModel, sections: readonly RefSection[], parts: readonly (readonly RefParts[])[], opts: WorkOptions = {}): Promise<(CitedAt | undefined)[][]> {
  const breathe = breather(opts), units = unitsOf(model), out: (CitedAt | undefined)[][] = [];
  for (const [k, s] of sections.entries()) {
    const text = around(units, sections, k), found: (Spot | undefined)[] = s.entries.map(() => undefined);
    if (s.labels === "number") {
      const at = new Map(s.entries.map((e, i) => [Number(e.label), i]));
      const look = async (re: RegExp, into: (Spot | undefined)[]) => {
        for (const u of text) {
          const wait = breathe(); if (wait) await wait;
          for (const m of u.text.matchAll(re)) {
            const all = numbersIn(m[1]);
            // "in the range [0, 1]", and "x[12]", which is a place in an array.
            if (all.includes(0) || (re === SQUARE && /[\p{L}\d_)\]]$/u.test(u.text.slice(0, m.index)) && !/\p{L}{3,}$/u.test(u.text.slice(0, m.index)))) continue;
            for (const n of all) { const i = at.get(n); if (i !== undefined) into[i] ??= { u, start: m.index, end: m.index + m[0].length }; }
          }
        }
      };
      await look(SQUARE, found);
      if (!found.some(Boolean)) {
        // Numbers in round brackets count things too, so they are citations only where they name most of the list.
        const round: (Spot | undefined)[] = s.entries.map(() => undefined);
        await look(ROUND, round);
        if (round.filter(Boolean).length >= Math.max(3, s.entries.length * 0.6)) round.forEach((x, i) => { found[i] = x; });
      }
    } else if (s.labels === "name") {
      const at = new Map(s.entries.map((e, i) => [e.label, i]));
      for (const u of text) {
        const wait = breathe(); if (wait) await wait;
        for (const m of u.text.matchAll(/\[([^[\]]{2,120})\]/g)) for (const n of m[1].split(/\s*[,;]\s*/)) { const i = at.get(n.trim()); if (i !== undefined) found[i] ??= { u, start: m.index, end: m.index + m[0].length }; }
      }
    } else {
      const folded = text.map((u) => fold(u.text)), keys = parts[k].map((p) => keyOf(p)), many = new Map<string, number>();
      for (const key of keys) if (key) many.set(`${key.first}|${key.year}`, (many.get(`${key.first}|${key.year}`) ?? 0) + 1);
      for (const [i, key] of keys.entries()) {
        if (!key) continue;
        const twice = (many.get(`${key.first}|${key.year}`) ?? 0) > 1;
        if (twice && (!key.second || keys.some((o, j) => j !== i && o?.first === key.first && o.year === key.year && o.second === key.second))) continue;
        const re = citing(key, twice);
        for (const [j, u] of text.entries()) {
          const wait = breathe(); if (wait) await wait;
          if (!folded[j].includes(key.first)) continue;
          const m = re.exec(u.text);
          if (m) { const end = m.index + m[0].length; found[i] = { u, start: m.index, end: end + (/[([][^)\]]*$/.test(m[0]) && /^[)\]]/.test(u.text.slice(end)) ? 1 : 0) }; break; }
        }
      }
    }
    out.push(found.map((x) => x && spotOf(x)));
  }
  return out;
}

interface Key { first: string; second?: string; name: string; also?: string; year: string }
function keyOf(p: RefParts): Key | null {
  const name = p.authors?.length ? familyOf(p.authors[0]) : p.by ?? "", also = p.authors?.[1] ? familyOf(p.authors[1]) : undefined;
  return name && p.year ? { first: fold(name), name, year: p.year, ...(also ? { second: fold(also), also } : {}) } : null;
}
/** The ways a text names a work by these people in this year. `strict`: the second name has to be there. */
function citing(k: Key, strict: boolean): RegExp {
  const other = "\\p{Lu}[\\p{L}'’-]+", and = "(?:,?\\s*(?:and|&)\\s+)";
  const rest = strict && k.also ? `(?:${and}|,\\s*)${literal(k.also)}(?:(?:,\\s*${other})*${and}${other})?(?:,?\\s*et\\s+al\\.?)?` : `(?:,?\\s*et\\s+al\\.?|(?:,\\s*${other})*${and}${other})?`;
  return new RegExp(`(?<![\\p{L}-])${literal(k.name)}${rest}(?:['’]s?)?,?\\s*[([]?\\s*(?:(?:1[6-9]|20)\\d{2}[a-z]?\\s*[,;]\\s*)*${k.year}(?![\\d\\p{L}])`, "u");
}

const SHOWN = 260;
function spotOf({ u, start, end }: Spot): CitedAt {
  const part = partAt(u, start), at = start - part.at, to = Math.min(part.text.length, end - part.at), s = sentenceAt(part.text, at);
  const own = part.text.slice(s.start, Math.max(s.end, to)), text = clipRound(own, at - s.start, to - s.start, SHOWN).replace(/^…|…$/g, "");
  const from = text.indexOf(part.text.slice(at, to));
  return { page: part.page, blockId: part.blockId, text, marks: from < 0 ? [] : [[from, from + to - at]] };
}
