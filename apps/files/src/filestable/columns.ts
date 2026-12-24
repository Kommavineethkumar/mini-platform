// Make a table from these files (Labs): the columns of the table. Three sets to start from, and columns a person names, which are found by
// the labels in the files: "Order number" also finds "Bestellnummer: 4711" and "PO no. 4711". Pure.
import { amountsIn } from "./amounts";
import { daysIn } from "./days";
import type { Fact, Field, Option, Reading, Why } from "./find";
import { LABELS } from "./labels";
import { isLabel, lineOf, look, placeAt, under, valueFor, type Seen, type Spot } from "./near";
import { nameIn, nameKey } from "./parties";
import { fold, type Paper } from "./paper";
import type { ColumnId } from "./table";

export interface Column { id: ColumnId; name: string }
export type SetId = "invoices" | "letters" | "own";
export const NAMES: Record<Field, string> = { day: "Date", from: "From", to: "To", number: "Number", reference: "Reference", net: "Net", tax: "Tax", total: "Total", currency: "Currency", due: "Due" };
const of = (...ids: Field[]): Column[] => ids.map((id) => ({ id, name: NAMES[id] }));
export const SETS: Record<Exclude<SetId, "own">, { name: string; columns: Column[] }> = {
  invoices: { name: "Invoices and receipts", columns: of("day", "from", "number", "total", "tax", "currency", "due") },
  letters: { name: "Letters and contracts", columns: of("day", "from", "to", "reference") },
};
/** Cells a table of this kind should not lack: an empty one is offered to be checked. */
export const NEEDED: Record<SetId, readonly ColumnId[]> = { invoices: ["day", "from", "total"], letters: ["day", "from"], own: [] };
export const MOST_COLUMNS = 14;

/** What nearly all of the files are. */
export function setFor(readings: readonly Reading[]): SetId {
  const n = (kind: Reading["kind"]) => readings.filter((r) => r.kind === kind).length;
  return n("invoice") * 2 >= readings.length && n("invoice") ? "invoices" : n("letter") * 2 >= readings.length && n("letter") ? "letters" : "own";
}

/** A name somebody typed, tidied; the column has it as its heading. */
export const columnName = (text: string): string => [...text.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().replace(/[:：]+$/, "").trim()].slice(0, 60).join("");
export const ownId = (name: string): ColumnId => `own:${fold(name).replace(/[^\p{L}\p{N}#]+/gu, " ").trim()}`;

/** "Invoice date" is the date the rules look for anyway. */
export function fieldNamed(name: string): Field | undefined {
  const f = fold(name).trim();
  const own = (Object.keys(NAMES) as Field[]).find((id) => fold(NAMES[id]) === f);
  if (own) return own;
  const whole = (re: RegExp) => { const m = re.exec(f); return !!m && m.index === 0 && m[0].length === f.length; };
  if (/^(?:sender|supplier|vendor|seller|company|lieferant|fournisseur|proveedor|fornitore|fornecedor|leverancier)$/.test(f)) return "from";
  if (/^(?:recipient|empfanger|destinataire|destinatario|bill to)$/.test(f)) return "to";
  if (/^(?:vat|gst|sales tax|mwst|tva|iva|btw)$/.test(f)) return "tax";
  return whole(LABELS.dueDay) ? "due" : whole(LABELS.day) ? "day" : whole(LABELS.number) ? "number" : whole(LABELS.net) ? "net" : whole(LABELS.total) ? "total" : undefined;
}

/** Words that mean the same, whatever the language; a long one is also found inside another ("bestell" in "Bestellnummer"). */
const MEANS: Record<string, readonly string[]> = {
  order: ["order", "orders", "bestell", "bestellung", "auftrag", "commande", "pedido", "ordine", "bestelling", "encomenda", "po"],
  number: ["number", "nummer", "numero", "num", "no", "nr", "n", "#", "id", "ref", "reference", "code"],
  delivery: ["delivery", "deliver", "delivered", "shipping", "ship", "shipped", "liefer", "lieferung", "livraison", "livrer", "entrega", "envio", "enviar", "consegna", "spedizione", "lever", "levering", "bezorg"],
  address: ["address", "adresse", "anschrift", "direccion", "indirizzo", "morada", "endereco", "adres"],
  date: ["date", "datum", "fecha", "data"], phone: ["phone", "telephone", "tel", "telefon", "telefono", "telefone", "telefoon", "mobile", "handy", "mobil", "movil", "cell", "gsm"],
  email: ["email", "e-mail", "mail", "correo"], website: ["website", "web", "www", "sito"], customer: ["customer", "client", "kunde", "kunden", "cliente", "klant"],
  name: ["name", "nom", "nombre", "nome", "naam"], project: ["project", "projekt", "projet", "proyecto", "progetto", "projeto"], weight: ["weight", "gewicht", "poids", "peso"],
  hours: ["hours", "stunden", "heures", "horas", "ore", "uren"], price: ["price", "preis", "prix", "precio", "prezzo", "preco", "prijs"], quantity: ["quantity", "qty", "menge", "anzahl", "quantite", "cantidad", "quantita", "quantidade", "aantal"],
  tax: ["vat", "tax", "ust", "mwst", "tva", "iva", "btw", "gst", "gstin"], account: ["account", "konto", "compte", "cuenta", "conto", "conta", "rekening"], contract: ["contract", "vertrag", "contrat", "contrato", "contratto"],
};
const FILLER = new Set("your our the of de la le du des der die das di da do del su votre notre ihr ihre unser unsere uw ons vostro nostro sua a".split(" "));
const known = new Map<string, readonly string[]>();
/** What a word means: itself, or the ideas it holds. */
function meaning(word: string): readonly string[] {
  let got = known.get(word);
  if (!got) {
    got = Object.entries(MEANS).filter(([, all]) => all.some((w) => w === word || (w.length > 4 && word.length > w.length && word.includes(w)))).map(([id]) => id);
    if (/(?:nummer|nr)$/.test(word) && !got.includes("number")) got = [...got, "number"];
    if (/adresse$|adres$/.test(word) && !got.includes("address")) got = [...got, "address"];
    if (!got.length) got = [word.length > 4 ? word.replace(/s$/, "") : word];
    if (known.size > 5000) known.clear();
    known.set(word, got);
  }
  return got;
}
/** "Ship to" says where, as "Delivery address" does. */
const WHERE = /\b(?:ship(?:ped)?|deliver(?:ed|y)?|send|liefern|lieferung|livrer|livraison|enviar|entregar|spedire|consegnare|bezorgen) (?:to|an|a|aan)\b/;
const wordsOf = (folded: string) => folded.replace(WHERE, "delivery address").replace(/[.'’]/g, " ").replace(/#/g, " # ").split(/[^\p{L}\p{N}#-]+/u).filter((w) => w && !FILLER.has(w));
const ideas = (folded: string) => new Set(wordsOf(folded).flatMap(meaning));

/** Where a label of words that are known ends, at the start of a cell: "Customer", "Order no. 4711". */
export function knownLabel(folded: string): number {
  let end = 0, says = false;
  for (const m of [...folded.matchAll(/[^\s]+/g)].slice(0, 4)) {
    const all = wordsOf(m[0]);
    if (!all.every((w) => meaning(w).every((id) => id in MEANS))) break;
    says ||= all.some((w) => meaning(w).some((id) => id !== "number"));
    end = m.index + m[0].length;
  }
  return says ? end : 0;
}

/** How well a label fits the name of a column, from 0 to 3. */
function fits(label: string, name: string, wanted: ReadonlySet<string>): number {
  if (label.trim() === name) return 3;
  const has = ideas(label);
  if (![...wanted].every((w) => has.has(w))) {
    // "Order: 4711" for "Order number".
    const without = [...wanted].filter((w) => w !== "number" && w !== "address");
    return without.length && without.length < wanted.size && without.every((w) => has.has(w)) && has.size === without.length ? 1 : 0;
  }
  const extra = has.size - wanted.size;
  return extra > 2 ? 0 : 2.5 - extra * 0.5;
}

const SHAPES: Record<string, RegExp> = {
  email: /[\p{L}\p{N}._%+-]{1,60}@[\p{L}\p{N}-]{1,60}(?:\.[\p{L}\p{N}-]{2,40}){1,4}/gu,
  phone: /(?<![\p{L}\p{N}.])\+?\(?\d[\d ()/.-]{7,18}\d(?![\p{L}\p{N}])/gu,
  website: /(?:https?:\/\/|www\.)[^\s,;)>]{4,80}/gu,
};
const MOST = 140;

/** The value a file gives for a column a person named, or nothing. */
export function findNamed(paper: Paper, given: string): Fact | undefined {
  const name = fold(given).replace(/\s+/g, " ").trim(), wanted = ideas(name), lines = look(paper);
  if (!wanted.size) return undefined;
  const address = wanted.has("address"), numbered = wanted.has("number") && !address, dated = wanted.has("date"), [only] = wanted, shape = wanted.size === 1 && only ? SHAPES[only] : undefined;
  const found: { o: Option; fit: number }[] = [];
  const read = (text: string): { value: string; from: number; to: number } | undefined => {
    const from = text.length - text.replace(/^[\s:：.#–-]+/, "").length, value = text.slice(from).trim();
    if (value.length < (numbered || /\d/.test(value) ? 1 : 2) || !/[\p{L}\p{N}]/u.test(value)) return undefined;
    if (numbered) { const m = /^(?:[A-Z]{1,5} (?=\d))?[\p{L}\p{N}][\p{L}\p{N}./_-]*/u.exec(value); return m && /\d/.test(m[0]) ? { value: m[0].replace(/[./_-]+$/, ""), from, to: from + m[0].replace(/[./_-]+$/, "").length } : undefined; }
    if (dated) { const [day] = daysIn(value); return day && day.from < 12 ? { value: value.slice(day.from, day.to), from: from + day.from, to: from + day.to } : undefined; }
    if (shape) { const m = new RegExp(shape.source, "u").exec(value); return m ? { value: m[0].trim(), from: from + m.index, to: from + m.index + m[0].length } : undefined; }
    const cut = value.slice(0, MOST);
    return { value: cut, from, to: from + cut.length };
  };
  for (const [i, line] of lines.entries()) for (const [k, folded] of line.folded.entries()) {
    const cell = line.cells[k];
    if (!cell) continue;
    const colon = /^[^:：]{1,48}[:：](?!\/\/)/.exec(folded)?.[0].length;
    let end = 0, fit = 0;
    if (colon) { fit = fits(folded.slice(0, colon - 1), name, wanted); end = colon; }
    else for (const m of [...folded.matchAll(/[^\s]+/g)].slice(0, 5)) {
      // The shortest start of the cell that says it all: "Order number 4711".
      const at = m.index + m[0].length, f = fits(folded.slice(0, at), name, wanted);
      if (f > fit) { fit = f; end = at; }
    }
    if (fit <= 0 || (!colon && fit < 2 && folded.length > end + 1)) continue;
    const got = valueFor(lines, i, k, end, read);
    // A word that only happens to stand in a sentence has no value after it worth a cell.
    if (!got || (!colon && got.way === "same" && !/\d/.test(got.value) && end < folded.length && !/^\s*[-–]/.test(folded.slice(end)))) continue;
    const more = address ? rest(lines, got.spot) : [];
    found.push({ fit: fit + (colon ? 0.3 : 0), o: { v: [got.value, ...more].join(", ").replace(/,+ *,/g, ",").slice(0, MOST), at: placeAt(paper, got.spot), line: lineOf(got.spot) } });
  }
  found.sort((a, b) => b.fit - a.fit);
  const [best] = found;
  const answer = (o: Option, list: readonly Option[], sure: boolean, why: Why): Fact => {
    const alts = list.filter((x, i) => x.v !== o.v && list.findIndex((y) => y.v === x.v) === i).slice(0, 3);
    return { ...o, sure, ...(sure ? {} : { why }), ...(alts.length ? { alts } : {}) };
  };
  if (best) { const rival = found.find((f) => f.o.v !== best.o.v && f.fit >= best.fit); return answer(best.o, found.map((f) => f.o), !rival && best.fit >= 2, rival ? "two" : "weak"); }
  if (shape) {
    const all = lines.flatMap((line) => line.cells.flatMap((cell, at) => [...cell.text.matchAll(shape)].filter((m) => only !== "phone" || (/^\+|^\(?0|[ /()-]/.test(m[0]) && !daysIn(m[0]).length && !/[a-z]{2}\d{2}\b/i.test(cell.text.slice(Math.max(0, m.index - 6), m.index)))).map((m): Option => {
      const spot: Spot = { line, at, cell, from: m.index, to: m.index + m[0].trimEnd().length };
      return { v: m[0].trim(), at: placeAt(paper, spot), line: lineOf(spot) };
    }))), one = all[0];
    return one && answer(one, all, new Set(all.map((o) => o.v)).size === 1 && (only !== "phone" || one.v.startsWith("+")), new Set(all.map((o) => o.v)).size === 1 ? "weak" : "two");
  }
  return wanted.size === 1 && only === "name" ? ownName(paper, lines) : undefined;
}
/** The lines under the first one of an address. */
function rest(lines: readonly Seen[], spot: Spot): string[] {
  const out: string[] = [];
  let index = lines.indexOf(spot.line), cell = spot.cell, base = spot.line.base;
  while (out.length < 4) {
    const next = under(lines, index, cell, 1), below = next?.line.cells[next.at];
    if (!next || !below || next.line.base - base > Math.max(cell.h, below.h) * 1.9 || Math.abs(below.x - cell.x) > cell.h * 2 || isLabel(next.line.folded[next.at] ?? "") || /^[^:]{1,30}: /.test(below.text)) break;
    out.push(below.text); index = next.index; cell = below; base = next.line.base;
  }
  return out;
}
/** Whose curriculum it is: the name that heads it. */
function ownName(paper: Paper, lines: readonly Seen[]): Fact | undefined {
  const top = lines.filter((l) => l.page === 0).slice(0, 8), mails = lines.map((l) => l.folded.join(" ")).join(" ").match(SHAPES.email ?? /$^/gu)?.map((m) => m.replace(/@.*/, "").replace(/[^a-z]/g, "")) ?? [];
  const all = top.flatMap((line) => line.cells.flatMap((cell, at) => {
    const got = nameIn(cell.text.replace(/^#+ /, (m) => " ".repeat(m.length))), words = got ? got.value.split(" ").length : 0;
    if (!got || words < 2 || words > 5 || /\d|&/.test(got.value)) return [];
    const spot: Spot = { line, at, cell, from: got.from, to: got.to };
    return [{ v: got.value, at: placeAt(paper, spot), line: lineOf(spot), s: cell.h, sure: nameKey(got.value).split(" ").some((w) => w.length > 3 && mails.some((m) => m.includes(w))) }];
  })).sort((a, b) => Number(b.sure) - Number(a.sure) || (b.s ?? 0) - (a.s ?? 0)), [best] = all;
  if (!best) return undefined;
  const alts = all.slice(1, 4).map(({ sure: _, ...o }) => o);
  return { ...best, ...(best.sure ? {} : { why: "weak" as const }), ...(alts.length ? { alts } : {}) };
}

const isIn = (have: ReadonlySet<string>, id: string) => [...have].some((h) => h.startsWith("own:") && [...ideas(h.slice(4))].sort().join(" ") === id);
/** Columns the files offer by themselves: labels that most of them have, with a value that is not the same in all. */
export function sharedLabels(readings: readonly Reading[], have: ReadonlySet<string>): { name: string; n: number }[] {
  const seen = new Map<string, { names: Map<string, number>; values: Set<string>; n: number }>();
  for (const { pairs } of readings) for (const { name, fact } of pairs) {
    // "Bestellnummer" and "Order no." are one column, called what most of the files call it.
    const field = fieldNamed(name), own = ownId(name), id = field ?? [...ideas(fold(name))].sort().join(" ");
    if (!id || own === "own:" || have.has(field ?? own) || isIn(have, id)) continue;
    const had = seen.get(id) ?? { names: new Map<string, number>(), values: new Set<string>(), n: 0 }, shown = field ? NAMES[field] : name;
    had.names.set(shown, (had.names.get(shown) ?? 0) + 1); had.values.add(fact.v); had.n++;
    seen.set(id, had);
  }
  return [...seen.values()].filter((s) => s.n >= Math.max(2, readings.length * 0.5) && s.values.size > 1)
    .sort((a, b) => b.n - a.n).slice(0, 8).map((s) => ({ name: [...s.names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "", n: s.n }));
}

const named = (name: string): Column => ({ id: ownId(name), name });
/** What a table of other papers starts with: the labels they share, or whose each of them is. */
export function firstColumns(readings: readonly Reading[]): Column[] {
  const shared = sharedLabels(readings, new Set()).slice(0, 6).map(({ name }) => { const field = fieldNamed(name); return field ? { id: field, name: NAMES[field] } : named(name); });
  return shared.length ? shared : readings.filter((r) => r.mail).length * 2 > readings.length ? ["Name", "Email", "Phone"].map(named) : [];
}

export type Kind = "text" | "amount" | "day";
const FIELD_KINDS: Partial<Record<Field, Kind>> = { day: "day", due: "day", total: "amount", net: "amount", tax: "amount" };
/** What a column holds. One a person named is numbers or dates only when every value in it is one. */
export function kindOf(column: Column, values: Iterable<string>): Kind {
  const field = FIELD_KINDS[column.id as Field];
  if (field || !column.id.startsWith("own:")) return field ?? "text";
  let n = 0, money = 0, days = 0;
  for (const v of values) {
    if (!v) continue;
    n++;
    const s = v.trim(), [a, more] = amountsIn(s), [d] = daysIn(s);
    if (a && !more && a.money && !a.either && a.from === 0 && a.to === s.length) money++;
    else if (d && !d.swap && d.from === 0 && d.to === s.length) days++;
  }
  return n && money === n ? "amount" : n && days === n ? "day" : "text";
}
