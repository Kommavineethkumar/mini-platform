// The bar above a page while parts are picked for a card: what it says, what its buttons do, and when it goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { PartsPicking } from "../cardParts";

const partsPicking = signal<PartsPicking | null>(null), siteCardsOn = signal(true), cardDraft = signal<unknown>(null);
const dropPicked = vi.fn(), makeCard = vi.fn(async () => "shown"), stopParts = vi.fn(() => { partsPicking.value = null; }), widenPicked = vi.fn(), quietToast = vi.fn();
const wantParts = vi.fn((want: string) => { partsPicking.value = partsPicking.value && { ...partsPicking.value, want }; });
vi.mock("../cardParts", () => ({ partsPicking, dropPicked, makeCard, stopParts, widenPicked, wantParts }));
vi.mock("../siteCardEdit", () => ({ cardDraft }));
vi.mock("../siteCards", () => ({ siteCardsOn }));
vi.mock("../live", () => ({ quietToast }));
const { CardPartsBar } = await import("./CardPartsBar");

let root: HTMLElement;
const show = (front = "t") => act(async () => { render(h(CardPartsBar, { front }), root); });
const set = (p: Partial<PartsPicking> | null) => act(async () => { partsPicking.value = p && { tabId: "t", url: "https://a.example/", host: "a.example", parts: [], want: "", ...p }; });
const button = (l: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === l || b.getAttribute("aria-label") === l);
const box = () => root.querySelector<HTMLInputElement>('input[aria-label="What the card should show"]')!;
const PARTS = [{ path: "#a", says: "241/4" }, { path: "#b", says: "" }];
beforeEach(async () => { vi.clearAllMocks(); partsPicking.value = null; siteCardsOn.value = true; cardDraft.value = null; root = document.createElement("div"); document.body.append(root); await show(); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("shows nothing until a pick starts, then asks for the first part", async () => {
  expect(root.textContent).toBe("");
  await set({});
  expect(root.textContent).toContain("Click the parts of the page you want on the card.");
  expect(button("Make card")?.disabled).toBe(true);
});
it("names the picked parts, lets one go, widens, and makes the card", async () => {
  await set({ parts: PARTS });
  expect([...root.querySelectorAll(".cp-says")].map((x) => x.textContent)).toEqual(["241/4", "Picture"]);
  expect(document.activeElement).toBe(box());
  await act(async () => { button("Let go of 241/4")?.click(); }); expect(dropPicked).toHaveBeenCalledWith("#a");
  await act(async () => { button("Wider")?.click(); }); expect(widenPicked).toHaveBeenCalledTimes(1);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); }); expect(widenPicked).toHaveBeenCalledTimes(2);
  await act(async () => { root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); expect(makeCard).toHaveBeenCalledTimes(1);
});
it("says what is sent only once there are words, and names the agent on the button", async () => {
  await set({ parts: PARTS });
  expect(root.textContent).not.toContain("go to the Agent's model"); expect(button("Make card")).toBeTruthy();
  await act(async () => { box().value = "only the score"; box().dispatchEvent(new Event("input", { bubbles: true })); });
  expect(wantParts).toHaveBeenCalledWith("only the score");
  expect(button("Ask the agent")).toBeTruthy();
  expect(root.textContent).toContain("Your words and what these parts say go to the Agent's model. It uses some of your usage");
});
it("waits while the agent chooses, and can be stopped", async () => {
  await set({ parts: PARTS, want: "x", asking: true });
  expect(root.querySelector("[role=status]")?.textContent).toContain("The agent is choosing…");
  expect(box().disabled).toBe(true); expect(button("Ask the agent")).toBeUndefined();
  await act(async () => { button("Stop and close")?.click(); }); expect(stopParts).toHaveBeenCalled(); expect(root.textContent).toBe("");
});
it("says why a click took nothing, each time", async () => {
  await set({ refused: { why: "typed", n: 1 } }); await set({ refused: { why: "typed", n: 2 } });
  expect(quietToast).toHaveBeenCalledTimes(2); expect(quietToast).toHaveBeenLastCalledWith("A card can't show a box people type in. Pick something the page shows.");
});
it("ends with Escape, with another tab in front, and with the switch turned off", async () => {
  await set({ parts: PARTS }); await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); expect(partsPicking.value).toBeNull();
  await set({ parts: PARTS }); await show("other"); expect(partsPicking.value).toBeNull();
  await show(); await set({ parts: PARTS }); await act(async () => { siteCardsOn.value = false; }); expect(partsPicking.value).toBeNull();
});
