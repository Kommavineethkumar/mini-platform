// @vitest-environment happy-dom
// Where the grid, its layout, the open row and the types of columns meet: with columns hidden and moved, the rows in groups and another
// file coming to the front, what a person types still lands in the cell they typed it for.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");
const { writeProgress } = await import("../src/cells/kinds");

const host = new FakeHost();
fx.host = host;
const PLAN = `Task,Status,Owner,Due,Paid,Cost,Notes
Draft,Open,Lin,03/03/2026,Yes,120,one
Hall,Done,Sam,17/03/2026,No,80,two
Invite,Open,Lin,24/03/2026,,45,three
Flowers,Late,Ann,02/04/2026,No,60,four
`;
let root: HTMLDivElement;
const wait = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const one = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const desk = () => everyPlace()[0].desk;
const text = (row: number, col: number) => desk().view()?.shown.text(row, col);
const table = () => { const s = desk().view()?.shown; return s ? Array.from({ length: s.rows }, (_, r) => s.columns.map((_, c) => s.text(r, c)).join("|")) : []; };
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const grid = () => one('[role="grid"]');
const focus = () => act(async () => { grid()?.focus(); });
/** The cell the person is on, in the sheet's own rows and columns. */
const on = () => { const at = document.getElementById(grid()?.getAttribute("aria-activedescendant") ?? ""); return [at?.closest("[data-row]")?.getAttribute("data-row"), at?.getAttribute("data-col")].join(); };
const write = async (said: string, sel = ".tb-field") => { const el = one<HTMLTextAreaElement>(sel); await act(async () => { if (!el) throw new Error("no field"); if (document.activeElement !== el) el.focus(); el.value = said; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
const type = async (said: string) => { await key(said[0] ?? "x"); await write(said); };
const paste = async (what: string) => { await act(async () => { const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }; e.clipboardData = { getData: (t: string) => (t === "text/plain" ? what : "") }; grid()?.dispatchEvent(e); }); await wait(); };
const lay = async (change: Parameters<ReturnType<typeof desk>["layOut"]>[0]) => { await act(async () => { desk().layOut(change); }); await wait(); };
const start = async (path = "plan.csv") => { host.params = { path }; root = document.createElement("div"); document.body.append(root); await act(async () => { render(<App />, root); }); await wait(120); };

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1100 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 560 });
  host.put("plan.csv", PLAN); host.put("other.csv", "A,B\n1,2\n3,4\n");
  host.files.set("orders.xlsx", { bytes: new Uint8Array(readFileSync("../../ui/tables/test/fixtures/orders.xlsx")), mtime: 1 });
});
afterEach(async () => { await act(async () => { for (const p of everyPlace()) p.desk.flush(); }); await wait(); await act(async () => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); forgetPlaces(); host.files.clear(); host.kv.clear(); host.toasts = []; host.params = {}; });

it("types, pastes, fills down and clears in the right cells with columns moved and hidden and the rows in groups", async () => {
  await start();
  // Late: Flowers. Done: Hall. Open: Draft, Invite. On screen: Cost, Task, Owner, Status.
  await lay({ shown: [5, 0, 2, 1], groups: [1], freeze: 2 });
  await focus();
  await key("Home"); await key("ArrowDown");
  const first = on().split(",").map(Number);
  expect(first[1]).toBe(5);
  await type("7");
  // The heading of the next group is stepped over: the next key is typed into a row.
  await key("Enter");
  const second = on().split(",").map(Number);
  expect([second[1], second[0] !== first[0], second[0] >= 0]).toEqual([5, true, true]);
  await type("8");
  await key("Tab");
  expect(on()).toBe(`${second[0]},0`);
  expect([text(first[0], 5), text(second[0], 5)]).toEqual(["7", "8"]);
  await key("Tab"); await key("Tab"); await key("Tab");
  expect(on().split(",")[1]).toBe("5");
  await key("Home", { ctrlKey: true }); await key("ArrowDown"); await key("ArrowRight"); await key("ArrowRight");
  expect(on()).toBe(`${first[0]},2`);
  // Six owners for four rows: two rows more, and nothing that was copied is lost.
  await paste("a\nb\nc\nd\ne\nf");
  expect(desk().view()?.shown.rows).toBe(6);
  expect(table().map((l) => l.split("|")[2]).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
  expect(table().map((l) => l.split("|")[6])).toEqual(["one", "two", "three", "four", "", ""]);
  await act(async () => { await desk().undo(); }); await wait();
  await key("Home", { ctrlKey: true }); await key("ArrowDown"); await key("ArrowRight"); await key("ArrowRight");
  for (let i = 0; i < 6; i++) await key("ArrowDown", { shiftKey: true });
  await key("d", { ctrlKey: true });
  expect(new Set(table().map((l) => l.split("|")[2])).size).toBe(1);
  await key("Delete");
  expect(table().map((l) => l.split("|")[2])).toEqual(["", "", "", ""]);
  expect(table().map((l) => l.split("|")[6])).toEqual(["one", "two", "three", "four"]);
});

it("leaves the person on their row when a column beside the sorted one is hidden", async () => {
  await start();
  await act(async () => { desk().setSort({ column: 5, down: false }); }); await wait();
  await focus(); await key("ArrowDown"); await key("ArrowDown"); await key("ArrowRight"); await key("ArrowRight");
  const was = on();
  expect(was).toBe("1,2");
  await lay({ shown: [0, 2, 3, 4, 5, 6] });
  expect(on()).toBe(was);
});

it("goes from an open row to the one under it, in groups too", async () => {
  await start();
  await lay({ groups: [1] });
  await focus();
  const list = [...document.querySelectorAll('.tb-body [role="row"][data-row]')].sort((a, b) => Number(a.getAttribute("data-v")) - Number(b.getAttribute("data-v"))).map((r) => words(r.querySelector('[data-col="0"]')));
  await key("ArrowDown"); await key("Enter", { shiftKey: true });
  const seen = [words(one(".rowp-title"))];
  for (let i = 0; i < 3; i++) { await key("ArrowDown", { altKey: true }); seen.push(words(one(".rowp-title"))); }
  expect(seen).toEqual(list);
  expect(words(one(".rowp-at"))).toBe("4 of 4");
});

it("keeps what is being typed when another file comes to the front, or this one changes on disk", async () => {
  await start();
  await focus(); await type("Sketch");
  const f = desk().front;
  await act(async () => { await host.hand({ path: "other.csv" }); }); await wait(80);
  expect(desk().front?.name).toBe("other.csv");
  expect(table()).toEqual(["1|2", "3|4"]);
  await act(async () => { desk().show(f); }); await wait();
  expect(text(0, 0)).toBe("Sketch");
  await focus(); await key("Enter", { shiftKey: true });
  await write("Ann", '.rowp [data-field="2"]');
  await act(async () => { await host.hand({ path: "other.csv" }); }); await wait(80);
  expect(table()).toEqual(["1|2", "3|4"]);
  await act(async () => { desk().show(f); }); await wait();
  expect(text(0, 2)).toBe("Ann");
  await act(async () => { await desk().save(); }); await wait(80);
  await focus(); await key("Enter", { shiftKey: true });
  await write("Bo", '.rowp [data-field="2"]');
  host.put("plan.csv", PLAN.replace("Hall", "Room"));
  await act(async () => { await desk().look(); }); await wait(80);
  expect([text(0, 2), desk().front?.notice?.kind]).toEqual(["Bo", "changed"]);
});

it("keeps long text that is being written when the file is saved with the keys", async () => {
  await start();
  await act(async () => { desk().setChoices("cells", { cols: [{ at: { col: "Notes" }, as: "long" }] }); }); await wait();
  await focus(); await key("End"); await key("Enter");
  expect(one(".over-long")).not.toBeNull();
  await write("One\nTwo", ".over-long");
  await key("s", { ctrlKey: true }); await wait(80);
  expect(new TextDecoder().decode(host.files.get("plan.csv")?.bytes)).toContain('"One\nTwo"');
});

it("ticks, rates and fills a workbook the way it writes them, and leaves its formulas alone", async () => {
  await start("orders.xlsx");
  for (let i = 0; i < 20 && !desk().view(); i++) await wait(50);
  expect(desk().view()?.shown.columns.map((c) => c.name)).toEqual(["Date", "Customer", "Category", "Qty", "Price", "Total", "Share", "Paid"]);
  await act(async () => { desk().setChoices("cells", { cols: [{ at: { col: "Paid" }, as: "tick" }, { at: { col: "Qty" }, as: "rating" }, { at: { col: "Share" }, as: "progress" }, { at: { col: "Total" }, as: "progress" }] }); }); await wait();
  await act(async () => { one('[data-tick="0:7"]')?.click(); }); await wait();
  expect(text(0, 7)).toBe("FALSE");
  await focus(); await key("ArrowRight"); await key("ArrowRight"); await key("ArrowRight"); await key("Enter");
  await key("4");
  expect(text(0, 3)).toBe("4");
  await act(async () => { const v = desk().view(); if (v) desk().type(0, 6, writeProgress(v.shown, 6, 60)); });
  await key("Escape"); await wait();
  await focus(); await key("ArrowRight"); await key("ArrowRight"); await type("9"); await key("Enter");
  expect(desk().view()?.shown.formula(0, 5)).toBe("D5*E5");
  await act(async () => { await desk().save(); }); await wait(120);
  await act(async () => { const f = desk().front; if (f) desk().close(f, { quiet: true }); await desk().open("orders.xlsx"); }); await wait(120);
  const s = desk().view()?.shown;
  expect([s?.key(0, 7), s?.columns[7].kind, s?.key(0, 3), s?.text(0, 6), s?.key(0, 6), s?.columns[6].kind, s?.formula(0, 5)]).toEqual([0, "yesno", 4, "60%", 60, "number", "D5*E5"]);
});

it("follows a column that is grouped, coloured, frozen and typed when it gets another name, goes away and comes back", async () => {
  await start();
  await lay({ groups: [1], freeze: 2, totals: [undefined, "filled"], rules: [{ col: 1, by: "value", is: "is", value: "Late", hue: 2 } as never] });
  await act(async () => { desk().setChoices("cells", { cols: [{ at: { col: "Status" }, as: "choice", hues: [["late", 4]] }] }); }); await wait();
  const headings = () => [...document.querySelectorAll(".tb-body .tb-group-name")].map(words);
  expect(headings()).toHaveLength(3);
  await act(async () => { await desk().renameColumn(1, "State"); }); await wait();
  expect([headings().length, !!one('.tb-body [data-col="1"] .v-chip')]).toEqual([3, true]);
  await act(async () => { await desk().removeColumn(1); }); await wait();
  expect([headings(), !!one(".v-chip"), table()[0]]).toEqual([[], false, "Draft|Lin|03/03/2026|Yes|120|one"]);
  await focus(); await key("Home"); await key("ArrowRight"); await type("Kim"); await key("Enter");
  expect(text(0, 1)).toBe("Kim");
  await act(async () => { await desk().undo(); await desk().undo(); }); await wait();
  expect([headings().length, !!one('.tb-body [data-col="1"] .v-chip'), table()[0]]).toEqual([3, true, "Draft|Open|Lin|03/03/2026|Yes|120|one"]);
});

it("adds a row to a table that is in groups and narrowed down, and goes to it", async () => {
  await start();
  await lay({ groups: [1], shown: [2, 0, 1] });
  await act(async () => { desk().setWords("lin"); }); await wait();
  await act(async () => { one(".tb-add button")?.click(); }); await wait(80);
  expect(on().split(",")[0]).toBe("4");
  await key("Home"); await type("Zoe"); await key("Tab"); await type("New"); await key("Enter");
  expect(table()[4]).toBe("New||Zoe||||");
  // The panel of a row that was just made goes on in the same order.
  await key("Enter", { shiftKey: true });
  expect(words(one(".rowp-at"))).toBe("3 of 3");
});

/** The names of the rows on screen, each under the heading it stands under. */
const stands = () => { let under = ""; return [...document.querySelectorAll<HTMLElement>(".tb-body .tb-row[data-v]")].sort((a, b) => Number(a.dataset.v) - Number(b.dataset.v)).flatMap((r) => { if (r.classList.contains("tb-group")) { under = words(r.querySelector(".tb-group-name")); return []; } return [`${under}: ${text(Number(r.dataset.row), 0) || "(new)"}`]; }); };
const insert = async (row: number, label: string) => {
  await act(async () => { one(`[data-row="${row}"] [data-c="0"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 })); }); await wait();
  await act(async () => { [...document.querySelectorAll<HTMLElement>(".mini-menu button")].find((b) => words(b).startsWith(label))?.click(); }); await wait(80);
};
it("puts an inserted row into the group it was asked for in, as one step", async () => {
  await start();
  await lay({ groups: [1] });
  await insert(0, "Insert a row below");
  expect(table()[1]).toBe("|Open|||||");
  expect(stands()).toEqual(["Done: Hall", "Late: Flowers", "Open: Draft", "Open: (new)", "Open: Invite"]);
  expect(on()).toBe("1,0");
  await type("Menu"); await key("Enter");
  expect(stands()).toContain("Open: Menu");
  await act(async () => { await desk().undo(); await desk().undo(); }); await wait();
  expect(table().map((l) => l.split("|")[0])).toEqual(["Draft", "Hall", "Invite", "Flowers"]);
  // Above, in a table in another order: still beside the row it was asked at.
  await act(async () => { desk().setSort({ column: 0, down: true }); }); await wait();
  await insert(0, "Insert a row above");
  expect(stands().filter((s) => s.startsWith("Open"))).toEqual(["Open: Invite", "Open: (new)", "Open: Draft"]);
});
it("fills both groups of two, a step of time, and nothing where the group is of empty cells", async () => {
  await start();
  await lay({ groups: [2, 1] });
  await insert(2, "Insert a row below");
  expect(table()[3]).toBe("|Open|Lin||||");
  await act(async () => { await desk().undo(); }); await wait();
  await lay({ groups: [3] });
  const was = [...document.querySelectorAll(".tb-group-name")].map(words);
  await insert(1, "Insert a row above");
  expect(table()[1]).toBe("|||17/03/2026|||");
  expect([...document.querySelectorAll(".tb-group-name")].map(words)).toEqual(was);
  await act(async () => { await desk().undo(); }); await wait();
  await lay({ groups: [4] });
  await insert(2, "Insert a row below");
  expect(table()[3]).toBe("||||||");
  expect(stands().slice(-2)).toEqual(["No Paid: Invite", "No Paid: (new)"]);
  expect(host.toasts).toEqual([]);
});
it("adds a row from the heading of a group, open or closed, by mouse and by key", async () => {
  await start();
  await lay({ groups: [1] });
  const add = (label: string) => act(async () => { one(`[aria-label="Add a row to ${label}"]`)?.click(); });
  await add("Late"); await wait(80);
  expect(stands()).toContain("Late: (new)");
  expect(table()[4]).toBe("|Late|||||");
  await act(async () => { await desk().undo(); }); await wait();
  await act(async () => { one('[data-group="-1"]')?.click(); }); await wait();
  expect(stands()).not.toContain("Done: Hall");
  await focus(); await key("+"); await wait(80);
  expect(stands().slice(0, 2)).toEqual(["Done: Hall", "Done: (new)"]);
  // The outer one of two fills its own value alone.
  await act(async () => { await desk().undo(); }); await wait();
  await lay({ groups: [2, 1], shut: [] });
  await add("Lin"); await wait(80);
  expect(table().at(3)).toBe("||Lin||||");
});
it("says why a row can't be put into a group that is worked out", async () => {
  await start();
  await act(async () => { await desk().workOut("Who", { do: "word", which: "first", col: 2 }); }); await wait();
  const c = desk().view()?.shown.columns.findIndex((x) => x.work) ?? -1;
  expect(c).toBe(7);
  await lay({ groups: [c] });
  await insert(0, "Insert a row below");
  expect(table()[1].replaceAll("|", "")).toBe("");
  expect(JSON.stringify(host.toasts)).toContain("is worked out, so the new row moves to its group");
});

it("closes every group, also where there are more of them than are kept", async () => {
  host.put("many.csv", `Site,Item,Note\n${Array.from({ length: 600 }, (_, i) => `Site ${i % 20},Item ${i % 300},n`).join("\n")}\n`);
  await start("many.csv");
  await lay({ groups: [0, 1] });
  await act(async () => { one(".tb-foot-layout")?.click(); }); await wait();
  await act(async () => { [...document.querySelectorAll<HTMLElement>(".mini-menu button")].find((b) => words(b) === "Close every group")?.click(); }); await wait();
  expect([grid()?.getAttribute("aria-rowcount"), document.querySelectorAll(".tb-body [data-row]").length]).toEqual(["22", 0]);
});

it("puts cells pasted past the last column into new ones, and not into a hidden one", async () => {
  await start();
  await lay({ shown: [0, 1, 2, 3, 5] });
  await focus(); await key("End");
  await paste("9\tnew\tmore\n8\tsecond\tlast");
  expect(table().slice(0, 2)).toEqual(["Draft|Open|Lin|03/03/2026|Yes|9|one|new|more", "Hall|Done|Sam|17/03/2026|No|8|two|second|last"]);
});

it("saves what stands in a field of the open row, and shows what Undo brings back, beside a board too", async () => {
  await start();
  await lay({ groups: [1], shown: [1, 0, 2] });
  await focus(); await key("ArrowDown"); await key("Enter", { shiftKey: true });
  const row = Number(on().split(",")[0]) || 1;
  await write("Notes of the row", '.rowp [data-field="6"]');
  await key("s", { ctrlKey: true }); await wait(80);
  expect(new TextDecoder().decode(host.files.get("plan.csv")?.bytes)).toContain("Notes of the row");
  await write("Other", '.rowp [data-field="6"]');
  await act(async () => { one('.rowp [data-field="6"]')?.blur(); desk().setLook("board"); }); await wait(60);
  expect(text(row, 6)).toBe("Other");
  await act(async () => { await desk().undo(); }); await wait();
  expect([text(row, 6), !!one(".rowp")]).toEqual(["Notes of the row", true]);
  expect(one<HTMLTextAreaElement>('.rowp [data-field="6"]')?.value).toBe("Notes of the row");
});
