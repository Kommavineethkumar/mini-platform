// @vitest-environment happy-dom
// What Stain kept, round two hundred and twelve: the shell's copy of the Agent's one rule for card and routing numbers
// (state/stainNumber.ts). A row the host lists as another kind whose value reads as a card number, however its digits are
// separated (dots, slashes, underscores, none, mixed), is listed, spoken and found as a card number, masked, never by a
// digit (`keptAsListed`); every other row is the host's own.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { asciiNumber, cardMasked, numberDigits, numberKind } from "../../state/stainNumber";
import { StainKeptSheet, keptAsListed, keptMatches, keptSpoken, keptTitle } from "./StainKept";

const CARDS = [
  "4242424242424242", "4242 4242 4242 4242", "4242-4242-4242-4242", "4242.4242.4242.4242", "4242/4242/4242/4242",
  "4242_4242_4242_4242", "4242 4242-4242.4242", "4242/4242 4242_4242", "4242 4242 4242 4242",
  "４２４２．４２４２．４２４２．４２４２", "٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢",
];

it("reads the same card and routing numbers as the Agent, and leaves dates, phones and versions alone", () => {
  for (const v of CARDS) {
    expect(numberKind(v), v).toBe("card");
    expect(cardMasked(v), v).toBe("•••• 4242");
  }
  for (const v of ["021000021", "021.000.021", "021/000/021", "021_000-021", "12-34-56"]) expect(numberKind(v), v).toBe("routing");
  for (const v of [
    "4242.4242.4242.4241", "021.000.022", "1.2.3.4", "192.168.1.1", "2026-12-10", "10/12/2026", "10.12.2026",
    "+44 20 7946 0958", "(415) 555-0132", "415-555-0132", "v1.2.3", "tips@news.example", "EUR 22.00", "",
  ]) {
    expect(numberKind(v), v).toBeUndefined();
  }
  expect(numberDigits("٤٢٤٢-٤٢٤٢")).toBe("42424242");
  expect(asciiNumber("４２ ４２")).toBe("42 42");
});

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
// A phone number with no country code that reads as a card number: 13 digits passing the Luhn check (the host keeps such a
// number as a phone number when a cue word introduces it).
const LONG_PHONE = entry({ id: "p1", kind: "phone", display: "4222222222222", site: "cards.example" });
const PHONE = entry({ id: "p2", kind: "phone", display: "02079460958", site: "ferries.example" });
const CARD = entry({ id: "c1", kind: "card", display: "••••", site: "cards.example" });
const ROUTING = entry({ id: "r1", kind: "routing", display: "••••••", site: "bank.example" });
const SHORT_NINE = entry({ id: "p3", kind: "phone", display: "021000021", site: "ferries.example" });
const OVER = entry({ id: "o1", kind: "phone", display: null, site: "lists.example", overflowed: true });
const NEWS = Array.from({ length: 6 }, (_, i) => entry({ id: `n${i}`, display: `writer${i}@news.example` }));

it("lists a row that reads as a card number as one, masked as the host masks a card, and leaves every other row as the host's", () => {
  const list = { entries: [LONG_PHONE, PHONE, CARD, ROUTING, SHORT_NINE, OVER, ...NEWS], more: 3 };
  const got = keptAsListed(list);
  expect(got.more).toBe(3);
  const card = got.entries[0];
  if (!card) throw new Error("no row");
  expect(card).toEqual({ ...LONG_PHONE, kind: "card", display: "••••" });
  expect(keptTitle(card)).toBe("••••");
  expect(keptSpoken(card)).toBe("a card number from cards.example");
  expect(keptMatches(card, "card number")).toBe(true);
  for (const w of ["4222", "4222222222222", "2222"]) expect(keptMatches(card, w)).toBe(false);
  // The rest are the host's own rows, as they came; a 9-digit phone is left to the host, which reads a routing number by its label.
  expect(got.entries.slice(1)).toEqual(list.entries.slice(1));
  expect(got.entries[1]).toBe(PHONE);
  // Nothing to change: the very list.
  const plain = { entries: [PHONE, CARD, ...NEWS], more: 0 };
  expect(keptAsListed(plain)).toBe(plain);
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const find = () => document.querySelector<HTMLInputElement>("[data-stain-kept-find] input");
const found = () => document.querySelector("[data-stain-kept-found]")?.textContent;
const names = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget")].map((b) => b.getAttribute("aria-label"));
const type = async (words: string) => {
  const box = find();
  act(() => { if (!box) return; box.focus(); box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};

it("shows such a row masked in the sheet, never finds it by a digit, and finds it by its kind with the host's cards", async () => {
  const entries = [LONG_PHONE, PHONE, CARD, ...NEWS];
  vi.spyOn(api, "stainKept").mockImplementation(async () => ({ entries, more: 0 }));
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true }), root));
  await flush();
  expect(document.body.textContent).not.toContain("4222222222222");
  expect(document.body.textContent).toContain("02079460958");
  expect(names().slice(0, 3)).toEqual([
    "Forget a card number from cards.example", "Forget a card number from cards.example", "Forget 02079460958 from ferries.example",
  ]);
  for (const w of ["4222", "2222222"]) {
    await type(w);
    expect(found()).toBe(`Nothing kept from web pages matches “${w}”. Clear the search to see all 9.`);
    expect(names()).toEqual([]);
  }
  await type("card number");
  expect(found()).toBe("2 of 9 match.");
  expect(names()).toEqual(["Forget a card number from cards.example", "Forget a card number from cards.example"]);
  await type("0207");
  expect(names()).toEqual(["Forget 02079460958 from ferries.example"]);
});
