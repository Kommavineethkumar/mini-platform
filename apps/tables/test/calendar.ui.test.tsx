// @vitest-environment happy-dom
// The calendar as a person meets it in the app: rows on their days, one carried to another day and taken back, the keyboard, rows
// without a date, a new row on a day, a narrow view, and a table that has no dates.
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
const PLAN = `Task,Status,Owner,Due
Draft the contract,Open,Lin,03/03/2026
Book the hall,Done,Sam,03/03/2026
Send the invitations,Open,Lin,17/03/2026
Order the flowers,Late,Ann,24/03/2026
Print the menus,Open,Sam,
Pay the deposit,Late,Ann,02/04/2026
`;
let root: HTMLDivElement, width = 0;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await wait(); };
const named = (name: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b) === name);
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const day = (iso: string) => one(`[data-day="${at(iso)}"]`);
const cards = (iso: string) => all(`[data-of="${at(iso)}"] .cal-t`).map((t) => words(t));
const desk = () => everyPlace()[0].desk;
const due = (row: number) => desk().view()?.shown.text(row, 3);

const open = async (csv: string, wide = 1100) => {
  width = wide;
  host.put("plan.csv", csv);
  host.params = { path: "plan.csv" };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
  await act(async () => { desk().setLook("calendar"); });
  await wait();
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 10, 9) });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; vi.useRealTimers(); });

/** Presses a card, goes to a place with it and lets go. */
const carry = async (row: number, to: HTMLElement | null) => {
  const card = one(`[data-row="${row}"]`), send = (el: EventTarget, type: string, x: number) => act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: 0 })); });
  document.elementFromPoint = () => to;
  await send(card as HTMLElement, "pointerdown", 0);
  await send(window, "pointermove", 40);
  expect(one(".cal-ghost")).not.toBeNull();
  expect(to?.hasAttribute("data-over")).toBe(true);
  await send(window, "pointerup", 40);
  await wait();
  expect(one(".cal-ghost")).toBeNull();
};

describe("a table on its days", () => {
  it("opens on the month of today, with a card for each row and the rows without a date beside it", async () => {
    await open(PLAN);
    expect(words(one(".cal-title"))).toBe("March 2026");
    expect(cards("2026-03-03")).toEqual(["Draft the contract", "Book the hall"]);
    expect(day("2026-03-03")?.getAttribute("aria-label")).toMatch(/2 rows$/);
    expect(day("2026-03-10")?.getAttribute("aria-current")).toBe("date");
    expect([day("2026-04-02")?.hasAttribute("data-out"), day("2026-03-07")?.hasAttribute("data-off"), day("2026-03-06")?.hasAttribute("data-off")]).toEqual([true, true, false]);
    expect(one('[data-row="0"]')?.getAttribute("aria-label")).toBe("Draft the contract, Open, Owner Lin");
    expect(all(".cal-tray .cal-t").map(words)).toEqual(["Print the menus"]);
  });

  it("writes the new day as the column does when a card is carried there, and Undo takes it back", async () => {
    await open(PLAN);
    await carry(0, day("2026-03-05"));
    expect([due(0), cards("2026-03-05"), cards("2026-03-03")]).toEqual(["05/03/2026", ["Draft the contract"], ["Book the hall"]]);
    await act(async () => { await desk().undo(); });
    expect([due(0), cards("2026-03-03")]).toEqual(["03/03/2026", ["Draft the contract", "Book the hall"]]);
    // From the tray to a day, and back: back empties the cell and says so.
    await carry(4, day("2026-03-12"));
    expect([due(4), one(".cal-tray")]).toEqual(["12/03/2026", null]);
    await carry(4, day("2026-03-12"));
    await act(async () => { await desk().undo(); });
    await wait();
    await carry(2, one(".cal-tray"));
    expect(due(2)).toBe("");
    expect(host.toasts.at(-1)).toMatchObject({ text: "Took the date off Send the invitations", action: "Undo" });
  });

  it("does it all from the keyboard", async () => {
    await open(PLAN);
    await act(async () => { day("2026-03-10")?.focus(); });
    for (const k of ["ArrowUp", "ArrowRight", "ArrowLeft"]) await key(k);
    expect(document.activeElement).toBe(day("2026-03-03"));
    await key("Enter");
    expect(document.activeElement?.getAttribute("data-row")).toBe("0");
    await key("ArrowDown", { altKey: true });
    expect([due(0), document.activeElement?.getAttribute("data-row")]).toEqual(["10/03/2026", "0"]);
    await key("ArrowRight", { altKey: true });
    expect(due(0)).toBe("11/03/2026");
    await key("Escape");
    expect(document.activeElement).toBe(day("2026-03-11"));
    await key("PageDown");
    expect([words(one(".cal-title")), document.activeElement === day("2026-04-11")]).toEqual(["April 2026", true]);
    // Over the edge of a month the calendar goes along.
    for (let i = 0; i < 2; i++) await key("ArrowUp");
    expect(words(one(".cal-title"))).toBe("March 2026");
  });

  it("moves a card to a day months away from its menu", async () => {
    await open(PLAN);
    await act(async () => { one('[data-row="3"]')?.focus(); });
    await key("F10", { shiftKey: true });
    await press(all('[role="menuitem"]').find((m) => words(m).startsWith("Move to another day")));
    const field = one('input[type="date"]') as HTMLInputElement;
    expect(field.value).toBe("2026-03-24");
    await act(async () => { field.value = "2026-07-01"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(words(one('[role="dialog"]'))).toContain("The cell will say “01/07/2026”.");
    await press(named("Move"));
    expect([due(3), words(one(".cal-title"))]).toEqual(["01/07/2026", "July 2026"]);
  });

  it("goes to any day, and says where the nearest rows are when there are none", async () => {
    await open(PLAN);
    await press(one(".cal-title button"));
    const field = one('input[type="date"]') as HTMLInputElement;
    await act(async () => { field.value = "2027-01-15"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(named("Go"));
    expect([words(one(".cal-title")), document.activeElement === day("2027-01-15")]).toEqual(["January 2027", true]);
    expect(words(one(".cal-near"))).toMatch(/^No rows in this month\. The nearest is on .*Apr.* 2026\./);
    await press(named("Go there"));
    expect(words(one(".cal-title"))).toBe("April 2026");
  });

  it("leaves words that are no date alone when a card goes back to where it came from", async () => {
    await open(PLAN.replace("Print the menus,Open,Sam,", "Print the menus,Open,Sam,TBC").concat("One more,Open,Lin,05/03/2026\n", ...Array.from({ length: 9 }, (_, i) => `Row ${i},Open,Lin,06/03/2026\n`)));
    expect(words(one(".cal-tray"))).toContain("Says “TBC”");
    await carry(4, one(".cal-tray"));
    expect(due(4)).toBe("TBC");
  });

  it("adds a row on a day in one step", async () => {
    await open(PLAN);
    await press(day("2026-03-20")?.querySelector<HTMLElement>(".cal-add"));
    expect([desk().view()?.shown.rows, due(6)]).toEqual([7, "20/03/2026"]);
    await act(async () => { await desk().undo(); });
    expect(desk().view()?.shown.rows).toBe(6);
  });

  it("shows all of a full day, and a week, and keeps what was chosen", async () => {
    await open(`Task,Due\n${Array.from({ length: 30 }, (_, i) => `Job ${i + 1},2026-03-10`).join("\n")}\n`);
    const more = all(".cal-more")[0];
    expect(words(more)).toMatch(/^\+\d+ more$/);
    await press(more);
    expect(all(".cal-pop .cal-t").length).toBe(30);
    await key("Escape");
    await press(named("Week"));
    expect(words(one(".cal-title"))).toMatch(/9.*to.*15.*2026/);
    expect(cards("2026-03-10").length).toBe(30);
    expect(desk().view()?.look.sets.calendar).toEqual({ mode: "week" });
  });

  it("says once that dates worked out from others can't be moved", async () => {
    await open(`Task,Due\nOne,2026-03-03\nTwo,2026-03-04\n`);
    await act(async () => { const v = desk().view(); if (v) v.shown = Object.assign(Object.create(v.shown), { formula: () => "A1" }); });
    await act(async () => { desk().setChoices("calendar", { mode: undefined }); });
    await act(async () => { one('[data-row="0"]')?.focus(); });
    await key("ArrowRight", { altKey: true });
    expect(words(one(".cal-say"))).toContain("A formula works this date out, so it can't be moved here.");
    await press(named("OK"));
    await key("ArrowRight", { altKey: true });
    expect(one(".cal-say")).toBeNull();
  });
});

it("a narrow view has a small month over the rows of the chosen day", async () => {
  await open(PLAN, 390);
  expect(one(".cal")?.hasAttribute("data-small")).toBe(true);
  expect(words(one(".cal-list"))).toContain("Nothing on this day.");
  expect(day("2026-03-03")?.querySelectorAll("i").length).toBe(2);
  await press(day("2026-03-03"));
  expect(cards("2026-03-03")).toEqual(["Draft the contract", "Book the hall"]);
});

it("a table without dates says so and has ways on", async () => {
  await open("Name,Town\nLin,Oslo\nSam,Bergen\n");
  expect(words(root)).toContain("This table has no dates yet");
  await press(named("Add a date column"));
  expect(desk().view()?.shown.columns.at(-1)?.name).toBe("Date");
  expect(all(".cal-tray .cal-t").map(words)).toEqual(["Lin", "Sam"]);
  await carry(1, day("2026-03-12"));
  expect(desk().view()?.shown.text(1, 2)).toBe("2026-03-12");
  // Nothing is left in the column, and it still is the one.
  await carry(1, one(".cal-tray"));
  expect(all(".cal-tray .cal-t").length).toBe(2);
});
