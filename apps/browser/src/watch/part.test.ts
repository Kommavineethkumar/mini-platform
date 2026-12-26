// A watch on one part of a page: only that part counts, it is read where it really is, and a part that cannot be found is said, never
// taken for a change. How a part is found again is core/pagePart.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describePart, type PartRef } from "../core/pagePart";
import { treeOfAnswer, treeOfHtml, wordsOf, type PageTree } from "../core/pagePartTree";
import { partDiff } from "./core/part";
import { READ_SCRIPT } from "./core/page";
import type { Watch } from "./core/types";
import { DOWN_SCRIPT } from "./load";
import { WATCH_KV } from "./store";
import { TICK_ACTION, watchActions, type Ctx } from "./worker";

const URL_ = "https://rates.example/today", START = new Date(2026, 11, 24, 9, 0, 0).getTime();
let clock = START;
beforeEach(() => { clock = START; vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const prose = (n = 0) => Array.from({ length: 8 }, (_, i) => `<p>Story ${"abcdefgh"[(i + n) % 8]}${n || ""} of the day is told here at some length by our own writers.</p>`).join("");
/** A page with a rate in it, and news around it that change all the time. */
const rates = (rate: string, o: { news?: number; stamp?: string; head?: string } = {}) => `<html><head><title>Rates</title></head><body><main><section><h2>News</h2>${prose(o.news)}</section><section><h2>${o.head ?? "Exchange rate"}</h2><div class="rate"><span class="l">One dollar:</span> <b class="v">${rate}</b></div><p>${o.stamp ?? "Updated 3 minutes ago"}</p></section></main></body></html>`;
const pick = (tree: PageTree | null, text: string): PartRef => {
  const all = tree?.els.filter((e) => wordsOf(tree, e) === text) ?? [], d = tree && describePart(tree, all[all.length - 1]?.i ?? -1);
  if (!d?.ok) throw new Error(`${text}: ${d?.why}`);
  return JSON.parse(JSON.stringify(d.ref)) as PartRef;
};
const RATE = pick(treeOfHtml(rates("84.91")), "84.91");

type Eval = (script: string) => unknown;
interface Args { key: string; value: unknown; entries: Record<string, unknown>; deleteKeys?: string[]; url: string; script: string; text: string; messages: { content: string }[] }
function host(html: string, open?: Eval) {
  const kv = new Map<string, unknown>(), state = { html, open, status: 200 }, toasts: string[] = [], ops: string[] = [], sent: string[] = [];
  const cap = async (c: string, op: string, args?: Record<string, unknown>): Promise<unknown> => {
    const a = (args ?? {}) as unknown as Args;
    ops.push(`${c}/${op}`);
    switch (`${c}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(a.key)) ?? null };
      case "storage.kv/set": kv.set(a.key, structuredClone(a.value)); return {};
      case "storage.kv/compareExchangeMany": for (const [k, v] of Object.entries(a.entries)) kv.set(k, structuredClone(v)); for (const k of a.deleteKeys ?? []) kv.delete(k); return { swapped: true };
      case "net.fetch/request": return { status: state.status, url: a.url, headers: { "content-type": "text/html" }, size: 1000, body: state.html };
      case "host.webview/create": if (!state.open) throw new Error("no window"); return { id: "wv" };
      case "host.webview/eval": return { result: state.open?.(a.script) };
      case "model/models": return { models: [{ id: "m" }] };
      case "model/complete": sent.push(a.messages[0]?.content ?? ""); return { text: '{"answer":"no","line":null}' };
      case "notify/toast": toasts.push(a.text); return {};
      case "schedule/list": return { schedules: [] };
      default: return {};
    }
  };
  const ctx: Ctx = { cap, actor: { kind: "user" }, invoke: async () => ({}) };
  const watch = () => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches[0] as Watch;
  return { state, toasts, ops, sent, ctx, kv, watch };
}
type Host = ReturnType<typeof host>;
const create = (h: Host, input: Record<string, unknown> = {}) => watchActions["browser.watch.create.v1"]({ url: URL_, part: RATE, tell: "notice", ...input }, h.ctx);
const later = async (h: Host, html?: string, minutes = 70) => { if (html !== undefined) h.state.html = html; clock += minutes * 60_000; return watchActions[TICK_ACTION]({}, h.ctx); };
const checks = async (h: Host) => (await watchActions["browser.watch.results.v1"]({ id: h.watch().id }, h.ctx)).checks;

describe("a part that is only a number", () => {
  it("tells of every new figure, with the one before, and of nothing else on the page", async () => {
    const h = host(rates("84.91"));
    const made = await create(h);
    expect(made).toMatchObject({ created: true, check: { result: "first" }, watch: { title: "Rates", part: { name: "One dollar", says: "84.91" }, means: "Tells you when the part you picked changes. The rest of the page does not count." } });
    await later(h, rates("84.91", { news: 3, stamp: "Updated 9 minutes ago" }));
    expect(h.toasts).toEqual([]);
    await later(h, rates("85.02", { news: 5 }));
    expect(h.toasts).toEqual(["One dollar on Rates changed from “84.91” to “85.02”."]);
    expect((await checks(h))[0]).toMatchObject({ result: "match", added: ["85.02"], gone: ["84.91"], quote: "85.02" });
    const { events } = await watchActions["browser.watch.events.v1"]({}, h.ctx);
    expect(events).toMatchObject([{ kind: "match", watch: { part: "One dollar" }, quote: "85.02" }]);
  });
});

it("waits for the day's summary unless it was to tell right away, and is named by its part there", async () => {
  const h = host(rates("84.91"));
  await create(h, { tell: undefined });
  await later(h, rates("85.02"));
  expect(h.toasts).toEqual([]);
  const { updates } = await watchActions["browser.watch.updates.v1"]({}, h.ctx);
  expect(updates).toMatchObject([{ title: "One dollar, Rates", added: ["85.02"], gone: ["84.91"], rightAway: false }]);
});

it("reads a price from the part alone, whatever else the page sells", async () => {
  const shop = (price: string, other: string) => `<html><head><title>Kettles</title></head><body><main><section><h2>Blue kettle</h2><div><span>Price:</span> <b>${price}</b></div><p>A kettle that holds a litre and a half of water.</p></section><section><h2>Others looked at</h2>${prose()}<ul><li>Red kettle, ${other}</li><li>Tea towel, ₹120</li></ul></section></main></body></html>`;
  const h = host(shop("₹1,299", "₹1,499")), part = pick(treeOfHtml(shop("₹1,299", "₹1,499")), "₹1,299");
  const r = await create(h, { part, ask: "when it costs ₹1,000 or less" });
  expect(r.watch).toMatchObject({ rule: { kind: "price", below: 1000 }, shop: { seen: { n: 1299, u: "INR" } } });
  await later(h, shop("₹1,299", "₹799"));
  expect(h.watch()).toMatchObject({ matches: 0, fails: 0 });
  await later(h, shop("₹949", "₹799"));
  expect(h.watch()).toMatchObject({ matches: 1, lastMatch: { quote: "₹949" } });
});

describe("a part that cannot be found", () => {
  it("is a problem, told once after two checks, and never a change; what happened meanwhile is told when it is back", async () => {
    const h = host(rates("84.91"));
    await create(h);
    const other = rates("12.40", { head: "Interest" }).replace("One dollar:", "Savings:");
    await later(h, other);
    expect(h.watch()).toMatchObject({ fails: 1, problem: { code: "part_gone" }, matches: 0 });
    await later(h); await later(h, undefined, 300);
    expect(h.toasts).toEqual(["Mini can’t check “One dollar” on “Rates”. The part you watch is not on the page."]);
    const said = (await watchActions["browser.watch.events.v1"]({}, h.ctx)).events;
    expect(said).toMatchObject([{ kind: "trouble", problem: "part_gone" }]);
    expect((await watchActions["browser.watch.list.v1"]({}, h.ctx)).watches[0]).toMatchObject({ problemSays: "The page opens, but the part you picked is not there, or Mini can’t tell which it is." });
    await later(h, rates("85.02"), 1500);
    expect(h.toasts.slice(1)).toEqual(["One dollar on Rates changed from “84.91” to “85.02”."]);
  });
  it("is known at once when the page a visitor gets has no such part", async () => {
    const h = host(rates("1").replace(/<div class="rate">.*?<\/div>/, "<p>Sign in to see the rate</p>"));
    expect(await create(h)).toMatchObject({ check: { result: "failed", problem: "part_gone" }, alreadyTrue: false });
  });
  it("keeps the page's own problems apart from it", async () => {
    const h = host(rates("84.91"));
    await create(h);
    h.state.status = 503;
    await later(h);
    expect(h.watch().problem?.code).toBe("site_error");
  });
});

describe("what is asked of a part", () => {
  it("looks for words in the part alone, not in the title or the rest", async () => {
    const page = (state: string) => `<html><head><title>Delivered or not</title></head><body><main>${prose()}<p>Delivered parcels are listed below.</p><dl><dt>State</dt><dd>${state}</dd></dl></main></body></html>`;
    const h = host(page("Packed"));
    expect(await create(h, { ask: "when it says “Delivered”", part: pick(treeOfHtml(page("Packed")), "Packed") })).toMatchObject({ alreadyTrue: false, watch: { means: "Tells you when the part you picked says “Delivered”." } });
    await later(h, page("Delivered"));
    expect(h.toasts).toEqual(["State on Delivered or not now says “Delivered”."]);
  });
  it("sends a model the part and nothing else of the page", async () => {
    const h = host(rates("84.91"));
    await create(h, { ask: "when the dollar gets cheaper than usual", allowModel: true });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toContain("84.91"); expect(h.sent[0]).not.toContain("Story");
  });
  it("is one watch with its page and part, and another part is another watch", async () => {
    const h = host(rates("84.91")), other = pick(treeOfHtml(rates("84.91")), "Exchange rate One dollar: 84.91 Updated 3 minutes ago");
    await create(h);
    expect(await create(h)).toMatchObject({ created: false });
    expect(await create(h, { part: other })).toMatchObject({ created: true });
    expect(await create(h, { part: undefined })).toMatchObject({ created: true });
  });
  it("can be given another part, or the whole page, and starts again from there", async () => {
    const h = host(rates("84.91"));
    await create(h);
    const id = h.watch().id, whole = pick(treeOfHtml(rates("84.91")), "Exchange rate One dollar: 84.91 Updated 3 minutes ago");
    expect((await watchActions["browser.watch.edit.v1"]({ id, part: whole }, h.ctx)).watch.part?.name).toBe("Exchange rate");
    expect(h.kv.has(WATCH_KV.page(id))).toBe(false);
    await later(h); expect(h.toasts).toEqual([]);
    expect((await watchActions["browser.watch.edit.v1"]({ id, every: "day" }, h.ctx)).watch.part?.name).toBe("Exchange rate");
    expect((await watchActions["browser.watch.edit.v1"]({ id, part: null }, h.ctx)).watch.part).toBeUndefined();
    await later(h); expect(h.toasts).toEqual([]);
    expect(h.watch().part).toBeUndefined();
  });
  it("refuses what is no part, and drops a watch whose part is damaged rather than watch the whole page", async () => {
    const h = host(rates("84.91"));
    for (const part of ["h2", { v: 1 }, { ...RATE, path: "" }]) await expect(create(h, { part })).rejects.toMatchObject({ code: "invalid_input", detail: { reason: "bad_part" } });
    await create(h);
    h.kv.set(WATCH_KV.list, { v: 1, watches: [{ ...h.watch(), part: { v: 1, tag: "b" } }] });
    expect((await watchActions["browser.watch.list.v1"]({}, h.ctx)).watches).toEqual([]);
  });
});

describe("a part that only the open page has", () => {
  const words = "Rates and news from the bank. ".repeat(30);
  const read = { ready: "complete", bytes: 10, url: URL_, title: "Rates", text: words, extra: [], data: [], password: false };
  const outline = (rate: string | null) => ({ v: 1, cut: false, page: ["body", 0, ["main", 0, ["p", 0, words], ...(rate === null ? [] : [["x-rate", 0, ["+shadow", 0, ["div", 0, ["span", 0, "One dollar: "], ["b", 0, rate]]]]])]] });
  const part = pick(treeOfAnswer(outline("84.91")), "84.91");
  const opened = (o: { rate: string | null; downTo?: number }) => { let at = 0; return (script: string) => (script === READ_SCRIPT ? read : script === DOWN_SCRIPT ? ++at <= 5 : outline(o.downTo !== undefined && at < o.downTo ? null : o.rate)); };
  it("is read there, inside a component, and compared there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = async <T>(p: Promise<T>): Promise<T> => { await vi.advanceTimersByTimeAsync(20_000); return p; };
    const o = { rate: "84.91" as string | null }, h = host(`<html><body><main><p>${words}</p><x-rate></x-rate></main></body></html>`, (s) => opened(o)(s));
    expect(await run(create(h, { part }))).toMatchObject({ check: { result: "first", via: "page" } });
    o.rate = "85.02"; await run(later(h));
    expect(h.toasts).toEqual(["One dollar on Rates changed from “84.91” to “85.02”."]);
    o.rate = null; await run(later(h));
    expect(h.watch().problem?.code).toBe("part_gone");
    expect(h.ops.filter((x) => x === "host.webview/create").length).toBe(h.ops.filter((x) => x === "host.webview/close").length);
  });
  it("is looked for down the page, when it comes only there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = host("<html><body><p>Loading</p></body></html>", opened({ rate: "84.91", downTo: 3 })), p = create(h, { part });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await p).toMatchObject({ check: { result: "first", via: "page" } });
  });
  it("is not believed in the page's text when the text says something else than the person saw", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const live = treeOfHtml(rates("84.91")), answer = (n: number): unknown[] => { const e = live.els[n] ?? live.els[0] as (typeof live.els)[number]; const kids = e.kids.map(answer); return [e.tag, e.at, ...(kids.length ? kids : [wordsOf(live, e)])]; };
    const h = host(rates("--"), (s) => (s === READ_SCRIPT ? read : { v: 1, page: answer(live.els.findIndex((e) => e.tag === "body")) })), p = create(h);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await p).toMatchObject({ check: { result: "first", via: "page" } });
    expect((h.kv.get(WATCH_KV.page(h.watch().id)) as { lines: string[] }).lines).toEqual(["84.91"]);
  });
});

describe("what is a change in a part", () => {
  const diff = (a: string[], b: string[]) => partDiff(a, b);
  it("is one word, one figure or one date", () => {
    for (const [a, b] of [["Packed", "Sent"], ["84.91", "85.02"], ["Thursday 7 January", "Friday 8 January"], ["12 left", "11 left"], ["14:20", "14:55"]] as const) expect(diff([a], [b])).toEqual({ added: [b], gone: [a], worth: true, quote: b });
  });
  it("is not the page's own clock, a line that moved, or the same row drawn as cells", () => {
    expect(diff(["Open", "Updated 3 minutes ago"], ["Open", "Updated 2 hours ago"]).worth).toBe(false);
    expect(diff(["Open", "As of 24 Dec 14:05"], ["Open", "As of 24 Dec 15:10"]).worth).toBe(false);
    expect(diff(["Oslo", "Lyon"], ["Lyon", "Oslo"]).worth).toBe(false);
    expect(diff(["Order 48377 Lamp Packed"], ["Order 48377", "Lamp", "Packed"]).worth).toBe(false);
  });
  it("is a new line in a list, an entry that left, and one of two that say the same", () => {
    expect(diff(["A", "B"], ["New", "A", "B"])).toMatchObject({ added: ["New"], gone: [] });
    expect(diff(["A", "B"], ["B"])).toMatchObject({ added: [], gone: ["A"], quote: "A", worth: true });
    expect(diff(["Full", "Full"], ["Full"])).toMatchObject({ gone: ["Full"], worth: true });
  });
});
