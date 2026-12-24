// A page and a person who both change the same table, in ways drawn from a seed: after every update each cell, note, column, row and
// order of the person's is as they left it, and every other cell says what the page says. A failure names its seed and what was done.
import { openCsvOnly } from "@mini/tables/csv";
import { expect, it } from "vitest";
import { follow, type Followed, MARK, merge, type PageRows } from "../src/pageMerge";

const enc = new TextEncoder(), dec = new TextDecoder();
const drawn = (seed: number) => { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; };
const ITEMS = ["Lamp", "Chair", "Desk", "Rug", "Vase", "Sofa", "Bed", "Mat", "Fan", "Cup", "Pot", "Pan", "Jar", "Mug", "Box, big", 'A "good" one', "Ōki", "தேநீர்"];
const VALUES = ["Price", "Left", "Colour"];

const write = (rows: readonly (readonly string[])[]): string => rows.map((r) => `${r.map((c) => (/[",\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(",")}\n`).join("");
/** Read apart from Tables' own reader, so a fault in that one shows. */
function read(text: string): string[][] {
  const out: string[][] = [], cell = /(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n)/y;
  for (let row: string[] = [], m = cell.exec(text); m; m = cell.exec(text)) { row.push(m[1] === undefined ? m[2] : m[1].replaceAll('""', '"')); if (m[3] === "\n") { out.push(row); row = []; } }
  return out;
}

async function play(seed: number): Promise<string | null> {
  const draw = drawn(seed), upTo = (n: number) => Math.floor(draw() * n), one = <T,>(l: readonly T[]): T => l[upTo(l.length)], price = () => (draw() * (draw() < 0.2 ? 3000 : 90)).toFixed(2);
  let columns = ["Item", ...VALUES], rows = ITEMS.slice(0, 6 + upTo(6)).map((n) => [n, price(), String(upTo(50)), one(["red", "blue", ""])]);
  let text = write([columns, ...rows]), state: Followed = follow({ columns, rows, header: true }, [0, 1, 2, 3], columns);
  /** What is the person's: "item|column" and what they wrote; rows they took out; rows of their own. */
  const theirs = new Map<string, string>(), out = new Set<string>(), own = new Set<string>(), did: string[] = [];
  let notes = 0;

  for (let step = 0; step < 8; step++) {
    for (let n = upTo(4); n > 0; n--) {
      const all = read(text), [head] = all, body = all.slice(1), item = head.indexOf("Item"), row = one(body), key = row[item], what = draw();
      const set = (c: string, v: string) => { row[head.indexOf(c)] = v; theirs.set(`${key}|${c}`, v); did.push(`${key}: ${c} = ${v}`); };
      if (what < 0.35) { const c = one(VALUES); set(c, c === "Colour" ? `mine ${upTo(99)}` : `${1000 + upTo(9000)}.77`); }
      else if (what < 0.5 && notes < 3) { const at = upTo(head.length + 1), name = `Note ${++notes}`; for (const r of body) { const v = draw() < 0.4 ? `n${upTo(999)}, ok` : ""; theirs.set(`${r[item]}|${name}`, v); r.splice(at, 0, v); } head.splice(at, 0, name); did.push(`a column ${name}`); }
      else if (what < 0.62) { body.sort(() => draw() - 0.5); did.push("another order"); }
      else if (what < 0.7 && !own.has(key) && out.size < 2) { body.splice(body.indexOf(row), 1); out.add(key); for (const k of [...theirs.keys()]) if (k.startsWith(`${key}|`)) theirs.delete(k); did.push(`${key} taken out`); }
      else if (what < 0.8) { const name = `Own ${own.size}`; own.add(name); body.push(head.map((c) => { const v = c === "Item" ? name : c === "Price" ? "5.55" : ""; if (c !== MARK) theirs.set(`${name}|${c}`, v); return v; })); did.push(`a row ${name}`); }
      else if (what < 0.9 && head.includes(MARK)) set(MARK, `${row[head.indexOf(MARK)]} asked Ravi`.trim());
      else if (what < 0.95) { const a = upTo(head.length), b = upTo(head.length); for (const r of all) [r[a], r[b]] = [r[b], r[a]]; did.push("two columns swapped"); }
      text = write([head, ...body]);
    }
    for (let n = upTo(4); n > 0; n--) {
      const what = draw(), item = columns.indexOf("Item");
      if (what < 0.5) { const c = one(["Price", "Left"]); one(rows)[columns.indexOf(c)] = c === "Price" ? price() : String(upTo(50)); }
      else if (what < 0.65 && rows.length > 5) rows.splice(upTo(rows.length), 1);
      else if (what < 0.8) { const name = ITEMS.find((i) => !rows.some((r) => r[item] === i)); if (name) rows.splice(upTo(rows.length), 0, columns.map((c) => (c === "Item" ? name : c === "Price" ? price() : c === "Left" ? "3" : "red"))); }
      else if (what < 0.9) rows.sort(() => draw() - 0.5);
      else { const order = columns.map((_, i) => i).sort(() => draw() - 0.5); columns = order.map((i) => columns[i]); rows = rows.map((r) => order.map((i) => r[i])); }
    }

    const page: PageRows = { columns, header: true, rows: rows.map((r) => [...r]) }, before = read(text), table = await openCsvOnly(enc.encode(text), false);
    const m = merge(await table.sheet(0), state, page, `2026-12-24 1${step}:00`), wrong = (words: string) => `seed ${seed}, update ${step}: ${words}. ${did.join("; ")}`;
    if (m.why !== undefined) return wrong(`paused: ${m.words}`);
    if (m.changes) text = dec.decode(await table.save([m.changes])).replaceAll("\r\n", "\n");
    state = JSON.parse(JSON.stringify(m.next));

    const now = read(text), [head] = now, item = head.indexOf("Item"), was = before[0].indexOf("Item"), by = new Map(now.slice(1).map((r) => [r[item], r]));
    if (head.slice(0, before[0].length).join() !== before[0].join()) return wrong("the columns are not where they were");
    if (now.slice(1, before.length).map((r) => r[item]).join() !== before.slice(1).map((r) => r[was]).join()) return wrong("the rows are not where they were");
    if (by.size !== now.length - 1) return wrong("a row is there twice");
    for (const [k, v] of theirs) { const [i, c] = k.split("|"), have = by.get(i)?.[head.indexOf(c)]; if (have !== v) return wrong(`${i}, ${c} says “${have}”, and they wrote “${v}”`); }
    for (const i of out) if (by.has(i)) return wrong(`${i} is back, and they took it out`);
    for (const r of rows) {
      const i = r[columns.indexOf("Item")];
      if (!out.has(i)) for (const c of VALUES) if (!theirs.has(`${i}|${c}`) && by.get(i)?.[head.indexOf(c)] !== r[columns.indexOf(c)]) return wrong(`${i}, ${c} says “${by.get(i)?.[head.indexOf(c)]}”, and the page “${r[columns.indexOf(c)]}”`);
    }
  }
  return null;
}

it("loses nothing of the person's in 1,600 updates, and brings in all of the page's", async () => {
  for (let seed = 1; seed <= 200; seed++) expect(await play(seed * 7919)).toBeNull();
}, 20_000);
