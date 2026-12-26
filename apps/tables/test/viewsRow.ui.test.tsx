// @vitest-environment happy-dom
// The board, the calendar and the cards with the row panel beside them, with nothing stood in for: adding, closing, Undo, a file that
// changes on disk, an empty table.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { book } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => { const real = await load<typeof import("../src/parts")>(), { openBook } = await import("./book"); return { ...real, openTable: (b: Uint8Array, n: string, o?: object) => (n.endsWith(".xlsx") ? openBook(b) : real.openTable(b, n, o)) }; });
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const PLAN = "Task,Status,Due,Cost\nDraft the contract,Open,03/03/2026,120\nBook the hall,Done,17/03/2026,80\nSend the invitations,Open,24/03/2026,45\n";
let root: HTMLDivElement, seen: Element[] = [];
const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await wait(); };
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const desk = () => everyPlace()[0].desk;
const rows = () => desk().view()?.shown.rows;
const field = (col: number) => one<HTMLTextAreaElement>(`.rowp [data-field="${col}"]`);
const type = (el: HTMLTextAreaElement | null, text: string) => act(async () => { if (!el) throw new Error("no field"); el.focus(); el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); });
const see = async (kind: string) => { await act(async () => { desk().setLook(kind); }); await wait(); };
const start = async (csv: string) => {
  host.put("plan.csv", csv); host.params = { path: "plan.csv" };
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(80);
};
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1100 });
  seen = [];
  vi.stubGlobal("ResizeObserver", class { observe(el: Element) { seen.push(el); } unobserve() {} disconnect() {} });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; vi.unstubAllGlobals(); });

describe("a view with a row beside it", () => {
  it.each([["board", ".bd", '.bd-lane[data-lane="open"] .bd-add'], ["cards", ".cg", ".cg-end button"], ["calendar", ".cal", '.cal-day[data-day] .cal-add']])("adds on the %s as one step, and the keyboard comes back to the card", async (kind, box, plus) => {
    await start(PLAN); await see(kind);
    await press(one(plus));
    expect([rows(), !!one(box), !!one(".rowp"), !!document.activeElement?.closest(".rowp")]).toEqual([4, true, true, true]);
    await key("Escape");
    expect([one(".rowp"), document.activeElement?.getAttribute("data-row"), desk().view()?.look.kind]).toEqual([null, "3", kind]);
    // Taken back with the row open: the panel goes with it, and the view stays.
    await press(one('.table-area [data-row="3"]'));
    await act(async () => { await desk().undo(); }); await wait();
    expect([rows(), one(".rowp"), !!one(box)]).toEqual([3, null, true]);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("follows a card that is moved, and goes from row to row", async () => {
    await start(PLAN); await see("board");
    await press(one('.bd [data-row="0"].rc-card'));
    await act(async () => { desk().type(0, 1, "Done"); }); await wait();
    expect([field(1)?.value ?? words(field(1)), one('.bd-lane[data-lane="done"] [data-row="0"].rc-card') !== null]).toEqual(["Done", true]);
    await key("ArrowDown", { altKey: true });
    expect(words(one(".rowp-title"))).toBe("Book the hall");
    await key("Escape");
    expect(document.activeElement?.getAttribute("data-row")).toBe("1");
  });

  it("keeps what is being typed when the file changes on disk, or another one is opened", async () => {
    await start(PLAN); await see("board");
    await press(one('.bd [data-row="0"].rc-card'));
    await type(field(0), "Draft it again");
    host.put("plan.csv", PLAN.replace("Book the hall", "Book a hall"));
    await act(async () => { await desk().look(); }); await wait(80);
    expect([desk().view()?.shown.text(0, 0), desk().front?.notice?.kind]).toEqual(["Draft it again", "changed"]);
    await type(field(3), "125");
    host.put("other.csv", "A,B\n1,2\n");
    await act(async () => { await host.hand({ path: "other.csv" }); }); await wait(80);
    expect(desk().front?.name).toBe("other.csv");
    expect(desk().find("plan.csv")?.sheets.get(0)?.shown.text(0, 3)).toBe("125");
  });

  it("gives an empty table a way on, and the cards a box that is measured from the first one", async () => {
    await start("Task,Status\n"); await see("board");
    expect(words(one(".vb-say"))).toContain("There are no rows yet.");
    await see("cards");
    await press(all(".table-area button").find((b) => words(b) === "Add a card"));
    expect([rows(), !!one(".rowp"), seen.some((el) => el.matches(".cg-scroll"))]).toEqual([1, true, true]);
  });

  it("only shows a file that is read only, and opens its rows to read", async () => {
    await start(PLAN);
    await act(async () => { desk().close(); }); await wait();
    const node = host.files.get("plan.csv");
    if (node) node.readonly = true;
    await act(async () => { await host.hand({ path: "plan.csv" }); }); await wait(80);
    for (const kind of ["board", "cards", "calendar"]) {
      await see(kind);
      expect([kind, all(".bd-add, .cg-end button, .cal-add").length, all(".table-area [data-movable]").length]).toEqual([kind, 0, 0]);
    }
    await press(one('.table-area [data-row="0"]'));
    expect([!!one(".rowp"), all(".rowp textarea").length]).toEqual([true, 0]);
  });

  it("keeps each sheet of a workbook in its own view, and Undo goes to the sheet it is of", async () => {
    await start(PLAN);
    host.put("two.xlsx", book({ One: [["Task", "Status"], ["a", "Open"], ["b", "Open"], ["c", "Done"]], Two: [["Item", "Stage"], ["x", "New"], ["y", "New"]] }));
    await act(async () => { await host.hand({ path: "two.xlsx" }); }); await wait(80);
    await see("board");
    await press(one('.bd [data-row="0"].rc-card'));
    await type(field(0), "again");
    await act(async () => { await desk().setSheet(1); }); await wait();
    expect([one(".rowp"), !!one(".tb-grid"), desk().front?.sheets.get(0)?.shown.text(0, 0)]).toEqual([null, true, "again"]);
    await see("cards");
    await act(async () => { await desk().undo(); }); await wait();
    expect([desk().front?.sheet, !!one(".bd"), desk().view()?.shown.text(0, 0)]).toEqual([0, true, "a"]);
  });

  it("stands beside an answer, which steps aside for the row and is there after it", async () => {
    await start(PLAN); await see("board");
    await act(async () => { desk().ask({ measure: { of: "rows" }, by: { column: 1 }, only: [] } as never); }); await wait();
    expect([one(".work")?.hasAttribute("data-answer"), !!one(".bd")]).toEqual([true, true]);
    await press(one('.bd-lane[data-lane="open"] .bd-add'));
    expect([!!one(".rowp"), one(".work")?.hasAttribute("data-answer"), desk().view()?.rows.length]).toEqual([true, false, 4]);
    await key("Escape");
    expect([one(".work")?.hasAttribute("data-answer"), document.activeElement?.getAttribute("data-row")]).toEqual([true, "3"]);
  });

  it("keeps the day and the card when the panel makes the calendar small, and when it is wide again", async () => {
    let wide = 1100;
    const looks = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly look: () => void) {} observe() { looks.add(this.look); } unobserve() {} disconnect() { looks.delete(this.look); } });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => wide });
    const room = async (w: number) => { wide = w; await act(async () => { for (const look of [...looks]) look(); }); await wait(); };
    await start(PLAN); await see("calendar");
    // The month the rows are in, whatever day it is today.
    await act(async () => { all(".cal-near button").at(0)?.click(); }); await wait();
    const card = () => one('.cal [data-row="1"]');
    await press(card());
    await room(540);
    expect([!!one(".cal-small"), !!card()]).toEqual([true, true]);
    await key("Escape");
    expect(document.activeElement).toBe(card());
    await room(1100);
    expect([!!one(".cal-small"), document.activeElement === card()]).toEqual([false, true]);
  });

  it.each(["board", "calendar"])("moves a card on a saved %s, which is no change of the view", async (kind) => {
    await start(PLAN); await see(kind);
    await act(async () => { desk().saved.save("Mine"); }); await wait();
    await act(async () => { all(".cal-near button").at(0)?.click(); }); await wait();
    await act(async () => { one('.table-area [data-row="0"].rc-card, .cal [data-row="0"]')?.focus(); });
    await key("ArrowRight", { altKey: true });
    expect([desk().view()?.shown.text(0, 1), desk().view()?.shown.text(0, 2)]).not.toEqual(["Open", "03/03/2026"]);
    expect(one(".view-on")?.getAttribute("aria-label")).toBe("View: Mine");
    // Another column to stand under is one.
    await act(async () => { desk().setChoices(kind, { by: { col: "Task" }, date: { col: "Cost" } }); }); await wait();
    expect(one(".view-on")?.getAttribute("aria-label")).toBe("View: Mine, changed since you saved it");
  });

  it("leaves Find for the view that is on", async () => {
    await start(PLAN); await see("board");
    const find = one<HTMLInputElement>(".find input");
    await act(async () => { find?.focus(); });
    await key("Enter");
    expect(document.activeElement?.closest(".bd")).not.toBeNull();
  });
});
