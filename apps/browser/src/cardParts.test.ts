// Making a card from parts picked on the page: with and without words, when the agent doesn't answer, and when the pick is over.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { PickerState } from "./core/partsPicker";
import type { PartsPickOptions } from "./partsPicker";

const URL_ = "https://scores.example/match/1";
const tabs = signal<{ tabs: Record<string, unknown>[] }>({ tabs: [] });
const siteCardsOn = signal(true), cardShown = signal(false), cardDraft = signal<unknown>(null);
const call = vi.fn(), evalIn = vi.fn(), toastError = vi.fn(), openPickedDraft = vi.fn(async (..._a: unknown[]) => true);
const handle = { drop: vi.fn(), widen: vi.fn(), stop: vi.fn() };
let o: PartsPickOptions;
const pickParts = vi.fn(async (_t: string, opts: PartsPickOptions): Promise<typeof handle | null> => { o = opts; return handle; });
vi.mock("./state", () => ({ tabs }));
vi.mock("./pages", () => ({ evalIn }));
vi.mock("./mini", () => ({ mini: { call, ui: { toastError } } }));
vi.mock("./partsPicker", () => ({ pickParts }));
vi.mock("./siteCardEdit", () => ({ cardDraft, openPickedDraft }));
vi.mock("./siteCards", () => ({ siteCardsOn, cardShown, mayHaveCard: (t: { private?: boolean }) => !t.private }));
const m = await import("./cardParts");

const picked = (...paths: string[]): PickerState => ({ parts: paths.map((path) => ({ path, says: path.slice(1) })) });
const PIECES = [{ path: "#s", of: 1, whole: true, says: "241/4 38.2" }, { path: "#score", of: 1, whole: false, says: "241/4" }];
beforeEach(() => {
  vi.clearAllMocks(); vi.useRealTimers(); m.stopParts(); vi.clearAllMocks();
  siteCardsOn.value = true; tabs.value = { tabs: [{ id: "t", url: URL_ }, { id: "p", url: URL_, private: true }] };
  evalIn.mockResolvedValue(PIECES); openPickedDraft.mockResolvedValue(true);
});

it("starts from the part that was right-clicked and follows the pick", async () => {
  expect(await m.startParts("t", { at: { x: 3, y: 4 } })).toBe(true);
  expect(pickParts.mock.calls[0]![1]).toMatchObject({ max: 4, at: { x: 3, y: 4 } });
  o.onChange(picked("#s"));
  expect(m.partsPicking.value).toMatchObject({ host: "scores.example", parts: [{ path: "#s" }], want: "" });
});
it("starts nowhere a card can't be", async () => {
  expect(await m.startParts("p")).toBe(false);
  siteCardsOn.value = false; expect(await m.startParts("t")).toBe(false);
  siteCardsOn.value = true; pickParts.mockResolvedValueOnce(null);
  expect(await m.startParts("t")).toBe(false);
  expect(m.partsPicking.value).toBeNull();
});
it("without words the parts are the card, and no agent is asked", async () => {
  await m.startParts("t"); o.onChange(picked("#a", "#b"));
  expect(await m.makeCard()).toBe("shown");
  expect(openPickedDraft).toHaveBeenCalledWith("t", URL_, expect.objectContaining({ by: "person", parts: [{ path: "#a" }, { path: "#b" }] }));
  expect(call).not.toHaveBeenCalled(); expect(handle.stop).toHaveBeenCalled(); expect(cardShown.value).toBe(true); expect(m.partsPicking.value).toBeNull();
});
it("with words the agent chooses inside the picked parts, reading only", async () => {
  await m.startParts("t"); o.onChange(picked("#s")); m.wantParts("only the score");
  call.mockResolvedValue({ text: '{"name":"Match","look":"page","parts":[{"n":2,"label":"Score"}]}' });
  expect(await m.makeCard()).toBe("shown");
  expect(call).toHaveBeenCalledWith("agent.ask.v1", expect.objectContaining({ mode: "read", dryRun: true, maxSteps: 1, prompt: expect.stringContaining("only the score") }), { timeoutMs: m.ASK_MS });
  expect(openPickedDraft).toHaveBeenCalledWith("t", URL_, { by: "agent", want: "only the score", name: "Match", look: "page", parts: [{ path: "#score", label: "Score" }] });
});
it.each([["no agent", () => call.mockRejectedValue(new Error("none"))], ["another answer", () => call.mockResolvedValue({ text: "Sure!" })], ["nothing to read", () => evalIn.mockResolvedValue(null)]])("keeps the parts as picked with %s", async (_n, set) => {
  await m.startParts("t"); o.onChange(picked("#s")); m.wantParts("x"); set();
  expect(await m.makeCard()).toBe("shown");
  expect(openPickedDraft).toHaveBeenCalledWith("t", URL_, expect.objectContaining({ by: "fallback", parts: [{ path: "#s" }] }));
});
it("drops an answer that comes after the person closed the bar, and asks once", async () => {
  await m.startParts("t"); o.onChange(picked("#s")); m.wantParts("x");
  let answer: (v: unknown) => void = () => {};
  call.mockReturnValue(new Promise((r) => { answer = r; }));
  const made = m.makeCard();
  expect(m.partsPicking.value?.asking).toBe(true); expect(await m.makeCard()).toBe("busy");
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  m.stopParts(); answer({ text: '{"parts":[{"n":1}]}' });
  expect(await made).toBe("gone"); expect(openPickedDraft).not.toHaveBeenCalled();
});
it("Enter on the page makes the card, Escape and a page that moved on end it", async () => {
  await m.startParts("t"); o.onChange(picked("#s")); o.onEnd("done");
  await vi.waitFor(() => expect(openPickedDraft).toHaveBeenCalledTimes(1));
  await m.startParts("t"); o.onEnd("stopped"); expect(m.partsPicking.value).toBeNull();
  await m.startParts("t"); o.onEnd("gone"); expect(m.partsPicking.value).toBeNull();
  expect(openPickedDraft).toHaveBeenCalledTimes(1);
});
it("says so when the card can't be opened", async () => {
  await m.startParts("t"); o.onChange(picked("#s")); openPickedDraft.mockResolvedValue(false);
  expect(await m.makeCard()).toBe("gone"); expect(toastError).toHaveBeenCalledWith(expect.stringContaining("The page changed"));
});
