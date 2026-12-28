// @vitest-environment happy-dom
// One made app reacts to another: a sale in Shop takes its quantity off the stock in Stockroom. Against a small stand-in for the Portal, with
// as many Minis at it as a test asks for: each has the engine for itself, and all hear what any of them writes.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Entry = { value: unknown; seq: number; by: string; at: number };
interface Op { op: "set" | "del"; id: string; value?: unknown; ifSeq?: number }
interface Hold { /** Called before a write is taken; throwing is a Portal that did not answer. */ before?: (who: string, room: string, ops: Op[]) => void | Promise<void>; /** The same after it was taken: the answer is lost. */ after?: (who: string, room: string, ops: Op[]) => void }
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Record<string, Entry>>, seq: 0, heard: [] as { who: string; ev: Record<string, unknown> }[], hold: {} as Hold, tables: null as unknown[] | null, only: [] as string[], /** What the app itself lets somebody do, for `<who> <app>`. */ levels: {} as Record<string, "view" | "add"> }));
const roomOf = (name: string): Record<string, Entry> => { const room = portal.rooms[name] ?? {}; portal.rooms[name] = room; return room; };
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const down = () => new m.HostError(502, { code: "upstream_error", message: "down" } as never);
  const req = async (method: string, path: string, body?: { ops: Op[]; session: string }) => {
    const url = new URL(path, "http://mini"), who = url.searchParams.get("account") ?? "", app = url.searchParams.get("app_id") ?? "", name = `${app}/${url.pathname.split("/")[6]}`;
    const room = roomOf(name);
    if (method === "GET") { await Promise.resolve(); return { head: portal.seq, entries: structuredClone(room) }; }
    const ops = body?.ops ?? [];
    try { await portal.hold.before?.(who, name, ops); } catch { throw down(); }
    if (portal.only.includes(`${who} ${name}`)) throw new m.HostError(403, { code: "forbidden", message: "no" } as never);
    const applied: { i: number; seq: number }[] = [], rejected: object[] = [];
    ops.forEach((op, i) => {
      const level = portal.levels[`${who} ${app}`];
      if (level === "view" || (level === "add" && room[op.id] && room[op.id]?.by !== who)) { rejected.push({ i, code: "not_yours" }); return; }
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: structuredClone(op.value), seq: portal.seq, by: who, at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    const taken = applied.map(({ i, seq }) => { const op = ops[i] as Op; return { op: op.op, id: op.id, ...(op.op === "set" ? { value: structuredClone(op.value) } : {}), seq, by: who, at: Date.now() }; });
    if (taken.length) portal.heard.push({ who, ev: { type: "portal.collab.ops", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { id: name }, data: { head: portal.seq, ops: taken, session: body?.session } } });
    try { portal.hold.after?.(who, name, ops); } catch { throw down(); }
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, actions: async () => structuredClone(portal.tables ?? []), portal: async () => ({}) } };
});

import type { RuleWords } from "@mini/types/teamRules";
const list = (appId: string, appName: string, table: string, one: string, many: string, team: string, fields: Record<string, string>, takes: Record<string, unknown> = {}) => ({
  id: `${table}.list.v1`, appId, appName, sideEffect: "none", input: { properties: takes },
  output: { "x-record": { one, many, title: "name", team, fields }, properties: { items: { items: { properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } },
});
const SHOP = "local.shop", STOCK = "local.stock", PRODUCTS = `${STOCK}/stoc.t-products`, BOOK = `${STOCK}/stoc.moves`;
const TABLES = [
  list(SHOP, "Shop", "sales", "sale", "sales", "sell", { name: "text", product: "text", quantity: "number", paid: "yesno", status: "choice", item: "link" }, { status: { enum: ["New", "Sent", "Returned"] } }),
  list(STOCK, "Stockroom", "products", "product", "products", "stoc", { name: "text", stock: "number", state: "choice", last: "text" }, { state: { enum: ["Here", "Taken"] } }),
];
/** The apps after somebody gave three fields other names in Builder. */
const called = <T extends object>(t: T, moved: Record<string, string[]>): T => { const u = structuredClone(t) as never as { output: { "x-record": object } }; u.output["x-record"] = { ...u.output["x-record"], moved }; return u as never as T; };
const RENAMED = [
  called(list(SHOP, "Shop", "sales", "sale", "sales", "sell", { name: "text", what: "text", pieces: "number" }), { what: ["product"], pieces: ["count", "quantity"] }),
  called(list(STOCK, "Stockroom", "products", "product", "products", "stoc", { name: "text", onHand: "number" }), { onHand: ["stock"] }),
];
const SALE = { app: { id: SHOP, name: "Shop" }, table: "sales", one: "sale", many: "sales" }, PRODUCT = { app: { id: STOCK, name: "Stockroom" }, table: "products", one: "product", many: "products" };
const match = { field: "name", words: "name", from: "product", fromWords: "product" }, QTY = { from: "quantity", words: "quantity" };
const take = { do: "other", ...PRODUCT, match, field: "stock", words: "stock", how: "down", by: QTY } as const;
const ADDED: RuleWords = { when: { on: "record", ...SALE, is: "added" }, does: [take] };

interface Mini { who: string; run: typeof import("./teamRulesRun"); open: typeof import("./teamRulesOpen"); save: (id: string, o: Record<string, unknown> | null) => Promise<void>; stock: (id: string, o: Record<string, unknown>) => Promise<void>; toasts: () => string[] }
const NAMES: Record<string, string> = { u_ben: "Ben", u_priya: "Priya" };
let minis: Mini[] = [];
/** Another Mini of the team: a person's, or their second computer's. */
async function mini(who = "u_ben"): Promise<Mini> {
  vi.resetModules();
  const [store, run, open, rooms, clients] = [await import("./store"), await import("./teamRulesRun"), await import("./teamRulesOpen"), await import("./coreRooms"), await import("./itemDiscussions")];
  const { recordsWritten, readyForRecords } = await import("./teamRulesRecords"), { followHeard } = await import("./teamRulesAmounts");
  store.status.value = "online" as never;
  store.contexts.value = { active: { account: who, org: "org", workspace: `${who}/ws` }, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: who, status: "online", user: { id: who, name: NAMES[who] }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: `${who}/ws`, name: "Design", role: "member", projects: [] }] }] }] } as never;
  const scope = clients.teamOfRow({ account: who, org: "org", note: { workspaceId: "ws", projectId: null } as never });
  if (!scope) throw new Error("no team");
  const put = async (app: string, room: string, id: string, o: Record<string, unknown> | null) => {
    const had = portal.rooms[`${app}/${room}`]?.[id]?.value as object | undefined;
    await rooms.writeTeamRoom(scope, app, room, "page", [o ? { op: "set", id, value: { ...(had ?? { createdAt: Date.now(), addedById: who, addedBy: NAMES[who] }), ...o } } : { op: "del", id }]);
  };
  const said: string[] = [];
  store.toasts.subscribe((all) => { said.push(...all.map((t) => t.text)); });
  await readyForRecords();
  const it: Mini = { who, run, open, save: (id, o) => put(SHOP, "sell.t-sales", id, o), stock: (id, o) => put(STOCK, "stoc.t-products", id, o), toasts: () => [...new Set(said)] };
  minis.push(it);
  // As teamRulesOpen.ts hands it on, which loads its parts when they are needed: then all of them would be the last Mini's.
  taps.set(it, new Set([(ev: never) => { if (!open.mayBeRecord(ev)) { store.eventTaps.forEach((t) => { t(ev); }); return; } void recordsWritten(ev); if ((ev as { mine: boolean }).mine) void followHeard(ev); }]));
  return it;
}
const taps = new Map<Mini, Set<(ev: never) => void>>();
/** What was written reaches everybody; `mine` for each Mini of whoever wrote it. */
async function deliver(): Promise<void> {
  for (const { who, ev } of portal.heard.splice(0)) for (const m of minis) for (const tap of taps.get(m) ?? []) tap({ ...ev, account: m.who, mine: m.who === who } as never);
}
/** Until nothing happens any more. */
async function rest(ms = 14_000): Promise<void> { for (let t = 0; t < ms; t += 200) { await deliver(); await vi.advanceTimersByTimeAsync(200); } }
const rule = (words: RuleWords, id = "r") => { roomOf("core/rules")[`rule-${id}`] = { value: { ...raw.ruleValue({ ...words, on: true, by: { id: "u_priya", name: "Priya" }, pos: 1 }) }, seq: ++portal.seq, by: "u_priya", at: 0 }; };
let raw: typeof import("@mini/types/teamRules");
const product = (id: string, o: Record<string, unknown>) => { roomOf(PRODUCTS)[id] = { value: { createdAt: 1, ...o }, seq: ++portal.seq, by: "u_priya", at: 1 }; };
const stock = (id = "mug"): unknown => (portal.rooms[PRODUCTS]?.[id]?.value as Record<string, unknown> | undefined)?.stock;
const field = (id: string, f: string): unknown => (portal.rooms[PRODUCTS]?.[id]?.value as Record<string, unknown> | undefined)?.[f];
const runs = () => raw.runsOf(Object.entries(portal.rooms["core/ruleruns"] ?? {}).map(([id, e]) => ({ id, ...e })));
const did = () => [...runs()].sort((a, b) => a.at - b.at || a.seq - b.seq).flatMap((r) => r.steps.map((s) => s.words));
const book = () => Object.values(portal.rooms[BOOK] ?? {}).map((e) => e.value as Record<string, unknown>);
const undo = async (m: Mini, i = 0) => { const scope = (await import("./itemDiscussions")).teamOfRow({ account: m.who, org: "org", note: { workspaceId: "ws", projectId: null } as never }), r = runs()[i]; if (!scope || !r) throw new Error("nothing to undo"); return m.run.undoRun(scope, r); };

// The first Mini loads all of it.
beforeAll(async () => { await mini(); }, 60_000);
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2027-03-01T09:00:00") });
  localStorage.clear(); minis = []; taps.clear();
  Object.assign(portal, { rooms: {}, seq: 0, heard: [], hold: {}, tables: TABLES, only: [], levels: {} });
  raw = await import("@mini/types/teamRules");
  product("mug", { name: "Blue mug", stock: 40 }); product("cup", { name: "Red cup", stock: 10 });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("a sale and the stock", () => {
  it("takes its quantity off the stock of its product, once, and says so", async () => {
    rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: " blue  MUG", quantity: 2 });
    await rest();
    expect(stock()).toBe(38);
    expect(did()).toEqual(["Took 2 off the stock of “Blue mug”, now 38"]);
    expect(runs()[0]?.words).toBe("When a sale is added in Shop, take its quantity off the stock of the product in Stockroom whose name is its product");
    expect(book()).toMatchObject([{ state: "done", to: "mug", n: -2, field: "stock", from: { app: SHOP, key: "record:sales:s1" } }]);
    expect(ben.toasts()).toEqual(["Team rule for “Sale 1”: took 2 off the stock of “Blue mug”, now 38"]);
  });
  it("is done once with two computers open, and by whoever added the sale", async () => {
    rule(ADDED);
    const ben = await mini(); await mini(); const priya = await mini("u_priya");
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 });
    await rest();
    expect(stock()).toBe(38);
    expect(priya.toasts()).toEqual([]);
    expect(runs().map((r) => r.who.name)).toEqual(["Ben"]);
  });
  it("counts each of many sales that teammates add in the same moment", async () => {
    rule(ADDED);
    const ben = await mini(), priya = await mini("u_priya");
    await Promise.all([1, 2, 3, 4, 5].flatMap((i) => [ben.save(`b${i}`, { name: `B${i}`, product: "Blue mug", quantity: i }), priya.save(`p${i}`, { name: `P${i}`, product: "Blue mug", quantity: 1 })]));
    await rest(20_000);
    expect(stock()).toBe(40 - 15 - 5);
    expect(did()).toHaveLength(10);
  });
  it("follows when the sale is corrected: another quantity, another product, removed", async () => {
    rule(ADDED);
    const ben = await mini(), priya = await mini("u_priya");
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); await rest();
    await priya.save("s1", { quantity: 5 }); await rest();
    expect(stock()).toBe(35);
    await ben.save("s1", { product: "Red cup" }); await rest();
    expect([stock(), stock("cup")]).toEqual([40, 5]);
    await ben.save("s1", null); await rest();
    expect([stock(), stock("cup")]).toEqual([40, 10]);
    expect(did()).toEqual(["Took 2 off the stock of “Blue mug”, now 38", "It was changed: took 3 off the stock of “Blue mug”, now 35", "It was changed: added 5 to the stock of “Blue mug”, now 40, and Took 5 off the stock of “Red cup”, now 5".replace("Took 5", "took 5"), "It was removed: added 5 to the stock of “Red cup”, now 10"]);
    expect(runs().filter((r) => r.steps[0]?.words.startsWith("It was changed: took 3"))[0]?.who.name).toBe("Priya");
  });
  it("leaves the number alone when something else of the sale changes, or the product gets another name", async () => {
    rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); await rest();
    await ben.save("s1", { status: "Sent" }); await rest();
    await ben.stock("mug", { name: "Navy mug" }); await rest();
    expect([stock(), did().length]).toEqual([38, 1]);
    await ben.save("s1", { quantity: 3 }); await rest();
    expect(stock()).toBe(37);
  });
  it("keeps what somebody counted anew: a correction moves it by the difference", async () => {
    rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); await rest();
    await ben.stock("mug", { stock: 100 }); await rest();
    await ben.save("s1", { quantity: 1 }); await rest();
    expect(stock()).toBe(101);
  });
});

describe("taking it back", () => {
  it("gives back as much, also when somebody else sold some since, and the sale no longer counts", async () => {
    rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); await rest();
    await ben.stock("mug", { stock: 30 }); await rest();
    expect(await undo(ben)).toBe("What the rule did is taken back");
    expect(stock()).toBe(32);
    expect(await undo(ben)).not.toBe("What the rule did is taken back");
    await ben.save("s1", { quantity: 9 }); await rest();
    expect(stock()).toBe(32);
    await ben.save("s1", null); await rest();
    expect(stock()).toBe(32);
  });
  it("says so when this person may no longer change the other app", async () => {
    rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); await rest();
    portal.only = [`u_ben ${PRODUCTS}`];
    expect(await undo(ben)).toBe("Nothing was taken back. It leaves what you may no longer change");
    expect(stock()).toBe(38);
  });
});

describe("what it waits for", () => {
  it("counts a ticked box, and gives it back when that is unticked, as often as somebody does it", async () => {
    rule({ when: { on: "record", ...SALE, is: "becomes", field: "paid", words: "paid", value: true }, does: [take] });
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2, paid: false }); await rest();
    expect(stock()).toBe(40);
    for (const [paid, left] of [[true, 38], [false, 40], [true, 38], [true, 38]] as const) { await ben.save("s1", { paid }); await rest(); expect(stock()).toBe(left); }
  });
  it("keeps what a status brought about when the sale goes on to the next one", async () => {
    rule({ when: { on: "record", ...SALE, is: "becomes", field: "status", words: "status", value: "Sent" }, does: [take] });
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2, status: "New" }); await rest();
    await ben.save("s1", { status: "Sent" }); await rest();
    await ben.save("s1", { status: "Returned" }); await rest();
    expect(stock()).toBe(38);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    await ben.save("s1", { status: "Sent" }); await rest();
    expect([stock(), did().at(-1)]).toEqual([38, "The stock in Stockroom was changed for it already"]);
  });
  it("starts nothing from what a rule wrote, but the rule for a number that came to its line, once", async () => {
    rule(ADDED);
    rule({ when: { on: "record", ...PRODUCT, is: "under", field: "stock", words: "stock", value: 38 }, does: [{ do: "set", ...PRODUCT, field: "last", words: "last", value: "Order more" }] }, "low");
    rule({ when: { on: "record", ...PRODUCT, is: "becomes", field: "last", words: "last", value: "Order more" }, does: [{ do: "other", ...SALE, match: { field: "product", words: "product", from: "name", fromWords: "name" }, field: "quantity", words: "quantity", how: "up", by: 1 }] }, "loop");
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 1 }); await rest();
    expect([stock(), field("mug", "last")]).toEqual([39, undefined]);
    await ben.save("s2", { name: "Sale 2", product: "Blue mug", quantity: 1 }); await rest();
    expect([stock(), field("mug", "last")]).toEqual([38, "Order more"]);
    await ben.save("s3", { name: "Sale 3", product: "Blue mug", quantity: 1 }); await rest();
    expect(did()).toEqual(["Took 1 off the stock of “Blue mug”, now 39", "Took 1 off the stock of “Blue mug”, now 38", "Set its last to Order more", "Took 1 off the stock of “Blue mug”, now 37"]);
    // By hand, over it and back.
    await ben.stock("mug", { stock: 60, last: "" }); await rest();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    await ben.stock("mug", { stock: 5 }); await rest();
    expect(field("mug", "last")).toBe("Order more");
  });
});

describe("when it cannot", () => {
  const says = async (o: Record<string, unknown>, before?: () => void, words: RuleWords = ADDED) => { rule(words); before?.(); const ben = await mini(); await ben.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2, ...o }); await rest(); return did()[0]; };
  it.each<[string, Record<string, unknown>, (() => void) | undefined, string]>([
    ["no such product", { product: "Green jug" }, undefined, "Stockroom has no product called “Green jug”"],
    ["two of them", {}, () => product("mug2", { name: "blue mug", stock: 1 }), "Stockroom has more than one product called “Blue mug”"],
    ["no product said", { product: "" }, undefined, "its product is not filled in"],
    ["no quantity", { quantity: null }, undefined, "its quantity is not filled in"],
    ["nobody counted it", {}, () => product("mug", { name: "Blue mug", stock: null }), "the stock of “Blue mug” is not filled in"],
    ["the app is not here", {}, () => { portal.tables = TABLES.slice(0, 1); }, "it is not in your Mini, or does not share its records"],
    ["not theirs to change", {}, () => { portal.only = [`u_ben ${PRODUCTS}`]; }, "you may not change it"],
    ["nor its book", {}, () => { portal.only = [`u_ben ${BOOK}`]; }, "you may not change it"],
    ["they may only look at the app", {}, () => { portal.levels = { [`u_ben ${STOCK}`]: "view" }; }, "you may not change it"],
    ["they may only add to the app", {}, () => { portal.levels = { [`u_ben ${STOCK}`]: "add" }; }, "you may not change it"],
  ])("says why, and changes nothing: %s", async (_n, o, before, why) => {
    expect(await says(o, before)).toBe(`The stock in Stockroom was not changed: ${why}`);
    expect([40, null]).toContain(stock());
  });
  it("tells it once and at once when the app says no", async () => {
    const asks: string[] = [];
    expect(await says({}, () => { portal.levels = { [`u_ben ${STOCK}`]: "view" }; portal.hold = { before: (_w, room) => { if (room === BOOK || room === PRODUCTS) asks.push(room); } }; })).toContain("you may not change it");
    expect(asks).toEqual([BOOK]);
    // Somebody who may change it corrects that sale: it is told as that one's own doing, and nothing is counted that never was.
    const sam = await mini("u_sam");
    await sam.save("s1", { quantity: 3 }); await rest();
    expect([stock(), did().length]).toEqual([40, 1]);
  });
  it("counts it once the sale is filled in, or the product is there", async () => {
    expect(await says({ quantity: null, product: "Green jug" })).toContain("no product");
    await minis[0]?.save("s1", { product: "Red cup" }); await rest();
    await minis[0]?.save("s1", { quantity: 4 }); await rest();
    expect([stock(), stock("cup")]).toEqual([40, 6]);
  });
  it("tells when it goes below nothing, and leaves that to people", async () => { expect(await says({ quantity: 41 })).toBe("Took 41 off the stock of “Blue mug”, now -1"); });
});

describe("cut short", () => {
  const sale = async (m: Mini) => { await m.save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); };
  const isStock = (room: string) => room === PRODUCTS;
  it("finishes what a closed Mini had begun, whether or not the number was changed, never twice", async () => {
    for (const at of ["before", "after"] as const) {
      Object.assign(portal, { rooms: {}, seq: 0, heard: [], hold: {} }); minis = []; taps.clear(); localStorage.clear();
      product("mug", { name: "Blue mug", stock: 40 }); rule(ADDED);
      const ben = await mini();
      let gone = false;
      // From here on this Mini reaches nobody any more.
      portal.hold = at === "before" ? { before: (_w, room) => { if (gone || isStock(room)) { gone = true; throw new Error("closed"); } } } : { after: (_w, room) => { if (isStock(room)) gone = true; if (gone) throw new Error("closed"); }, before: () => { if (gone) throw new Error("closed"); } };
      await sale(ben); await rest(6000);
      expect(book(), at).toMatchObject([{ state: "doing" }]);
      minis = []; taps.clear(); portal.hold = {};
      const again = await mini();
      await vi.advanceTimersByTimeAsync(60_000); again.run.resumeRules();
      await rest(30_000);
      expect([stock(), book()[0]?.state], at).toEqual([38, "done"]);
    }
  });
  it("does it when the Portal is back, and once when only its answer was lost", async () => {
    rule(ADDED);
    const ben = await mini();
    let lost = 1;
    portal.hold = { after: (_w, room) => { if (isStock(room) && lost-- > 0) throw new Error("lost"); } };
    await sale(ben); await rest(40_000);
    expect([stock(), book()[0]?.state]).toEqual([38, "done"]);
    expect(did()).toEqual(["Took 2 off the stock of “Blue mug”, now 38"]);
  });
  it.each(["the book", "the stock"])("comes back to it when the Portal was away for longer: %s", async (at) => {
    rule(ADDED);
    const ben = await mini();
    let away = false;
    portal.hold = { before: (_w, room) => { if (room === (at === "the book" ? BOOK : PRODUCTS)) away = true; if (away && !room.startsWith("core/")) throw new Error("away"); } };
    await sale(ben); await rest(12_000);
    expect([stock(), did()]).toEqual([40, ["The stock in Stockroom was not changed yet: Mini could not reach your team"]]);
    portal.hold = {};
    await rest(60_000);
    expect([stock(), did().at(-1)]).toEqual([38, "Mini reached your team again: took 2 off the stock of “Blue mug”, now 38"]);
  });
  it("starts over from what a teammate wrote in between", async () => {
    rule(ADDED);
    const ben = await mini(), priya = await mini("u_priya");
    let once = true;
    portal.hold = { before: async (who, room) => { if (who === "u_ben" && isStock(room) && once) { once = false; await priya.stock("mug", { stock: 20 }); } } };
    await sale(ben); await rest();
    expect(stock()).toBe(18);
  });
  it("lets the other computer finish first, and changes it once when both follow a correction", async () => {
    rule(ADDED);
    const ben = await mini(); await mini();
    await sale(ben); await rest();
    let slow = true;
    portal.hold = { before: async (_w, room) => { if (isStock(room) && slow) { slow = false; await new Promise((ok) => setTimeout(ok, 3000)); } } };
    await ben.save("s1", { quantity: 7 }); await rest(20_000);
    expect(stock()).toBe(33);
    expect(did()).toHaveLength(2);
  });
  it("leaves the numbers alone when a lot is removed at once", async () => {
    rule(ADDED);
    const ben = await mini();
    for (let i = 0; i < 12; i++) { await ben.save(`s${i}`, { name: `S${i}`, product: "Blue mug", quantity: 1 }); if (i % 5 === 4) await rest(); }
    await rest();
    expect(stock()).toBe(28);
    for (let i = 0; i < 12; i++) await ben.save(`s${i}`, null);
    await rest();
    expect(stock()).toBe(28);
    expect(ben.toasts().at(-1)).toBe("That is a lot at once, so your team’s rules leave the numbers in other apps as they are");
  });
});

describe("a field that holds a record of the other app", () => {
  const picked = (id: string, name: string) => ({ product: { ref: id && `${STOCK}/products/${id}`, name } });
  it("changes the record that was picked, whatever that is called now, and follows another pick", async () => {
    rule(ADDED);
    // Two of one name: the pick says which.
    product("mug2", { name: "Blue mug", stock: 7 });
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", ...picked("mug", "Blue mug"), quantity: 2 }); await rest();
    expect([stock(), stock("mug2")]).toEqual([38, 7]);
    await ben.stock("mug", { name: "Navy mug" });
    await ben.save("s2", { name: "Sale 2", ...picked("mug", "Blue mug"), quantity: 1 }); await rest();
    expect(did().at(-1)).toBe("Took 1 off the stock of “Navy mug”, now 37");
    await ben.save("s2", picked("cup", "Red cup")); await rest();
    expect([stock(), stock("cup")]).toEqual([38, 9]);
  });
  it("goes by the name where nothing was picked, and says it by its name when it is gone", async () => {
    rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", ...picked("", "red CUP"), quantity: 2 }); await rest();
    expect(stock("cup")).toBe(8);
    // A record of the same name is not the one that was picked.
    await ben.save("s2", { name: "Sale 2", ...picked("old", "Blue mug"), quantity: 2 }); await rest();
    expect([stock(), did().at(-1)]).toEqual([40, "The stock in Stockroom was not changed: the product “Blue mug” that was picked is not in Stockroom any more"]);
  });
});

describe("an app that calls its fields something else now", () => {
  it("goes on with a rule from before, and a sale from before is still followed", async () => {
    rule(ADDED);
    rule({ when: { on: "record", ...PRODUCT, is: "under", field: "stock", words: "stock", value: 36 }, does: [{ do: "task", title: "Order more", to: "who" }] }, "low");
    await (await mini()).save("s1", { name: "Sale 1", product: "Blue mug", quantity: 2 }); await rest();
    expect(stock()).toBe(38);
    minis = []; portal.tables = RENAMED;
    const ben = await mini();
    await ben.save("s2", { name: "Sale 2", what: "Blue mug", pieces: 3 }); await rest();
    // A Mini that has the app from before shows the same number.
    expect([field("mug", "onHand"), stock()]).toEqual([35, 35]);
    expect(runs().map((r) => r.rule).sort()).toEqual(["low", "r", "r"]);
    await ben.save("s1", null); await rest();
    expect([field("mug", "onHand"), stock()]).toEqual([37, 37]);
    expect(did()).toContain("It was removed: added 2 to “on hand” of “Blue mug”, now 37");
    await undo(ben, runs().findIndex((r) => r.steps[0]?.words.startsWith("Took 3")));
    expect([field("mug", "onHand"), stock()]).toEqual([40, 40]);
  });
});

describe("other changes to it", () => {
  it("sets a field to what the record says, or to a fixed value, and takes that back while nobody has changed it", async () => {
    rule({ when: { on: "record", ...SALE, is: "added" }, does: [{ do: "other", ...PRODUCT, match, field: "last", words: "last", how: "to", value: { from: "name", words: "name" } }, { do: "other", ...PRODUCT, match, field: "state", words: "state", how: "to", value: "Taken" }] });
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", product: "Blue mug" }); await rest();
    expect(did()).toEqual(["Set the last of “Blue mug” to Sale 1", "Set the state of “Blue mug” to Taken"]);
    await ben.stock("mug", { state: "Here" });
    expect(await undo(ben)).toBe("Taken back, except what somebody has changed since");
    expect([field("mug", "last"), field("mug", "state")]).toEqual([undefined, "Here"]);
  });
  it("adds to a number, by the record a sale is linked to", async () => {
    rule({ when: { on: "record", ...SALE, is: "added" }, does: [{ ...take, how: "up", by: 3, match: { field: "id", words: "", from: "item", fromWords: "item" } }] });
    const ben = await mini();
    await ben.save("s1", { name: "Delivery", item: "cup" }); await rest();
    expect(did()).toEqual(["Added 3 to the stock of “Red cup”, now 13"]);
  });
});

describe("an app whose records not everybody may see", () => {
  /** Somebody in the team is not to see what this app holds. */
  const closed = (app: string, team: string) => { Object.assign(roomOf(`${app}/${team}.sharing`), { roles: { value: { all: "edit", owner: { id: "u_priya", name: "Priya" } }, seq: ++portal.seq, by: "u_priya", at: 1 }, "role-u_sam": { value: { can: "none", name: "Sam" }, seq: ++portal.seq, by: "u_priya", at: 1 } }); };
  const written = () => JSON.stringify(portal.rooms["core/ruleruns"]);
  it.each([
    ["the other app", STOCK, "stoc", "Took 3 off the stock of a product", "It was changed: Took 2 off the stock of a product"],
    ["the one it starts in", SHOP, "sell", "Took 3 off the stock of “Blue mug”, now 37", "It was changed: Took 2 off the stock of “Blue mug”, now 35"],
  ])("does the same, and names no record of it where the whole team reads: %s", async (_n, app, team, first, then) => {
    closed(app, team); rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale for Birch", product: "Blue mug", quantity: 3 }); await rest();
    await ben.save("s1", { quantity: 5 }); await rest();
    expect(stock()).toBe(35);
    expect(did().map((w) => w.toLowerCase())).toEqual([first.toLowerCase(), then.toLowerCase()]);
    expect(written().includes("Blue mug")).toBe(app === SHOP);
    expect(written().includes("Birch")).toBe(app === STOCK);
    await undo(ben, runs().findIndex((r) => r.steps.some((x) => /^took/i.test(x.words)))); await rest();
    expect(stock()).toBe(40);
  });
  it.each([
    [{ product: "Pen" }, "Stockroom has no product with that name"],
    [{ product: "Pen", item: { ref: `${STOCK}/products/pen`, name: "Secret pen" } }, "Stockroom has no product with that name"],
  ])("nor what the record says, when there is no such one: %o", async (o, why) => {
    closed(SHOP, "sell"); rule(ADDED);
    const ben = await mini();
    await ben.save("s1", { name: "Sale 1", quantity: 1, ...o }); await rest();
    expect(did()).toEqual([`The stock in Stockroom was not changed: ${why}`]);
    expect(written()).not.toMatch(/pen/i);
  });
  it("nor what a field of the record says that goes on to the other app", async () => {
    closed(SHOP, "sell"); rule({ ...ADDED, does: [{ do: "other", ...PRODUCT, match, field: "last", words: "last", how: "to", value: { from: "name", words: "name" } }] });
    const ben = await mini();
    await ben.save("s1", { name: "Sale for Birch", product: "Blue mug", quantity: 1 }); await rest();
    expect(field("mug", "last")).toBe("Sale for Birch");
    expect(did()).toEqual(["Set the last of “Blue mug”"]);
    expect(written()).not.toContain("Birch");
  });
});
