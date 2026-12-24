// @vitest-environment happy-dom
// What Stain kept, round two hundred and six: once the list is long, a find box narrows the rows shown to those whose value,
// site or kind holds the words typed, and a line says how many match. A card or routing number is found by its site and kind
// only, never by a digit. Forgets, Undo and the keyboard count among the rows shown; Forget all still forgets everything and
// its confirm says so; nothing new is read or sent.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { FIND_FROM, StainKeptSheet, forgetAllFoundSaid, keptFoundSaid, keptMatches } from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
const CARD = entry({ id: "c1", kind: "card", display: "••••", site: "cards.example" });
const ROUTING = entry({ id: "r1", kind: "routing", display: "••••••", site: "bank.example" });
const AMOUNT = entry({ id: "m1", kind: "amount", display: "EUR 22.00", site: "harbour-ferries.example" });
const REFUNDS = entry({ id: "h1", display: "refunds@harbour-ferries.example", site: "harbour-ferries.example" });
const HELP = entry({ id: "h2", display: "help@harbour-ferries.example", site: "harbour-ferries.example" });
const OVER = entry({ id: "o1", kind: "address", display: null, site: "lists.example", overflowed: true });
const NEWS = Array.from({ length: 6 }, (_, i) => entry({ id: `n${i}`, display: `writer${i}@news.example`, site: "news.example" }));
const LONG = [CARD, ROUTING, AMOUNT, REFUNDS, HELP, OVER, ...NEWS];
const HOST_UNDO = "sto_0123456789abcdef0123456789abcdef";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const find = () => document.querySelector<HTMLInputElement>("[data-stain-kept-find] input");
const found = () => document.querySelector("[data-stain-kept-found]")?.textContent;
const forgets = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget")];
const names = () => forgets().map((b) => b.getAttribute("aria-label"));
const undoButton = () => document.querySelector<HTMLButtonElement>("button.stain-undo-kept");
const button = (text: string, scope: ParentNode | null = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector('[role="dialog"].mini-dialog');
const type = async (words: string) => {
  const box = find();
  act(() => { if (!box) return; box.focus(); box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};

function mocks(start: StainKept[], opts: { noUndo?: boolean } = {}) {
  let entries = [...start];
  const list = vi.spyOn(api, "stainKept").mockImplementation(async () => ({ entries, more: 0 }));
  const forget = vi.spyOn(api, "forgetStainKept").mockImplementation(async (which) => {
    entries = which === "all" ? [] : entries.filter((e) => e.id !== which.id);
    return opts.noUndo ? { forgotten: 1 } : { forgotten: 1, undo: HOST_UNDO };
  });
  const restore = vi.spyOn(api, "restoreStainKept").mockImplementation(async () => {
    entries = [...start];
    return { restored: 1 };
  });
  const invoke = vi.spyOn(api, "invoke").mockImplementation((async () => ({ status: "ok", output: { forgot: 1 }, invocation: "i1" })) as never);
  return { list, forget, restore, invoke };
}
const open = async () => {
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true }), root));
  await flush();
};

it("matches a row's value, site and kind, an amount however it is written, and a card or routing number never by a digit", () => {
  expect(keptMatches(REFUNDS, "")).toBe(true);
  expect(keptMatches(REFUNDS, "  REFUNDS@ ")).toBe(true);
  expect(keptMatches(REFUNDS, "harbour-ferries")).toBe(true);
  expect(keptMatches(REFUNDS, "email address")).toBe(true);
  expect(keptMatches(REFUNDS, "news")).toBe(false);
  expect(keptMatches(AMOUNT, "€22")).toBe(true);
  expect(keptMatches(AMOUNT, "22 euros")).toBe(true);
  expect(keptMatches(AMOUNT, "€23")).toBe(false);
  expect(keptMatches(CARD, "card number")).toBe(true);
  expect(keptMatches(CARD, "cards.example")).toBe(true);
  expect(keptMatches(CARD, "4242")).toBe(false);
  expect(keptMatches(CARD, "••")).toBe(false);
  expect(keptMatches(ROUTING, "routing")).toBe(true);
  expect(keptMatches(ROUTING, "021000021")).toBe(false);
  expect(keptMatches(OVER, "than mini keeps")).toBe(true);
  expect(keptFoundSaid(2, 12, "ferr")).toBe("2 of 12 match.");
  expect(keptFoundSaid(12, 12, "e")).toBe("All 12 match.");
  expect(keptFoundSaid(0, 12, " zzz ")).toBe("Nothing kept from web pages matches “zzz”. Clear the search to see all 12.");
  expect(forgetAllFoundSaid(12, 2)).toBe("This forgets all 12, not only the 2 that match the search.");
});

it("shows no find box for a short list, and one for a long list that narrows the rows and says how many match", async () => {
  mocks(LONG.slice(0, FIND_FROM));
  await open();
  expect(find()).toBeNull();
  act(() => render(null, root));
  vi.restoreAllMocks();

  const m = mocks(LONG);
  await open();
  expect(forgets()).toHaveLength(LONG.length);
  expect(find()?.getAttribute("aria-label")).toBe("Find a value or site");
  expect(found()).toBeUndefined();
  await type("harbour");
  expect(names()).toEqual([
    "Forget EUR 22.00 from harbour-ferries.example",
    "Forget refunds@harbour-ferries.example from harbour-ferries.example",
    "Forget help@harbour-ferries.example from harbour-ferries.example",
  ]);
  expect(found()).toBe("3 of 12 match.");
  expect(document.querySelector("[data-stain-site='news.example']")).toBeNull();
  // A card is found by its kind, and its row still shows only the mask.
  await type("card");
  expect(names()).toEqual(["Forget a card number from cards.example"]);
  expect(document.body.textContent).not.toMatch(/\d{4}/);
  await type("4242");
  expect(forgets()).toHaveLength(0);
  expect(found()).toBe("Nothing kept from web pages matches “4242”. Clear the search to see all 12.");
  // Clear brings every row back with the keyboard in the box; nothing new was read or sent.
  act(() => document.querySelector<HTMLButtonElement>("button.stain-find-clear")?.click());
  await flush();
  expect(forgets()).toHaveLength(LONG.length);
  expect(found()).toBeUndefined();
  expect(document.activeElement).toBe(find());
  expect(m.list).toHaveBeenCalledTimes(1);
  expect(m.forget).not.toHaveBeenCalled();
  expect(m.invoke).not.toHaveBeenCalled();
});

it("a Forget among the rows shown moves the keyboard to the next one shown, then to Undo once none shown is left", async () => {
  const m = mocks(LONG);
  await open();
  await type("harbour");
  act(() => { forgets()[1]?.focus(); forgets()[1]?.click(); });
  await flush();
  expect(m.forget).toHaveBeenCalledWith({ id: "h1" });
  expect(names()).toEqual(["Forget EUR 22.00 from harbour-ferries.example", "Forget help@harbour-ferries.example from harbour-ferries.example"]);
  expect(document.activeElement).toBe(forgets()[1]);
  expect(found()).toBe("2 of 11 match.");
  act(() => forgets()[1]?.click());
  await flush();
  act(() => forgets()[0]?.click());
  await flush();
  // Rows are left, but none the box shows: the keyboard goes to the Undo offered, not to Close.
  expect(forgets()).toHaveLength(0);
  expect(find()).not.toBeNull();
  expect(document.activeElement).toBe(undoButton());
});

it("with no Undo offered and no row shown left, the keyboard goes to the find box", async () => {
  mocks(LONG, { noUndo: true });
  await open();
  await type("refunds");
  act(() => { forgets()[0]?.focus(); forgets()[0]?.click(); });
  await flush();
  expect(forgets()).toHaveLength(0);
  expect(document.activeElement).toBe(find());
});

it("an Undo that brings back a row the words no longer ask for clears them, so the row shows with the keyboard on its Forget", async () => {
  const m = mocks(LONG);
  await open();
  await type("refunds");
  act(() => { forgets()[0]?.focus(); forgets()[0]?.click(); });
  await flush();
  await type("news");
  act(() => undoButton()?.click());
  await flush();
  expect(m.restore).toHaveBeenCalledWith(HOST_UNDO);
  expect(find()?.value).toBe("");
  expect(forgets()).toHaveLength(LONG.length);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Forget refunds@harbour-ferries.example from harbour-ferries.example");
});

it("Forget all still forgets everything, says so in its confirm while rows are hidden, and clears the words", async () => {
  const m = mocks(LONG);
  await open();
  await type("harbour");
  act(() => button("Forget all")?.click());
  await flush();
  expect(dialog()?.textContent).toContain("This forgets all 12, not only the 3 that match the search.");
  act(() => button("Forget all", dialog())?.click());
  await flush();
  expect(m.forget).toHaveBeenCalledWith("all");
  expect(find()).toBeNull();
  act(() => undoButton()?.click());
  await flush();
  // Everything back, unfiltered.
  expect(forgets()).toHaveLength(LONG.length);
  expect(find()?.value).toBe("");
});

it("the confirm says nothing more while every row is shown", async () => {
  mocks(LONG);
  await open();
  act(() => button("Forget all")?.click());
  await flush();
  expect(dialog()?.textContent).not.toContain("not only the");
});
