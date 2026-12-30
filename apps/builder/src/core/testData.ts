// What an app has in it while it is tested (Test and fix, docs/design/builder-test.md): as it is, nothing, a few hundred records, or
// records that are hard to show. They are made from the tables the app declares, by the app's own rules (`recordTools`), and the same
// each time, so a part found in one copy is found again in the next. They only ever go into a test copy's own storage. Pure.
import { type AppRecord, RECORD_LIMITS, RECORD_PREFIX, recordTools, SEEDED_KEY, type TableField, type TableSpec, tablesOf } from "./app/records";

export type FillId = "asis" | "none" | "lot" | "awkward";
/** The fills made up here. */
export type MadeFill = Extract<FillId, "lot" | "awkward">;
export const FILLS: readonly { id: FillId; label: string }[] = [
  { id: "asis", label: "As it is" }, { id: "none", label: "Nothing yet" }, { id: "lot", label: "A lot" }, { id: "awkward", label: "Awkward" },
];

const LOT = 300, AWKWARD = 16, OWN = 3, DAY = 86_400_000;
const tools = recordTools(RECORD_LIMITS);
type Kv = Record<string, unknown>;

const FIRST = ["Maya", "Tom", "Aisha", "Jonas", "Priya", "Lucas", "Elena", "Sam", "Noor", "Oliver", "Hana", "Diego", "Freya", "Ravi", "Clara", "Ben"];
const LAST = ["Fischer", "Okafor", "Lind", "Sharma", "Moreau", "Reyes", "Novak", "Carter", "Haddad", "Bauer", "Sato", "Costa", "Berg"];
const FIRMS = ["Northwind", "Bluebird", "Harbor", "Cedar", "Lantern", "Fieldstone", "Orchard", "Summit", "Riverside", "Copper", "Maple"];
const KINDS = ["Studio", "Foods", "Logistics", "Partners", "Design", "Supply", "Clinic", "Books", "Travel"];
const DO = ["Order", "Check", "Plan", "Review", "Send", "Update", "Book", "Prepare", "Collect", "Repair", "Sort"];
const THING = ["the new chairs", "the spring budget", "the team lunch", "the invoice", "the garden plan", "the welcome pack", "the train tickets", "the kitchen shelf", "the monthly report"];
const PLACE = ["Lisbon", "Bruges", "Porto", "Leeds", "Oslo", "Pune", "Kyoto", "Austin"];

const LONG_NAME = "Anastasia Konstantinopoulou-Featherstonehaugh of the Northern Regional Community Housing Association";
const LONG_WORD = "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft";
const HARD = [LONG_NAME, LONG_WORD, "Zoë Åström-Núñez", "مؤسسة الأمل للتجارة والخدمات اللوجستية", "Q", "Smith & Sons “North” <Berlin>", "👩‍👩‍👧 Família Conceição", "שלום עולם"];
const PARAGRAPH = `${"Please call before you come, because the door at the back is the only one that opens in winter. ".repeat(6)}\n\n${LONG_WORD}\nالرجاء الاتصال قبل الحضور`;
const NUMBERS = [9_876_543_210, 0, -4_250.75, 0.05, 1_000_000];
const DAYS = ["2099-12-31", "1931-02-01", "2024-02-29"];

const at = <T,>(list: readonly T[], i: number): T => list[i % list.length] as T;
const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (now: number, days: number) => { const d = new Date(now + days * DAY); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

/** A value a person might have put in. `i` is the record's place, so a list has all kinds and is the same each time. */
function usual(f: TableField, t: TableSpec, i: number, now: number, ids: readonly string[]): unknown {
  const name = `${f.name} ${f.label ?? ""} ${f.name === t.title ? t.one : ""}`.toLowerCase(), person = `${at(FIRST, i)} ${at(LAST, i * 7)}`;
  const own = f.unique ? ` ${i + 1}` : "";
  switch (f.type) {
    case "text":
      if (/compan|client|customer|vendor|supplier|firm|organi/.test(name)) return `${at(FIRMS, i)} ${at(KINDS, i * 5)}${own}`;
      if (/phone|mobile|tel\b/.test(name)) return `+44 20 7946 ${String(1000 + i).slice(-4)}`;
      if (/place|city|town|where|location|address/.test(name)) return `${at(PLACE, i)}${own}`;
      if (/sku|code|serial|number|\bno\b/.test(name)) return `A-${1001 + i}`;
      if (/person|people|owner|assign|contact|author|who|member|first|last|\bby\b/.test(name) || (f.name === t.title && /person|people|contact|member|guest|student|patient|employee/.test(`${t.one} ${t.many}`))) return `${person}${own}`;
      return `${at(DO, i)} ${at(THING, i * 3)}${own}`;
    case "long": return i % 3 === 0 ? "" : `${at(DO, i + 2)} ${at(THING, i)} first, then tell ${at(FIRST, i * 3)}.`;
    case "number": return f.unique ? 1001 + i : /price|amount|cost|value|total|budget|salary|fee/.test(name) ? 20 + ((i * 137) % 4800) : /percent|score|rating|progress/.test(name) ? (i * 37) % 101 : 1 + ((i * 13) % 60);
    case "date": return dayOf(now, f.unique ? i - 100 : ((i * 11) % 120) - 45);
    case "datetime": return `${dayOf(now, f.unique ? i - 100 : ((i * 11) % 120) - 45)}T${two(8 + (i % 10))}:${i % 2 ? "30" : "00"}`;
    case "yesno": return i % 3 === 0;
    case "choice": return at(f.options ?? [], i);
    case "link": return ids.length ? at(ids, i * 3) : undefined;
    // Nothing of another app is in a test copy: the name is what there is.
    case "record": return /person|people|contact|member|guest|student|patient|employee|staff/i.test(f.kind ?? "") ? person : `${at(FIRMS, i)} ${at(KINDS, i * 5)}`;
    case "email": return `${at(FIRST, i)}.${at(LAST, i * 7)}${f.unique ? i + 1 : ""}@example.com`.toLowerCase();
    case "url": return `https://example.com/${at(FIRMS, i).toLowerCase()}${f.unique ? `/${i + 1}` : ""}`;
    case "list": return [at(PLACE, i), at(KINDS, i)].slice(0, 1 + (i % 2));
    default: return undefined;
  }
}

/** A value that is right by the rules and hard to show. */
function hard(f: TableField, i: number, now: number, ids: readonly string[]): unknown {
  // One record with nothing but what it must have, and gaps in the others.
  if (!f.required && (i === 3 || (i > 3 && (i + f.name.length) % 5 === 0))) return undefined;
  const own = f.unique && i >= HARD.length ? ` ${i + 1}` : "";
  switch (f.type) {
    case "text": return `${at(HARD, i)}${own}`;
    case "long": return i % 2 === 0 ? PARAGRAPH : at(HARD, i);
    case "number": return f.unique && i >= NUMBERS.length ? 7_000_000_000 + i : at(NUMBERS, i);
    case "date": return i < DAYS.length ? DAYS[i] : dayOf(now, i);
    case "datetime": return i < DAYS.length ? `${DAYS[i]}T23:59` : `${dayOf(now, i)}T00:00`;
    case "yesno": return i % 2 === 0;
    case "choice": return at(f.options ?? [], i);
    case "link": return ids.length ? at(ids, i) : undefined;
    case "record": return i % 2 ? { ref: `dev.mini.gone/none/gone${i}`, name: at(HARD, i) } : at(HARD, i);
    case "email": return i === 0 ? "anastasia.konstantinopoulou-featherstonehaugh@northern-regional-housing.example.com" : `person${i}@example.com`;
    case "url": return `https://example.com/a/very/long/address/that/goes/on/${"and-on-".repeat(8)}/${i}`;
    case "list": return i % 2 === 0 ? [LONG_NAME, LONG_WORD, "Q", ...PLACE] : [];
    default: return undefined;
  }
}

/** Tables in the order they can be filled: one that must link to another comes after it. */
function inOrder(tables: readonly TableSpec[]): TableSpec[] {
  const out: TableSpec[] = [];
  let left = [...tables];
  while (left.length) {
    const needs = (t: TableSpec, all: boolean) => t.fields.some((f) => f.type === "link" && (all || f.required) && f.table !== t.name && left.some((o) => o.name === f.table));
    const next = left.find((t) => !needs(t, true)) ?? left.find((t) => !needs(t, false)) ?? left[0];
    if (!next) break;
    out.push(next);
    left = left.filter((t) => t !== next);
  }
  return out;
}

/** Records for every table of the app. A record the app's rules would refuse is left out. "own": three as somebody types them in, the last with only what must be given. */
export function madeRecords(tables: readonly TableSpec[], how: MadeFill | "own", now = Date.now()): Map<string, AppRecord[]> {
  const specs = [...tables], rows = new Map<string, Map<string, AppRecord>>(specs.map((t) => [t.name, new Map()]));
  const rowsOf = (name: string) => tools.over(rows.get(name) ?? new Map());
  for (const t of inOrder(specs)) {
    const mine = rows.get(t.name) ?? new Map<string, AppRecord>();
    const held = tools.holder(t, () => mine);
    const links = new Map(t.fields.filter((f) => f.type === "link").map((f) => [f.name, [...(rows.get(f.table ?? "") ?? new Map()).keys()] as string[]]));
    const n = how === "lot" ? LOT : how === "own" ? OWN : Math.max(AWKWARD, ...t.fields.map((f) => f.options?.length ?? 0));
    for (let i = 0; i < n; i++) {
      const given: Record<string, unknown> = {};
      for (const f of t.fields) {
        // Text the app writes itself has a shape of its own (a time, a week): made-up words there would be its fault for nothing.
        if (f.works || (how === "own" && !f.required && f.name !== t.title && (i === OWN - 1 || f.type === "text"))) continue;
        const ids = links.get(f.name) ?? [];
        const v = how !== "awkward" ? usual(f, t, i, now, ids) : hard(f, i, now, ids);
        if (v !== undefined) given[f.name] = v;
      }
      try {
        const made = tools.make(specs, t, given, null, rowsOf, true, held.find);
        // A record that others may link to can be deleted; one that they must link to can't.
        if (how === "awkward" && i % 6 === 1) for (const f of t.fields) if (f.type === "link" && !f.required) made[f.name] = `gone${i}`;
        const when = now - (n - i) * (how === "lot" ? DAY / 4 : DAY);
        const r = { ...made, id: `test${how}${String(i).padStart(4, "0")}`, createdAt: when, updatedAt: when } as AppRecord;
        mine.set(r.id, r);
        held.note(r);
      } catch { /* not one that the app could have */ }
    }
  }
  return new Map([...rows].map(([name, all]) => [name, [...all.values()]]));
}

const kept = new Map<string, Kv>();
/** What a copy starts with, or null when the app has no table to fill. What it kept outside its tables stays. */
export function fillKv(html: string, how: MadeFill, base: Kv = {}): Kv | null {
  const tables = tablesOf(html);
  if (!tables.length) return null;
  // The day is part of it: dates stand near today.
  const now = Math.floor(Date.now() / DAY) * DAY + DAY / 2, key = `${how}|${now}|${JSON.stringify(tables)}`;
  let made = kept.get(key);
  if (!made) {
    made = {};
    for (const [table, rows] of madeRecords(tables, how, now)) for (const r of rows) made[`${RECORD_PREFIX}${table}:${r.id}`] = r;
    kept.set(key, made);
    if (kept.size > 6) kept.delete(kept.keys().next().value as string);
  }
  if (!Object.keys(made).length) return null;
  return { ...Object.fromEntries(Object.entries(base).filter(([k]) => !k.startsWith(RECORD_PREFIX))), ...made, [SEEDED_KEY]: "1" };
}

/** What a smoke run starts with to see an app with records of the person's own in it: nothing they left empty is filled in. Null: no table. */
export function ownKv(tables: readonly TableSpec[]): Record<string, string> | null {
  const out = Object.fromEntries([...madeRecords(tables, "own")].flatMap(([table, rows]) => rows.map((r) => [`${RECORD_PREFIX}${table}:${r.id}`, JSON.stringify(r)] as const)));
  return Object.keys(out).length ? { ...out, [SEEDED_KEY]: "1" } : null;
}
