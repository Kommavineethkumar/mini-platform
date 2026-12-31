// @vitest-environment happy-dom
// The view on the real worker and a stand-in host: money that came in, as a person sees it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({
  call: null as null | ((action: string, input: unknown) => Promise<unknown>),
  heard: new Map<string, Set<(v: unknown) => void>>(), params: {} as Record<string, unknown>, go: (_p: Record<string, unknown>): void => {}, title: [] as unknown[],
  handled: {} as Record<string, (input: unknown) => unknown>,
  linkable: [] as unknown[], open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host"));
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      handle: (name: string, f: (input: unknown) => unknown) => { shell.handled[name] = f; return () => { delete shell.handled[name]; }; },
      shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
      call, typed: () => ({ call }), ui: { setTitle: (...t: unknown[]) => { shell.title = t; } },
      on: (name: string, f: (v: unknown) => void) => { const set = shell.heard.get(name) ?? new Set(); shell.heard.set(name, set.add(f)); return () => set.delete(f); },
      onViewParams: (f: (p: Record<string, unknown>) => void) => { shell.go = f; f(shell.params); return () => {}; },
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
const nameOf = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? (e.querySelector(".t") ?? e).textContent ?? "").trim();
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
const LINE = "Amount and what it was for";
/** Types a line and sends the form, as Enter does. */
async function add(text: string): Promise<void> {
  const f = await type(LINE, text);
  await act(async () => { f.form?.requestSubmit(); });
  await settle();
}
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const rows = (): string[] => all(".days li").map((r) => (r.querySelector(".mini-lr-main")?.textContent ?? "").trim());
const told = (): string => document.querySelector(".mini-toast")?.textContent ?? "";

beforeEach(() => {
  host = createTestHost({ manifest, now: TODAY, kv: { book: { v: 1, currency: "INR", scale: 2 } } });
  restore = host.clock.install();
  shell.call = async (action, input) => { const out = await host.run(worker, action as keyof typeof worker, input as never); host.clock.advance(10); return out; };
  shell.heard.clear(); shell.linkable.length = 0;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

const summary = (): string => document.querySelector(".side")?.textContent ?? "";
const dialog = (): string => (document.querySelector("[role=dialog]")?.textContent ?? "").replace(/\s+/g, " ");
const more = async (item: string): Promise<void> => { await press("More"); await press(new RegExp(`^${item}`), "[role=menuitem]"); };

describe("money that came in", () => {
  it("is nowhere for whoever writes down only what they spend, but one step in the menu", async () => {
    await open(); await add("120 lunch"); await type(LINE, "900 cook");
    expect(all(".entry-panel .mini-chip").map(nameOf)).not.toContain("Money that came in");
    expect(summary()).not.toContain("came in");
    await press("More", "button[aria-haspopup=menu]");
    expect(all("[role^=menuitem]").filter((b) => nameOf(b) === "Money in")).toHaveLength(1);
  });
  it("is offered for a line that may say it, stays spending until the person presses it, and is known the next time", async () => {
    await open(); await type(LINE, "50000 salary");
    expect(control("Money that came in").getAttribute("aria-pressed")).toBe("false");
    await press("Money that came in");
    expect(all(".entry-panel .mini-chip").map(nameOf)).toEqual(["Money that came in"]);
    await act(async () => { (control(LINE) as HTMLInputElement).form?.requestSubmit(); }); await settle();
    expect(told()).toContain("Added ₹50,000 that came in for salary.");
    expect((control(LINE) as HTMLInputElement).value).toBe("");
    expect(summary()).toContain("₹50,000 came in, ₹50,000 more than was spent");
    await add("12000 rent");
    expect(summary()).toContain("₹50,000 came in, ₹38,000 more than was spent"); expect(rows()).toHaveLength(1);
    await type(LINE, "51000 Salary"); expect(control("Money that came in").getAttribute("aria-pressed")).toBe("true");
    await type(LINE, "90 salary slip print"); expect(control("Money that came in").getAttribute("aria-pressed")).toBe("false");
  });
  it("is written down from the menu, changed and deleted in one window, each with its way back", async () => {
    await open(); await add("120 lunch"); await more("Money in");
    expect(dialog()).toContain("Add money in");
    expect(document.activeElement).toBe(control("Amount (₹)"));
    await press("Add", ".mini-dialog .btn.primary"); expect(control("Amount (₹)").getAttribute("aria-invalid")).toBe("true");
    await settle(20); expect(document.activeElement).toBe(control("Amount (₹)")); // from the button to the box that is wrong
    await type("Amount (₹)", "3,000"); await type("What it was", "Sold bike"); await press("Add", ".mini-dialog .btn.primary");
    expect(document.querySelector("[role=dialog]")).toBeNull(); expect(summary()).toContain("₹3,000 came in, ₹2,880 more");
    await press(/came in/, ".side button"); expect(dialog()).toContain("Money in, December"); expect(dialog()).toContain("Sold bike");
    await press(/^Sold bike/, "[role=dialog] .mini-lr-main"); await type("Amount (₹)", "2500"); await press("Save", ".mini-dialog .btn.primary");
    expect(dialog()).toContain("₹2,500 came in, ₹2,380 more than was spent.");
    await press(/^Delete Sold bike/); expect(document.querySelector("[role=dialog]")).toBeNull(); expect(summary()).not.toContain("came in");
    await press("Undo"); expect(summary()).toContain("₹2,500 came in");
  });
  it("opens from Mini's bar, is found by a search, and a month with nothing else in it can be gone to", async () => {
    await run("spending.income.add.v1", { text: "700 gift 5 oct" });
    const { entries: [e] } = await run("spending.income.list.v1", { month: "2026-10" }) as { entries: { id: string }[] };
    await open({ month: "2026-10", moneyIn: e?.id });
    expect(dialog()).toContain("Edit money in"); await press("Cancel"); await press("Done");
    expect(page()).toContain("₹700 came in"); expect(page()).toContain("October");
    await press("Search all months"); await type("Search all months", "gift"); await settle(200);
    expect(document.querySelector(".found-in")?.textContent).toContain("gift"); expect(page()).not.toContain("Nothing found");
  });
  it("keeps a form that holds something when Mini's bar asks for another payment, and goes there when it holds nothing", async () => {
    const { entry } = await run("spending.income.add.v1", { text: "700 gift" }) as { entry: { id: string } }, go = async (): Promise<void> => { await act(async () => { shell.go({ month: "2026-12", moneyIn: entry.id }); }); await settle(); };
    await open(); await more("Money in"); await press("Add money in"); await type("What it was", "Sold the old bike");
    await go();
    expect((control("What it was") as HTMLInputElement).value).toBe("Sold the old bike"); expect(told()).toContain("Finish or close what is open in Spending first.");
    await type("What it was", ""); await go();
    expect(dialog()).toContain("Edit money in");
  });
  it("shows the rest of many payments that a search found", async () => {
    await run("spending.import.v1", { moneyIn: true, text: `Date,Description,Debit,Credit\n${Array.from({ length: 320 }, (_x, i) => `2026-12-0${1 + (i % 9)},Sale ${i},,${i + 1}`).join("\n")}\n` });
    await open(); await press("Search all months"); await type("Search all months", "sale"); await settle(250);
    expect(all(".found-in li")).toHaveLength(300);
    await press("Show 20 more"); await settle(250);
    expect(all(".found-in li")).toHaveLength(320); expect(all("button").map(nameOf)).not.toContain("Show 20 more");
  });
  it("keeps Undo when a delete is pressed twice", async () => {
    for (const text of ["100 pay", "200 gift"]) await run("spending.income.add.v1", { text });
    await open(); await more("Money in");
    const b = control(/^Delete gift/); await act(async () => { b.click(); b.click(); }); await settle();
    expect(told()).toContain("Deleted ₹200 that came in for gift."); await press("Undo"); expect(dialog()).toContain("gift");
  });
  it("comes with a bank's file only when the person turns it on", async () => {
    await open(); await add("5 tea"); await more("Import a file");
    const picker = document.querySelector<HTMLInputElement>("[role=dialog] input[type=file]") as HTMLInputElement;
    Object.defineProperty(picker, "files", { configurable: true, value: [new File(["Date,Description,Debit,Credit\n2026-12-01,PAY,,900\n2026-12-02,BUS,20,\n"], "bank.csv", { type: "text/csv" })] });
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(20);
    expect(dialog()).toContain("Add the payment that came in"); expect(dialog()).toContain("1 row is left out"); control("Add 1 entry");
    await act(async () => { control("Add the money that came in", "button,input,[role=switch]").click(); }); await settle(20);
    expect(dialog()).not.toContain("left out"); await press("Add 2 entries");
    expect(told()).toContain("Added 1 entry and 1 payment that came in from bank.csv."); expect(summary()).toContain("₹900 came in, ₹875 more");
    await press("Undo"); expect(summary()).not.toContain("came in");
  });
});
