// The live half of picking several parts: it follows the page, ends once, and shares one turn with the one-part picker.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { PICKER_OUTLINE, PICKER_SAY, PICKER_STOP, PICKER_WIDEN } from "./core/partsPicker";

const tabs = signal<{ tabs: Record<string, unknown>[] }>({ tabs: [] }), pages = signal<Record<string, unknown>>({});
let says: unknown = { parts: [] };
const evalIn = vi.fn(async (_t: string, s: string): Promise<unknown> => (s === PICKER_SAY ? says : true));
let taken = false;
vi.mock("./state", () => ({ tabs }));
vi.mock("./pages", () => ({ evalIn, pages }));
vi.mock("./elementPop", () => ({ claimPick: () => { if (taken) return null; taken = true; return () => { taken = false; }; } }));
const { pickParts } = await import("./partsPicker");
const opts = () => ({ max: 4, tip: "t", onChange: vi.fn(), onEnd: vi.fn() });
const scripts = () => evalIn.mock.calls.map((c) => c[1]);

beforeEach(() => {
  vi.clearAllMocks(); taken = false; says = { parts: [] };
  tabs.value = { tabs: [{ id: "t", url: "https://a.example/" }, { id: "p", url: "https://a.example/", private: true }, { id: "g", url: "https://a.example/", agent: { id: "x" } }] };
  pages.value = { t: { wvId: "w", loadStart: 1 } };
});
it("says each change once, and takes commands", async () => {
  const o = opts(), p = await pickParts("t", o);
  says = { parts: [{ path: "#a", says: "A" }] };
  await vi.waitFor(() => expect(o.onChange).toHaveBeenLastCalledWith({ parts: [{ path: "#a", says: "A" }] }));
  const n = o.onChange.mock.calls.length;
  await new Promise((r) => setTimeout(r, 450));
  expect(o.onChange).toHaveBeenCalledTimes(n);
  p!.widen(); expect(scripts()).toContain(PICKER_WIDEN);
  p!.stop(); expect(scripts()).toContain(PICKER_STOP); expect(taken).toBe(false); expect(o.onEnd).not.toHaveBeenCalled();
});
it("ends when the person does", async () => {
  const o = opts(); await pickParts("t", o);
  says = { parts: [{ path: "#a", says: "A" }], end: "done" };
  await vi.waitFor(() => expect(o.onEnd).toHaveBeenCalledWith("done"));
  expect(o.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ end: "done" })); expect(taken).toBe(false);
});
it("hands over the page with the part marked when a deep pick is done", async () => {
  const o = { ...opts(), deep: true }, outline = { v: 1, page: ["body", 0] };
  evalIn.mockImplementation(async (_t, s) => (s === PICKER_SAY ? says : s === PICKER_OUTLINE ? outline : true));
  const p = await pickParts("t", o);
  expect(await p?.outline()).toBe(outline);
  says = { parts: [{ path: "#mini-part-1", says: "A" }], end: "done" };
  await vi.waitFor(() => expect(o.onEnd).toHaveBeenCalledWith("done", outline));
  expect(await p?.outline()).toBeNull();
  evalIn.mockImplementation(async (_t, s) => (s === PICKER_SAY ? says : true));
});
it("ends when the page moves on, and says nothing of the new one", async () => {
  const o = opts(); await pickParts("t", o); await vi.waitFor(() => expect(o.onChange).toHaveBeenCalledTimes(1));
  pages.value = { t: { wvId: "w", loadStart: 2 } }; says = { parts: [{ path: "#new", says: "x" }] };
  await vi.waitFor(() => expect(o.onEnd).toHaveBeenCalledWith("gone"));
  expect(o.onChange).toHaveBeenCalledTimes(1);
});
it.each(["ends", "is stopped"])("takes its outlines away when the page changed its own address before the pick %s", async (how) => {
  const o = opts(), p = await pickParts("t", o); await vi.waitFor(() => expect(o.onChange).toHaveBeenCalledTimes(1));
  tabs.value = { tabs: tabs.peek().tabs.map((t) => (t.id === "t" ? { ...t, url: "https://a.example/#next" } : t)) };
  if (how === "ends") await vi.waitFor(() => expect(o.onEnd).toHaveBeenCalledWith("gone")); else p!.stop();
  expect(scripts()).toContain(PICKER_STOP);
});
it("starts nowhere it may not read, and never beside another pick", async () => {
  expect(await pickParts("p", opts())).toBeNull(); expect(await pickParts("g", opts())).toBeNull(); expect(evalIn).not.toHaveBeenCalled();
  taken = true; expect(await pickParts("t", opts())).toBeNull(); taken = false;
  evalIn.mockResolvedValueOnce(null); expect(await pickParts("t", opts())).toBeNull(); expect(taken).toBe(false);
});
