// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP, resetLabsForTest } from "../../state/labs";
import { apps, boot } from "../../state/store";
import { Labs } from "./Labs";
import { StainKeptOpener, StainKeptSheet, keptBySite, keptSub, keptTitle } from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
const ENTRIES: StainKept[] = [
  entry({ id: "a1", kind: "card", display: "••••", site: "cards.example" }),
  entry({ id: "b1", kind: "amount", display: "EUR 22.00", site: "harbour-ferries.example" }),
  entry({ id: "b2", kind: "address", display: "refunds@harbourferries-claims.example", site: "harbour-ferries.example", overflowed: true }),
  entry({ id: "b3", kind: "address", display: null, site: "harbour-ferries.example", overflowed: true }),
];

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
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
  expect(keptTitle(must(ENTRIES[3], "overflow"))).toBe("More email addresses and links than Stain keeps");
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
  expect(titles()).toEqual(["••••", "EUR 22.00", "refunds@harbourferries-claims.example", "More email addresses and links than Stain keeps"]);
  const row = must(document.querySelector('[data-stain-site="harbour-ferries.example"]'), "the ferry site");
  const forgetRefunds = must(buttons(row).find((b) => b.getAttribute("aria-label") === "Forget refunds@harbourferries-claims.example from harbour-ferries.example"), "its Forget");
  act(() => forgetRefunds.click());
  await flush();
  expect(forget).toHaveBeenCalledWith({ id: "b2" });
  expect(titles()).toEqual(["••••", "EUR 22.00", "More email addresses and links than Stain keeps"]);
  expect(document.querySelector("[data-stain-kept-said]")?.textContent).toBe("Forgot refunds@harbourferries-claims.example.");
});

it("asks before Forget all, does nothing on Cancel, and empties the list once confirmed", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forget = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 4 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  act(() => must(button("Forget all"), "Forget all").click());
  await flush();
  const dialog = () => document.querySelector('[role="dialog"].mini-dialog');
  expect(dialog()?.textContent).toContain("Forget everything Stain kept?");
  expect(forget).not.toHaveBeenCalled();
  act(() => must(button("Cancel", must(dialog(), "the dialog")), "Cancel").click());
  await flush();
  expect(dialog()).toBeNull();
  expect(forget).not.toHaveBeenCalled();
  expect(titles()).toHaveLength(4);

  act(() => must(button("Forget all"), "Forget all").click());
  await flush();
  act(() => must(button("Forget all", must(dialog(), "the dialog")), "the dialog's Forget all").click());
  await flush();
  expect(forget).toHaveBeenCalledTimes(1);
  expect(forget).toHaveBeenCalledWith("all");
  expect(dialog()).toBeNull();
  expect(titles()).toEqual([]);
  expect(document.querySelector(".mini-empty")?.textContent).toContain("Stain has kept nothing");
  expect(button("Forget all")?.disabled).toBe(true);
});

it("shows an empty state, and keeps the list when a forget fails", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: [], more: 0 });
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  expect(document.querySelector(".mini-empty")?.textContent).toContain("Stain has kept nothing");
  expect(button("Forget all")?.disabled).toBe(true);
  act(() => render(null, root));

  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "forgetStainKept").mockRejectedValue(new Error("down"));
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  act(() => must(buttons(must(document.querySelector('[data-stain-site="cards.example"]'), "the card site")).find((b) => b.textContent === "Forget"), "its Forget").click());
  await flush();
  expect(titles()).toHaveLength(4);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("It was not forgotten.");
});

it("opens from the Stain lab's row", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  act(() => render(h(StainKeptOpener, {}), root));
  expect(document.querySelector('[aria-label="What Stain kept"]')).toBeNull();
  act(() => must(button("See what Stain kept", root), "the opener").click());
  await flush();
  expect(document.querySelector('[aria-label="What Stain kept"]')).not.toBeNull();
  expect(titles()).toHaveLength(4);
});

it("is under the Stain lab in Settings › Labs only while labsStain is on", async () => {
  const agent = { labsStain: false as boolean };
  apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
  boot.value = { state: "ready" };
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
