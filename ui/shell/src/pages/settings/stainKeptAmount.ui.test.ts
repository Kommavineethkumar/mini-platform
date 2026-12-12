// @vitest-environment happy-dom
// What Stain kept, round eighty-nine: a press on a mark whose value is an amount finds the kept row that says the same
// amount however it is written ("EUR 22.00" is the "€22" row), a bare "$" being any dollar as in the Agent. Another amount
// or currency is not found, and a card, a bank account or any kind but an amount never matches by amount.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { amountOf, amountsIn, sameAmount } from "../../state/stainAmount";
import { closeStainKept } from "../../state/stainKeptAsk";
import { StainKeptSheet, keptRowFor, notKeptSaid } from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "amount", display: "€22", site: "fares.example", seenAt: now - 60_000, overflowed: false, ...over });
const ENTRIES: StainKept[] = [
  entry({ id: "k1", kind: "card", display: "€22" }),
  entry({ id: "k2", kind: "iban", display: "EUR 22" }),
  entry({ id: "a1", kind: "amount", display: "€22" }),
  entry({ id: "a2", kind: "amount", display: "1200 USD" }),
  entry({ id: "a3", kind: "amount", display: "£22", site: "elsewhere.example" }),
];

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { closeStainKept(); render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const at = (value: string, origin = "fares.example") => keptRowFor(ENTRIES, { value, origin })?.id;

it("reads amounts as the Agent, Notes and the Editor do", () => {
  for (const v of ["€22", "EUR 22.00", "22,00 €", "22 eur", "22 euros"]) expect(amountOf(v), v).toMatchObject({ num: "22", cur: "EUR" });
  expect(amountOf("US$1,200.00")).toMatchObject({ num: "1200", cur: "USD" });
  expect(amountOf("10 dollars")).toMatchObject({ num: "10", cur: "$" });
  expect(amountOf("22")).toBeUndefined();
  expect(sameAmount({ num: "22", cur: "$" }, { num: "22", cur: "CAD" })).toBe(true);
  for (const t of ["on 2026-12-09 eur", "1.2.3 usd", "at 10:30 euros", "call 555 123 4567 dollars", "22EURO"]) expect(amountsIn(t), t).toEqual([]);
});

it("finds the amount row however the mark writes the amount, and only an amount row", () => {
  for (const v of ["EUR 22.00", "22 €", "22,00 €", "22 eur", "22 euros"]) expect(at(v), v).toBe("a1");
  // A bare "$" is any dollar; a named other dollar is not US dollars.
  expect(at("$1,200")).toBe("a2");
  expect(at("1,200 dollars")).toBe("a2");
  expect(at("CA$1,200")).toBeUndefined();
  // Another currency or amount, or the same amount from another site, is not found.
  expect(at("22 GBP")).toBeUndefined();
  expect(at("€23")).toBeUndefined();
  expect(at("£22")).toBeUndefined();
  expect(at("£22", "elsewhere.example")).toBe("a3");
  // A card or a bank account never matches by amount, even when it reads like one.
  expect(keptRowFor(ENTRIES.filter((e) => e.kind !== "amount"), { value: "EUR 22.00", origin: "fares.example" })).toBeUndefined();
  // The row that shows the value as the mark writes it still comes first, as before.
  const both = [entry({ id: "x1", display: "€22" }), entry({ id: "x2", display: "EUR 22.00" })];
  expect(keptRowFor(both, { value: "EUR 22.00", origin: "fares.example" })?.id).toBe("x2");
  expect(keptRowFor(both, { value: "eur 22.00", origin: "fares.example" })?.id).toBe("x2");
});

it("a press on \"EUR 22.00\" focuses the \"€22\" row; \"22 GBP\" says it is not in the list", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forget = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
  const had = proto.scrollIntoView;
  proto.scrollIntoView = vi.fn();
  try {
    act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "EUR 22.00", origin: "fares.example" } }), root));
    await flush();
  } finally {
    proto.scrollIntoView = had;
  }
  const row = document.querySelector<HTMLElement>('[data-stain-row="a1"]');
  expect(row?.getAttribute("aria-current")).toBe("true");
  expect(row?.textContent).toContain("€22");
  expect(document.activeElement).toBe(row);
  expect(document.querySelector('[data-stain-row="k1"][aria-current="true"], [data-stain-row="k2"][aria-current="true"]')).toBeNull();
  expect(said()).toBe("");
  expect(forget).not.toHaveBeenCalled();

  act(() => render(null, root));
  act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "22 GBP", origin: "fares.example" } }), root));
  await flush();
  expect(document.querySelector('[data-stain-row][aria-current="true"]')).toBeNull();
  expect(said()).toBe(notKeptSaid("fares.example"));
});
