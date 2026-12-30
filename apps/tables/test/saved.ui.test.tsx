// @vitest-environment happy-dom
// Saved views as a person meets them in the menu of the view button: save, change, update, rename, delete and Undo, by press and by key.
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
const PLAN = "Task,Status,Cost,Due\nDraft the contract,Open,10,2026-03-03\nBook the hall,Done,400,2026-03-03\nSend the invitations,Open,60,2026-03-17\nOrder the flowers,Late,90,2026-03-24\n";
let root: HTMLDivElement;
const wait = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = (sel: string) => document.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.click(); }); await wait(); };
const named = (name: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? words(b)) === name || words(b) === name);
const key = async (k: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await wait(); };
const type = async (text: string) => { const box = one(".mini-dialog input.inp") as HTMLInputElement; await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }); };
const desk = () => everyPlace()[0].desk;
const menu = () => press(one(".view-on"));
const rows = () => all(".sv-open").map((r) => words(r.querySelector(".sv-name")));
const focused = () => words(document.activeElement?.querySelector(".view-tile-name, .sv-name") ?? document.activeElement) || document.activeElement?.getAttribute("aria-label");

const open = async (csv = PLAN) => {
  host.put("plan.csv", csv);
  host.params = { path: "plan.csv" };
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await wait(60);
};
const onlyOpen = () => act(async () => { desk().setOnly([{ column: 1, is: "any", values: ["Open"] }]); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.reset(); });

describe("saved views in the menu", () => {
  it("saves, shows the name, updates after a change, renames, deletes and takes that back", async () => {
    await open();
    await onlyOpen();
    await menu();
    expect(words(one(".sv-none"))).toMatch(/^Save how you see this table/);
    await press(named("Save this view…"));
    expect([(one(".mini-dialog input.inp") as HTMLInputElement).value, words(one(".sv-keeps"))]).toEqual(["Open", "TableStatus is Open"]);
    await type("");
    await press(named("Save view"));
    expect(words(one(".mini-field-error"))).toBe("Give the view a name.");
    await type("Open tasks");
    await press(named("Save view"));
    expect([one(".mini-dialog"), one(".view-on")?.getAttribute("aria-label"), words(one(".view-on-name"))]).toEqual([null, "View: Open tasks", "Open tasks"]);

    await act(async () => { desk().setSort({ column: 2, down: true }); desk().setLook("calendar"); });
    expect(one(".view-on")?.getAttribute("aria-label")).toBe("View: Open tasks, changed since you saved it");
    await menu();
    expect([rows(), words(one(".sv-says"))]).toEqual([["Open tasks"], "Changed since you saved it"]);
    await press(named("Update “Open tasks”"));
    expect([one(".view-on")?.getAttribute("aria-label"), host.toasts.at(-1)?.text]).toEqual(["View: Open tasks", "Updated “Open tasks”"]);

    await menu();
    expect(words(one(".sv-says"))).toBe("Calendar, 1 condition, in order of Cost");
    await press(named("More for Open tasks"));
    expect([all(".view-tile").length, words(one(".sv-card-t"))]).toEqual([0, "Open tasksCalendarStatus is OpenIn order of Cost, highest first"]);
    await press(named("Rename…"));
    await type("To do");
    await key("Enter");
    if (one(".mini-dialog")) await press(named("Rename"));
    expect(words(one(".view-on-name"))).toBe("To do");

    await menu();
    await press(named("More for To do"));
    await press(named("Delete"));
    expect([words(one(".view-on-name")), host.toasts.at(-1)]).toEqual(["Calendar", { text: "Deleted the view “To do”", action: "Undo" }]);
    await act(async () => { host.press(); });
    await wait();
    expect(words(one(".view-on-name"))).toBe("To do");
    await menu();
    expect(rows()).toEqual(["To do"]);
    await press(all(".sv-do").find((b) => words(b).startsWith("Plain table")));
    expect([words(one(".view-on-name")), desk().view()?.rows.length]).toEqual(["Table", 4]);
    expect(host.text("plan.csv")).toBe(PLAN);
  });

  it("retires a naming draft when a different already-open file comes to the front, even before the old Save callback", async () => {
    await open();
    const d = desk(), first = d.front;
    if (!first) throw new Error("No first table");
    host.put("other.csv", PLAN);
    await act(async () => { await d.open("other.csv"); });
    const other = d.front;
    if (!other || other === first) throw new Error("No other table");
    await act(async () => { d.show(first); });
    await menu(); await press(named("Save this view…"));
    await type("First table's draft");
    const oldSave = named("Save view");
    if (!oldSave) throw new Error("No Save view");
    await act(async () => { d.show(other); oldSave.click(); });
    await wait();
    expect(one(".mini-dialog")).toBeNull();
    expect([d.saved.of(first).views, d.saved.of(other).views]).toEqual([[], []]);
    await menu(); await press(named("Save this view…"));
    await type("Other table's view"); await press(named("Save view"));
    expect(d.saved.of(other).views.map((v) => v.name)).toEqual(["Other table's view"]);
    expect(d.saved.of(first).views).toEqual([]);
  });

  it("retires the More page when another file comes to the front instead of reviving it on return", async () => {
    await open();
    const d = desk(), first = d.front;
    if (!first) throw new Error("No first table");
    host.put("other.csv", PLAN);
    await act(async () => { await d.open("other.csv"); });
    const other = d.front;
    if (!other || other === first) throw new Error("No other table");
    await act(async () => { d.show(first); d.saved.save("First"); });
    await menu(); await press(named("More for First"));
    expect(words(one(".sv-card-t"))).toContain("First");
    await act(async () => { d.show(other); }); await wait();
    expect(one(".view-menu")).toBeNull();
    await act(async () => { d.show(first); }); await wait();
    expect(one(".view-menu")).toBeNull();
    await menu();
    expect(rows()).toEqual(["First"]);
    expect(one(".sv-card-t")).toBeNull();
  });

  it("does not save a naming draft after its Cancel was pressed in the same turn", async () => {
    await open(); await menu(); await press(named("Save this view…"));
    await type("Cancelled draft");
    const cancel = named("Cancel"), save = named("Save view");
    if (!cancel || !save) throw new Error("No naming buttons");
    await act(async () => { cancel.click(); save.click(); }); await wait();
    const d = desk(), f = d.front;
    if (!f) throw new Error("No table");
    expect([one(".mini-dialog"), d.saved.of(f).views]).toEqual([null, []]);
  });

  it("is worked from the keyboard: tiles, the list, More beside a row, its page and back", async () => {
    await open();
    await act(async () => { desk().saved.save("First"); desk().saved.save("Second"); });
    await menu();
    expect(focused()).toBe("Table");
    await key("ArrowRight");
    expect(focused()).toBe("Board");
    // Down through the rows of tiles, however many views there are, and on into the list.
    const until = async (k: string, name: string) => { for (let i = 0; i < 6 && focused() !== name; i++) await key(k); expect(focused()).toBe(name); };
    await until("ArrowDown", "First"); await key("ArrowDown");
    expect(focused()).toBe("Second");
    await key("ArrowRight");
    expect(focused()).toBe("More for Second");
    await key("ArrowDown");
    expect(focused()).toMatch(/Save as a new view/);
    await key("ArrowUp"); await key("ArrowRight"); await key("ArrowRight");
    expect(focused()).toBe("Saved views");
    await key("ArrowDown");
    expect(focused()).toBe("Rename…");
    await key("ArrowLeft");
    expect(focused()).toBe("Second");
    await until("ArrowUp", "Table");
    await key("ArrowUp");
    expect(focused()).toMatch(/^Plain table/);
  });

  it("keeps eight rows in sight of many and has the one that opens the file marked", async () => {
    await open();
    await act(async () => {
      for (const n of ["Late and dear", "Without a date", "Everything Lin has to look at before the end of the month", "By cost"]) desk().saved.save(n);
      desk().setLook("calendar"); desk().setOnly([{ column: 1, is: "any", values: ["Open", "Late"] }, { column: 2, is: "between", from: 50 }]); desk().saved.save("Open orders", true);
      for (let n = 1; n < 8; n++) desk().saved.save(`Week ${n}`);
      await desk().saved.open(desk().saved.of(desk().files[0]).views[4].id);
      desk().setSort({ column: 2, down: true });
    });
    await menu();
    expect([rows().length, words(one(".sv-n")), all(".sv-first").length, all('.sv-open[aria-checked="true"]').length]).toEqual([12, "12", 1, 1]);
  });
});
