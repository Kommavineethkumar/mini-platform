// A watched page's history, over the watcher's real worker: what a check adds to it, what never does, and every way it goes away or
// comes back. The limits are tested in core/history.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageHtml, watchHost } from "../test-support/watchHost";
import { NEVER_KV_KEY } from "../core/lookAgain";
import { changesOf, changesSay } from "./core/changes";
import type { Watch } from "./core/types";
import { deleteHistory, putHistoryBack, readChecks, readHistory, readWatches, WATCH_KV } from "./store";

const HOUR = 3_600_000, URL_ = "https://hall.example/tickets", product = (price: number) => pageHtml(`<h1>Desk lamp</h1><p>€${price}</p><button>Add to cart</button>`, "Desk lamp");
let clock = 0, h: ReturnType<typeof watchHost>;
const call = <T = { watch: Watch }>(action: string, input: Record<string, unknown> = {}) => h.mini.call(`browser.watch.${action}.v1`, input) as Promise<T>;
const create = async (o: Record<string, unknown> = {}) => (await call("create", { url: URL_, title: "Tickets", tell: "notice", ...o })).watch;
const see = async (body: string, hours = 1) => { h.state.site = { body }; clock += hours * HOUR; await h.tick(); };
const versions = (id: string) => readHistory(h.mini, id);
const told = async (w: Watch) => (await versions(w.id)).map((v, i, all) => { const was = all[i - 1]; return was && !v.base ? changesSay(changesOf(w, was, v), v.price) : "-"; });

beforeEach(() => { clock = new Date(2026, 11, 1, 9).getTime(); vi.spyOn(Date, "now").mockImplementation(() => clock); h = watchHost(); });
afterEach(() => { vi.restoreAllMocks(); });

describe("what a check adds", () => {
  it("nothing while the page stands still, then how it was and how it is, then each change", async () => {
    const w = await create();
    for (let i = 0; i < 5; i++) await see(pageHtml(`<p>Sold out</p><p>Updated ${i} minutes ago</p>`));
    expect(h.kv.has(WATCH_KV.history(w.id))).toBe(false);
    await see(pageHtml("<p>Buy tickets</p><p>Updated 1 minute ago</p>"));
    await see(pageHtml("<p>Buy tickets</p><p>Updated 9 minutes ago</p>"));
    await see(pageHtml("<p>Buy tickets</p><p>Updated 2 minutes ago</p><p>There are now seats on the balcony as well.</p>"));
    expect(await told(w)).toEqual(["-", "“Sold out” became “Buy tickets”", "New: “There are now seats on the balcony as well.”"]);
    const list = await versions(w.id);
    expect(list.map((v) => [v.at - clock, v.base, v.told])).toEqual([[-3 * HOUR, true, undefined], [-2 * HOUR, undefined, true], [0, undefined, true]]);
  });
  it("a page that could not be read, or came half, is no version", async () => {
    const w = await create();
    h.state.site = new Error("down"); clock += HOUR; await h.tick();
    await see("<html><body><p>Sold</p></body></html>");
    await see(pageHtml("<p>Sold out</p>"), 5);
    expect(await versions(w.id)).toEqual([]);
  });
  it("every step of a price, in words", async () => {
    h.state.site = { body: product(59) };
    const w = await create({ ask: "when the price drops", once: false });
    for (const p of [59, 49, 49, 54]) await see(product(p));
    expect((await told(w)).map((t) => t.replace(/\.00/g, ""))).toEqual(["-", "The price went down to €49, from €59", "The price went up to €54, from €49"]);
    expect((await versions(w.id)).map((v) => v.price?.n)).toEqual([59, 49, 54]);
  });
  it("nothing for the Browser's own use of a watch", async () => {
    const w = await create({ tell: "off", ref: "tab" });
    await see(pageHtml("<p>Buy tickets</p>"));
    expect(h.kv.has(WATCH_KV.history(w.id))).toBe(false);
  });
  it("a year of changes stays small, and a check stays one write", async () => {
    const w = await create();
    for (let i = 0; i < 260; i++) await see(pageHtml(`<p>The winner of week ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcdefghij"[Math.floor(i / 26)]} is somebody else again.</p>`), 24);
    const list = await versions(w.id);
    // A watch ends after three months unless it is kept.
    expect(list.length).toBeGreaterThan(60);
    expect(JSON.stringify(h.kv.get(WATCH_KV.history(w.id))).length).toBeLessThan(40_000);
    await call("edit", { id: w.id, days: 366 });
    for (let i = 0; i < 150; i++) await see(pageHtml(`<p>The loser of week ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcdefghij"[Math.floor(i / 26)]} is somebody else again.</p>`), 24);
    expect(await versions(w.id)).toHaveLength(100);
  });
});

describe("where it goes", () => {
  const changed = async (o: Record<string, unknown> = {}) => { const w = await create(o); await see(pageHtml("<p>Buy tickets</p>")); expect(await versions(w.id)).toHaveLength(2); return w; };
  it("away with the watch, and with another page; not with other words", async () => {
    const w = await changed();
    await call("edit", { id: w.id, ask: "when it says “Sold out”" });
    expect(await versions(w.id)).toHaveLength(2);
    await call("edit", { id: w.id, url: "https://other.example/page" });
    expect(await versions(w.id)).toEqual([]);
    await call("edit", { id: w.id, url: URL_ }); await see(pageHtml("<p>Sold out</p>")); await see(pageHtml("<p>Buy tickets</p>"));
    await call("remove", { id: w.id });
    expect([...h.kv.keys()].filter((k) => k.includes(w.id))).toEqual([]);
  });
  it("along to where the page moved", async () => {
    const w = await changed(), list = (h.kv.get(WATCH_KV.list) as { watches: Watch[] });
    h.kv.set(WATCH_KV.list, { ...list, watches: list.watches.map((x) => ({ ...x, problem: { code: "moved", to: "https://hall.example/new/tickets", since: clock, first: clock, at: clock, n: 3 } })) });
    await call("edit", { id: w.id, url: "https://hall.example/new/tickets" });
    expect(await versions(w.id)).toHaveLength(2);
    await see(pageHtml("<p>Buy tickets</p>")); await see(pageHtml("<p>Sold out</p>"));
    expect(await told(w)).toEqual(["-", "“Sold out” became “Buy tickets”", "“Buy tickets” became “Sold out”"]);
  });
  it("away when its site is one Mini keeps nothing of", async () => {
    const w = await changed();
    h.kv.set(NEVER_KV_KEY, { hosts: ["hall.example"] });
    await see(pageHtml("<p>Sold out</p>"));
    expect((await readWatches(h.mini))[0]?.problem?.code).toBe("never_kept");
    expect(h.kv.has(WATCH_KV.history(w.id))).toBe(false);
    expect(h.kv.has(WATCH_KV.page(w.id))).toBe(false);
  });
  it("not away when the page only leads to such a site for once", async () => {
    const w = await changed();
    h.state.site = { body: pageHtml("<p>Mail</p>"), url: "https://mail.google.com/mail/u/0" } as never; clock += HOUR; await h.tick();
    expect((await readWatches(h.mini))[0]?.problem).toBeDefined();
    expect(await versions(w.id)).toHaveLength(2);
  });
  it("deleted by the person with its checks, while the watch goes on; and back with Undo, with what came meanwhile", async () => {
    const w = await changed(), was = await deleteHistory(h.mini, w.id);
    expect(was?.versions).toHaveLength(2);
    expect(await versions(w.id)).toEqual([]);
    expect(await readChecks(h.mini, w.id)).toEqual([]);
    // It goes on from how the page is now: what was deleted is not told again.
    await see(pageHtml("<p>Few tickets left</p>"));
    expect(await told(w)).toEqual(["-", "“Buy tickets” became “Few tickets left”"]);
    await putHistoryBack(h.mini, w.id, was as NonNullable<typeof was>);
    expect(await told(w)).toEqual(["-", "“Sold out” became “Buy tickets”", "“Buy tickets” became “Few tickets left”"]);
    expect(await readChecks(h.mini, w.id)).toHaveLength(3);
    expect(await deleteHistory(h.mini, "w_nothere")).toBeNull();
  });
  it("a check that runs while it is deleted brings none of it back", async () => {
    const w = await changed();
    h.state.site = { body: pageHtml("<p>Few tickets left</p>") }; clock += HOUR;
    let deleted = false;
    h.hooks.beforeSave = async () => { deleted = !!(await deleteHistory(h.mini, w.id)); };
    await h.tick();
    expect(deleted).toBe(true);
    expect(await versions(w.id)).toEqual([]);
  });
});
