// @vitest-environment happy-dom
// A second table as a person meets it: choose it, read how the rows were matched, press a word to change that, and take the columns
// or look at what is different. Files are read for real; only the grid is a small stand-in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newTable, xlsxBytes } from "@mini/tables/file";
import { TestGrid } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => ({ ...(await load<typeof import("../src/parts")>()), Grid: TestGrid }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const ORDERS = "Order,Customer no,Amount\n1,1002,40\n2,1001,12\n3,1009,90\n4,1002,31\n5,1003,8\n6,1001,9\n7,1003,10\n8,1002,3\n";
let root: HTMLDivElement;
const wait = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const button = (words: string) => all("button").filter((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words || [".t", ".files-name", ".tb-tile-l"].some((s) => b.querySelector(s)?.textContent?.trim() === words)).at(-1);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no button "${words}" among: ${all("button").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); await wait(); };
const until = async (sel: string) => { for (let i = 0; i < 80 && !document.querySelector(sel); i++) await wait(); if (!document.querySelector(sel)) throw new Error(`${sel} did not come: ${dialog()}`); };
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const say = () => document.querySelector(".mini-dialog .tb-say")?.textContent?.replace(/\s+/g, " ").trim();
const cells = (sel: string) => all(`${sel} tr`).map((r) => [...r.children].map((c) => c.textContent));
const open = async (path: string) => { await act(async () => { await host.hand({ path }); }); await until("tbody"); };
const start = async (path: string, entry: string, other: string) => { await open(path); await press("More"); await press(entry); await until(".bring .files-open"); await press(other); await until(".mini-dialog .tb-say"); };

beforeEach(async () => {
  host.reset(); forgetPlaces();
  host.put("Orders.csv", ORDERS);
  host.put("lists/June.csv", "Code,Name,Price\na,Tea,$3.00\nb,Bun,$2.00\nc,Jam,$4.00\nd,Pie,$5.00\n"); host.put("lists/July.csv", "Code,Price,Name\na,$3.50,Tea\nb,$2.00,BUN\nd,$5.00,Pie\ne,$6.00,Fig\n");
  const people = await (await newTable({ columns: ["Number", "Name", "City"], rows: [["1001", "Lin", "Oslo"], ["1002", "Omar", "Lyon"], ["1003", "Ana", "Vigo"], ["1003", "Ana again", "Vigo"]] })).sheet(0);
  host.files.set("Customers.xlsx", { bytes: await xlsxBytes(people, "Customers"), mtime: 3 });
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(<App />, root); });
});
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); await wait(1); });

describe("adding columns from another table", () => {
  it("finds the other table with the keyboard: Escape empties the box and keeps the dialog, Enter takes the first one found", async () => {
    for (let i = 0; i < 9; i++) host.put(`more/list-${i}.csv`, ORDERS);
    await open("Orders.csv"); await press("More"); await press("Add columns from another table…"); await until(".bring .start-find input");
    const box = () => document.querySelector<HTMLInputElement>(".bring .start-find input") as HTMLInputElement;
    const type = async (text: string) => { await act(async () => { box().focus(); box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
    const key = async (k: string) => { await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await wait(); };
    await type("custom");
    expect(all(".bring .files-open")).toHaveLength(1);
    await key("Escape");
    expect([box().value, all(".bring .files-open").length > 1]).toEqual(["", true]);
    await type("custom"); await key("Enter"); await until(".mini-dialog .tb-say");
    expect(say()).toBe("Match Customer no with Number in Customers.xlsx");
  });

  it("goes on at the first file that Show more brought", async () => {
    for (let i = 0; i < 60; i++) host.put(`more/list-${i}.csv`, ORDERS);
    await open("Orders.csv"); await press("More"); await press("Add columns from another table…"); await until(".bring .start-more");
    const before = all(".bring .files-open").length, more = document.querySelector<HTMLElement>(".bring .start-more");
    await act(async () => { more?.focus(); more?.click(); }); await wait();
    expect(all(".bring .files-open").indexOf(document.activeElement as HTMLElement)).toBe(before);
  });

  it("starts the keyboard in the box, also when the files come after the ones opened lately", async () => {
    for (let i = 0; i < 9; i++) host.put(`more/list-${i}.csv`, ORDERS);
    await open("lists/June.csv"); await open("Orders.csv");
    const slow = everyPlace().map(({ disk }) => { const list = disk.list.bind(disk); return vi.spyOn(disk, "list").mockImplementation(async (folder) => { await new Promise((r) => setTimeout(r, 60)); return list(folder); }); });
    await press("More"); await press("Add columns from another table…"); await until(".bring .files-open");
    expect(document.querySelector(".bring .start-find")).toBeNull();
    expect(document.activeElement).toBe(document.querySelector(".bring .files-open"));
    await until(".bring .start-find input"); await wait();
    expect(document.activeElement).toBe(document.querySelector(".bring .start-find input"));
    for (const x of slow) x.mockRestore();
  });

  it("says how the rows were matched and what they will look like, and adds what is ticked", async () => {
    await start("Orders.csv", "Add columns from another table…", "Customers.xlsx");
    expect(say()).toBe("Match Customer no with Number in Customers.xlsx");
    expect(dialog()).toContain("7 of 8 rows found a match.");
    expect(dialog()).toContain("2 rows fit more than one row of Customers.xlsx, such as “1003”. The first one is used.");
    expect(cells(".tb-cells").slice(0, 4)).toEqual([["Order", "Customer no", "Name", "City"], ["1", "1002", "Omar", "Lyon"], ["2", "1001", "Lin", "Oslo"], ["3", "1009", "", ""]]);
    await press("Show the row without one");
    expect(cells(".tb-cells")).toEqual([["Order", "Customer no", "Amount"], ["3", "1009", "90"]]);
    const city = all('.bring-ticks input')[1] as HTMLInputElement;
    await act(async () => { city.click(); });
    await press("Add 1 column");
    expect([document.querySelector(".mini-dialog"), all("th").map((h) => h.textContent)]).toEqual([null, ["Order", "Customer no", "Amount", "Name"]]);
    expect([document.querySelector(".save-n")?.textContent, host.toasts.at(-1)?.text, host.text("Orders.csv")]).toEqual(["1 change", "Added Name. 1 row found no match.", ORDERS]);
    await act(async () => { host.press(); }); await wait();
    expect(all("tbody tr")).toHaveLength(1);
  });

  it("lets the columns be changed by pressing them, and will not add when nothing is found", async () => {
    await start("Orders.csv", "Add columns from another table…", "Customers.xlsx");
    await press("Number");
    expect(all('[role="option"] .t').map((o) => o.textContent)).toEqual(["Number", "Name", "City"]);
    await press("City");
    expect([say(), dialog().includes("No row found a match. ") || dialog().includes("No row found a match.Choose other columns")]).toEqual(["Match Customer no with City in Customers.xlsx", true]);
    expect(all(".mini-dialog .btn.primary").map((b) => (b as HTMLButtonElement).disabled)).toEqual([true]);
  });

  it("takes a table that is open as it reads now, changes and all", async () => {
    host.put("People.csv", "Number,Name\n1001,Lin\n1002,Omar\n1003,Ana\n");
    await open("People.csv");
    const name = document.querySelector<HTMLInputElement>('[data-cell="0:1"]') as HTMLInputElement;
    await act(async () => { name.value = "Lindis"; for (const e of ["input", "change"]) name.dispatchEvent(new Event(e, { bubbles: true })); }); await wait();
    expect(document.querySelector(".save-n")?.textContent).toBe("1 change");
    await start("Orders.csv", "Add columns from another table…", "People.csv");
    expect(cells(".tb-cells")[2]).toEqual(["2", "1001", "Lindis"]);
  });

  it("says why a file does not open and lets another be chosen, and is not offered for a file that is only read", async () => {
    host.put("bad.csv", "");
    host.put("ro.csv", ORDERS, { readonly: true });
    await open("Orders.csv"); await press("More"); await press("Add columns from another table…"); await until(".bring .files-open"); await press("bad.csv");
    expect(dialog()).toContain("This file is empty.");
    await press("Close");
    await open("ro.csv"); await press("More");
    expect([!!button("Add columns from another table…"), !!button("Compare with another table…")]).toEqual([false, true]);
  });
});

describe("comparing with another table", () => {
  it("counts what is new, gone and changed, and shows the rows behind each", async () => {
    await start("lists/July.csv", "Compare with another table…", "June.csv");
    expect(say()).toContain("From June.csv to July.csv, matching rows by Code");
    expect(all(".tb-tile").map((t) => [...t.children].slice(0, 2).map((c) => c.textContent).join(" "))).toEqual(["1 changed", "1 new", "1 gone", "2 the same"]);
    expect(all(".tb-changes li").map((l) => l.textContent)).toEqual(["aTeaPricewas $3.00is now $3.50"]);
    await press("new"); expect(cells(".tb-cells")).toEqual([["Code", "Price", "Name"], ["e", "$6.00", "Fig"]]);
    await press("gone"); expect(cells(".tb-cells")).toEqual([["Code", "Name", "Price"], ["c", "Jam", "$4.00"]]);
    expect(dialog()).toContain("1 row is written differently and says the same");
    await press("Swap the two");
    expect([say()?.startsWith("From July.csv to June.csv"), cells(".tb-cells")[1]]).toEqual([true, ["e", "$6.00", "Fig"]]);
  });

  it("changes neither file, and saves the differences as a file of its own", async () => {
    const before = [host.text("lists/June.csv"), host.text("lists/July.csv")];
    await start("lists/July.csv", "Compare with another table…", "June.csv");
    await press("Save the differences");
    expect(host.text("lists/July compared with June.csv")).toBe("Difference,What changed,Code,Price,Name\r\nNew,,e,$6.00,Fig\r\nGone,,c,$4.00,Jam\r\nChanged,Price: $3.00 → $3.50,a,$3.50,Tea\r\n");
    expect([[host.text("lists/June.csv"), host.text("lists/July.csv")], host.toasts.at(-1), document.querySelector(".save-n")]).toEqual([before, { text: "Saved as July compared with June.csv", action: "Open it" }, null]);
  });

  it("compares whole rows when that is chosen, and says so", async () => {
    await start("lists/July.csv", "Compare with another table…", "June.csv");
    await press("Code"); await press("Whole rowsEvery column has to be the same");
    expect([say()?.includes("matching whole rows"), all(".tb-tile").map((t) => t.firstChild?.textContent), dialog().includes("Whole rows are compared")]).toEqual([true, ["2", "2", "2"], true]);
  });

  it("says plainly when nothing is different, and when there is nothing to compare", async () => {
    host.put("lists/July again.csv", host.text("lists/July.csv") ?? "");
    await start("lists/July.csv", "Compare with another table…", "July again.csv");
    expect([dialog().includes("Nothing is different. All 4 rows are the same."), all(".tb-tile"), button("Save the differences")]).toEqual([true, [], undefined]);
    await press("Choose another table"); await press("Orders.csv"); await until(".mini-dialog .tb-say");
    expect(dialog()).toContain("These two tables have no column of the same name");
  });
});
