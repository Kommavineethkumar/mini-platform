import { describe, expect, it } from "vitest";
import { type Diff, changesData, compareAnswers, compareRun, leftOut, reportCompare, sayDiff, sayKey, saysCompare, whyNotCompare } from "../src/core/compare";
import { newCollection, newReq } from "../src/core/request";
import type { Deps } from "../src/core/run";
import { scrubCollection } from "../src/core/secrets";
import type { Answer, ValueSet, Wire, WireAnswer } from "../src/core/types";

const answer = (body: unknown, more: Partial<Answer> = {}): Answer => ({ status: 200, url: "https://test.example.com/x", headers: { "content-type": "application/json" }, text: typeof body === "string" ? body : JSON.stringify(body), ms: 1, size: 1, redirects: [], ...more });
const says = (a: unknown, b: unknown): string[] => compareAnswers(answer(a), answer(b)).map(sayDiff);

describe("two answers, by what they mean", () => {
  it("the order of names, the way a number is written and the server's own address say nothing", () => {
    expect(says('{"a":1,"b":12.50}', '{ "b": 12.5, "a": 1 }')).toEqual([]);
    expect(compareAnswers(answer({ self: "https://test.example.com/a" }), answer({ self: "https://live.example.com/a" }, { url: "https://live.example.com/x", headers: { "Content-Type": "application/json" } }))).toEqual([]);
  });
  it("says a value that changed, its kind too, and what is new or gone", () => {
    expect(says({ price: 12.5 }, '{"price":"12.50"}')).toEqual(["price was 12.5, now 12.50 as text"]);
    expect(says({ n: "12" }, { n: 12 })).toEqual(["n was 12, now 12 as a number"]);
    expect(says({ a: 1, b: "x", c: null, d: [1], e: true }, { a: 2, b: "y", c: "z", d: {}, e: false })).toEqual(["a was 1, now 2", "b was “x”, now “y”", "c was null, now “z”", "d was a list of 1, now a group of values", "e was true, now false"]);
    expect(says({ user: { name: "Ada", old: 1 } }, { user: { name: "Ada", "new-one": { a: 1 } } })).toEqual(["user.old is gone, was 1", "user.new-one is new: a group of values"]);
  });
  it("keeps every digit of a long number apart", () => {
    expect(says('{"id":9007199254740993}', '{"id":9007199254740992}')).toEqual(["id was 9007199254740993, now 9007199254740992"]);
    expect(says('{"id":9007199254740993,"s":"9007199254740993"}', '{"id":9007199254740993,"s":"9007199254740993"}')).toEqual([]);
  });
  it("matches the entries of a list by their id, and says a new order once", () => {
    const a = { teas: [{ id: 1, name: "Assam", price: 1 }, { id: 2, name: "Sencha", price: 2 }, { id: 3, name: "Rooibos", price: 3 }] };
    expect(says(a, { teas: [a.teas[2], { id: 1, name: "Assam", price: 9 }, { id: 4, name: "Oolong", price: 4 }] })).toEqual(["teas[id 1].price was 1, now 9", "teas no longer has id 2, and 1 more like it", "teas has its entries in another order"]);
    expect(says(a, { teas: [...a.teas].reverse() })).toEqual(["teas has the same entries in another order"]);
  });
  it("counts entries that differ the same way as one thing", () => {
    const list = (f: (i: number) => unknown) => Array.from({ length: 30 }, (_, i) => ({ id: i, price: f(i) }));
    expect(says(list((i) => i), list((i) => String(i)))).toEqual(["the list[id 0].price was 0, now 0 as text, and 29 more like it"]);
  });
  it("plain values in a list: what left, what came, or another order", () => {
    expect(says({ t: ["a", "b"] }, { t: ["b", "a"] })).toEqual(["t has the same entries in another order"]);
    expect(says({ t: ["a", "b", "c"] }, { t: ["a", "c"] })).toEqual(["t no longer has “b”"]);
    expect(says({ t: ["a", "b"] }, { t: ["a", "x"] })).toEqual(["t had “b”, now “x”"]);
    expect(says([{ a: 1 }, { a: 2 }], [{ a: 1 }])).toEqual(["The answer had 2 entries, now 1"]);
  });
  it("never repeats what stands where a password or key does", () => {
    expect(says({ token: "aaa", x: { secret: 1 } }, { token: "bbb", x: {} })).toEqual(["token has another value", "x.secret is gone"]);
  });
  it("status and the headers that matter, not the date or a request id", () => {
    const b = answer({}, { status: 404, headers: { "Content-Type": "application/json;charset=UTF-8", "cache-control": "private, No-Store", date: "x", "x-request-id": "1" } });
    expect(compareAnswers(answer({}, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store,private", vary: "accept" } }), b).map(sayDiff)).toEqual(["Status was 200 OK, now 404 Not found", "Header vary is gone, was accept"]);
  });
  it("text, files and an answer that stopped being JSON", () => {
    const text = (t: string) => answer(t, { headers: {} });
    expect(compareAnswers(text("one\ntwo"), text("one\ntoo")).map(sayDiff)).toEqual(["The text differs, first on line 2"]);
    expect(says('{"a":1}', "<html>")).toEqual(["The answer was JSON, now not JSON"]);
    expect(compareAnswers(answer("", { text: undefined, base64: "AAAA", size: 3 }), answer("", { text: undefined, base64: "AAAB", size: 3 })).map(sayDiff)).toEqual(["The file is another one of the same size"]);
  });
  it("a place that is left out takes what is in it along, and nothing beside it", () => {
    expect([leftOut("$.meta.at", ["$.meta"]), leftOut("$.metadata", ["$.meta"]), leftOut("$.a[].b", ["$.a"]), leftOut("$.a#order", ["$.a#order"]), leftOut("header:x", [])]).toEqual([true, false, true, true, false]);
    expect(["$.teas[].price", "header:vary", "$.t#order", "status"].map(sayKey)).toEqual(["teas[].price", "header vary", "t in another order", "the status"]);
  });
});

const set = (id: string, name: string, base: string): ValueSet => ({ id, name, values: [{ id: `v${id}`, name: "base", value: base }] }), TEST = set("a", "Test server", "https://test.example.com"), LIVE = set("b", "Live server", "https://live.example.com");
function world(serve: (w: Wire, live: boolean, n: number) => Partial<WireAnswer>) {
  let t = 0, n = 0;
  const sent: string[] = [], waited: number[] = [], deps: Deps = { now: () => (t += 10), send: async (w) => { sent.push(`${w.method} ${w.url}`); const a = serve(w, w.url.includes("live"), ++n); if (a.status === 0) throw Object.assign(new Error("Connection refused"), {}); return { status: 200, url: w.url, headers: {}, ...a }; } };
  return { deps, sent, waited, wait: async (ms: number) => { waited.push(ms); } };
}

describe("a whole collection on two servers", () => {
  const c = newCollection("Shop", [newReq({ id: "teas", name: "Teas", url: "{{base}}/teas" }), newReq({ id: "same", name: "Same", url: "{{base}}/same" }), newReq({ id: "order", name: "Order", method: "POST", url: "{{base}}/orders", keeps: [{ id: "k", name: "order", path: ["id"] }] }), newReq({ id: "look", name: "Look up", url: "{{base}}/orders/{{order}}" })]);
  const serve = (_w: Wire, live: boolean, n: number) => ({ body: JSON.stringify({ at: `10:00:${n}`, request: { id: n }, id: `o${n}`, price: live ? 2 : 1 }) });
  it("leaves out what changes on every call, sends only what reads, and says what was left out", async () => {
    const w = world(serve), rows = await compareRun(c, TEST, LIVE, w.deps, { changes: false }, {}, w.wait);
    expect(w.sent.slice(0, 3)).toEqual(["GET https://test.example.com/teas", "GET https://test.example.com/same", "GET https://live.example.com/teas"]);
    expect(w.sent.some((s) => s.startsWith("POST"))).toBe(false);
    expect(w.waited[0]).toBeGreaterThan(500);
    expect(rows?.[0]).toMatchObject({ steady: ["$.at", "$.request.id", "$.id"], diffs: [{ key: "$.price", where: "price", says: "was 1, now 2" }] });
    expect(rows?.slice(2).map((r) => r.not)).toEqual(["Left out, because it changes data", "Test server: it was not sent: order has no value"]);
    expect(saysCompare(rows ?? [], () => [])).toEqual({ head: "2 of 2 answers differ.", rest: "2 were not compared." });
    expect(saysCompare(rows ?? [], (id) => (id === "same" ? ["$.price"] : [])).head).toBe("1 of 2 answers differs.");
    expect(reportCompare({ ...c, requests: c.requests.map((r) => (r.id === "same" ? { ...r, ignore: ["$.price"] } : r)) }, rows ?? [], { a: "Test server", b: "Live server" }, "Today")).toBe("Shop: 1 of 2 answers differs. 2 were not compared.\nToday. Was: Test server. Now: Live server.\n\nDiffers  Teas\n    price was 1, now 2\nNot compared  Order\n    Left out, because it changes data.\nNot compared  Look up\n    Test server: it was not sent: order has no value.\n");
  });
  it("after a yes, what changes data goes twice to the first server and once to the other", async () => {
    const w = world(serve), rows = await compareRun(c, TEST, LIVE, w.deps, { changes: true }, {}, w.wait);
    expect(w.sent.filter((s) => s.startsWith("POST"))).toEqual(["POST https://test.example.com/orders", "POST https://live.example.com/orders", "POST https://test.example.com/orders"]);
    expect(rows?.every((r) => !r.not)).toBe(true);
  });
  it("a server that does not answer, or answers one way and then another, is said as it is", async () => {
    const one = newCollection("One", [newReq({ id: "x", url: "{{base}}/x" })]), run = async (f: Parameters<typeof world>[0]) => { const w = world(f); return (await compareRun(one, TEST, LIVE, w.deps, { changes: false }, {}, w.wait))?.[0]; };
    expect((await run((_w, live) => ({ status: live ? 0 : 200 })))?.diffs).toEqual([{ key: "answer", where: "An answer", says: "came only from Test server. Live server: nothing answered at that address" }] satisfies Diff[]);
    expect((await run((_w, live) => ({ status: live ? 200 : 0 })))?.diffs[0]?.says).toMatch(/^came only from Live server/);
    expect(await run(() => ({ status: 0 }))).toMatchObject({ diffs: [], not: "Test server: nothing answered at that address" });
    expect(await run((_w, _l, n) => ({ status: n === 1 ? 200 : 500 }))).toMatchObject({ diffs: [], not: "Not certain. Test server answered 200 the first time and 500 the second" });
  });
  it("is not started when it would say nothing, and a stop ends it", async () => {
    expect(whyNotCompare(c, TEST, TEST)).toBe("Choose two different sets of values.");
    expect(whyNotCompare(c, TEST, undefined)).toBe("Choose two different sets of values.");
    expect(whyNotCompare(newCollection("C", [newReq({ url: "https://a.test" })]), TEST, LIVE)).toMatch(/^Both sets lead to the same addresses/);
    expect(whyNotCompare(c, TEST, LIVE)).toBeNull();
    const w = world(serve);
    expect(await compareRun(c, TEST, LIVE, w.deps, { changes: false }, { stopped: () => w.sent.length > 2 }, w.wait)).toBeNull();
    expect(w.sent.length).toBe(3);
    expect(c.requests.map(changesData)).toEqual([false, false, true, false]);
  });
  it("what is ignored stays with the request when it is saved", () => {
    expect(scrubCollection(newCollection("C", [newReq({ ignore: ["$.at"] })])).requests[0]?.ignore).toEqual(["$.at"]);
  });
});
