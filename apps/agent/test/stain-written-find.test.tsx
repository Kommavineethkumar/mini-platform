// @vitest-environment happy-dom
// Labs: Stain, round two hundred and nine: find a value in the memory sheet's "Values from web pages the agent put into Mini"
// (ui/StainWritten.tsx), as round two hundred and six's search in What Stain kept. Once more than eight values are kept a find
// box narrows the rows listed to those whose value, site or kind holds the words (an amount also by its amount written another
// way; a card or routing number never by a digit), a line counts them, Clear brings the list back, and Forgets, Undo and the
// keyboard count among the rows listed. Nothing with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, cleanCarried, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { Controller } from "../src/ui/controller";
import { SHOWN, StainWritten, WRITTEN_FIND_LABEL, writtenFoundSaid, writtenForgetAllAsk, writtenMatches } from "../src/ui/StainWritten";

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
const box = () => root.querySelector<HTMLInputElement>("[data-stain-written-find] input") ?? undefined;
const found = () => root.querySelector("[data-stain-written-found]")?.textContent?.trim() ?? "";
const named = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const labelled = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined;
const undoBtn = () => root.querySelector<HTMLButtonElement>("[data-stain-written-undo]") ?? undefined;
const status = () => root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
const press = async (b: HTMLButtonElement | undefined) => {
  if (!b) throw new Error("no button");
  b.focus();
  await act(() => b.click());
  await settle();
};
const type = async (words: string) => {
  const input = box();
  if (!input) throw new Error("no find box");
  input.focus();
  input.value = words;
  await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
};
const keptIn = (data: Map<string, unknown>) => cleanCarried(data.get(STAIN_CARRY_KEY), Date.now());
const listedValues = () => forgets().map((b) => b.getAttribute("aria-label") ?? "");

describe("find a value in the Agent's memory sheet (Labs: Stain)", () => {
  it("matches by value, site, kind and amount, case-blind, and a card or routing number never by a digit or its mask", () => {
    const addr = { value: "Refunds@HarbourFerries.example", origin: SITE };
    expect(writtenMatches(addr, "")).toBe(true);
    expect(writtenMatches(addr, "  refunds@  ")).toBe(true);
    expect(writtenMatches(addr, "HARBOUR")).toBe(true);
    expect(writtenMatches(addr, "email address")).toBe(true);
    expect(writtenMatches(addr, "card number")).toBe(false);
    expect(writtenMatches({ value: "https://pay.example/x", origin: SITE }, "links")).toBe(true);
    const amount = { value: "EUR 22.00", origin: "shop.example" };
    expect(writtenMatches(amount, "€22")).toBe(true);
    expect(writtenMatches(amount, "22 euros")).toBe(true);
    expect(writtenMatches(amount, "amount")).toBe(true);
    expect(writtenMatches(amount, "$22")).toBe(false);
    const card = { value: "4242 4242 4242 4242", origin: "cards.example" };
    expect(writtenMatches(card, "card number")).toBe(true);
    expect(writtenMatches(card, "cards.example")).toBe(true);
    for (const digits of ["4242", "4242 4242", "4242424242424242", "ending 4242", "Card number ending 4242", "42"]) expect(writtenMatches(card, digits)).toBe(false);
    const masked = { value: "••••4242", origin: "cards.example" };
    expect(writtenMatches(masked, "card numbers")).toBe(true);
    for (const w of ["4242", "••", "•"]) expect(writtenMatches(masked, w)).toBe(false);
    const routing = { value: "021000021", origin: "bank.example" };
    expect(writtenMatches(routing, "routing")).toBe(true);
    for (const w of ["021", "000021", "021000021"]) expect(writtenMatches(routing, w)).toBe(false);
  });

  it("says the count and Forget all's question in words", () => {
    expect(WRITTEN_FIND_LABEL).toBe("Find a value or site");
    expect(writtenFoundSaid(3, 12, "harbour")).toBe("3 of 12 match.");
    expect(writtenFoundSaid(12, 12, "harbour")).toBe("All 12 match.");
    expect(writtenFoundSaid(0, 12, " 4242 ")).toBe("No value here matches “4242”. Clear the search to see all 12.");
    expect(writtenForgetAllAsk(3)).toBe("Forget all 3 values? A later chat that reads them back won't mark them.");
    expect(writtenForgetAllAsk(1)).toBe("Forget all 1 value? A later chat that reads them back won't mark them.");
    expect(writtenForgetAllAsk(12, 3)).toBe("Forget all 12 values, not only the 3 that match the search? A later chat that reads them back won't mark them.");
    expect(writtenForgetAllAsk(12, 12)).toBe("Forget all 12 values? A later chat that reads them back won't mark them.");
  });

  it("has no find box with eight or fewer values kept", async () => {
    const { c } = await setup({ labsStain: true }, many(SHOWN));
    await show(c);
    expect(forgets()).toHaveLength(8);
    expect(box()).toBeUndefined();
  });

  it("narrows a long list with its count, sets the fold aside, finds a card by its kind only, and Clear brings every row back", async () => {
    const { c, data } = await setup({ labsStain: true }, [...many(11), entry("4242 4242 4242 4242", 60 * MIN, undefined, "cards.example")]);
    await show(c);
    const before = JSON.stringify(data.get(STAIN_CARRY_KEY));
    expect(box()?.getAttribute("aria-label")).toBe("Find a value or site");
    expect(box()?.type).toBe("search");
    await type("person1");
    // person1@ and person10@, the second past the newest eight: every match is listed, and the fold's button waits.
    expect(listedValues()).toEqual([`Forget person1@harbourferries.example from ${SITE}`, `Forget person10@harbourferries.example from ${SITE}`]);
    expect(found()).toBe("2 of 12 match.");
    expect(root.querySelector("button.stain-written-more")).toBeNull();
    // The card's digits find nothing, and the rows never show them.
    await type("4242");
    expect(forgets()).toHaveLength(0);
    expect(found()).toBe("No value here matches “4242”. Clear the search to see all 12.");
    await type("card number");
    expect(listedValues()).toEqual(["Forget a card number from cards.example"]);
    expect(root.textContent).toContain("Card number ending 4242");
    expect(root.textContent).not.toContain("4242 4242");
    expect(found()).toBe("1 of 12 match.");
    await press(labelled("Clear the search"));
    expect(box()?.value).toBe("");
    expect(document.activeElement).toBe(box());
    expect(found()).toBe("");
    expect(forgets()).toHaveLength(8);
    expect(root.querySelector("button.stain-written-more")).not.toBeNull();
    // Finding only lists: nothing was said, forgotten or stored.
    expect(status()).toBe("");
    expect(JSON.stringify(data.get(STAIN_CARRY_KEY))).toBe(before);
  });

  it("a Forget among the rows listed moves to the next one listed, then to Undo once none listed is left", async () => {
    const { c, data } = await setup({ labsStain: true }, many(12));
    await show(c);
    await type("person1");
    // person1@, person10@ and person11@.
    expect(forgets()).toHaveLength(3);
    await press(forgets()[0]);
    expect(keptIn(data).map((e) => e.value)).not.toContain("person1@harbourferries.example");
    expect(listedValues()).toEqual([`Forget person10@harbourferries.example from ${SITE}`, `Forget person11@harbourferries.example from ${SITE}`]);
    expect(document.activeElement).toBe(forgets()[0]);
    expect(found()).toBe("2 of 11 match.");
    await press(forgets()[1]);
    expect(document.activeElement).toBe(forgets()[0]);
    await press(forgets()[0]);
    expect(forgets()).toHaveLength(0);
    expect(keptIn(data)).toHaveLength(9);
    expect(document.activeElement).toBe(undoBtn());
    expect(status()).toBe(`Forgot person10@harbourferries.example from ${SITE}. It is no longer marked when read back. 9 are still kept.`);
    // The box stays while words are typed, so the person can clear them.
    expect(box()?.value).toBe("person1");
  });

  it("with no Undo offered, the last row listed goes to the find box", async () => {
    const { c } = await setup({ labsStain: true }, many(10));
    const real = c.forgetStainWritten.bind(c);
    vi.spyOn(c, "forgetStainWritten").mockImplementation((row) => real(row));
    await show(c);
    await type("person9");
    expect(forgets()).toHaveLength(1);
    await press(forgets()[0]);
    expect(undoBtn()).toBeUndefined();
    expect(document.activeElement).toBe(box());
  });

  it("an Undo of a row the words no longer ask for clears them, with the keyboard on its Forget", async () => {
    const { c, data } = await setup({ labsStain: true }, many(10));
    await show(c);
    await type("person2");
    await press(forgets()[0]);
    expect(keptIn(data).map((e) => e.value)).not.toContain("person2@harbourferries.example");
    await type("person3");
    await press(undoBtn());
    expect(keptIn(data).map((e) => e.value)).toContain("person2@harbourferries.example");
    expect(box()?.value).toBe("");
    expect(forgets()).toHaveLength(8);
    expect(document.activeElement).toBe(forgets()[2]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget person2@harbourferries.example from ${SITE}`);
  });

  it("an Undo of a row the words still ask for keeps them", async () => {
    const { c } = await setup({ labsStain: true }, many(12));
    await show(c);
    await type("person1");
    await press(forgets()[1]);
    await press(undoBtn());
    expect(box()?.value).toBe("person1");
    expect(listedValues()).toHaveLength(3);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(`Forget person10@harbourferries.example from ${SITE}`);
  });

  it("Forget all says it forgets all while the box hides rows, clears the words, and its Undo brings every row back", async () => {
    const { c, data } = await setup({ labsStain: true }, many(11));
    await show(c);
    await type("person1");
    await press(named("Forget all"));
    expect(root.querySelector("[data-stain-written-confirm]")?.textContent).toContain(
      "Forget all 11 values, not only the 2 that match the search? A later chat that reads them back won't mark them.",
    );
    // The bar's Forget all is gone while the question shows, so this is the confirm's.
    await press(named("Forget all"));
    expect(keptIn(data)).toHaveLength(0);
    expect(document.activeElement).toBe(undoBtn());
    await press(undoBtn());
    expect(keptIn(data)).toHaveLength(11);
    expect(box()?.value).toBe("");
    expect(found()).toBe("");
    expect(forgets()).toHaveLength(8);
    expect(document.activeElement).toBe(forgets()[0]);
  });

  it("Forget all's question is as before while every row shows", async () => {
    const { c } = await setup({ labsStain: true }, many(11));
    await show(c);
    await type("harbourferries");
    expect(found()).toBe("All 11 match.");
    await press(named("Forget all"));
    expect(root.querySelector("[data-stain-written-confirm]")?.textContent).toContain("Forget all 11 values? A later chat");
  });

  it("asks Notes' Trash once as a search starts when rows past the eighth name a note, and not as the words go on", async () => {
    const note: CarriedSpot = { app: "notes", note: "n_late9", title: "Old refund" };
    const { c } = await setup({ labsStain: true }, [...many(8), entry("late@harbourferries.example", 60 * MIN, [note])]);
    const trash = vi.spyOn(c, "stainNotesInTrash").mockImplementation(async () => new Set(["n_late9"]));
    await show(c);
    expect(trash).not.toHaveBeenCalled();
    await type("l");
    expect(trash).toHaveBeenCalledTimes(1);
    expect(trash.mock.calls[0]?.[0]).toEqual(["n_late9"]);
    await type("late");
    expect(trash).toHaveBeenCalledTimes(1);
    expect(named("Note “Old refund” is in Trash")).toBeDefined();
  });

  it("shows nothing with the lab off", async () => {
    const { c } = await setup({}, many(11));
    await show(c);
    expect(box()).toBeUndefined();
    expect(root.textContent).not.toContain("Values from web pages");
  });
});
