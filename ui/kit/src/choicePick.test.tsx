// @vitest-environment happy-dom
// The field of a choice in a real DOM: a plain list while it is short; past that, or when the app has more, a box to type in with the
// list under it, worked from the box by keys alone.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetChoice } from "@mini/types";
import { CHOICE_FIND_FROM, ChoicePick, type ChoicePickProps, setOverlayHold, setOverlayReady } from "./index";

let root: HTMLElement, second = 0;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000 + ++second * 5000); root = document.createElement("div"); root.id = "app"; document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); vi.useRealTimers(); root.remove(); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); });

const NAMES = ["Packing for Goa", "Weekly plan", "Café list", "Lunch in Goa", "Ideas", "Wi-Fi", "Bank", "Boiler", "Garden"];
const LONG: WidgetChoice[] = [{ value: "", label: "None yet" }, ...NAMES.map((label, i) => ({ value: `n${i}`, label, ...(i === 1 ? { hint: "Pinned" } : {}) }))];
const picked = vi.fn();
function Host({ choices, find }: { choices: WidgetChoice[]; find?: ChoicePickProps["find"] }) {
  const [v, setV] = useState("");
  return <ChoicePick label="Note" value={v} choices={choices} find={find} onChange={(x) => { picked(x); setV(x); }} />;
}
const mount = (choices = LONG, find?: ChoicePickProps["find"]) => { picked.mockClear(); act(() => { render(<Host choices={choices} find={find} />, root); }); };
const field = () => root.querySelector<HTMLButtonElement>("button.mini-listbox") as HTMLButtonElement;
const box = () => document.querySelector<HTMLInputElement>('input[role="combobox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => rows().map((r) => r.querySelector(".t")?.textContent);
const lit = () => document.getElementById(box()?.getAttribute("aria-activedescendant") ?? "")?.querySelector(".t")?.textContent;
const open = () => act(() => { field().focus(); field().click(); });
const type = (v: string) => act(() => { const b = box(); if (b) { b.value = v; b.dispatchEvent(new Event("input", { bubbles: true })); } });
const key = (k: string) => act(() => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("ChoicePick", () => {
  it("is the plain list while it is short", () => {
    mount(LONG.slice(0, CHOICE_FIND_FROM - 1));
    open();
    expect([box(), document.querySelector('[role="listbox"]') !== null, rows().length]).toEqual([null, true, CHOICE_FIND_FROM - 1]);
  });

  it("long, it opens on a box: words find by any part of the name, without accents or capitals, names that begin so first", () => {
    mount();
    expect(field().getAttribute("aria-label")).toBe("Note: None yet");
    open();
    expect([document.activeElement === box(), rows().length, lit()]).toEqual([true, 10, "None yet"]);
    type("goa"); expect(names()).toEqual(["Packing for Goa", "Lunch in Goa"]);
    type("goa pack"); expect(names()).toEqual(["Packing for Goa"]);
    type("cafe"); expect(names()).toEqual(["Café list"]);
    type("pinned"); expect(names()).toEqual(["Weekly plan"]);
    type("b"); expect(names().slice(0, 2)).toEqual(["Bank", "Boiler"]);
    type("zzz"); expect([names(), document.querySelector('.mini-find-said[role="status"]')?.textContent]).toEqual([[], "Nothing matches."]);
  });

  it("the keys move the lit row and Enter takes it, with the focus in the box all the while", () => {
    mount(); open();
    key("ArrowDown"); key("ArrowDown"); expect(lit()).toBe("Weekly plan");
    key("ArrowUp"); expect(lit()).toBe("Packing for Goa");
    key("End"); expect(lit()).toBe("Garden");
    key("ArrowDown"); expect(lit()).toBe("None yet");
    type("goa"); key("ArrowDown"); expect([lit(), document.activeElement === box()]).toEqual(["Lunch in Goa", true]);
    key("Enter");
    expect([picked.mock.calls, box(), field().getAttribute("aria-label")]).toEqual([[["n3"]], null, "Note: Lunch in Goa"]);
    open();
    expect([lit(), rows().filter((r) => r.getAttribute("aria-selected") === "true").length]).toEqual(["Lunch in Goa", 1]);
  });

  it("when the app has more, it is asked once the typing rests, and an answer for other words is never shown", async () => {
    const answers: Record<string, (l: WidgetChoice[]) => void> = {};
    const find = vi.fn((q: string) => new Promise<WidgetChoice[]>((r) => { answers[q] = r; }));
    mount(LONG.slice(0, 3), find);
    open(); type("g"); type("goa");
    expect(names()).toEqual(["Packing for Goa"]);
    await wait(300);
    expect(find.mock.calls).toEqual([["goa"]]);
    type("goa 20"); await wait(300);
    await act(async () => { answers.goa?.([{ value: "old", label: "Goa 2019" }]); });
    expect(names()).toEqual([]);
    await act(async () => { answers["goa 20"]?.([{ value: "old", label: "Goa 2019" }, { value: "n0", label: "Packing for Goa" }]); });
    // One that is listed already is not there twice.
    expect(names()).toEqual(["Goa 2019"]);
    key("Enter");
    expect(picked).toHaveBeenCalledWith("old");
  });

  it("says so when the app could not look", async () => {
    mount(LONG.slice(0, 3), async () => { throw new Error("no"); });
    open(); type("zzz"); await wait(300);
    expect(document.querySelector(".mini-find-said")?.textContent).toBe("Could not look for that. Try again.");
  });
});
