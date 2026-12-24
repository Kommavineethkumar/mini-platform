// Pointing at the part of a page to watch: what is worked out while the person picks, and what Watch this part sets up.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { PickerState } from "./core/partsPicker";
import type { PartsPickOptions } from "./partsPicker";

const tabs = signal<{ tabs: Record<string, unknown>[] }>({ tabs: [] }), quietToast = vi.fn(), toastError = vi.fn();
const call = vi.fn();
let opts: PartsPickOptions, outline: unknown;
const pick = { drop: vi.fn(), widen: vi.fn(), stop: vi.fn(), outline: vi.fn(async () => outline) };
const pickParts = vi.fn(async (_t: string, o: PartsPickOptions): Promise<typeof pick | null> => { opts = o; return pick; });
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
vi.mock("./mini", () => ({ mini: { call, ui: { toastError } } }));
vi.mock("./partsPicker", () => ({ pickParts }));
const { askOfPart, canWatchPart, partWatching, startWatchPart, stopPart, watchPart } = await import("./watchPart");

/** An open page with "*" on what is picked. */
const page = (picked: "cell" | "time" | "list" | "all") => {
  const m = (k: string, tag: string) => (k === picked ? `*${tag}` : tag);
  return { v: 1, cut: false, page: ["body", 0, [m("all", "main"), 0, ["h2", 0, "Rate"], ["dl", 0, ["dt", 0, "One dollar"], [m("cell", "dd"), 0, "84.91"]], ["h2", 0, "Buses"], [m("list", "ul"), 0, ["li", 0, "10:20"], [m("time", "li"), 0, "10:40"], ["li", 0, "11:00"]]]] };
};
const picked = (path: string, says: string, more: Partial<PickerState> = {}) => opts.onChange({ parts: [{ path, says }], ...more });
const settled = () => new Promise((r) => setTimeout(r, 0));
const made = (o: object = {}) => ({ watch: { id: "w1", title: "Rates", when: "every hour" }, created: true, check: { result: "first" }, alreadyTrue: false, ...o });

beforeEach(() => {
  vi.clearAllMocks(); stopPart(); pick.stop.mockClear(); outline = page("cell"); call.mockResolvedValue(made());
  tabs.value = { tabs: [{ id: "t", url: "https://rates.example/", title: "Rates" }, { id: "p", url: "https://rates.example/", private: true }, { id: "a", url: "https://rates.example/", agent: {} }, { id: "n", url: "http://192.168.1.4/" }] };
});

it("starts only where a page may be watched", async () => {
  for (const id of ["p", "a", "n", "none"]) expect(await startWatchPart(id)).toBe(false);
  expect(pickParts).not.toHaveBeenCalled();
  expect([canWatchPart(null), canWatchPart({ url: "mini://history" }), canWatchPart({ url: "https://a.example/" })]).toEqual([false, false, true]);
  pickParts.mockResolvedValueOnce(null); expect(await startWatchPart("t")).toBe(false); expect(partWatching.value).toBeNull();
});

it("names the part, watches it with the words as typed, and offers Undo", async () => {
  await startWatchPart("t", { at: { x: 3, y: 4 } });
  expect(opts).toMatchObject({ max: 1, one: true, deep: true, at: { x: 3, y: 4 } });
  picked("#mini-part-1", "84.91"); await settled();
  expect(partWatching.value?.part).toMatchObject({ says: "84.91", ref: { name: "One dollar" } });
  askOfPart(" when it says “85” ");
  await watchPart();
  expect(pick.stop).toHaveBeenCalled(); expect(partWatching.value).toBeNull();
  expect(call).toHaveBeenCalledWith("browser.watch.create.v1", expect.objectContaining({ url: "https://rates.example/", tabId: "t", title: "Rates", ask: "when it says “85”", tell: "notice", part: expect.objectContaining({ v: 1, says: "84.91" }) }), expect.anything());
  expect(call.mock.calls[0]?.[1]).not.toHaveProperty("allowModel");
  expect(quietToast).toHaveBeenCalledWith("Watching “One dollar” on Rates, every hour.", expect.objectContaining({ label: "Undo" }), 8000);
  quietToast.mock.calls[0]?.[1].run(); expect(call).toHaveBeenLastCalledWith("browser.watch.remove.v1", { id: "w1" }, expect.anything());
});

it("grows to the part around one that looks like the ones beside it", async () => {
  outline = page("time"); await startWatchPart("t"); picked("#mini-part-1", "10:40"); await settled();
  expect(pick.widen).toHaveBeenCalledTimes(1);
  outline = page("list"); picked("#mini-part-2", "10:20 10:40 11:00"); await settled();
  expect(partWatching.value).toMatchObject({ grew: true, part: { ref: { name: "Buses" } } });
  expect(pick.widen).toHaveBeenCalledTimes(1);
});

it("says so when nothing there can be followed, and watches nothing", async () => {
  outline = null; await startWatchPart("t"); picked("#mini-part-1", "x"); await settled();
  expect(partWatching.value).toMatchObject({ lost: true, part: { ref: null } });
  await watchPart(); expect(call).not.toHaveBeenCalled();
});

it("finishes with Enter on the page, and stops with Escape or when the page moves on", async () => {
  await startWatchPart("t"); picked("#mini-part-1", "84.91");
  opts.onEnd("done", page("cell")); await settled();
  expect(call).toHaveBeenCalledTimes(1);
  await startWatchPart("t"); picked("#mini-part-1", "10:40"); opts.onEnd("done", page("time")); await settled();
  expect(call).toHaveBeenCalledTimes(1); expect(quietToast).toHaveBeenLastCalledWith("Mini can’t tell that part from the ones beside it. Pick a larger part.");
  for (const how of ["stopped", "gone"] as const) { await startWatchPart("t"); opts.onEnd(how); expect(partWatching.value).toBeNull(); }
});

it("asks before the person's AI service reads the part", async () => {
  await startWatchPart("t"); picked("#mini-part-1", "84.91"); await settled(); askOfPart("cheaper than usual");
  call.mockRejectedValueOnce(Object.assign(new Error("needs"), { detail: { reason: "needs_model" } }));
  await watchPart(); expect(partWatching.value).toMatchObject({ needsModel: true, ask: "cheaper than usual" }); expect(partWatching.value?.busy).toBeUndefined();
  await watchPart(true); expect(call).toHaveBeenLastCalledWith("browser.watch.create.v1", expect.objectContaining({ allowModel: true }), expect.anything());
});

it("takes back a watch whose part a visitor never sees, and says why", async () => {
  await startWatchPart("t"); picked("#mini-part-1", "84.91"); await settled();
  call.mockResolvedValueOnce(made({ check: { result: "failed", problem: "part_gone" } }));
  await watchPart();
  expect(call).toHaveBeenLastCalledWith("browser.watch.remove.v1", { id: "w1" }, expect.anything());
  expect(toastError).toHaveBeenCalledWith("Mini can’t watch “One dollar”. It opens the page by itself, without your sign-in, and that part isn’t there then.");
  expect(quietToast).not.toHaveBeenCalled();
});

it("takes back a watch on a site that never lets Mini in, and keeps one that only failed this time", async () => {
  await startWatchPart("t"); picked("#mini-part-1", "84.91"); await settled();
  const says = "The site does not let Mini read this page in the background.";
  call.mockResolvedValueOnce(made({ check: { result: "failed", problem: "refused" }, watch: { id: "w1", title: "Rates", when: "every hour", problemSays: says } }));
  await watchPart();
  expect(call).toHaveBeenLastCalledWith("browser.watch.remove.v1", { id: "w1" }, expect.anything());
  expect(toastError).toHaveBeenCalledWith(`Mini can’t watch “One dollar”. ${says}`);
  call.mockClear();
  await startWatchPart("t"); picked("#mini-part-1", "84.91"); await settled();
  call.mockResolvedValueOnce(made({ check: { result: "failed", problem: "slow" }, watch: { id: "w2", title: "Rates", when: "every hour", problemSays: "The page did not finish opening, so Mini stopped waiting." } }));
  await watchPart();
  expect(call).toHaveBeenCalledTimes(1);
  expect(quietToast).toHaveBeenLastCalledWith("Watching “One dollar” on Rates, every hour. The page did not finish opening, so Mini stopped waiting. Mini tries again soon.", expect.objectContaining({ label: "Undo" }), 8000);
});

it("passes on why a page is refused, and closes", async () => {
  await startWatchPart("t"); picked("#mini-part-1", "84.91"); await settled();
  call.mockRejectedValueOnce(new Error("Mini never keeps pages from this site, so it cannot watch them."));
  await watchPart(); expect(toastError).toHaveBeenCalledWith("Mini never keeps pages from this site, so it cannot watch them."); expect(partWatching.value).toBeNull();
});
