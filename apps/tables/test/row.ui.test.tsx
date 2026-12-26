// @vitest-environment happy-dom
// One row by itself, as a person meets it: opened from the table with the keys and from its menu, changed field by field, gone through
// in the order on screen, copied, removed and brought back, and opened from the calendar.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const PLAN = `Task,Status,Owner,Due,Paid,Cost
Draft the contract,Open,Lin,03/03/2026,Yes,120
Book the hall,Done,Sam,17/03/2026,No,80
Send the invitations,Open,Lin,24/03/2026,,45
Order the flowers,Late,Ann,02/04/2026,No,60
`;
let root: HTMLDivElement;
const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await wait(); };
const named = (name: string) => all("button, [role=menuitem]").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b).startsWith(name));
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const cell = (row: number, col: number) => desk().view()?.shown.text(row, col);
const field = (col: number) => one<HTMLTextAreaElement>(`.rowp [data-field="${col}"]`);
const type = (el: HTMLTextAreaElement | null, text: string) => act(async () => { if (!el) throw new Error("no field"); el.focus(); el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); });
const title = () => words(one(".rowp-title")), spot = () => words(one(".rowp-at"));

beforeEach(async () => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1100 });
  host.put("plan.csv", PLAN);
  host.params = { path: "plan.csv" };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(80);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });

describe("a row by itself", () => {
  it("opens at the cell with Shift+Enter, keeps a field as one step when it is left, and goes back to the table", async () => {
    await act(async () => { one('[role="grid"]')?.focus(); });
    await key("ArrowDown"); await key("ArrowRight"); await key("ArrowRight");
    await key("Enter", { shiftKey: true });
    expect([title(), spot(), document.activeElement === field(2)]).toEqual(["Book the hall", "2 of 4", true]);
    await type(field(2), "Ann");
    expect(cell(1, 2)).toBe("Sam");
    await key("Enter");
    expect([cell(1, 2), document.activeElement === field(3)]).toEqual(["Ann", true]);
    // Escape puts a field back, and only then closes the row.
    await type(field(5), "999");
    await key("Escape");
    expect([field(5)?.value, cell(1, 5)]).toEqual(["80", "80"]);
    await type(field(5), "95");
    await key("Enter", { metaKey: true });
    expect([cell(1, 5), one(".rowp"), document.activeElement?.getAttribute("role")]).toEqual(["95", null, "grid"]);
    await act(async () => { await desk().undo(); });
    expect([cell(1, 5), cell(1, 2)]).toEqual(["80", "Ann"]);
  });

  it("goes through the rows as they stand on screen, ticks and dates written as the column does", async () => {
    await act(async () => { desk().setSort({ column: 0, down: false }); one('[role="grid"]')?.focus(); });
    await key("Enter", { shiftKey: true });
    expect([title(), spot()]).toEqual(["Book the hall", "1 of 4"]);
    expect((named("Previous row") as HTMLButtonElement).disabled).toBe(true);
    await type(field(2), "Lin");
    await key("ArrowDown", { altKey: true });
    expect([cell(1, 2), title(), spot()]).toEqual(["Lin", "Draft the contract", "2 of 4"]);
    await press(field(4));
    expect([cell(0, 4), field(4)?.getAttribute("aria-checked")]).toEqual(["No", "false"]);
    await press(named("Pick a day for Due"));
    await press(all(".daypick-d:not([data-out])").find((d) => words(d) === "9"));
    expect(cell(0, 3)).toBe("09/03/2026");
    // Find leaves the row out, and it stays open to be finished. Next is then the first that is there.
    await act(async () => { desk().setWords("late"); });
    expect([title(), spot()]).toEqual(["Draft the contract", "Not among the rows shown"]);
    await act(async () => { desk().setWords(""); });
    // Rows above it go: it is still the same row.
    await act(async () => { await desk().removeRows([1]); });
    expect([title(), spot()]).toEqual(["Draft the contract", "1 of 3"]);
  });

  it("is opened from the row's menu, duplicated, and removed with a way back", async () => {
    await act(async () => { one('[role="grid"]')?.focus(); });
    await key("F10", { shiftKey: true });
    await press(named("Open row"));
    expect(title()).toBe("Draft the contract");
    await press(named("More for this row"));
    await press(named("Duplicate row"));
    expect([spot(), words(one(".rowp-note")), desk().view()?.shown.rows]).toEqual(["2 of 5", "This is the copy. The first one is just above it.", 5]);
    await press(named("More for this row"));
    await press(named("Remove row"));
    expect([one(".rowp"), desk().view()?.shown.rows, host.toasts.at(-1)?.text]).toEqual([null, 4, "Removed 1 row"]);
  });

  it("stands beside the calendar too, and gives way to a question", async () => {
    await act(async () => { desk().setLook("calendar"); });
    await wait();
    await press(one('.cal [data-row="1"]') ?? named("Previous month"));
    if (!one(".rowp")) await act(async () => { one('.cal [data-row]')?.click(); });
    await wait();
    expect(one(".rowp")).not.toBeNull();
    expect(one(".cal")).not.toBeNull();
    await act(async () => { desk().ask({ measure: { of: "rows" }, only: [] }); });
    await wait();
    expect([one(".rowp"), !!one(".answer")]).toEqual([null, true]);
  });
});
