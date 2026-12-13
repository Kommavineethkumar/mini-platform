// @vitest-environment happy-dom
// Labs: Stain, round two hundred and three: the values past the first eight in the memory sheet's "Values from web pages the
// agent put into Mini" (ui/StainWritten.tsx). The list showed the newest eight and counted the rest, so a ninth value could be
// seen, opened or forgotten only by Forget all. Now "Show them" lists every value, the same button then reads "Show fewer", and
// a Forget, Notes' Trash and a value forgotten elsewhere work over every row listed. Nothing with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, cleanCarried, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { Controller } from "../src/ui/controller";
import { SHOWN, StainWritten, WRITTEN_FEWER_LABEL, writtenMoreLabel, writtenMoreLine } from "../src/ui/StainWritten";

const SITE = "harbourferries.example";
const NOW = Date.now();
const MIN = 60_000;
const entry = (value: string, ago: number, spots?: CarriedSpot[], origin = SITE): CarriedStain =>
  spots ? { value, origin, via: "Notes", workspace: "test", at: NOW - ago, spots } : { value, origin, via: "Notes", workspace: "test", at: NOW - ago };
/** `n` values, newest first: person0@… is the newest. */
const many = (n: number) => Array.from({ length: n }, (_, i) => entry(`person${i}@harbourferries.example`, (i + 1) * MIN));

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    data,
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup(settings: Record<string, unknown>, kept: CarriedStain[]) {
  const s = stub(settings);
  s.data.set(STAIN_CARRY_KEY, kept);
  const c = new Controller(s as never, init);
  controllers.push(c);
  await c.load();
  return { c, s, data: s.data };
}
const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
/** Each listed row's own Forget. */
const forgets = () => [...root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
const toggle = () => root.querySelector<HTMLButtonElement>("button.stain-written-more") ?? undefined;
const named = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const press = async (b: HTMLButtonElement | undefined) => {
  if (!b) throw new Error("no button");
  b.focus();
  await act(() => b.click());
  await settle();
};
const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());

describe("the values past the first eight (Labs: Stain)", () => {
  it("says the button's name and the line in words", () => {
    expect(SHOWN).toBe(8);
    expect(writtenMoreLabel(3)).toBe("Show 3 more values");
    expect(writtenMoreLabel(1)).toBe("Show 1 more value");
    expect(WRITTEN_FEWER_LABEL).toBe("Show only the newest 8 values");
    expect(writtenMoreLine(11, false)).toBe("And 3 more.");
    expect(writtenMoreLine(11, true)).toBe("All 11 shown.");
  });

  it("Show them lists every value and Show fewer the newest eight again, on the same button with the keyboard on it", async () => {
    const { c } = await setup({ labsStain: true }, many(11));
    await show(c);
    expect(forgets()).toHaveLength(8);
    expect(root.textContent).toContain("And 3 more.");
    const b = toggle();
    expect(b?.textContent?.trim()).toBe("Show them");
    expect(b?.getAttribute("aria-label")).toBe("Show 3 more values");
    expect(b?.getAttribute("aria-expanded")).toBe("false");
    await press(b);
    expect(forgets()).toHaveLength(11);
    expect(forgets()[10]?.getAttribute("aria-label")).toBe(`Forget person10@harbourferries.example from ${SITE}`);
    expect(root.textContent).toContain("All 11 shown.");
    expect(toggle()).toBe(b);
    expect(document.activeElement).toBe(b);
    expect(b?.textContent?.trim()).toBe("Show fewer");
    expect(b?.getAttribute("aria-label")).toBe("Show only the newest 8 values");
    expect(b?.getAttribute("aria-expanded")).toBe("true");
    await press(b);
    expect(forgets()).toHaveLength(8);
    expect(root.textContent).toContain("And 3 more.");
    expect(document.activeElement).toBe(b);
    expect(b?.getAttribute("aria-expanded")).toBe("false");
    // Showing and folding only lists: nothing is said, forgotten or stored.
    expect(status()).toBe("");
  });

  it("has no button with eight or fewer kept", async () => {
    const { c } = await setup({ labsStain: true }, many(8));
    await show(c);
    expect(forgets()).toHaveLength(8);
    expect(toggle()).toBeUndefined();
    expect(root.textContent).not.toContain("more.");
  });

  it("a value past the eighth can be forgotten on its own, and the keyboard goes to the next row's Forget", async () => {
    const { c, data } = await setup({ labsStain: true }, many(11));
    await show(c);
    await press(toggle());
    await press(forgets()[9]);
    const left = keptIn(data).map((e) => e.value);
    expect(left).toHaveLength(10);
    expect(left).not.toContain("person9@harbourferries.example");
    expect(forgets()).toHaveLength(10);
    expect(document.activeElement).toBe(forgets()[9]);
    expect(document.activeElement?.getAttribute("aria-label")).toContain("person10@");
    expect(status()).toBe(`Forgot person9@harbourferries.example from ${SITE}. It is no longer marked when read back. 10 are still kept.`);
    // The last row's Forget goes to the row before it, still past the eighth.
    await press(forgets()[9]);
    expect(forgets()).toHaveLength(9);
    expect(document.activeElement).toBe(forgets()[8]);
  });

  it("a card number past the eighth is listed by its kind and last four digits only", async () => {
    const { c } = await setup({ labsStain: true }, [...many(8), entry("4242 4242 4242 4242", 60 * MIN, undefined, "cards.example")]);
    await show(c);
    expect(root.textContent).not.toContain("Card number ending 4242");
    await press(toggle());
    expect(root.textContent).toContain("Card number ending 4242");
    expect(root.textContent).not.toContain("4242 4242");
    expect(root.textContent).not.toContain("4242424242424242");
    expect(forgets()[8]?.getAttribute("aria-label")).toBe("Forget a card number from cards.example");
  });

  it("asks Notes' Trash once for the notes of the rows Show them lists, and their Opens say what it answered", async () => {
    const note: CarriedSpot = { app: "notes", note: "n_late9", title: "Old refund" };
    const { c } = await setup({ labsStain: true }, [...many(8), entry("late@harbourferries.example", 60 * MIN, [note])]);
    const trash = vi.spyOn(c, "stainNotesInTrash").mockImplementation(async () => new Set(["n_late9"]));
    await show(c);
    // The first eight name no note, so nothing was asked as the sheet opened.
    expect(trash).not.toHaveBeenCalled();
    await press(toggle());
    expect(trash).toHaveBeenCalledTimes(1);
    expect(trash.mock.calls[0]?.[0]).toEqual(["n_late9"]);
    expect(named("Note “Old refund” is in Trash")).toBeDefined();
    // Folding and showing again asks once more, and no more than that.
    await press(toggle());
    expect(named("Note “Old refund” is in Trash")).toBeUndefined();
    await press(toggle());
    expect(trash).toHaveBeenCalledTimes(2);
  });

  it("asks nothing on Show them when the rows it lists name no note", async () => {
    const note: CarriedSpot = { app: "notes", note: "n_first", title: "Ferry refund" };
    const { c } = await setup({ labsStain: true }, [entry("first@harbourferries.example", 30_000, [note]), ...many(9)]);
    const trash = vi.spyOn(c, "stainNotesInTrash").mockImplementation(async () => new Set<string>());
    await show(c);
    expect(trash).toHaveBeenCalledTimes(1);
    await press(toggle());
    expect(trash).toHaveBeenCalledTimes(1);
  });

  it("when values forgotten elsewhere leave eight or fewer, the button goes and the keyboard on it moves to Forget all", async () => {
    const { c, data } = await setup({ labsStain: true }, many(10));
    await show(c);
    const b = toggle();
    await press(b);
    b?.focus();
    expect(document.activeElement).toBe(b);
    // Two values are forgotten elsewhere (What Stain kept, another view); the view comes back past its 5 seconds.
    data.set(STAIN_CARRY_KEY, many(8));
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + 6_000);
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(forgets()).toHaveLength(8);
    expect(toggle()).toBeUndefined();
    expect(document.activeElement).toBe(named("Forget all"));
    expect(status()).toBe("No longer kept: 2 values. 8 are still kept.");
  });

  it("shows nothing and reads nothing with the lab off", async () => {
    const { c } = await setup({}, many(11));
    const list = vi.spyOn(c, "stainWrittenList");
    await show(c);
    expect(list).not.toHaveBeenCalled();
    expect(toggle()).toBeUndefined();
    expect(forgets()).toHaveLength(0);
  });
});
