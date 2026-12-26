import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { siteIcons } from "./icons";
import { ASK_MS, followable, followIcons, iconMayChange, startTabIcons, tabIcons, type IconPage } from "./tabIcons";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => null), set: vi.fn(async () => {}), compareExchange: vi.fn(async () => true) } } }));

const png = (name: string) => `data:image/png;base64,${btoa(name)}`;
/** Pages by tab id: which document is open and which icon it shows (0: its first). A read gives a picture named after both. */
const docs: Record<string, { doc: number; n: number; readable?: boolean; asks: number; reads: number }> = {};
const open = (id: string, n = 0) => { docs[id] = { doc: Math.random(), n, asks: 0, reads: 0 }; };
const evalIn = async (id: string, script: string): Promise<unknown> => {
  const d = docs[id];
  if (!d) throw new Error("gone");
  if (script.includes("w.first.has")) { d.asks++; return { doc: d.doc, n: d.n }; }
  if (script.includes("AbortController")) { d.reads++; return d.readable !== false; }
  return { icon: png(`${id}${d.n}`), motion: null };
};
const evaluate = vi.fn(evalIn);
const page = (id: string, more: Partial<IconPage> = {}): IconPage => ({ id, wvId: `wv-${id}`, url: `https://${id[0]}.example/`, front: false, loading: false, ...more });
const shown = () => Object.fromEntries(Object.entries(tabIcons.value).map(([id, t]) => [id, t.icon]));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let stop = () => {};

beforeEach(() => { vi.useFakeTimers(); evaluate.mockReset().mockImplementation(evalIn); siteIcons.value = {}; for (const id of Object.keys(docs)) delete docs[id]; stop = startTabIcons(evaluate); });
afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("shows a changed icon on its own tab, and the site's again when the page goes back to it", async () => {
  open("a"); open("a2");
  followIcons([page("a", { front: true }), page("a2")]);
  await pass(500);
  expect(shown()).toEqual({});
  docs.a2.n = 1; // a tab behind, on the same site
  await pass(ASK_MS.behind + 500);
  expect(shown()).toEqual({ a2: png("a21") });
  expect(docs.a.reads).toBe(0);
  docs.a2.n = 2;
  await pass(ASK_MS.behind + 500);
  expect(shown()).toEqual({ a2: png("a22") });
  docs.a2.n = 0;
  await pass(ASK_MS.behind + 500);
  expect(shown()).toEqual({});
  expect(siteIcons.value).toEqual({}); // nothing is kept for the site
});

it("only asks a page that never changes its icon, less often once it was quiet, and soon again after a new title", async () => {
  open("b");
  followIcons([page("b")]);
  await pass(10 * 60_000);
  expect(docs.b.reads).toBe(0);
  expect(docs.b.asks).toBeLessThan(28);
  const before = docs.b.asks;
  docs.b.n = 1;
  iconMayChange("b");
  await pass(ASK_MS.front + 500);
  expect(docs.b.asks).toBeGreaterThan(before);
  expect(shown()).toEqual({ b: png("b1") });
});

it("slows down for a page that swaps its icon without end, whatever its title does", async () => {
  open("c");
  followIcons([page("c", { front: true })]);
  await pass(100);
  let rows = 0;
  const off = tabIcons.subscribe(() => { rows++; });
  const swap = setInterval(() => { docs.c.n++; iconMayChange("c"); }, 200);
  await pass(5 * 60_000);
  clearInterval(swap); off();
  expect(rows).toBeLessThan(18); // four quick changes, then one in half a minute
  // It ends on the icon the page stays with.
  await pass(2 * ASK_MS.calm);
  expect(shown()).toEqual({ c: png(`c${docs.c.n}`) });
});

it("forgets the icon with its page: closed, asleep, on another site, or loaded anew", async () => {
  open("d", 1); open("e", 1);
  followIcons([page("d"), page("e")]);
  await pass(500);
  expect(shown()).toEqual({ d: png("d1"), e: png("e1") });
  followIcons([page("d")]);
  expect(shown()).toEqual({ d: png("d1") });
  followIcons([page("d", { loading: true })]);
  expect(shown()).toEqual({ d: png("d1") }); // no flicker while the same site loads
  open("d");
  followIcons([page("d")]);
  await pass(500);
  expect(shown()).toEqual({});
  open("d", 3);
  followIcons([page("d", { wvId: "another" })]);
  await pass(500);
  expect(shown()).toEqual({ d: png("d3") });
  followIcons([page("d", { wvId: "another", url: "https://elsewhere.example/" })]);
  expect(shown()).toEqual({});
});

it("does not put an answer on a tab that moved on, and leaves no old count when the new icon can't be read", async () => {
  open("f", 1);
  followIcons([page("f")]);
  await pass(20); // asked, not read yet
  followIcons([page("f", { url: "https://elsewhere.example/" })]);
  docs.f.n = 0;
  await pass(500);
  expect(shown()).toEqual({});
  docs.f.n = 5;
  await pass(ASK_MS.behind + 500);
  expect(shown()).toEqual({ f: png("f5") });
  docs.f.n = 6; docs.f.readable = false;
  await pass(ASK_MS.behind + 500);
  expect(shown()).toEqual({});
});

it("asks again after a page that answered nothing, one ask at a time", async () => {
  open("g", 1);
  evaluate.mockImplementationOnce(() => new Promise(() => {}));
  followIcons([page("g", { front: true })]);
  await pass(3900);
  expect(evaluate).toHaveBeenCalledTimes(1);
  await pass(1000);
  expect(shown()).toEqual({ g: png("g1") });
});

it("takes no made-up answer", async () => {
  open("h", 1);
  followIcons([page("h", { front: true })]);
  evaluate.mockImplementation(async () => ({ doc: "x", n: "https://bad.example" }));
  await pass(ASK_MS.front * 2);
  evaluate.mockImplementation(async (_id, script) => (script.includes("w.first.has") ? { doc: 1, n: 1 } : script.includes("AbortController") ? true : { icon: "https://bad.example/i.png", motion: "x" }));
  await pass(ASK_MS.front * 2);
  expect(shown()).toEqual({});
});

it("asks nothing while the window can't be seen, and at once when it can", async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  stop(); vi.stubGlobal("document", doc); stop = startTabIcons(evaluate);
  open("i");
  followIcons([page("i")]);
  await pass(100);
  doc.visibilityState = "hidden"; doc.dispatchEvent(new Event("visibilitychange"));
  docs.i.n = 2;
  const before = evaluate.mock.calls.length;
  await pass(10 * 60_000);
  expect(evaluate).toHaveBeenCalledTimes(before);
  doc.visibilityState = "visible"; doc.dispatchEvent(new Event("visibilitychange"));
  await pass(500);
  expect(shown()).toEqual({ i: png("i2") });
});

it("follows ordinary web tabs only", () => {
  const t = { url: "https://a.example/" };
  expect(followable(t)).toBe(true);
  for (const no of [{ private: true }, { agent: true }, { peek: true }, { sleeping: true }, { url: "mini://newtab" }]) expect(followable({ ...t, ...no })).toBe(false);
});
