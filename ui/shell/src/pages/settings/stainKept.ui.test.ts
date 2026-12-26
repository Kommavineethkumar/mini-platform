// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP, resetLabsForTest } from "../../state/labs";
import { apps, boot } from "../../state/store";
import { Labs } from "./Labs";
import { StainKeptOpener, StainKeptSheet, keptBySite, keptSpoken, keptSub, keptTitle } from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
const ENTRIES: StainKept[] = [
  entry({ id: "a1", kind: "card", display: "••••", site: "cards.example" }),
  entry({ id: "b1", kind: "amount", display: "EUR 22.00", site: "harbour-ferries.example" }),
  entry({ id: "b2", kind: "address", display: "refunds@harbourferries-claims.example", site: "harbour-ferries.example", overflowed: true }),
  entry({ id: "b3", kind: "address", display: null, site: "harbour-ferries.example", overflowed: true }),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  // A row's Forget also asks the Agent to forget the value (round eighty): answered here, never sent.
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

/** The thing a check needs, or a failure that names it. */
function must<T>(found: T | null | undefined, what: string): T {
  if (found == null) throw new Error(`missing: ${what}`);
  return found;
}
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll("button")];
const button = (text: string, scope: ParentNode = document) => buttons(scope).find((b) => b.textContent?.trim() === text);
const titles = () => [...document.querySelectorAll("[data-stain-kept] .pg-row")].map((r) => r.firstElementChild?.firstElementChild?.textContent);

it("names each entry plainly, overflows included, and groups them by site in the host's order", () => {
  expect(keptTitle(must(ENTRIES[0], "card"))).toBe("••••");
  expect(keptTitle(must(ENTRIES[3], "overflow"))).toBe("More email addresses and links than Mini keeps");
  expect(keptSub(must(ENTRIES[0], "card"), now)).toBe("Card number · 1 min ago");
  expect(keptSub(must(ENTRIES[2], "address"), now)).toBe("Email address · 1 min ago · The page had more email addresses and links");
  expect(keptSub(must(ENTRIES[3], "overflow"), now)).toBe("Any of them sent on is marked · 1 min ago");
  expect(keptBySite(ENTRIES).map(([site, rows]) => [site, rows.map((r) => r.id)])).toEqual([
    ["cards.example", ["a1"]],
    ["harbour-ferries.example", ["b1", "b2", "b3"]],
  ]);
});

it("lists what Stain kept by site, and Forget takes one row away", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forget = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  const sites = [...document.querySelectorAll("[data-stain-site]")].map((s) => s.getAttribute("data-stain-site"));
  expect(sites).toEqual(["cards.example", "harbour-ferries.example"]);
  expect(titles()).toEqual(["••••", "EUR 22.00", "refunds@harbourferries-claims.example", "More email addresses and links than Mini keeps"]);
  const row = must(document.querySelector('[data-stain-site="harbour-ferries.example"]'), "the ferry site");
  const forgetRefunds = must(buttons(row).find((b) => b.getAttribute("aria-label") === "Forget refunds@harbourferries-claims.example from harbour-ferries.example"), "its Forget");
  act(() => forgetRefunds.focus());
  act(() => forgetRefunds.click());
  await flush();
  expect(forget).toHaveBeenCalledWith({ id: "b2" });
  expect(titles()).toEqual(["••••", "EUR 22.00", "More email addresses and links than Mini keeps"]);
  expect(document.querySelector("[data-stain-kept-said]")?.textContent).toBe("Forgot refunds@harbourferries-claims.example from harbour-ferries.example. Mini still keeps 3.");
  // The keyboard keeps its place: the next row's Forget, the overflow's, has it.
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Forget more email addresses and links from harbour-ferries.example");
});

it("speaks each row by what it is, a card or routing number by its kind and an overflow by what it stands for", () => {
  expect(keptSpoken(entry({ kind: "address", display: "tips@news.example" }))).toBe("tips@news.example from news.example");
  expect(keptSpoken(entry({ kind: "link", display: "news.example/claim" }))).toBe("news.example/claim from news.example");
  expect(keptSpoken(entry({ kind: "amount", display: "EUR 22.00" }))).toBe("EUR 22.00 from news.example");
  expect(keptSpoken(entry({ kind: "iban", display: "GB29 NWBK 6016 1331 9268 19" }))).toBe("GB29 NWBK 6016 1331 9268 19 from news.example");
  expect(keptSpoken(entry({ kind: "phone", display: "+44 20 7946 0000" }))).toBe("+44 20 7946 0000 from news.example");
  expect(keptSpoken(entry({ kind: "card", display: "•••• 4242", site: "cards.example" }))).toBe("a card number from cards.example");
  expect(keptSpoken(entry({ kind: "routing", display: "•••••••••", site: "bank.example" }))).toBe("a routing number from bank.example");
  expect(keptSpoken(entry({ kind: "address", display: null, site: "harbour-ferries.example" }))).toBe("more email addresses and links from harbour-ferries.example");
  expect(keptSpoken(entry({ kind: "card", display: null, site: "cards.example" }))).toBe("more card numbers from cards.example");
  expect(keptSpoken(entry({ kind: "amount", display: null }))).toBe("more amounts from news.example");
});

it("keeps the keyboard's place: the next row's Forget, then the one before, then Close", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  const forgets = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget")];
  const press = async (b: HTMLButtonElement | undefined) => { const x = must(b, "a Forget"); act(() => x.focus()); act(() => x.click()); await flush(); };
  // A middle row: the row after it.
  await press(forgets()[1]);
  expect(titles()).toEqual(["••••", "refunds@harbourferries-claims.example", "More email addresses and links than Mini keeps"]);
  expect(document.activeElement).toBe(forgets()[1]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Forget refunds@harbourferries-claims.example from harbour-ferries.example");
  // The last row: the one before it.
  await press(forgets()[2]);
  expect(document.activeElement).toBe(forgets()[1]);
  expect(document.querySelector("[data-stain-kept-said]")?.textContent).toBe("Forgot more email addresses and links from harbour-ferries.example. Mini still keeps 2.");
});

it("names a card by its kind, and moves to Close once nothing is left", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [entry({ id: "c1", kind: "card", display: "••••", site: "cards.example" })], more: 0 });
  vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  const only = must(document.querySelector<HTMLButtonElement>("button.stain-forget"), "the card's Forget");
  expect(only.getAttribute("aria-label")).toBe("Forget a card number from cards.example");
  act(() => only.focus());
  act(() => only.click());
  await flush();
  const said = document.querySelector("[data-stain-kept-said]")?.textContent ?? "";
  expect(said).toBe("Forgot a card number from cards.example. Mini keeps nothing from web pages now.");
  expect(said).not.toMatch(/[•\d]/);
  expect(document.activeElement).toBe(button("Close"));
  expect(document.activeElement?.classList.contains("stain-kept-close")).toBe(true);
});

it("asks before Forget all, does nothing on Cancel, and empties the list once confirmed", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forget = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 4 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  act(() => must(button("Forget all"), "Forget all").focus());
  act(() => must(button("Forget all"), "Forget all").click());
  await flush();
  const dialog = () => document.querySelector('[role="dialog"].mini-dialog');
  expect(dialog()?.textContent).toContain("Forget everything kept from web pages?");
  // It says what the forget reaches, and no more: Mini's own record and the marks in notes and files (round eighty-one), not
  // what the Agent's chats read.
  expect(dialog()?.textContent).toContain("Mini's own record forgets them, and their marks in notes and files go too. The Agent still marks values its chats read on a page.");
  expect(dialog()?.textContent).not.toContain("no longer marked");
  expect(forget).not.toHaveBeenCalled();
  expect(api.invoke).not.toHaveBeenCalled();
  act(() => must(button("Cancel", must(dialog(), "the dialog")), "Cancel").click());
  await flush();
  expect(dialog()).toBeNull();
  expect(forget).not.toHaveBeenCalled();
  expect(api.invoke).not.toHaveBeenCalled();
  expect(titles()).toHaveLength(4);
  expect(document.activeElement).toBe(button("Forget all"));

  act(() => must(button("Forget all"), "Forget all").focus());
  act(() => must(button("Forget all"), "Forget all").click());
  await flush();
  act(() => must(button("Forget all", must(dialog(), "the dialog")), "the dialog's Forget all").click());
  await flush();
  expect(forget).toHaveBeenCalledTimes(1);
  expect(forget).toHaveBeenCalledWith("all");
  // Then the Agent is asked, once, to forget every value it kept for this workspace (round eighty-one).
  expect(api.invoke).toHaveBeenCalledTimes(1);
  expect(api.invoke).toHaveBeenCalledWith({ action: "agent.stain.carried.forget.v1", input: { all: true, undo: true } });
  expect(dialog()).toBeNull();
  expect(titles()).toEqual([]);
  expect(document.querySelector(".mini-empty")?.textContent).toContain("Nothing kept from web pages");
  expect(button("Forget all")?.disabled).toBe(true);
  // The confirm gives focus back to Forget all, now disabled; the sheet moves it on to Close.
  expect(document.activeElement).toBe(button("Close"));
  expect(document.querySelector("[data-stain-kept-said]")?.textContent).toBe("Forgot everything kept from web pages.");
});

it("shows an empty state, and keeps the list when a forget fails", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [], more: 0 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  expect(document.querySelector(".mini-empty")?.textContent).toContain("Nothing kept from web pages");
  expect(button("Forget all")?.disabled).toBe(true);
  act(() => render(null, root));

  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "forgetStainKept").mockRejectedValue(new Error("down"));
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  const failing = must(buttons(must(document.querySelector('[data-stain-site="cards.example"]'), "the card site")).find((b) => b.textContent === "Forget"), "its Forget");
  act(() => failing.focus());
  act(() => failing.click());
  await flush();
  expect(titles()).toHaveLength(4);
  // The row stays, and so does the keyboard: back on its Forget.
  expect(document.activeElement).toBe(failing);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Forget a card number from cards.example");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("It was not forgotten.");
});

it("opens from the Stain lab's row", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  // Round one hundred and seven: the sheet reads the switch before asking for places; off here, so it asks nothing.
  vi.spyOn(api, "settings").mockResolvedValue({} as never);
  act(() => render(h(StainKeptOpener, {}), root));
  expect(document.querySelector('[aria-label="What Mini kept from web pages"]')).toBeNull();
  act(() => must(button("See what Mini kept from web pages", root), "the opener").click());
  await flush();
  expect(document.querySelector('[aria-label="What Mini kept from web pages"]')).not.toBeNull();
  expect(titles()).toHaveLength(4);
});

it("is under the Stain lab in Settings › Advanced › Labs only while labsStain is on", async () => {
  const agent = { labsStain: false as boolean };
  apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
  boot.value = { state: "ready" };
  localStorage.setItem("mini.labs.view", "list");
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { ...agent } : {}) as never);
  vi.spyOn(api, "stainStats").mockResolvedValue(null);
  const kept = vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [], more: 0 });
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() } as never;
  try {
    act(() => render(h(Labs, props), root));
    await settle();
    expect(root.querySelector("[data-stain-kept-opener]")).toBeNull();
    act(() => render(null, root));
    agent.labsStain = true;
    act(() => render(h(Labs, props), root));
    await settle();
    expect(root.querySelector("[data-stain-kept-opener]")).not.toBeNull();
    expect(kept).not.toHaveBeenCalled();
  } finally {
    apps.value = [];
    boot.value = { state: "loading" };
    resetLabsForTest();
  }
});
