// Files of shared costs, read into entries. Two are understood: this app's own CSV, exactly, and Splitwise's export of a group
// (from memory of it: Date, Description, Category, Cost, Currency, then one column for each person with what the row did to their
// balance, a blank line after the names and a last row with everyone's total). Pure.
//
// Splitwise says only what each person's balance did, not who paid what. One person whose balance went up is read as the one who
// paid; several, only when their amounts add up to the cost, because then nobody paid for themselves and each amount is certain.
// Anything else is left out and said so. Whatever is read is checked: each entry does to every balance what its row says.
import { columnKey, type CsvTable, readTable } from "@mini/bring/csv";
import { readDays } from "@mini/bring/days";
import { KEPT } from "./answers";
import { isCurrency } from "@mini/types/currencies";
import { isDay, monthOf } from "./days";
import { type Cost, effectsOf, type Entry, ENTRIES_MAX, freeName, type Group, isPayment, ME, NAME_MAX, nameProblem, NOTE_MAX, oneLine, PEOPLE_MAX, type Person, readEntry, sameName, type Share, SPLITS, WHAT_MAX } from "./group";
import type { Item } from "./items";
import { isStoredKind } from "./kinds";
import { digitsOf, readAmount } from "./money";

export const CSV_CHARS_MAX = 1_000_000;
/** A group's months are each a record of their own, read together. */
const MONTHS_MAX = 400;

export type LeftReason = "date" | "amount" | "currency" | "sum" | "payers" | "nobody" | "full";
export const REASONS: Record<LeftReason, readonly [string, string]> = {
  date: ["has a date that was not understood", "have a date that was not understood"],
  amount: ["has an amount that was not understood", "have an amount that was not understood"],
  currency: ["is in another currency than the group", "are in another currency than the group"],
  sum: ["does not add up", "do not add up"],
  payers: ["was paid by several people, and the file does not say how much each one paid", "were paid by several people, and the file does not say how much each one paid"],
  nobody: ["changes nobody's balance, and the file does not say who paid", "change nobody's balance, and the file does not say who paid"],
  full: [`does not fit: a group holds up to ${ENTRIES_MAX} entries`, `do not fit: a group holds up to ${ENTRIES_MAX} entries`],
};

interface Row {
  line: number; date: string; what: string; code: string; amount: number;
  /** What it did to each balance, one for each person of the file. */
  nets: number[];
  payment: boolean;
  note: string;
  own?: { paid: string; for: string; kept: string; otherAmount: string; otherCode: string; rate: string };
}
export interface CostsFile {
  kind: "own" | "splitwise";
  /** The people as the file names them. */
  people: string[];
  /** The currency most of it is in. */
  currency: string;
  rows: Row[];
  left: { line: number; text: string; reason: LeftReason }[];
  /** Everyone's total as the file gives it, by currency. */
  totals: Map<string, number[]>;
  /** A category that has no place here. */
  categories: boolean;
  /** A day that fits two ways when nothing in the file settles it, and how it was read. */
  unclear?: { text: string; date: string } | undefined;
  /** The line of a quotation mark that never closes. Nothing from there on could be read. */
  unclosedAt?: number;
}

/** The apostrophe the app's own export puts before what a spreadsheet would run. */
const unguard = (s: string): string => (/^'\s*'*[=+\-@\t\r|]/.test(s) ? s.slice(1) : s);

/**
 * This app writes 1.250 dinars with a point and all three decimals. A spreadsheet set to German or French makes 1,250 of it, which anywhere
 * else would be a thousand and more. A file with a point before decimals was not saved like that.
 */
function pointsAgain(t: CsvTable): (cell: string, code: string) => string {
  const point = t.rows.some((r) => r.cells.some((c) => /^[-−]?[\d,]*\.\d+$/.test(c.trim())));
  return (cell, code) => (!point && digitsOf(code) === 3 && /^\s*[-−]?\d+,\d{3}\s*$/.test(cell) ? cell.replace(",", ".") : cell);
}

/** "-12.50" in the smallest parts. */
function signed(cell: string, code: string): number | null {
  const t = cell.trim(), minus = /^[-−]/.test(t), bare = t.replace(/^[-−+]\s*/, "");
  if (/^0*(?:[.,]0*)?$/.test(bare)) return bare ? 0 : null;
  const r = bare.length > 30 ? { help: "" } : readAmount(bare, code);
  return "minor" in r ? (minus ? -r.minor : r.minor) : null;
}

const OWN = ["date", "kind", "what", "paidby", "for", "amount", "currency"];
const SPLITWISE = ["date", "description", "category", "cost", "currency"];

export function readCostsFile(text: string): CostsFile | null {
  const table = readTable(text), file = fileOf(table);
  return file && table.unclosedAt !== undefined ? { ...file, unclosedAt: table.unclosedAt } : file;
}
function fileOf(table: CsvTable): CostsFile | null {
  const keys = table.columns.map(columnKey);
  if (OWN.every((k, i) => keys[i] === k)) return ownFile(table, keys);
  const codes = table.rows.filter((r) => (r.cells[3] ?? "").trim());
  // Splitwise writes its column names in the person's language; their places stay the same.
  const placed = keys.length >= 7 && codes.length > 0 && codes.every((r) => isCurrency((r.cells[4] ?? "").trim().toUpperCase()) && /\d/.test(r.cells[3] ?? ""));
  return (SPLITWISE.every((k, i) => keys[i] === k) && keys.length > 5) || placed ? splitwiseFile(table) : null;
}

/** Each name once and short enough, in the order of the file. */
function namesOf(cells: readonly string[]): string[] {
  const out: string[] = [];
  cells.forEach((c, i) => { out.push(freeName(oneLine(c).slice(0, NAME_MAX).trim() || `Person ${i + 1}`, out)); });
  return out;
}

const mostly = (codes: readonly string[]): string => {
  const n = new Map<string, number>();
  for (const c of codes) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
};

/** The days of a file, whose rows name their money in the column `code`. Both tools write the year first, but a spreadsheet that saved the file again may not. */
const daysOf = (t: CsvTable, code: number): ReturnType<typeof readDays> =>
  readDays(t.rows.map((r) => r.cells[0] ?? ""), undefined, !["USD", "PHP"].includes(mostly(t.rows.map((r) => (r.cells[code] ?? "").trim().toUpperCase()).filter(Boolean))));

function splitwiseFile(t: CsvTable): CostsFile {
  const people = namesOf(t.columns.slice(5)), { days, unclear } = daysOf(t, 4);
  const out: CostsFile = { kind: "splitwise", people, currency: "", rows: [], left: [], totals: new Map(), categories: false, unclear };
  t.rows.forEach(({ line, cells }, i) => {
    if (!cells.some((c) => c.trim())) return;
    const what = oneLine(cells[1] ?? ""), code = (cells[4] ?? "").trim().toUpperCase(), cost = (cells[3] ?? "").trim(), category = oneLine(cells[2] ?? "");
    const nets = people.map((_, k) => signed((cells[5 + k] ?? "").trim() || "0", code));
    if (!cost) {
      if (isCurrency(code) && nets.every((n) => n !== null)) out.totals.set(code, nets as number[]);
      return;
    }
    const date = days[i] ?? null, amount = signed(cost, code);
    if (!isDay(date)) { out.left.push({ line, text: what, reason: "date" }); return; }
    if (!isCurrency(code) || amount === null || amount <= 0 || nets.some((n) => n === null)) { out.left.push({ line, text: what, reason: "amount" }); return; }
    const payment = category.toLowerCase() === "payment";
    if (category && !payment) out.categories = true;
    out.rows.push({ line, date, what, code, amount, nets: nets as number[], payment, note: "" });
  });
  out.currency = mostly(out.rows.map((r) => r.code)) || [...out.totals.keys()][0] || "";
  return out;
}

function ownFile(t: CsvTable, keys: string[]): CostsFile {
  const note = keys.indexOf("note"), last = keys.lastIndexOf(columnKey(KEPT)), end = last > note ? last : keys.length;
  const people = namesOf(t.columns.slice(note + 1, end).map(unguard)), { days, unclear } = daysOf(t, 6);
  const out: CostsFile = { kind: "own", people, currency: "", rows: [], left: [], totals: new Map(), categories: false, unclear };
  const money = pointsAgain(t);
  t.rows.forEach(({ line, cells }, i) => {
    if (!cells.some((c) => c.trim())) return;
    const at = (n: number): string => unguard(cells[n] ?? ""), code = at(6).trim().toUpperCase(), what = oneLine(at(2)), date = days[i] ?? null, amount = signed(money(at(5), code), code);
    const nets = people.map((_, k) => signed(money((cells[note + 1 + k] ?? "").trim() || "0", code), code)), text = what || `${oneLine(at(3))} to ${oneLine(at(4))}`;
    if (!isDay(date)) { out.left.push({ line, text, reason: "date" }); return; }
    if (!isCurrency(code) || amount === null || amount <= 0 || nets.some((n) => n === null)) { out.left.push({ line, text, reason: "amount" }); return; }
    out.rows.push({
      line, date, what, code, amount, nets: nets as number[], payment: at(1).trim().toLowerCase() === "payment", note: at(note).replace(/\r\n?/g, "\n").trim().slice(0, NOTE_MAX),
      own: { paid: at(3), for: at(4), kept: last > note ? at(last) : "", otherAmount: money(at(7), at(8).trim().toUpperCase()).trim(), otherCode: at(8).trim().toUpperCase(), rate: at(9).trim() },
    });
  });
  out.currency = mostly(out.rows.map((r) => r.code));
  return out;
}

// ------------------------------------------------------------------ who is who

/** Which of the file's people keeps this group: "Me" in our own file, else the name the person goes by. -1 when that is not clear. */
export function guessMe(file: CostsFile, myName: string | null): number {
  const me = file.kind === "own" ? file.people.findIndex((p) => sameName(p, ME)) : -1;
  if (me >= 0 || !myName) return me;
  const same = file.people.findIndex((p) => sameName(p, myName));
  if (same >= 0) return same;
  const first = file.people.flatMap((p, i) => (sameName(p.split(" ")[0] ?? "", myName.split(" ")[0] ?? "") ? [i] : []));
  return first.length === 1 ? first[0] ?? -1 : -1;
}

/** The group's people with those of the file. `ids` has one id for each person of the file, `fresh` those who are new. */
export function matchPeople(file: CostsFile, me: number, here: readonly Person[], newId: () => string): { people: Person[]; ids: string[]; fresh: string[] } | string {
  const people = here.length ? [...here] : [{ id: "me", name: ME, me: true as const }], fresh: string[] = [];
  const ids = file.people.map((name, i) => {
    const known = i === me ? people.find((p) => p.me) : here.find((p) => !p.me && sameName(p.name, name));
    if (known) return known.id;
    // Someone else's own file calls them “Me”.
    let next = sameName(name, ME) || sameName(name, "you") ? `${name} (file)` : name;
    for (let n = 2; nameProblem(next, people.filter((p) => !p.me)) && n < 99; n++) next = `${name} ${n}`;
    const id = newId();
    people.push({ id, name: next });
    fresh.push(next);
    return id;
  });
  if (people.length > PEOPLE_MAX) return `A group can have up to ${PEOPLE_MAX} people. Together there would be ${people.length}.`;
  return { people, ids, fresh };
}

// ------------------------------------------------------------------ rows as entries

/** Whether an entry does to every balance exactly what its row says. */
function does(e: Entry, group: Pick<Group, "people" | "currency">, nets: ReadonlyMap<string, number>): boolean {
  const did = new Map(effectsOf(e, group.currency).map((x) => [x.person, x.paid - x.part]));
  return group.people.every((p) => (did.get(p.id) ?? 0) === (nets.get(p.id) ?? 0));
}

type Bare = Omit<Cost, "id" | "at">;
/** Two names in one cell: matched against the people, because a name may hold a comma. */
function idsIn(cell: string, names: ReadonlyMap<string, string>): string[] | null {
  const out: string[] = [];
  let rest = cell.trim();
  const known = [...names.keys()].sort((a, b) => b.length - a.length);
  while (rest) {
    const name = known.find((n) => rest === n || rest.startsWith(`${n}, `)), id = name === undefined ? undefined : names.get(name);
    if (name === undefined || id === undefined) return null;
    out.push(id);
    rest = rest.slice(name.length + 2);
  }
  return out.length ? out : null;
}

function keptShares(cell: string, names: ReadonlyMap<string, string>): Pick<Bare, "paid" | "split" | "of" | "items" | "monthly" | "category"> | null {
  try {
    const v: unknown = JSON.parse(cell);
    if (typeof v !== "object" || v === null || !("paid" in v) || !("of" in v) || !("split" in v)) return null;
    const read = (list: unknown): Share[] => (Array.isArray(list) ? list : []).flatMap((s: unknown): Share[] => { const [name, n] = Array.isArray(s) ? s : [], id = typeof name === "string" ? names.get(name) : undefined; return id !== undefined && typeof n === "number" ? [[id, n]] : []; });
    const split = SPLITS.find((s) => s === v.split);
    // Items that do not fit the rest are dropped when the cost is read (group.ts).
    const items = "items" in v && Array.isArray(v.items) ? v.items.map((i: unknown): Item => { const [what, n, who] = Array.isArray(i) ? i : []; return { what: String(what ?? ""), amount: Number(n), for: (Array.isArray(who) ? who : []).map((x: unknown) => names.get(String(x)) ?? "") }; }) : null;
    return split ? { paid: read(v.paid), split, of: read(v.of), ...(items ? { items } : {}), ...("monthly" in v && typeof v.monthly === "number" ? { monthly: v.monthly } : {}), ...("category" in v && isStoredKind(v.category) ? { category: v.category } : {}) } : null;
  } catch { return null; }
}

/** What a balance says on its own: see the top of this file. */
function fromNets(row: Row, nets: readonly Share[], group: Pick<Group, "people" | "currency">, base: Pick<Bare, "date" | "what" | "note">): Bare | LeftReason {
  const up = nets.filter(([, n]) => n > 0), raised = up.reduce((n, [, x]) => n + x, 0);
  if (nets.reduce((n, [, x]) => n + x, 0) !== 0 || raised > row.amount) return "sum";
  if (!up.length) return "nobody";
  if (up.length > 1 && raised !== row.amount) return "payers";
  const [payer] = up, own = row.amount - raised;
  const paid: Share[] = up.length > 1 ? up : [[payer?.[0] ?? "", row.amount]];
  const of = group.people.flatMap((p): Share[] => {
    const n = p.id === payer?.[0] && up.length === 1 ? own : Math.max(0, -(nets.find(([id]) => id === p.id)?.[1] ?? 0));
    return n > 0 ? [[p.id, n]] : [];
  });
  const exact: Bare = { ...base, amount: row.amount, paid, split: "amounts", of };
  // Equal shares are kept as such where that gives the same cents to the same people.
  const even: Bare = { ...exact, split: "equally", of: of.map(([id]) => [id, 1]) };
  return does({ ...even, id: "", at: 0 }, group, new Map(nets)) ? even : exact;
}

export interface NewEntry { line: number; entry: Omit<Cost, "id" | "at"> | { date: string; amount: number; from: string; to: string; note?: string } }
export interface Plan {
  entries: NewEntry[];
  known: number;
  left: CostsFile["left"];
  /** Rows that change a balance and are left out, so the balances will not be those of the file. */
  differs: boolean;
  /** The file gives everyone's total, and it is not what its own rows add up to. */
  totalsOff: boolean;
}

const markOf = (e: Omit<Cost, "id" | "at"> | { date: string; amount: number; from: string; to: string }, group: Pick<Group, "people" | "currency">): string => {
  const whole = { ...e, id: "", at: 0 } as Entry;
  return JSON.stringify([e.date, isPayment(whole) ? null : whole.what.toLowerCase(), effectsOf(whole, group.currency).map((x) => [x.person, x.paid, x.part]).sort((a, b) => (`${a[0]}` < `${b[0]}` ? -1 : 1))]);
};

/** The file's rows as entries of `group`, whose people already include the file's. `ids`: who each person of the file is. */
export function planCosts(file: CostsFile, group: Pick<Group, "people" | "currency">, ids: readonly string[], here: readonly Entry[]): Plan {
  const plan: Plan = { entries: [], known: 0, left: [...file.left], differs: false, totalsOff: false };
  // Two equal coffees on one day are two entries, so each one that is here answers for one row.
  const pool = new Map<string, number>();
  for (const e of here) { const m = markOf(e, group); pool.set(m, (pool.get(m) ?? 0) + 1); }
  const names = new Map(file.people.map((p, i) => [p, ids[i] ?? ""])), sums = ids.map(() => 0);
  for (const row of file.rows) {
    const leave = (reason: LeftReason): void => { plan.left.push({ line: row.line, text: row.what || "Payment", reason }); if (row.nets.some((n) => n !== 0)) plan.differs = true; };
    if (row.code !== group.currency) { plan.left.push({ line: row.line, text: row.what, reason: "currency" }); plan.differs = true; continue; }
    row.nets.forEach((n, i) => { sums[i] = (sums[i] ?? 0) + n; });
    const nets = row.nets.map((n, i): Share => [ids[i] ?? "", n]), byId = new Map(nets), note = row.note ? { note: row.note } : {};
    const [up] = nets.filter(([, n]) => n > 0), [down] = nets.filter(([, n]) => n < 0);
    let entry: NewEntry["entry"] | LeftReason;
    if (row.payment && up && down && up[1] === row.amount && down[1] === -row.amount) entry = { date: row.date, amount: row.amount, from: up[0], to: down[0], ...note };
    else {
      const base = { date: row.date, what: row.what.slice(0, WHAT_MAX).trim() || "Cost", ...note };
      entry = (row.own && ownCost(row, row.own, base, names, group, byId)) || fromNets(row, nets, group, base);
      // An older file of our own names everyone who paid, but not how much each did.
      if (typeof entry !== "string" && "paid" in entry && entry.paid.length === 1 && row.own && (idsIn(row.own.paid, names)?.length ?? 1) > 1) entry = "payers";
    }
    if (typeof entry === "string") { leave(entry); continue; }
    // Held to the same reading as anything stored, and to what the row says of each balance.
    const whole = readEntry({ ...entry, id: "x", at: 0 }, group.people);
    if (!whole || !does(whole, group, byId)) { leave("sum"); continue; }
    const mark = markOf(entry, group), there = pool.get(mark) ?? 0;
    if (there > 0) { pool.set(mark, there - 1); plan.known++; continue; }
    if (here.length + plan.entries.length >= ENTRIES_MAX) { leave("full"); continue; }
    plan.entries.push({ line: row.line, entry });
  }
  const total = file.totals.get(group.currency);
  plan.totalsOff = total !== undefined && !file.left.length && total.some((n, i) => n !== sums[i]);
  return plan;
}

/** A row this app wrote: who paid and how it was split are in it, unless it was changed in between. */
function ownCost(row: Row, own: NonNullable<Row["own"]>, base: Pick<Bare, "date" | "what" | "note">, names: ReadonlyMap<string, string>, group: Pick<Group, "people" | "currency">, nets: ReadonlyMap<string, number>): Bare | null {
  let shares = keptShares(own.kept, names);
  if (!shares) {
    const paid = idsIn(own.paid, names), of = idsIn(own.for, names);
    if (paid?.length !== 1 || !of) return null;
    shares = { paid: [[paid[0] ?? "", row.amount]], split: "equally", of: of.map((id) => [id, 1]) };
  }
  let amount = row.amount, other: Cost["other"];
  if (own.otherCode) {
    const r = /^1 ([A-Z]{3}) = (\d{1,10}(?:\.\d{1,10})?) ([A-Z]{3})$/.exec(own.rate), was = isCurrency(own.otherCode) ? signed(own.otherAmount, own.otherCode) : null;
    // A changed amount or a rate that is not understood: what it came to in the group's currency still stands in the row.
    if (!r || !was || was <= 0) return null;
    amount = was;
    other = { currency: own.otherCode, rate: r[2] ?? "", ...(r[1] === row.code ? { flipped: true as const } : {}) };
    const only = shares.paid.length === 1 ? shares.paid[0] : undefined;
    if (only) shares = { ...shares, paid: [[only[0], amount]] };
  }
  const order = (all: readonly Share[]): Share[] => group.people.flatMap((p) => all.filter(([id]) => id === p.id));
  const { monthly, category } = shares, same: Bare = { ...base, amount, paid: shares.paid, split: shares.split, of: shares.of, ...(shares.items ? { items: shares.items } : {}), ...(other ? { other } : {}) };
  // Who takes a cent left over goes by the order of the people. In somebody else's file that is another one than here, and then it stays the file's.
  const cost = [{ ...same, paid: order(same.paid), of: order(same.of) }, same].find((c) => { const e = readEntry({ ...c, id: "x", at: 0 }, group.people); return e && does(e, group, nets); });
  const whole = cost && readEntry({ ...cost, id: "x", at: 0 }, group.people);
  if (!whole || isPayment(whole)) return null;
  const { items: _items, ...plain } = cost;
  return { ...plain, ...(whole.items ? { items: whole.items } : {}), ...(monthly && Number.isInteger(monthly) && monthly >= 1 && monthly <= 31 ? { monthly } : {}), ...(category ? { category } : {}) };
}

/** Refused in a sentence, or null. Each month is a record of its own, and they are read together. */
export const tooLong = (entries: readonly { entry: { date: string } }[], months: readonly string[]): string | null =>
  (new Set([...months, ...entries.map((e) => monthOf(e.entry.date))]).size > MONTHS_MAX ? "These costs are spread over too many years for one group. Check the dates in the file." : null);

/** "Goa trip" from "goa-trip_2026-12-24_export.csv", as Splitwise names its files. */
export function groupNameOf(fileName: string, max: number): string {
  const t = oneLine(fileName.replace(/\.[A-Za-z]{1,5}$/, "").replace(/_?\d{4}-\d{2}-\d{2}(?:_export)?(?:\s*\(\d+\))?$/, "").replace(/\s*\(\d+\)$/, "").replace(/[-_]+/g, " ")).slice(0, max).trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Shared costs";
}
