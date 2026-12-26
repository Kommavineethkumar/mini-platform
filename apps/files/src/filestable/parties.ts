// Make a table from these files (Labs): who a paper is from, who it is to, and what a letter gives as its reference. A sender has no label
// most of the time, so names are weighed: how large they stand, a word such as GmbH, the address they write from. Pure.
import { amountsIn } from "./amounts";
import { daysIn } from "./days";
import { calm } from "../inside/inside";
import type { Fact, Option } from "./find";
import { ITEM_HEAD, LABELS, LEGAL, STREET, TITLE } from "./labels";
import { isLabel, labelIn, lineOf, placeAt, valueFor, type Seen, type Spot } from "./near";
import { fold, type Paper } from "./paper";

export interface Party extends Option { sure?: boolean }

/** The same name with or without "Ltd", capitals and marks. */
export const nameKey = (name: string): string => fold(name.replace(/[\s,]+$/, "").replace(LEGAL, "")).replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A name at the start of a piece of text, with where it ends; nothing when what stands there is no name. */
export function nameIn(given: string): { value: string; from: number; to: number } | undefined {
  const from = given.length - given.replace(/^[\s:.,·|•–"“”'*-]+/, "").length;
  let text = given.slice(from).split(/\s[·|•–]\s|\s{2,}|\s-\s|;|\s\(|<|\s\/\s/, 1)[0] ?? "";
  // "Gráfica Tejo, Lda., Rua da Prata" ends after the word that says what it is.
  const parts = text.split(/, ?/);
  if (parts.length > 1) { const legal = LEGAL.test(`${parts[0]}, ${parts[1]}`) && !STREET.test(fold(parts[1] ?? "")); text = legal ? text.slice(0, (parts[0]?.length ?? 0) + text.slice(parts[0]?.length ?? 0).indexOf(parts[1] ?? "") + (parts[1]?.length ?? 0)) : parts[0] ?? ""; }
  text = text.replace(/[\s:,"“”'*-]+$/, "");
  const folded = fold(text), letters = text.match(/\p{L}/gu)?.length ?? 0, words = text.split(" ").length;
  if (letters < 3 || text.length > 64 || words > 9 || letters < text.replace(/ /g, "").length * 0.6 || !/^[\p{Lu}\p{Lo}\d]/u.test(text)) return undefined;
  if (/[@:]|https?|www\./.test(text) || TITLE.test(folded) || STREET.test(folded) || isLabel(folded) || daysIn(text).length || amountsIn(text).some((a) => a.money)) return undefined;
  // "Nantes, le 7 mai 2026" names a town, and "Amount" heads a column.
  if ((given.length < 48 && daysIn(given).length) || ITEM_HEAD.exec(folded)?.[0] === folded || /^(?:amount|total|sum)$/.test(folded)) return undefined;
  // A sentence is no name.
  if (/[.!?]$/.test(text) && !LEGAL.test(text)) return undefined;
  const small = text.split(" ").filter((w) => /^\p{Ll}/u.test(w)).length;
  if (small > 2 && small > words / 2) return undefined;
  return { value: text, from, to: from + text.length };
}

const IDS = /\b(?:vat|gstin|ust-?id|uid|nif|cif|p\.? ?iva|siret|siren|tva intra|kvk|abn|ein|iban|company (?:no|reg)|steuer-?n|hrb|tel|phone|e-?mail)\b|@/;
/** Names of mail and web addresses in the text: "harbourfinch" of accounts@harbourfinch.example. */
/** Before the @, a word that is nobody's name. */
const DESK = /^(?:info|billing|accounts?|hello|hi|contact|orders?|sales|support|office|mail|admin|invoices?|no-?reply|team|rechnung|buchhaltung|kontakt|contacto|facturacion|compta|bonjour)$/;
const SHARED_MAIL = /^(?:gmail|googlemail|outlook|hotmail|yahoo|icloud|gmx|web|proton|protonmail|live|aol|me)$/;
function domains(text: string): string[] {
  return [...new Set([...text.matchAll(/(?:@|www\.|https?:\/\/(?:www\.)?)([a-z0-9-]{3,40})(?:\.[a-z]{2,12}){1,3}\b/g)].map((m) => (m[1] ?? "").replace(/-/g, "")))].filter((d) => !SHARED_MAIL.test(d))
    .concat([...text.matchAll(/([a-z0-9._-]{3,40})@/g)].flatMap((m) => (m[1] ?? "").split(/[._-]/)).filter((w) => w.length > 3 && !DESK.test(w)));
}

/** Cells that belong to whoever the paper is to: what stands under or beside "Bill to". */
function receivers(lines: readonly Seen[]): Set<object> {
  const out = new Set<object>();
  for (const [i, line] of lines.entries()) for (const [k, folded] of line.folded.entries()) {
    const hit = labelIn(folded, ["to"]), cell = line.cells[k];
    // "To" and "An" are words too: they count when they stand alone, or with a colon after them.
    if (!cell || !hit || hit.from > 8 || !(/^\W*$/.test(folded.slice(hit.to)) || /^\s*:/.test(folded.slice(hit.to)) || hit.to - hit.from > 6)) continue;
    if (/\d/.test(folded.slice(hit.to)) && hit.to - hit.from > 6 && !/^\s*:/.test(folded.slice(hit.to))) continue;
    out.add(cell);
    const next = line.cells[k + 1];
    if (next && !isLabel(line.folded[k + 1] ?? "") && next.x - cell.end < cell.h * 9) out.add(next);
    let last = line;
    for (const below of lines.slice(i + 1, i + 9)) {
      if (below.page !== line.page || below.base - last.base > Math.max(cell.h, below.h) * 2.2) break;
      const at = below.cells.findIndex((c) => Math.min(c.end, cell.end + cell.h * 4) - Math.max(c.x, cell.x - cell.h * 0.5) > 0);
      if (at < 0) continue;
      const c = below.cells[at];
      if (!c || isLabel(below.folded[at] ?? "")) break;
      out.add(c); last = below;
    }
  }
  return out;
}

/** "between Acme Ltd (the Landlord) and Rosa Lind": the two sides of a contract. */
function sides(paper: Paper, lines: readonly Seen[]): { from: Party[]; to: Party[] } | undefined {
  const near = lines.slice(0, 60);
  for (const [i, line] of near.entries()) for (const [k, cell] of line.cells.entries()) {
    const m = /\b(?:between|zwischen|entre|tra|fra|tussen)\b[: ]*/.exec(line.folded[k] ?? "");
    if (!m) continue;
    const found: Party[] = [];
    // The names may stand on the lines that follow, one each.
    for (let at = i; at < Math.min(lines.length, i + 7) && found.length < 2; at++) {
      const l = lines[at], c = at === i ? cell : l?.cells[0];
      if (!l || !c) break;
      let offset = at === i ? m.index + m[0].length : 0;
      for (const part of c.text.slice(offset).split(/(\s(?:and|und|et|y|e|en)\s+|^(?:and|und|et|y|e|en)\s+)/)) {
        const start = offset, name = /^\s*(?:and|und|et|y|e|en)?\s*$/.test(part) ? undefined : nameIn(part.replace(/^\s*(?:\(\d\)|\d\.|[a-z]\))\s*/, (x) => " ".repeat(x.length)));
        offset += part.length;
        if (!name || found.length > 1 || name.value.split(" ").length < 2) continue;
        const spot: Spot = { line: l, at: 0, cell: c, from: start + name.from, to: start + name.to };
        found.push({ v: name.value, at: placeAt(paper, spot), line: lineOf(spot), s: 8, sure: true });
      }
    }
    const [one, two] = found;
    if (one && two) return { from: [one], to: [two] };
  }
  return undefined;
}

/** "Dear Ms Reyes" is Oona Reyes, when the address above says so. */
function fullName(lines: readonly Seen[], dear: Seen, name: string): Spot | undefined {
  for (const line of lines.slice(0, lines.indexOf(dear))) for (const [at, cell] of line.cells.entries()) {
    const folded = line.folded[at] ?? "", from = /^(?:(?:mr|mrs|ms|mx|miss|dr|prof|herr|herrn|frau|mme|mlle|m|sra?|dott|sig(?:ra)?|dhr|mevr)\.? )?/.exec(folded)?.[0].length ?? 0, rest = folded.slice(from);
    if (rest.length > name.length && rest.length < 48 && rest.endsWith(` ${name}`) && nameIn(cell.text.slice(from))) return { line, at, cell, from, to: cell.text.length };
  }
  return undefined;
}

export function partiesOf(paper: Paper, lines: readonly Seen[]): { from: Party[]; to: Party[] } {
  const contract = sides(paper, lines);
  if (contract) return contract;
  const theirs = receivers(lines), names = new Map<string, Party & { top: number; n: number }>(), all = lines.map((l) => l.folded.join(" ")).join("\n"), hosts = domains(all);
  const sizes = lines.map((l) => l.h).sort((a, b) => a - b), usual = sizes[Math.floor(sizes.length / 2)] ?? 1, bottom = Math.max(1, ...lines.filter((l) => l.page === 0).map((l) => l.base));
  const add = (spot: Spot, value: string, s: number) => {
    const key = nameKey(value), had = names.get(key);
    if (!key) return;
    // Seen again, it counts a little more, and the first and largest is the one that is shown.
    if (had) { had.n++; if (s <= (had.s ?? 0)) { if (had.n < 4) had.s = (had.s ?? 0) + 1; return; } names.set(key, { v: value, at: placeAt(paper, spot), line: lineOf(spot), s: s + Math.min(2, had.n - 1), top: had.top, n: had.n }); return; }
    names.set(key, { v: value, at: placeAt(paper, spot), line: lineOf(spot), s, top: spot.line.base, n: 1 });
  };
  let order = 0;
  const largest = Math.max(...lines.filter((l) => l.page === 0).flatMap((l) => l.cells.filter((c) => nameIn(c.text) && !theirs.has(c)).map((c) => c.h)), 0);
  for (const [i, line] of lines.entries()) for (const [k, cell] of line.cells.entries()) {
    const folded = line.folded[k] ?? "", label = labelIn(folded, ["from"]), said = label && label.from === 0 && (/^\s*:/.test(folded.slice(label.to)) || /^\W*$/.test(folded.slice(label.to)));
    if (said) {
      const got = valueFor(lines, i, k, label.to, nameIn);
      if (got) add(got.spot, got.value, 9);
      continue;
    }
    const name = nameIn(cell.text);
    if (!name) continue;
    const top = line.page === 0 ? line.base / bottom : 1, parts = nameKey(name.value).split(" "), key = parts.join(""), long = parts.filter((w) => w.length > 3);
    const known = hosts.filter((h) => key.length > 3 && (h.includes(key) || key.includes(h) || (parts.length < 5 && long.some((w) => h.includes(w)))));
    let s = 0;
    if (LEGAL.test(name.value)) s += 3;
    if (known.length) s += Math.min(4, 2 + known.length);
    if (line.page === 0 && cell.h >= largest * 0.98 && cell.h > usual * 1.25) s += 2.5;
    if (top < (paper.flat ? 0.2 : 0.24)) s += 1.5;
    if (order++ === 0) s += paper.flat ? 2 : 1;
    // Its address, number or tax number close by.
    if (IDS.test(folded.slice(name.to)) || lines.slice(i + 1, i + 6).some((l) => l.page === line.page && l.base - line.base < cell.h * 9 && l.cells.some((c, at) => Math.abs(c.x - cell.x) < cell.h * 3 && IDS.test(l.folded[at] ?? "")))) s += 1;
    if (theirs.has(cell)) s -= 8;
    if (s > 0 || theirs.has(cell)) add({ line, at: k, cell, from: name.from, to: name.to }, name.value, s);
  }
  // A name in capitals is written as a person would.
  const strip = ({ v, at, line, s }: Party): Party => ({ v: calm(v), at, line, s: Math.round((s ?? 0) * 10) / 10 });
  const from = [...names.values()].filter((p) => (p.s ?? 0) >= 1.5).sort((a, b) => (b.s ?? 0) - (a.s ?? 0) || a.top - b.top).slice(0, 4).map(strip), [one, two] = from;
  if (one) one.sure = (one.s ?? 0) >= 4.5 && (one.s ?? 0) - (two?.s ?? 0) >= 2;

  const to: Party[] = [];
  for (const [i, line] of lines.entries()) for (const [k, folded] of line.folded.entries()) {
    if (to.length > 2) break;
    const cell = line.cells[k], hit = labelIn(folded, ["to"]);
    if (!cell || !hit || hit.from > 0 || !theirs.has(cell)) continue;
    const got = valueFor(lines, i, k, hit.to, nameIn);
    if (got && nameKey(got.value) !== nameKey(one?.v ?? "")) to.push({ v: got.value, at: placeAt(paper, got.spot), line: lineOf(got.spot), sure: true });
  }
  if (!to.length) {
    const dear = /^(?:dear|cher|chere|estimad[oa]|gentile|egregio|geachte|prezad[oa]|sehr geehrte[rn]?)\s+(?:(?:mr|mrs|ms|mx|dr|prof|herr|frau|monsieur|madame|senora?|signor|signora|heer|mevrouw)\.? )?(.{3,50}?),?$/;
    for (const line of lines) for (const [k, cell] of line.cells.entries()) {
      const m = dear.exec(line.folded[k] ?? ""), start = m ? (line.folded[k] ?? "").lastIndexOf(m[1] ?? "") : -1;
      if (!m || to.length || start < 0 || /^(?:sir|madam|customer|all|team|damen|client|cliente|messieurs)/.test(m[1] ?? "")) continue;
      const named = m[1] ?? "", full = fullName(lines, line, named);
      const spot: Spot = full ?? { line, at: k, cell, from: start, to: start + named.length };
      to.push({ v: spot.cell.text.slice(spot.from, spot.to), at: placeAt(paper, spot), line: lineOf(spot), sure: true });
    }
  }
  return { from, to };
}

export function referenceOf(paper: Paper, lines: readonly Seen[]): Fact | undefined {
  for (const [i, line] of lines.slice(0, 80).entries()) for (const [k, folded] of line.folded.entries()) {
    const m = LABELS.reference.exec(folded);
    // "Re" in a sentence is a word.
    if (!m || m.index > 0 || !(/^\s*[:.]/.test(folded.slice(m[0].length)) || /^\W*$/.test(folded.slice(m[0].length)) || /\bno|number|nummer/.test(m[0]))) continue;
    const got = valueFor(lines, i, k, m[0].length, (text) => { const from = text.length - text.replace(/^[\s:.#-]+/, "").length, v = text.slice(from).trim(); return v.length > 1 && v.length < 121 ? { value: v, from, to: from + v.length } : undefined; });
    if (got) return { v: got.value, at: placeAt(paper, got.spot), line: lineOf(got.spot), sure: true };
  }
  return undefined;
}
