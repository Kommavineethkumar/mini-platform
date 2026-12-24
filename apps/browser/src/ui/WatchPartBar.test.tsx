// The bar above a page while the part to watch is picked: what it says, what its buttons do, and when it goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { PartWatching } from "../watchPart";

const partWatching = signal<PartWatching | null>(null);
const letPartGo = vi.fn(), watchPart = vi.fn(async () => {}), stopPart = vi.fn(() => { partWatching.value = null; }), widenPart = vi.fn(), quietToast = vi.fn();
const askOfPart = vi.fn((ask: string) => { partWatching.value = partWatching.value && { ...partWatching.value, ask }; });
vi.mock("../watchPart", () => ({ partWatching, letPartGo, watchPart, stopPart, widenPart, askOfPart }));
vi.mock("../live", () => ({ quietToast }));
const { WatchPartBar } = await import("./WatchPartBar");

let root: HTMLElement;
const show = (front = "t") => act(async () => { render(h(WatchPartBar, { front }), root); });
const set = (p: Partial<PartWatching>) => act(async () => { partWatching.value = { tabId: "t", url: "https://a.example/", part: null, ask: "", ...p }; });
const button = (l: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === l || b.getAttribute("aria-label") === l);
const box = () => root.querySelector<HTMLInputElement>('input[aria-label="What to tell you about"]') as HTMLInputElement;
const PART = { path: "#mini-part-1", says: "84.91", ref: { name: "One dollar" } } as unknown as NonNullable<PartWatching["part"]>;
beforeEach(async () => { vi.clearAllMocks(); partWatching.value = null; root = document.createElement("div"); document.body.append(root); await show(); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("shows nothing until a pick starts, then says what to do", async () => {
  expect(root.textContent).toBe("");
  await set({});
  expect(root.textContent).toContain("Click the part of the page that matters");
  expect(button("Watch this part")?.disabled).toBe(true); expect(button("Wider")).toBeUndefined();
});
it("names the part, moves to the words, widens, lets go and starts the watch", async () => {
  await set({ part: PART });
  expect(root.querySelector(".cp-one")?.textContent).toContain("One dollar"); expect(root.querySelector(".cp-says")?.textContent).toBe("84.91");
  expect(document.activeElement).toBe(box());
  await act(async () => { button("Wider")?.click(); box().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); }); expect(widenPart).toHaveBeenCalledTimes(2);
  await act(async () => { button("Pick another part")?.click(); }); expect(letPartGo).toHaveBeenCalledTimes(1);
  await act(async () => { box().value = "Sold out"; box().dispatchEvent(new Event("input", { bubbles: true })); }); expect(askOfPart).toHaveBeenCalledWith("Sold out");
  await act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); expect(watchPart).toHaveBeenCalledWith(undefined);
});
it("waits until it knows how to find the part again, and says when it can't", async () => {
  await set({ part: { ...PART, ref: null } }); expect(button("Watch this part")?.disabled).toBe(true);
  await set({ part: { ...PART, ref: null }, lost: true }); expect(root.querySelector(".cp-note")?.textContent).toBe("Mini can’t tell this part from the ones beside it. Pick a larger part.");
  await set({ part: PART, grew: true }); expect(root.querySelector(".cp-note")?.textContent).toContain("Mini took the part around it");
});
it("asks before the part goes to the AI service", async () => {
  await set({ part: PART, ask: "cheaper", needsModel: true });
  expect(root.querySelector(".cp-note")?.textContent).toContain("goes to it"); expect(button("Watch this part")).toBeUndefined();
  await act(async () => { button("Yes, use my AI service")?.click(); }); expect(watchPart).toHaveBeenCalledWith(true);
});
it("shows that it is looking, and can be closed", async () => {
  await set({ part: PART, busy: true });
  expect(root.querySelector(".cp-busy")?.textContent).toContain("Looking at the page…"); expect(box().disabled).toBe(true);
  await act(async () => { button("Close without watching")?.click(); }); expect(stopPart).toHaveBeenCalled(); expect(root.textContent).toBe("");
});
it("says why a click took nothing, each time, and ends with Escape or another tab in front", async () => {
  await set({ refused: { why: "frame", n: 1 } }); await set({ refused: { why: "typed", n: 2 } });
  expect(quietToast.mock.calls.map((c) => c[0])).toEqual(["That part belongs to another site shown inside this page. Open that site in a tab of its own to watch it.", "Mini never watches a box people type in. Pick something the page shows."]);
  await set({ part: PART }); await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); expect(partWatching.value).toBeNull();
  await set({ part: PART }); await show("other"); expect(partWatching.value).toBeNull();
});
