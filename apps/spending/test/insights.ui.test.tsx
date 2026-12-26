// @vitest-environment happy-dom
// The Insights place on the real worker: what a person sees, and that every figure leads to its entries and back.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: null as null | ((action: string, input: unknown) => Promise<unknown>), params: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return { ...await orig<typeof import("@mini/sdk")>(), mini: {
    handle: () => () => {}, call, typed: () => ({ call }), ui: { setTitle: () => {} }, on: () => () => {}, cap: async () => ({ keys: [] }),
    onViewParams: (f: (p: Record<string, unknown>) => void) => { f(shell.params); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: TestHost, restore: () => void, root: HTMLElement, n = 0;
const month = (m: string, list: [number, number, string, string?][]): [string, unknown] => [`month:${m}`, { v: 1, scale: 2, entries: list.map(([d, a, what, cat = "food"]) => ({ id: `e${++n}`, date: `${m}-${String(d).padStart(2, "0")}`, amount: a * 100, what, cat, at: n })) }];
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const all = <T extends HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)].filter((e) => !e.closest("[hidden]"));
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? e.querySelector(".mini-lr-title")?.textContent ?? e.textContent ?? "").trim();
function control(name: string | RegExp): HTMLElement {
  const found = all("button").find((e) => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e))));
  if (!found) throw new Error(`No control “${name}”. There are: ${all("button:not(.yd)").map(nameOf).join(" | ")}`);
  return found;
}
const press = async (name: string | RegExp): Promise<void> => { const b = control(name); b.focus(); await act(async () => { b.click(); }); await settle(); };
const key = async (k: string): Promise<void> => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const page = (): string => all("main *").filter((e) => !e.children.length).map((e) => e.textContent).join(" ").replace(/\s+/g, " ");
const titles = (): string[] => all(".ins-over h2").map((h) => h.textContent ?? "");
const rows = (): string[] => all(".days li .row-name").map((r) => r.textContent ?? "");

const MONTHS: [string, unknown][] = [
  month("2026-07", [[1, 900, "Tesco"]]), month("2026-08", [[2, 1000, "Tesco 3021"]]), month("2026-09", [[3, 1500, "Tesco"], [9, 500, "Bus", "transport"]]), month("2026-10", [[1, 700, "Tesco 4410"], [2, 300, "Lunch"]]),
  month("2026-11", [[5, 900, "Tesco"], [6, 300, "Bus", "transport"]]), month("2026-12", [[4, 400, "Tesco"], [8, 640, "Swiggy"], [9, 640, "Swiggy"]]),
];
async function open(months = MONTHS, params: Record<string, unknown> = { place: "insights" }): Promise<void> {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, currency: "INR", scale: 2 }, ...Object.fromEntries(months) } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.params = params;
  await act(async () => { render(<App />, root); });
  await settle();
}
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); });

describe("insights", () => {
  it("has a place of its own beside the month, once there are entries", async () => {
    await open(MONTHS, {});
    await press("Insights");
    expect(document.querySelector(".month-bar")).toBeNull();
    await press("Month");
    expect(document.querySelector(".month-bar")).not.toBeNull();
    await act(async () => { render(null, root); }); restore();
    await open([]);
    expect(document.querySelector("[role=tablist]")).toBeNull();
    expect(page()).toContain("Write down what you spend");
  });
  it("waits for a second month, and leads back to the one there is", async () => {
    await open(MONTHS.slice(-1));
    expect(page()).toContain("Insights begin with a second month");
    await press("Show December");
    expect(document.querySelector(".month-bar")?.textContent).toContain("December 2026");
  });
  it("says how the period compares, and keeps the one that was chosen when a bar opened its month", async () => {
    await open();
    await press("3 months");
    expect(document.querySelector(".ins-top")?.textContent).toContain("₹3,880 spent, October to December");
    expect(document.querySelector(".ins-lead")?.textContent).toContain("₹20 less than the three months before");
    expect(page()).toContain("December is not over, so the last month of each counts up to day 20.");
    expect(all(".ins-month").map(nameOf)).toEqual(["October: ₹1,000, 2 entries", "November: ₹1,200, 2 entries", "December so far: ₹1,680, 3 entries"]);
    await press(/^November/);
    expect(document.querySelector(".month-bar")?.textContent).toContain("November 2026");
    await press("Insights");
    expect(control("3 months").getAttribute("aria-checked")).toBe("true");
  });
  it("opens a category, its entries, and goes back step by step to where the keyboard was", async () => {
    await open();
    await press("3 months");
    await press("Food");
    expect(titles()).toEqual(["Food"]);
    expect(document.activeElement).toBe(control("Back"));
    await press(/^November/);
    expect(titles()).toEqual(["Food in November"]);
    expect(rows()).toEqual(["Tesco"]);
    await key("Escape");
    expect(titles()).toEqual(["Food"]);
    expect(nameOf(document.activeElement as HTMLElement)).toBe("November: ₹900, 1 entry");
    await press("Back");
    expect(titles()).toEqual([]);
    expect(nameOf(document.activeElement as HTMLElement)).toBe("Food");
  });
  it("lists a shop's entries whatever its branch, and follows a deletion", async () => {
    await open();
    await press("3 months");
    await press("Tesco");
    expect(rows()).toEqual(["Tesco", "Tesco", "Tesco 4410"]);
    document.querySelector<HTMLElement>("[data-entry] .mini-lr-main")?.focus();
    await key("Delete");
    expect(rows()).toEqual(["Tesco", "Tesco 4410"]);
    await press("Undo");
    expect(rows()).toHaveLength(3);
    await press("Back");
    expect(document.querySelector(".ins-top")?.textContent).toContain("₹3,880");
  });
  it("edits an entry that a figure led to, and the figures follow", async () => {
    await open();
    await press("3 months");
    await press("Food");
    await press("Swiggy");
    await act(async () => { document.querySelector<HTMLElement>("[data-entry] .mini-lr-main")?.click(); }); await settle();
    const field = document.querySelector<HTMLInputElement>("[role=dialog] input");
    await act(async () => { if (field) { field.value = "1000"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
    await press("Save");
    expect(all(".found-line")[0]?.textContent).toBe("2 entries, ₹1,640 in all");
    await press("Back"); await press("Back");
    expect(document.querySelector(".ins-top")?.textContent).toContain("₹4,240 spent");
  });
  it("puts away what is not unusual, and brings it back", async () => {
    await open();
    await press("3 months");
    expect(page()).toContain("The same amount on 8 December and on 9 December.");
    await press("Not unusual: Swiggy, ₹640 twice");
    expect(all(".ins-odd")).toHaveLength(0);
    await press("Show 1 marked as not unusual");
    await press("Unusual after all: Swiggy, ₹640 twice");
    expect(nameOf(control(/^Not unusual/))).toBe("Not unusual: Swiggy, ₹640 twice");
    await press("Not unusual: Swiggy, ₹640 twice");
    await press("Undo");
    await press("Swiggy, ₹640 twice");
    expect(rows()).toEqual(["Swiggy", "Swiggy"]);
  });
  it("walks the year with the keys, names each day and lists it", async () => {
    await open();
    expect(all(".yd[tabindex='0']")).toHaveLength(1);
    const today = control("Today: nothing");
    await act(async () => { today.focus(); });
    for (const k of ["ArrowLeft", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp"]) await key(k);
    expect(nameOf(document.activeElement as HTMLElement)).toBe("9 December: ₹640, 1 entry");
    expect(document.querySelector(".yd-said")?.textContent).toBe("9 December: ₹640, 1 entry");
    await act(async () => { (document.activeElement as HTMLElement).click(); }); await settle();
    expect(titles()).toEqual(["9 December"]);
    expect(rows()).toEqual(["Swiggy"]);
    await press("Back");
    expect(nameOf(document.activeElement as HTMLElement)).toBe("9 December: ₹640, 1 entry");
  });
  it("compares two months, and opens either side of a category", async () => {
    await open();
    await press("Compare two months");
    expect(page()).toContain("₹480 more in December than in November, both up to day 20.");
    const list = all("[aria-label='Differences by category'] .mini-lr");
    expect(list.map((r) => r.textContent)).toEqual(["Food₹900 in November, ₹1,680 in December₹780 more", "Transport₹300 in November, ₹0 in December₹300 less"]);
    await act(async () => { list[0]?.click(); }); await settle();
    expect(rows()).toHaveLength(3);
    await press("November");
    expect(rows()).toEqual(["Tesco"]);
  });
  it("begins with the last two months that have begun, where something is written down for one to come", async () => {
    await open([...MONTHS, month("2027-01", [[1, 900, "Rent", "home"]])]);
    await press("Compare two months");
    expect(page()).toContain("₹480 more in December than in November, both up to day 20.");
  });
  it("says so when it cannot be read, and tries again", async () => {
    await open(MONTHS, {});
    const call = shell.call;
    shell.call = async (action, input) => { if (action === "spending.insights.v1") throw new Error("Storage did not answer."); return call?.(action, input); };
    await press("Insights");
    expect(page()).toContain("Your months could not be read");
    shell.call = call;
    await press("Try again");
    await press("3 months");
    expect(page()).toContain("spent, October to December");
  });
});
