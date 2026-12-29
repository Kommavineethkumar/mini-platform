// Numbers for shared records against a pretend Portal (docs/design/builder-record-numbers.md): what two devices do at once, somebody
// else's record that nobody numbers, and putting old entries together.
import { afterEach, describe, expect, it } from "vitest";
import { askNumber, type NumberRow, numberIn, onlyNumbered, teamNumbers, type TeamNumbers } from "../src/teamNumbers";
import { sameData } from "../src/protocol";
import { fakePortal, tick } from "./harness";

const WORDS = { lead: "INV-", width: 4, first: 1 };
const open: TeamNumbers[] = [];
afterEach(() => { for (const n of open.splice(0)) n.close(); });

/** One table that every device sees at once, and the room its numbers are in. */
function table() {
  const portal = fakePortal(), rows = new Map<string, { value: Record<string, unknown>; by: string }>(), devices: TeamNumbers[] = [];
  const writes: string[] = [];
  const add = (id: string, by: string, more: object = {}) => { rows.set(id, { value: { client: id, createdAt: rows.size + 1, ...more }, by }); };
  function device(who: string, o: { edits?: boolean; up?: () => boolean; leave?: number } = {}) {
    const n = teamNumbers({
      key: "ab12cd", tables: { invoices: WORDS }, leave: o.leave ?? 60_000,
      async request<R>(method: string, path: string, body?: unknown) { await tick(1); portal.who = who; return await portal.request(method, path, body) as R; },
      path: (room, action = "") => `/${room}${action}`,
      rows: () => [...rows].map(([id, r]): NumberRow => ({ id, value: r.value, sent: true, own: r.by === who })),
      open: () => o.up?.() ?? true, edits: () => o.edits ?? true,
      async write(_t, moves) { for (const m of moves) { writes.push(`${who} ${m.id}`); const r = rows.get(m.id); if (r) r.value = m.value; } for (const d of devices) d.look(); },
    });
    devices.push(n); open.push(n);
    return n;
  }
  const numbers = () => Object.fromEntries([...rows].map(([id, r]) => [id, numberIn(r.value)]));
  const live = () => Object.entries(portal.entries).filter(([, e]) => !e.tomb).map(([k]) => k);
  return { portal, rows, add, device, numbers, live, writes };
}
const until = async (what: () => boolean) => { for (let i = 0; i < 400 && !what(); i++) await tick(10); expect(what()).toBe(true); };

describe("numbers in a team", () => {
  it("are never given twice, however many add at once", async () => {
    const x = table(), people = ["sam", "kim", "ana"].map((w) => x.device(w));
    for (const who of ["sam", "kim", "ana"]) for (let i = 0; i < 12; i++) x.add(`${who}${i}`, who);
    for (const p of people) p.look();
    await until(() => Object.values(x.numbers()).every(Boolean));
    expect(new Set(Object.values(x.numbers())).size).toBe(36);
    expect(Math.max(...Object.values(x.numbers()).map((n) => Number(n.slice(4))))).toBe(36);
  });
  it("one record that two devices of a person see to at once has one number, and none is lost", async () => {
    const x = table(), a = x.device("sam"), b = x.device("sam");
    x.add("one", "sam");
    a.look(); b.look();
    await until(() => Boolean(x.numbers().one));
    await tick(60);
    x.add("two", "sam");
    a.look();
    await until(() => Boolean(x.numbers().two));
    expect(x.numbers()).toEqual({ one: "INV-0001", two: "INV-0002" });
    expect(x.live()).toEqual(["n-INV_19_-1", "n-INV_19_-2"]);
  });
  it("somebody else's record is left to them for a while, and to those who may change it", async () => {
    const x = table(), may = x.device("kim", { leave: 80 }), adds = x.device("ana", { leave: 0, edits: false });
    x.add("a", "sam");
    adds.look(); may.look();
    await tick(40);
    expect(x.numbers().a).toBe("");
    await until(() => x.numbers().a === "INV-0001");
    expect(x.writes).toEqual(["kim a"]);
  });
  it("the number somebody had for their own stays where it is free, and is another where it is not", async () => {
    const x = table(), sam = x.device("sam"), kim = x.device("kim");
    x.add("a", "sam", { "~:ask": "INV-0003" });
    sam.look();
    await until(() => Boolean(x.numbers().a));
    x.add("b", "kim", { "~:ask": "INV-0003" }); x.add("c", "kim", { "~:ask": "INV-0001" });
    kim.look();
    await until(() => Boolean(x.numbers().b && x.numbers().c));
    expect(x.numbers()).toEqual({ a: "INV-0003", b: "INV-0004", c: "INV-0001" });
    expect(JSON.stringify([...x.rows.values()])).not.toContain("~:ask");
  });
  it("a record that lost its number gets the same one back, and a removed one's never comes again", async () => {
    const x = table(), sam = x.device("sam");
    x.add("a", "sam"); x.add("b", "sam");
    sam.look();
    await until(() => Boolean(x.numbers().b));
    x.rows.delete("b");
    x.rows.set("a", { value: { client: "as it was before", createdAt: 1 }, by: "sam" });
    x.add("c", "sam");
    sam.look();
    await until(() => Boolean(x.numbers().a && x.numbers().c));
    expect(x.numbers()).toEqual({ a: "INV-0001", c: "INV-0003" });
  });
  it("old entries are put together before the room is full, and the numbers go on", async () => {
    const x = table(), sam = x.device("sam");
    for (let i = 1; i <= 1980; i++) { x.add(`r${i}`, "sam", { "~:no": `INV-${String(i).padStart(4, "0")}` }); x.portal.set(`n-INV_19_-${i}`, { lead: "INV-", n: i, r: `r${i}` }); }
    x.rows.delete("r1980");
    x.add("new", "sam");
    sam.look();
    await until(() => Boolean(x.numbers().new));
    expect(x.numbers().new).toBe("INV-1981");
    await tick(50);
    expect(x.live().length).toBeLessThan(520);
    expect(x.portal.entries["low-INV_19_"]?.value).toMatchObject({ lead: "INV-", n: 1480 });
    // Everything that says how far they went is gone but that: the next one still is the next.
    for (const k of x.live()) if (k.startsWith("n-")) delete x.portal.entries[k];
    x.rows.clear();
    x.add("last", "sam");
    sam.look();
    await until(() => Boolean(x.numbers().last));
    expect(x.numbers().last).toBe("INV-1481");
  });
  it("nothing is asked while there is no connection, nor when every record has its number", async () => {
    let up = false;
    const x = table(), sam = x.device("sam", { up: () => up });
    x.add("a", "sam");
    sam.look();
    await tick(200);
    expect(x.portal.calls).toEqual([]);
    up = true;
    sam.look();
    await until(() => Boolean(x.numbers().a));
    await tick(200);
    const calls = x.portal.calls.length;
    sam.look();
    await tick(200);
    expect(x.portal.calls.length).toBe(calls);
  });
});

it("a number alone is no change, and goes along as a wish when private records are shared", () => {
  expect(onlyNumbered({ a: 1 }, { a: 1, "~:no": "INV-0001" }, sameData)).toBe(true);
  expect(onlyNumbered({ a: 1 }, { a: 2, "~:no": "INV-0001" }, sameData)).toBe(false);
  expect(onlyNumbered({ a: 1 }, { a: 1 }, sameData)).toBe(false);
  expect(askNumber({ a: 1, "~:no": "INV-0001" })).toEqual({ a: 1, "~:ask": "INV-0001" });
});
