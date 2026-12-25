import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../core/jobs";
import { KV } from "../core/types";
import type { Watch } from "../watch/core/types";
import { WATCH_KV } from "../watch/store";
import { TICK_ACTION, watchActions, type Ctx } from "../watch/worker";
import { SEND_CHARS } from "./core/ask";
import { answerActions } from "./worker";

const prose = Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${"abcdefghijkl"[i]} says something of its own about the swimming baths and their rooms.</p>`).join("");
const html = (inner: string, title = "Baths") => `<html><head><title>${title}</title></head><body><main>${prose}${inner}</main><footer><p>Phone: 020 7946 0999</p></footer></body></html>`;
const URL_ = "https://baths.example/prices", START = new Date(2026, 11, 24, 8, 0, 0).getTime();
let clock = START;
type Site = { status?: number; body?: string; headers?: Record<string, string>; url?: string } | Error;
const price = (p: string) => ({ body: html(`<table><tr><th>Day pass</th><td>${p}</td></tr></table>`) });

function host(o: { site?: Site; model?: (body: any) => unknown; page?: () => unknown } = {}) {
  const kv = new Map<string, unknown>(), calls: { cap: string; op: string; args: any }[] = [], state = { site: o.site ?? price("£8.50"), model: o.model, page: o.page };
  const same = (k: string, c: any) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    calls.push({ cap: capability, op, args });
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/compareExchange": if (!same(args.key, args.expected)) return { swapped: false }; kv.set(args.key, structuredClone(args.replacement.value)); return { swapped: true };
      case "storage.kv/compareExchangeMany": if (!Object.entries(args.checks).every(([k, c]) => same(k, c))) return { swapped: false }; for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v)); for (const k of args.deleteKeys ?? []) kv.delete(k); return { swapped: true };
      case "net.fetch/request": if (state.site instanceof Error) throw state.site; return { status: 200, url: args.url, headers: { "content-type": "text/html; charset=utf-8" }, size: 1000, ...state.site };
      case "host.webview/create": if (!state.page) throw Object.assign(new Error("no window"), { code: "unsupported_role" }); return { id: "wv_1" };
      case "host.webview/eval": clock += 500; return { result: state.page?.() };
      case "host.webview/closeAll": case "host.webview/setMuted": case "host.webview/close": return {};
      case "model/models": return { models: state.model ? [{ id: "m" }] : [] };
      case "model/complete": return { text: JSON.stringify(state.model?.(JSON.parse(args.messages[0].content))) };
      case "schedule/list": return { schedules: [] };
      case "schedule/set": case "schedule/remove": return {};
      case "notify/toast": return { ok: true };
      default: throw new Error(`unexpected ${capability}/${op}`);
    }
  };
  const ctx = (actor: Ctx["actor"] = { kind: "app", appId: "dev.mini.browser" }, task?: string): Ctx => ({ cap, actor, ...(task ? { task } : {}), invoke: async () => ({}) });
  const did = (c: string, op: string) => calls.filter((x) => x.cap === c && x.op === op);
  return { kv, state, ctx, did, toasts: () => did("notify", "toast").map((c) => c.args), rows: () => (kv.get(KV.jobs) as Job[] | undefined) ?? [], watch: () => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches[0] as Watch };
}
type Host = ReturnType<typeof host>;
const now = (h: Host, input: Record<string, unknown>, ctx = h.ctx()) => answerActions["browser.page.answer.v1"]({ url: URL_, ...input }, ctx);
const every = (h: Host, input: Record<string, unknown> = {}) => watchActions["browser.watch.create.v1"]({ url: URL_, ask: "price of a day pass", every: "day", answer: "different", tell: "notice", ...input }, h.ctx());
const later = async (h: Host, minutes = 24 * 60) => { clock += minutes * 60_000; return watchActions[TICK_ACTION]({}, h.ctx()); };

beforeEach(() => { clock = START; vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("once, now", () => {
  it("reads the page out of sight and answers in its words, without a model, keeping nothing of the page", async () => {
    const h = host({ model: () => { throw new Error("not needed"); } });
    expect(await now(h, { ask: "How much is a day pass?", allowModel: true })).toEqual({ answer: { says: "found", by: "mini", parts: [{ text: "£8.50", line: "Day pass £8.50" }] }, page: { url: URL_, title: "Baths" }, visitor: true });
    expect(h.did("model", "complete")).toEqual([]);
    expect([...h.kv.keys()]).toEqual([WATCH_KV.ledger]);
    // The foot of the page counts.
    expect(await now(h, { ask: "phone number" })).toMatchObject({ answer: { parts: [{ text: "020 7946 0999" }] } });
  });
  it("asks for a yes before a model reads anything, then takes only the page's own words from it", async () => {
    const h = host({ model: (q) => ({ found: "yes", parts: [{ line: q.lines.find((l: any) => l.text.includes("rooms")).n, text: "swimming baths" }] }) });
    expect(await now(h, { ask: "what is this about" })).toEqual({ needs: "model" });
    expect(h.did("model", "complete")).toEqual([]);
    expect(await now(h, { ask: "what is this about", allowModel: true })).toMatchObject({ answer: { by: "model", parts: [{ text: "swimming baths" }] } });
    expect(h.did("model", "complete")[0]?.args).not.toHaveProperty("tools");
  });
  it("says that the page does not say it, and never guesses", async () => {
    const h = host({ model: () => ({ found: "no" }) });
    expect(await now(h, { ask: "price of a towel", allowModel: true })).toMatchObject({ answer: { says: "none", parts: [] } });
    h.state.model = () => "The towel is probably £2";
    expect(await now(h, { ask: "price of a towel", allowModel: true })).toMatchObject({ answer: { says: "unsure", parts: [] } });
  });
  it("a very long page is asked about in a few rounds, and it says when some of it was not read", async () => {
    const line = (i: number) => `Minute ${i} of the meeting says something about the budget and little else that matters here`;
    const long = (n: number, at = -1) => ({ body: `<body><main>${Array.from({ length: n }, (_, i) => `<p>${i === at ? "The new slide was painted green" : line(i)}</p>`).join("")}</main></body>` });
    const sizes: number[] = [], h = host({ site: long(300), model: (q) => { sizes.push(JSON.stringify(q.lines).length); const hit = q.lines.find((l: any) => l.text.includes("slide")); return hit ? { found: "yes", parts: [{ line: hit.n, text: "green" }] } : { found: "no" }; } });
    expect(await now(h, { ask: "colour of the slide", allowModel: true })).toMatchObject({ answer: { says: "none" } });
    expect(sizes).toHaveLength(3);
    expect(Math.max(...sizes)).toBeLessThan(SEND_CHARS * 1.3);
    h.state.site = long(5000, 4000);
    expect(await now(h, { ask: "colour of the slide", allowModel: true })).toMatchObject({ answer: { says: "found", parts: [{ text: "green", line: "The new slide was painted green" }] } });
    h.state.site = long(1000);
    expect(await now(h, { ask: "colour of the slide", allowModel: true })).toMatchObject({ answer: { says: "none", partly: true } });
  });
  it("waits for a page that fills in late", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let looks = 0;
    const text = "The baths are open every day of the week for everyone who likes to swim.\n".repeat(8);
    const h = host({ site: { body: "<html><body><div id=root></div><noscript>You need to enable JavaScript</noscript></body></html>" }, page: () => ({ ready: "complete", bytes: 1, url: URL_, title: "Baths", text: ++looks < 4 ? `${text}Loading prices…` : `${text}Day pass £9.10`, extra: [], data: [], password: false }) });
    const got = now(h, { ask: "price of a day pass" });
    await vi.runAllTimersAsync();
    expect(await got).toMatchObject({ answer: { parts: [{ text: "£9.10" }] } });
    expect(h.did("host.webview", "close")).toHaveLength(1);
  });
  it("a page that never stops loading is no answer, and no page without one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const text = "The baths are open every day of the week for everyone who likes to swim.\n".repeat(8);
    const h = host({ model: () => ({ found: "no" }), site: { status: 403 }, page: () => ({ ready: "complete", bytes: 1, url: URL_, title: "Baths", text: `${text}Loading prices…`, extra: [], data: [], password: false }) });
    const got = now(h, { ask: "price of a day pass", allowModel: true });
    await vi.runAllTimersAsync();
    expect(await got).toMatchObject({ answer: { says: "unsure", late: true } });
  });
  it.each([[{ status: 401 }, "sign_in"], [{ status: 404 }, "gone"], [{ status: 503 }, "site_error"], [{ body: "<body><h1>Sign in</h1><form><input name=u><input type=password></form></body>" }, "sign_in"], [Object.assign(new Error("slow"), { code: "timeout" }), "slow"]] as const)("a page that cannot be read says why: %o", async (site, problem) => {
    const h = host({ site: site as Site });
    await expect(now(h, { ask: "the price" })).rejects.toMatchObject({ code: "upstream_error", detail: { problem } });
  });
  it("leaves alone what the organisation's rules block, also when the address leads there", async () => {
    const policy = { browser: { blockedDomains: ["blocked.example"] } }, ask = (h: ReturnType<typeof host>, url: string) => answerActions["browser.page.answer.v1"]({ url, ask: "price of a day pass" }, { ...h.ctx(), policy });
    const h = host();
    await expect(ask(h, "https://blocked.example/")).rejects.toMatchObject({ detail: { problem: "blocked" } });
    expect(h.did("net.fetch", "request")).toEqual([]);
    h.state.site = { ...price("£4.00"), url: "https://blocked.example/prices" };
    await expect(ask(h, URL_)).rejects.toMatchObject({ detail: { problem: "blocked" } });
  });
  it("reads what the person's own tab shows instead, also behind a sign-in, and asks the site for nothing", async () => {
    const h = host({ site: { status: 401 } }), page = { ready: "complete", bytes: 1, url: URL_, title: "My baths", text: "Day pass £4.00\nHello", extra: [], data: [], password: false };
    expect(await now(h, { ask: "price of a day pass", page })).toMatchObject({ answer: { parts: [{ text: "£4.00" }] }, visitor: false });
    expect(h.did("net.fetch", "request")).toEqual([]);
    await expect(now(h, { ask: "price of a day pass", page: { url: URL_, text: "" } })).rejects.toMatchObject({ code: "upstream_error" });
  });
  it("keeps out private tabs, sites never kept, own-network addresses, agents and other apps", async () => {
    const h = host();
    await expect(now(h, { ask: "the price", private: true })).rejects.toMatchObject({ detail: { reason: "private" } });
    await expect(now(h, { ask: "the price", tabId: "t_not_in_the_list" })).rejects.toMatchObject({ detail: { reason: "private" } });
    await expect(now(h, { ask: "the price", url: "https://mail.google.com/mail/u/0/" })).rejects.toMatchObject({ detail: { reason: "never_kept" } });
    await expect(now(h, { ask: "the price", url: "http://192.168.1.1/" })).rejects.toMatchObject({ detail: { reason: "not_public" } });
    await expect(now(h, { ask: "the price" }, h.ctx({ kind: "app", appId: "x.other" }))).rejects.toMatchObject({ code: "forbidden" });
    await expect(now(h, { ask: "the price" }, h.ctx(undefined, "run_1"))).rejects.toMatchObject({ code: "forbidden" });
    await expect(now(h, { ask: " " })).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.did("net.fetch", "request")).toEqual([]);
  });
});

describe("on a schedule", () => {
  it("answers at once without a notice, then speaks only when the answer is another one", async () => {
    const h = host();
    expect(await every(h, { at: "08:00" })).toMatchObject({ created: true, alreadyTrue: false, watch: { once: false, status: "on", means: "Brings you “price of a day pass” from the page, when it is different.", answer: { parts: [{ text: "£8.50" }] } } });
    await later(h);
    h.state.site = { body: html("<p>News: the café has reopened</p><table><tr><th>Day pass</th><td>£8.50</td></tr></table>") };
    await later(h);
    expect(h.toasts()).toEqual([]);
    expect(h.rows()).toEqual([]);
    h.state.site = price("£9.00");
    await later(h);
    expect(h.toasts()).toEqual([{ text: "price of a day pass: “£9.00” (Baths)", action: "Open", deliver: true, view: { appId: "dev.mini.browser", viewId: "main", params: { url: URL_, quote: "Day pass £9.00" } } }]);
    // The Answers list has it, also with no view open.
    expect(h.rows()).toMatchObject([{ ask: "price of a day pass", state: "done", answer: "£9.00", was: "£8.50", on: { url: URL_, title: "Baths" }, repeat: { watch: h.watch().id, when: "every day at 08:00", speak: "different" } }]);
    expect(h.watch().status).toBe("on");
  });
  it("speaks every time when asked to", async () => {
    const h = host();
    await every(h, { answer: "each" });
    await later(h); await later(h);
    expect(h.toasts().map((t) => t.text)).toEqual(Array(2).fill("price of a day pass: “£8.50” (Baths)"));
    expect(h.rows()).toHaveLength(1);
    expect(h.rows()[0]).not.toHaveProperty("was");
  });
  it("gives an answer asked for again back to the card, and no notice says it a second time", async () => {
    const h = host(), { watch } = await every(h);
    h.state.site = price("£9.00");
    clock += 60_000;
    expect(await watchActions["browser.watch.check.v1"]({ id: watch.id }, h.ctx())).toMatchObject({ watch: { answer: { parts: [{ text: "£9.00" }] } } });
    expect(h.toasts()).toEqual([]);
    expect(await watchActions["browser.watch.updates.v1"](undefined, h.ctx())).toMatchObject({ updates: [] });
    h.state.site = price("£9.50");
    await later(h, 25 * 60);
    expect(h.toasts()).toMatchObject([{ text: "price of a day pass: “£9.50” (Baths)" }]);
  });
  it("one that was not marked to be told right away waits for the summary of the day", async () => {
    const h = host();
    await every(h, { tell: "summary", at: "12:00" });
    h.state.site = price("£9.00");
    await later(h, 28 * 60);
    expect(h.toasts()).toEqual([]);
    expect(await watchActions["browser.watch.updates.v1"](undefined, h.ctx())).toMatchObject({ updates: [{ quote: "Day pass £9.00", rightAway: false }] });
    await later(h, 21);
    expect(h.toasts()).toMatchObject([{ text: "price of a day pass: “£9.00” (Baths)" }]);
  });
  it("tells once that the answer is gone, after a second look", async () => {
    const h = host({ site: price("£8.50"), model: () => ({ found: "no" }) });
    await every(h, { allowModel: true });
    h.state.site = { body: html("<p>Prices are being changed</p>") };
    await later(h);
    expect(h.toasts()).toEqual([]);
    await later(h, 16);
    expect(h.toasts()[0].text).toBe("Baths: the page no longer seems to say (price of a day pass).");
    await later(h);
    expect(h.toasts()).toHaveLength(1);
    // Half a page is not the answer going away.
    const g = host({ site: price("£8.50"), model: () => ({ found: "no" }) });
    await every(g, { allowModel: true });
    g.state.site = { body: html("<p>Loading</p>") }; await later(g);
    g.state.site = price("£8.50"); await later(g, 16);
    expect(g.toasts()).toEqual([]);
  });
  it("asks the model again only when the page is different, with its last answer beside it", async () => {
    const seen: unknown[] = [], h = host({ model: (q) => { seen.push(q); return { found: "yes", parts: [{ line: q.lines.find((l: any) => /slide/.test(l.text)).n, text: "green" }] }; } });
    h.state.site = { body: html("<p>The slide is green</p>") };
    await every(h, { ask: "colour of the slide", allowModel: true });
    await later(h); await later(h);
    expect(seen).toHaveLength(1);
    h.state.site = { body: html("<p>The slide is green</p><p>A new café opens on the first floor</p>") };
    await later(h);
    expect(seen[1]).toMatchObject({ last_answer: ["green"] });
    expect(h.toasts()).toEqual([]);
  });
  it("tells the first answer when it came late, and why there is none", async () => {
    const h = host({ site: { status: 503 } });
    expect(await every(h)).toMatchObject({ watch: { problem: { code: "site_error" } } });
    await later(h); await later(h);
    expect(h.rows()).toEqual([]); // no row to say it on: the person removed it
    h.state.site = price("£8.50");
    await later(h);
    expect(h.toasts().map((t: { text?: string }) => t.text)).toEqual(["Mini can’t check “baths.example”. baths.example is not working right now.", "price of a day pass: “£8.50” (Baths)"]);
    expect(h.rows()).toMatchObject([{ answer: "£8.50" }]);
    h.state.site = { status: 404 };
    for (let i = 0; i < 3; i++) await later(h);
    expect(h.rows()[0]).toMatchObject({ state: "done", answer: "£8.50", problem: "There is no page at this address any more." });
    h.state.site = price("£8.50");
    await later(h, 3 * 24 * 60);
    expect(h.rows()[0]).not.toHaveProperty("problem");
  });
  it("without a yes for the model it says so; one yes and the next look answers", async () => {
    const h = host({ model: (q) => ({ found: "yes", parts: [{ line: q.lines[0].n, text: "swimming baths" }] }) });
    const made = await every(h, { ask: "what is this about" });
    expect(made.watch.problem?.code).toBe("no_model");
    await watchActions["browser.watch.edit.v1"]({ id: made.watch.id, allowModel: true }, h.ctx());
    expect(await watchActions["browser.watch.check.v1"]({ id: made.watch.id }, h.ctx())).toMatchObject({ watch: { answer: { says: "found" }, rule: { kind: "answer", speak: "different" } } });
  });
  it("another question starts afresh; the same ask twice is one", async () => {
    const h = host(), made = await every(h);
    expect(await every(h)).toMatchObject({ created: false });
    const { watch } = await watchActions["browser.watch.edit.v1"]({ id: made.watch.id, ask: "phone number", answer: "each" }, h.ctx());
    expect(watch).toMatchObject({ rule: { kind: "answer", speak: "each" }, once: false });
    expect(watch).not.toHaveProperty("answer");
    await expect(every(h, { ask: "" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(every(h, { answer: "sometimes" })).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("another app's answers stay its own: they never reach the person's list", async () => {
    const h = host();
    await watchActions["browser.watch.create.v1"]({ url: URL_, ask: "price of a day pass", answer: "different" }, h.ctx({ kind: "app", appId: "x.trips" }));
    h.state.site = price("£9.00");
    await later(h);
    expect(h.rows()).toEqual([]);
  });
});
