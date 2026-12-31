// @vitest-environment happy-dom
// Several entries chosen in a month and in what a search found, and one entry split: with the pointer and with the keyboard.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>),
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, title: [] as unknown[],
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { f(shell.params); return () => {}; },
    },
  };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement;
const TODAY = new Date(2026, 11, 20, 10);

const settle = async (ms = 0): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = (action: keyof typeof worker, input: object): Promise<unknown> => host.run(worker, action, input as never);
async function open(params: Record<string, unknown> = {}): Promise<void> { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").trim();
function control(name: string | RegExp, q = "button,input,textarea,select"): HTMLElement {
  const found = all(q).filter((e) => !e.closest("[hidden]") && (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  const [first] = found;
  if (!first) throw new Error(`No control “${name}”. There are: ${all(q).map(nameOf).join(" | ")}`);
  return first;
}
const press = async (name: string | RegExp, q?: string): Promise<void> => { const b = control(name, q); b.focus(); await act(async () => { b.click(); }); await settle(); };
async function type(name: string | RegExp, text: string): Promise<HTMLInputElement> {
  const f = control(name) as HTMLInputElement;
  f.focus();
  await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); });
  return f;
}
const key = async (k: string, on: Element | null = document.activeElement): Promise<void> => { await act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  host = createTestHost({ manifest, now: TODAY, kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear();
  boxes();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";
const rows = (): string[] => all(".days li").map((r) => (r.querySelector(".mini-lr-main")?.textContent ?? "").trim());
const row = (words: string): HTMLElement => all(".days .mini-lr-main").find((r) => r.textContent?.includes(words)) ?? document.body;
const picked = (): string[] => all(".days li[data-picked] .row-name").map((r) => r.textContent ?? "");
const bar = (): string | null => document.querySelector(".pick-sum")?.textContent ?? null;
async function write(...entries: [amount: number, what: string, date: string, category?: string][]): Promise<void> {
  for (const [amount, what, date, category = "Food"] of entries) { await run("spending.add.v1", { amount, what, date, category }); host.clock.advance(10); }
}
const SOME: Parameters<typeof write> = [[40, "tea", "2026-12-18"], [100, "lunch", "2026-12-19"], [2400, "Big Bazaar", "2026-12-20"], [60, "tea", "2026-11-03"]];
const held = async (k: string, on: Element | null, more: object): Promise<void> => { await act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };

describe("choosing several", () => {
  it("starts from More, says how many and what they add up to, and ends with Escape", async () => {
    await write(...SOME);
    await open();
    expect(bar()).toBeNull();
    await press("More"); await press("Select entries");
    await settle(20);
    expect(bar()).toBe("Choose entries");
    expect(document.activeElement).toBe(row("Big Bazaar"));
    expect((control("Delete selected") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { row("Big Bazaar").click(); row("tea").click(); });
    expect(bar()).toBe("2 entries, ₹2,440");
    expect(row("tea").getAttribute("aria-pressed")).toBe("true");
    expect(row("lunch").getAttribute("aria-pressed")).toBe("false");
    await press("Select all 3");
    expect(bar()).toBe("3 entries, ₹2,540");
    await press("Select none");
    expect(bar()).toBe("Choose entries");
    await key("Escape", row("tea"));
    expect(bar()).toBeNull();
    expect(row("tea").hasAttribute("aria-pressed")).toBe(false);
  });
  it("deletes them together, and one Undo brings all of them back", async () => {
    await write(...SOME);
    await open();
    row("Big Bazaar").focus();
    await held("ArrowDown", document.activeElement, { shiftKey: true });
    await held("ArrowDown", document.activeElement, { shiftKey: true });
    expect(picked()).toEqual(["Big Bazaar", "lunch", "tea"]);
    await held("ArrowUp", document.activeElement, { shiftKey: true });
    expect(picked()).toEqual(["Big Bazaar", "lunch"]);
    await key("Delete");
    expect(told()).toContain("Deleted 2 entries, ₹2,500 in all.");
    expect([rows().length, bar()]).toEqual([1, null]);
    await press("Undo");
    expect(rows()).toHaveLength(3);
  });
  it("says when only some of them went and why, and keeps Undo in sight until all are back", async () => {
    await write(...SOME);
    await open();
    const real = shell.call;
    let stop = true;
    shell.call = async (action, input) => {
      if (action === "spending.delete.many.v1") return { ...await real?.(action, { ids: (input as { ids: string[] }).ids.slice(0, 2) }) as object, stopped: "The disk is full." };
      if (action === "spending.restore.v1" && stop) { stop = false; throw Object.assign(new Error("Brought back 1 of 2 entries, then it stopped. The disk is full. Undo again brings back the rest."), { code: "conflict" }); }
      return real?.(action, input);
    };
    await press("More"); await press("Select entries"); await settle(20); await press("Select all 3"); await press("Delete selected");
    expect(told()).toContain("Deleted 2 entries, ₹2,500 in all, then it stopped. The disk is full.");
    await press("Undo");
    expect(told()).toContain("Undo again brings back the rest.");
    await press("Undo");
    expect(told()).toContain("Undone.");
    expect(rows()).toHaveLength(3);
    // What cannot come back any more offers no Undo.
    shell.call = async (action, input) => { if (action === "spending.restore.v1") throw Object.assign(new Error("Those entries can no longer be brought back."), { code: "not_found" }); return real?.(action, input); };
    await press("More"); await press("Select entries"); await settle(20); await press("Select all 3"); await press("Delete selected"); await press("Undo");
    expect(told()).toContain("Those entries can no longer be brought back.");
    expect(all("button").some((b) => nameOf(b) === "Undo")).toBe(false);
  });
  it("moves what a search found in several months to another category, and Escape leaves the search open", async () => {
    await write(...SOME);
    await open();
    await press("Search all months");
    await type("Search all months", "tea");
    await settle(200);
    await press("Select");
    await held("a", row("tea"), { ctrlKey: true });
    expect(bar()).toBe("2 entries, ₹100");
    await key("Escape", row("tea"));
    expect([bar(), !!document.querySelector("search")]).toEqual([null, true]);
    await act(async () => { row("tea").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    expect(bar()).toBe("1 entry, ₹40");
    await press("Select all 2"); await press("Category"); await press("Fun", ".mini-menu button");
    await settle(200);
    expect(told()).toContain("Moved 2 entries to Fun.");
    expect(rows().every((r) => r.includes("Fun"))).toBe(true);
    await press("Undo");
    await settle(200);
    expect(rows().every((r) => r.includes("Food"))).toBe(true);
  });
  it("takes in all between two presses with Shift, and saves those as a file", async () => {
    await write(...SOME);
    await open();
    const files: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
    await press("More for Big Bazaar"); await press("Select");
    await settle(20);
    expect(document.activeElement).toBe(row("Big Bazaar"));
    // Escape in the list of categories closes only that.
    await press("Category"); await key("Escape");
    expect([document.querySelector(".mini-menu[data-ready]") === null || bar(), bar()]).toEqual([true, "1 entry, ₹2,400"]);
    await act(async () => { row("tea").dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); });
    expect(picked()).toEqual(["Big Bazaar", "lunch", "tea"]);
    await press("Export selected as CSV");
    expect(files).toEqual(["spending-selected.csv"]);
    expect(bar()).toBe("3 entries, ₹2,540");
    await press("Done");
    expect(bar()).toBeNull();
  });
});

describe("splitting one", () => {
  const amount = (i: number): HTMLInputElement => control(new RegExp(`^Amount of part ${i} `)) as HTMLInputElement;
  const send = async (): Promise<void> => { await act(async () => { amount(1).form?.requestSubmit(); }); await settle(); };
  async function choose(i: number, name: string): Promise<void> {
    const s = control(`Category of part ${i}`) as HTMLSelectElement;
    await act(async () => { s.value = name; s.dispatchEvent(new Event("change", { bubbles: true })); });
  }
  it("gives the rest to a row with one press, adds up exactly, and is put back together from the menu", async () => {
    await write(...SOME);
    await open();
    await press("More for Big Bazaar"); await press("Split…");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Big Bazaar, ₹2,400");
    expect(page()).toContain("₹2,400 left");
    await type(amount(1).getAttribute("aria-label") ?? "", "1500");
    expect(page()).toContain("₹900 left");
    await send();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Give this part an amount");
    // The box that is wrong has the keyboard, and its name says which part it is.
    expect([document.activeElement, document.activeElement?.getAttribute("aria-invalid")]).toEqual([amount(2), "true"]);
    await choose(2, "Gifts");
    await press("Give the rest to Gifts");
    expect([amount(2).value, document.activeElement]).toEqual(["900", amount(2)]);
    expect(page()).toContain("All given out");
    await send();
    expect(told()).toContain("Split ₹2,400 for Big Bazaar into 2 parts.");
    const parts = all(".days li").filter((r) => r.textContent?.includes("Big Bazaar"));
    expect(parts.map((r) => r.textContent?.includes("part of ₹2,400"))).toEqual([true, true]);
    expect(row("Gifts").getAttribute("aria-label")).toContain("part of ₹2,400");
    await press("More for Big Bazaar"); await press("Put back together");
    expect(told()).toContain("Big Bazaar is one entry of ₹2,400 again.");
    expect(rows()).toHaveLength(3);
    await press("Undo");
    expect(rows()).toHaveLength(4);
  });
  it("says what is too much or has no category, and takes parts in and out with their words", async () => {
    await write(...SOME);
    await open();
    await press("More for Big Bazaar"); await press("Split…");
    await press("Add a part"); await press("Add words to each part");
    expect(document.activeElement?.tagName).not.toBe("BODY");
    await type(amount(1).getAttribute("aria-label") ?? "", "2000"); await type(amount(2).getAttribute("aria-label") ?? "", "300"); await type(amount(3).getAttribute("aria-label") ?? "", "200");
    expect(page()).toContain("₹100 too much");
    await send();
    expect(page()).toContain("Choose a category for part 2.");
    expect([document.activeElement?.getAttribute("aria-label"), document.activeElement?.getAttribute("aria-invalid")]).toEqual(["Category of part 2", "true"]);
    await choose(2, "Fun"); await choose(3, "Home"); await send();
    expect(page()).toContain("The parts come to ₹100 more than ₹2,400.");
    await press("Take out part 3"); await press("Give the rest to Fun");
    expect(amount(2).value).toBe("400");
    await type("What part 2 was for", "Balloons");
    await send();
    expect(rows().filter((r) => r.includes("part of ₹2,400")).some((r) => r.includes("Balloons"))).toBe(true);
    expect((await run("spending.month.v1", {}) as { total: number }).total).toBe(2540);
  });
});
