// @vitest-environment happy-dom
// The board as a person meets it in the app: cards under their values, one carried to another value and taken back, the keyboard, the
// menus, new columns and cards, sums, a long column, and a table that nothing sorts.
import { writeFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const PLAN = `Task,Status,Owner,Cost
Draft the contract,Open,Lin,$100.10
Book the hall,Done,Sam,$40.00
Send the invitations,Open,Lin,$0.20
Order the flowers,Late,Ann,$75.50
Print the menus,,Sam,$12.00
Pay the deposit,Late,Ann,$300.00
`;
let root: HTMLDivElement, files = 0;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await wait(); };
const named = (name: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b) === name);
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const cell = (row: number, col = 1) => desk().view()?.shown.text(row, col);
const lane = (name: string) => all("[data-lane]").find((l) => l.dataset.lane === name.toLowerCase()) ?? null;
const cards = (name: string) => [...(lane(name)?.querySelectorAll(".rc-t") ?? [])].map(words);
const board = () => all(".bd-lane").map((l) => [l.dataset.lane, l.querySelectorAll(".rc").length]);
const card = (row: number) => one(`[data-row="${row}"]`);

const open = async (csv: string, choices?: Record<string, unknown>) => {
  // A name of its own each time: where the last test was in its file is written a moment later.
  const name = `plan${++files}.csv`;
  host.put(name, csv);
  host.params = { path: name };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
  for (let i = 0; i < 200 && desk().front?.status !== "ready"; i++) await wait(50);
  await act(async () => { if (choices) desk().setChoices("board", choices); desk().setLook("board"); });
  await wait();
};
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });
/** Writes what is on screen for looking at it (LOOK_AT=folder). */
const look = (name: string) => { if (process.env.LOOK_AT) writeFileSync(`${process.env.LOOK_AT}/${name}.body.html`, root.innerHTML + (document.getElementById("mini-overlay-root")?.innerHTML ?? "")); };

const carry = async (row: number, to: HTMLElement | null) => {
  const from = card(row), send = (el: EventTarget, type: string, x: number) => act(async () => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: x, clientY: 0 })); });
  document.elementFromPoint = () => to;
  await send(from as HTMLElement, "pointerdown", 0);
  await send(window, "pointermove", 40);
  expect(one(".cal-ghost")).not.toBeNull();
  await send(window, "pointerup", 40);
  await wait();
};

describe("a table as a board", () => {
  it("puts each row under its value, in the order it is gone through, and says what a card is", async () => {
    await open(PLAN);
    expect(board()).toEqual([["open", 2], ["late", 2], ["done", 1], ["", 1]]);
    expect(lane("")?.getAttribute("aria-label")).toBe("No Status, 1 row");
    expect(card(0)?.getAttribute("aria-label")).toBe("Draft the contract, Owner Lin, Cost $100.10");
    expect(all('.bd [data-stop][tabindex="0"]')).toHaveLength(1);
    look("board");
  });

  it("changes the cell when a card is carried, and Undo takes it back while the emptied column stays", async () => {
    await open(PLAN);
    await carry(1, lane("Late"));
    expect([cell(1), board(), desk().unsaved(desk().files[0])]).toEqual(["Late", [["open", 2], ["late", 3], ["done", 0], ["", 1]], 1]);
    await act(async () => { await desk().undo(); });
    await wait();
    expect([cell(1), cards("Done")]).toEqual(["Done", ["Book the hall"]]);
    await carry(0, lane(""));
    expect([cell(0), host.toasts.at(-1)]).toMatchObject(["", { text: "Took Status off Draft the contract", action: "Undo" }]);
    // A heading that is carried puts its column in another place, and the cells stay as they are.
    await carry(-1, lane("Done"));
    expect([board().map(([k]) => k), desk().unsaved(desk().files[0])]).toEqual([["late", "done", "open", ""], 1]);
  });

  it("does it all from the keyboard", async () => {
    await open(PLAN);
    await act(async () => { card(0)?.focus(); });
    await key("ArrowDown");
    expect(document.activeElement).toBe(card(2));
    await key("ArrowRight");
    expect(document.activeElement).toBe(card(5));
    await key("ArrowRight", { altKey: true });
    expect([cell(5), document.activeElement]).toEqual(["Done", card(5)]);
    expect(words(all('.bd [role="status"]').at(-1))).toBe("Pay the deposit is in Done now.");
    await key("ArrowLeft", { altKey: true });
    expect(cell(5)).toBe("Late");
    await key("F10", { shiftKey: true });
    await press(named("Move to…"));
    await press(all('[role="menuitem"]').find((x) => words(x) === "Open"));
    expect([cell(5), document.activeElement]).toEqual(["Open", card(5)]);
  });

  it("starts a column, adds a card there as one step, folds one, and adds up exactly", async () => {
    await open(PLAN, { sum: { col: "Cost" } });
    expect(words(lane("Open")?.querySelector(".bd-sum"))).toBe("$100.30Cost");
    await press(named("New column"));
    const box = one('.bd-make input') as HTMLInputElement;
    await act(async () => { box.value = "Waiting for Sam"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(named("Add column"));
    expect(board()).toEqual([["open", 2], ["late", 2], ["done", 1], ["waiting for sam", 0], ["", 1]]);
    expect(desk().unsaved(desk().files[0])).toBe(0);
    await press(lane("Waiting for Sam")?.querySelector<HTMLElement>(".bd-add"));
    expect([cell(6), desk().view()?.shown.rows]).toEqual(["Waiting for Sam", 7]);
    await act(async () => { await desk().undo(); desk().setLook("board"); });
    await wait();
    expect([desk().view()?.shown.rows, board().length]).toEqual([6, 5]);
    await press(named("More for the column Late"));
    look("menu");
    await press(named("Collapse"));
    expect([lane("Late")?.hasAttribute("data-shut"), document.activeElement === lane("Late")?.querySelector("button")]).toEqual([true, true]);
    look("shut");
  });

  it("removes and duplicates from the menu, with a way back", async () => {
    await open(PLAN);
    const menu = async (row: number, name: string) => { await act(async () => { card(row)?.focus(); }); await key("F10", { shiftKey: true }); await press(named(name)); };
    await menu(0, "Remove");
    expect([cards("Open"), host.toasts.at(-1)]).toMatchObject([["Send the invitations"], { text: "Removed 1 row", action: "Undo" }]);
    expect(document.activeElement).toBe(card(1));
    await menu(1, "Duplicate");
    expect(cards("Open")).toEqual(["Send the invitations", "Send the invitations"]);
  });

  it("follows Find, draws a part of a long column, and puts rare values together", async () => {
    await open(`Task,Owner,Status\n${Array.from({ length: 400 }, (_, i) => `Task ${i},P${i % 60},Open`).join("\n")}\n`);
    expect(all(".rc")).toHaveLength(20);
    await press(lane("Open")?.querySelector<HTMLElement>(".bd-more"));
    expect(all(".rc")).toHaveLength(40);
    await act(async () => { desk().setChoices("board", { by: { col: "Owner" } }); });
    await wait();
    expect([all(".bd-lane").length, words(one(".vb-say span"))]).toEqual([31, "Owner has many different values. The most common ones have a column, and 30 others are under Everything else."]);
    look("many");
    await act(async () => { desk().setWords("P7"); });
    await wait();
    expect(words(one(".vb-n"))).toBe("7 rows");
  });

  it("moves a card in a table of 200,000 rows without a wait", async () => {
    await open(`Task,Owner,Status,Cost\n${Array.from({ length: 200_000 }, (_, i) => `Task ${i},P${i % 9},${["Open", "Late", "Done"][i % 3]},${i % 50}`).join("\n")}\n`, { sum: { col: "Cost" } });
    expect([all(".rc").length, lane("Open")?.getAttribute("aria-label")]).toEqual([60, "Open, 66,667 rows"]);
    await act(async () => { card(0)?.focus(); });
    const from = performance.now();
    await key("ArrowRight", { altKey: true });
    if (process.env.LOOK_AT) console.log("a move takes", Math.round(performance.now() - from), "ms");
    expect(performance.now() - from).toBeLessThan(2000);
    // It is far down in its column, and drawn all the same.
    expect([cell(0, 2), lane("Late")?.contains(document.activeElement)]).toEqual(["Late", true]);
  }, 60_000);

  it("offers a column to a table that nothing sorts", async () => {
    await open("Task,Note\nDraft the contract,Ask Lin first\nBook the hall,Before noon\n");
    await press(named("Add a Status column"));
    await wait(40);
    expect(board()).toEqual([["to do", 0], ["doing", 0], ["done", 0], ["", 2]]);
    look("new");
  });

  it("only shows where a value is worked out, and says so once", async () => {
    await open(PLAN);
    await act(async () => { await desk().workOut("Who", { do: "word", which: "first", col: 2 }); desk().setChoices("board", { by: { col: "Who" } }); });
    await wait();
    expect([cards("Lin").length, named("New column"), all(".bd-add").length]).toEqual([2, undefined, 0]);
    await act(async () => { card(0)?.focus(); });
    await key("ArrowRight", { altKey: true });
    expect([cell(0, 4), words(one(".vb-say span"))]).toEqual(["Lin", "Who is worked out from other columns, so cards can't be moved here."]);
  });
});
