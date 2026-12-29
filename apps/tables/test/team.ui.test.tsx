// @vitest-environment happy-dom
// A table the team edits together: sharing a copy, the list on the start page, and the table with somebody else in it. The room is
// in memory (teamRoom.ts); the grid is the real one, used by the keyboard. Two real people: two-people.integration.test.tsx.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CollabPeer } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeHost } from "./host";
import { createTeam } from "./teamRoom";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost(), team = createTeam();
fx.host = host;
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const name = (b: Element) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.textContent ?? b.textContent ?? "").trim();
const button = (words: string) => all("button, [role=menuitem]").find((b) => name(b) === words || b.textContent?.trim() === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no "${words}" among: ${all("button, [role=menuitem]").map(name).join(" | ")}`); await act(async () => { b.click(); }); await wait(); };
const line = () => document.querySelector(".line")?.textContent ?? "";
const dialog = () => document.querySelector("[role=dialog], [role=alertdialog]")?.textContent ?? "";
const grid = () => document.querySelector<HTMLElement>('[role="grid"]') as HTMLElement;
const field = () => document.querySelector<HTMLTextAreaElement>("textarea.tb-field, .tb-field textarea, textarea") as HTMLTextAreaElement;
const key = async (k: string, on: Element = grid(), more: KeyboardEventInit = {}) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const words = async (text: string, el: HTMLInputElement | HTMLTextAreaElement = field()) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(); };
const rows = () => all(".tb-row[data-v]").map((r) => [...r.querySelectorAll(".tb-cell")].map((c) => [...c.childNodes].filter((n) => !(n instanceof HTMLElement && n.classList.contains("tb-peer"))).map((n) => n.textContent).join("")).join(" "));
const mount = async (role: "member" | "viewer" = "member") => { host.collab = team.collab; team.say({ ...team.scope({ role }), workspaceId: host.workspace }); await act(async () => { render(<App />, root); }); await wait(40); };

const LUNCH = { name: "Lunch", columns: [{ id: "c0", name: "Dish" }, { id: "c1", name: "Who" }], by: { id: "asha", name: "Asha" }, at: Date.now() - 60_000, rows: 3 };
const lunch = () => { team.put("tables", "asha", "t:lunch", LUNCH); for (const [id, o, c0, c1] of [["dal0", "a", "Dal", "Asha"], ["rice", "b", "Rice", ""], ["cake", "c", "Cake", "Vic"]] as const) team.put("table-lunch", "asha", `r:${id}`, { o, c0, ...(c1 ? { c1 } : {}) }); };
const row = (id: string) => team.all("table-lunch").find((e) => e.id === `r:${id}`)?.value;
const open = async () => { await act(async () => { all(".files-open").find((b) => b.textContent?.includes("Lunch"))?.click(); }); await wait(40); };
const asha = (more: Partial<CollabPeer>): CollabPeer => ({ id: "asha", name: "Asha", role: "member", session: "s1", hue: 3, at: Date.now(), ...more });

beforeEach(() => {
  host.reset(); forgetPlaces(); team.reset();
  host.put("people.csv", "Name,Town\nAnu,Pune\nBo,Oslo\n,\n");
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { act(() => render(null, root)); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); vi.restoreAllMocks(); await wait(1); });

const openFile = async () => { await act(async () => { await host.hand({ path: "people.csv" }); }); await wait(40); };

describe("sharing", () => {
  it("says what goes where, and sends a copy only when Share is pressed", async () => {
    await mount(); await openFile();
    await press("More"); await press("Share with Flat 4…");
    expect(dialog()).toContain("A copy of this table goes to Flat 4: 2 rows in 2 columns. Everyone there can open it");
    expect(dialog()).toContain("What you change in it later is not shared");
    expect(team.all("tables")).toEqual([]);
    await press("Cancel");
    expect([team.all("tables"), host.did, host.onShow]).toEqual([[], [], null]);

    await press("More"); await press("Share with Flat 4…");
    await words("Our people", document.querySelector('[role=dialog] input') as HTMLInputElement);
    await press("Share");
    await wait(40);
    const [entry] = team.all("tables"), id = entry?.id.slice(2) ?? "";
    expect(entry?.value).toMatchObject({ name: "Our people", columns: [{ id: "c0", name: "Name" }, { id: "c1", name: "Town" }], by: { id: "me1", name: "Ben" }, rows: 2 });
    expect(team.all(`table-${id}`).map((e) => [e.value.c0, e.value.c1])).toEqual([["Anu", "Pune"], ["Bo", "Oslo"]]);
    // The team's table is what is on screen now, and what teammates are told is on it: its own name, never the file's.
    expect([rows(), host.title, host.onShow, host.did]).toEqual([["Anu Pune", "Bo Oslo"], "Our people", { key: id, title: "Our people" }, [{ words: "shared it", key: id, title: "Our people" }]]);
    expect(host.text("people.csv")).toBe("Name,Town\nAnu,Pune\nBo,Oslo\n,\n");
  });

  it("says when rows or columns the file hides go along, and only then", async () => {
    // One of its rows is hidden in Excel.
    host.files.set("orders.xlsx", { bytes: new Uint8Array(readFileSync(resolve(import.meta.dirname, "../../../ui/tables/test/fixtures/orders.xlsx"))), mtime: 9 });
    await mount();
    await act(async () => { await host.hand({ path: "orders.xlsx" }); }); await wait(80);
    await press("More"); await press("Share with Flat 4…");
    expect(dialog()).toContain("Some of its rows or columns are hidden in Excel. They go along too.");
    await press("Cancel");
    await openFile();
    await press("More"); await press("Share with Flat 4…");
    expect(dialog()).toContain("2 rows in 2 columns");
    expect(dialog()).not.toContain("hidden in Excel");
  });

  it("names the columns the person hides here, which go along", async () => {
    await mount(); await openFile();
    await act(async () => { everyPlace()[0]?.desk.layOut({ shown: [0] }); }); await wait();
    await press("More"); await press("Share with Flat 4…");
    expect(dialog()).toContain("2 rows in 2 columns");
    expect(dialog()).toContain("The column “Town” is hidden here. It goes along too.");
    await press("Cancel");
    await act(async () => { everyPlace()[0]?.desk.layOut({ shown: undefined }); }); await wait();
    await press("More"); await press("Share with Flat 4…");
    expect(dialog()).not.toContain("hidden here");
  });

  it("leaves nothing half there when it does not get through", async () => {
    await mount(); await openFile();
    await press("More"); await press("Share with Flat 4…");
    team.state.refuse = Object.assign(new Error("no"), { collabCode: "collab_offline" });
    await press("Share");
    expect(dialog()).toContain("Mini cannot reach your team just now. The table was not shared.");
    team.state.refuse = undefined;
    await press("Share"); await wait(40);
    expect(team.all("tables")).toHaveLength(1);
  });

  it("refuses a table that is too long, in words", async () => {
    host.put("long.csv", `A\n${Array.from({ length: 1501 }, (_, i) => i + 1).join("\n")}\n`);
    await mount();
    await act(async () => { await host.hand({ path: "long.csv" }); }); await wait(60);
    await press("More"); await press("Share with Flat 4…");
    expect(dialog()).toContain("can start with at most 1,500 rows, and this one has 1,501");
    expect(button("Share")).toBeUndefined();
  });

  it("is not there in a personal workspace, on a Mini without teams, or for somebody who may only look", async () => {
    host.collab = team.collab;
    team.state.scope = { ...team.scope(), kind: "personal", workspaceId: host.workspace };
    await act(async () => { render(<App />, root); }); await wait(); await openFile(); await press("More");
    expect(all("[role=menuitem]").some((m) => m.textContent?.includes("Share"))).toBe(false);
    expect(team.state.opened).toEqual([]);
    act(() => render(null, root));
    host.collab = undefined;
    await act(async () => { render(<App />, root); }); await wait(); await openFile(); await press("More");
    expect(all("[role=menuitem]").some((m) => m.textContent?.includes("Share"))).toBe(false);
    act(() => render(null, root));
    await mount("viewer"); await openFile(); await press("More");
    expect(all("[role=menuitem]").some((m) => m.textContent?.includes("Share"))).toBe(false);
  });
});

describe("one table, several people", () => {
  it("is listed on the start page, also with no file there is, and opens with who shared it", async () => {
    host.files.clear(); lunch();
    await mount();
    expect(document.querySelector('[aria-label="Shared with Flat 4"]')?.textContent).toContain("LunchFrom Asha");
    await open();
    expect([rows(), host.title, host.onShow]).toEqual([["Dal Asha", "Rice ", "Cake Vic"], "Lunch", { key: "lunch", title: "Lunch" }]);
    expect(line()).toContain("Asha shared this with Flat 4.");
    expect(line()).toContain("The columns stay as they are.");
    await press("All tables");
    expect([host.onShow, !!document.querySelector('[aria-label="Shared with Flat 4"]')]).toEqual([null, true]);
  });

  it("keeps two people's cells in one row, and says what was done and not what was typed", async () => {
    lunch(); await mount(); await open();
    await act(async () => grid().focus());
    await key("ArrowDown"); await key("Enter");
    team.state.first = () => team.put("table-lunch", "asha", "r:rice", { o: "b", c0: "Rice", c1: "Asha" });
    await words("Red rice"); await key("Enter", field());
    expect(row("rice")).toEqual({ o: "b", c0: "Red rice", c1: "Asha" });
    expect(rows()[1]).toBe("Red rice Asha");
    expect(host.did).toEqual([{ words: "changed a cell", key: "lunch", title: "Lunch" }]);
    expect(JSON.stringify(host.did)).not.toContain("rice");
  });

  it("gives the words back when somebody else changed the same cell, and puts them in on Use mine", async () => {
    lunch(); await mount(); await open();
    team.here("table-lunch", [asha({})]);
    await act(async () => grid().focus());
    await key("Enter");
    await act(async () => team.put("table-lunch", "asha", "r:dal0", { o: "a", c0: "Black dal", c1: "Asha" }));
    await words("Yellow dal"); await key("Enter", field());
    expect(row("dal0").c0).toBe("Black dal");
    expect(line()).toContain("Asha changed this cell while you were typing.");
    expect(line()).toContain("You wrote: “Yellow dal”");
    await press("Use mine");
    expect([row("dal0").c0, line().includes("Yellow")]).toEqual(["Yellow dal", false]);

    // The same when theirs gets there first, on the way.
    await act(async () => grid().focus()); await key("Enter");
    team.state.first = () => team.put("table-lunch", "asha", "r:rice", { o: "b", c0: "Wild rice" });
    await words("Red rice"); await key("Enter", field());
    expect([row("rice").c0, line().includes("“Red rice”"), line().includes("Asha changed this cell")]).toEqual(["Wild rice", true, true]);
  });

  it("offers the words as a row of their own when the row was removed under them", async () => {
    lunch(); await mount(); await open();
    await act(async () => grid().focus());
    await key("Enter"); await words("Yellow dal");
    await act(async () => team.drop("table-lunch", "r:dal0")); await wait();
    expect(line()).toContain("removed this row while you were typing.");
    await press("Add it as a row");
    expect(rows()).toEqual(["Rice ", "Cake Vic", "Yellow dal "]);
  });

  it("gives back what could not be sent after being offline", async () => {
    lunch(); await mount(); await open();
    await act(async () => team.setStatus("offline"));
    expect(line()).toContain("Offline. Your changes wait on this device");
    await act(async () => { team.setStatus("live"); team.emit("table-lunch", "refused", { message: "", writes: [{ op: "set", id: "r:rice", value: { o: "b", c0: "Wild rice" }, code: "conflict", at: 1 }] }); });
    expect(line()).toContain("did not get to your team.");
    expect(line()).toContain("“Wild rice”");
  });

  it("shows who is on which cell, and tells the others where this person is", async () => {
    lunch(); await mount(); await open();
    await act(async () => team.here("table-lunch", [asha({ selection: ["cake", "c1"], editing: "Lunch" })]));
    const tag = document.querySelector(".tb-peer");
    expect([tag?.textContent, tag?.closest("[aria-hidden=true]") !== null, tag?.closest(".tb-cell")?.getAttribute("data-peer-hue")]).toEqual(["Asha…", true, "3"]);
    expect(all("p.sr-only").map((p) => p.textContent)).toEqual(["Asha is typing in Who, row 3."]);
    await act(async () => grid().focus());
    await key("ArrowDown"); await wait(200);
    expect(team.state.shown["table-lunch"]).toMatchObject({ selection: ["rice", "c0"], editing: null });
    await key("Enter"); await words("R"); await wait(200);
    expect(team.state.shown["table-lunch"]).toMatchObject({ selection: ["rice", "c0"], editing: "Lunch" });
  });

  it("adds and removes rows for everyone, and takes back only one's own", async () => {
    lunch(); await mount(); await open();
    await press("Add a row");
    expect(rows()).toHaveLength(4);
    await act(async () => { grid().focus(); });
    await key("z", grid(), { ctrlKey: true });
    expect(rows()).toHaveLength(3);
    await act(async () => { document.querySelector(".tb-row .tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await wait();
    await press("Remove row");
    expect([rows(), host.toasts.at(-1)]).toEqual([["Rice ", "Cake Vic"], { text: "Removed 1 row", action: "Undo" }]);
    await act(async () => host.press()); await wait();
    expect(rows()).toEqual(["Dal Asha", "Rice ", "Cake Vic"]);

    await key("Enter"); await words("Red rice"); await key("Enter", field());
    expect(row("rice").c0).toBe("Red rice");
    await act(async () => team.put("table-lunch", "asha", "r:rice", { o: "b", c0: "Wild rice" }));
    await key("z", grid(), { ctrlKey: true });
    expect([row("rice").c0, host.toasts.at(-1)?.text]).toEqual(["Wild rice", "It was changed again since, so it was left as it is."]);
  });

  it("puts a row in once more, right under the one it was made from, and Undo takes it out", async () => {
    lunch(); await mount(); await open();
    await act(async () => { document.querySelector(".tb-row .tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await wait();
    await press("Duplicate row"); await wait(40);
    expect(rows()).toEqual(["Dal Asha", "Dal Asha", "Rice ", "Cake Vic"]);
    expect(host.did.at(-1)?.words).toBe("added 1 row");
    await key("z", grid(), { ctrlKey: true }); await wait(40);
    expect(rows()).toEqual(["Dal Asha", "Rice ", "Cake Vic"]);
  });

  it("leaves a row that a teammate brings back, or types in, just as Undo is pressed", async () => {
    lunch(); await mount(); await open();
    await act(async () => { document.querySelector(".tb-row .tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await wait();
    await press("Remove row"); await wait(40);
    team.state.first = () => team.put("table-lunch", "asha", "r:dal0", { o: "a", c0: "Dal", c1: "Ravi" });
    await act(async () => host.press()); await wait(40);
    expect([row("dal0"), host.did.at(-1)?.words]).toEqual([{ o: "a", c0: "Dal", c1: "Ravi" }, "took back a change"]);

    await press("Add a row");
    const added = team.all("table-lunch").find((e) => !["r:dal0", "r:rice", "r:cake"].includes(e.id));
    await act(async () => { grid().focus(); });
    team.state.first = () => team.put("table-lunch", "asha", added?.id ?? "", { ...added?.value, c0: "Soup" });
    await key("z", grid(), { ctrlKey: true });
    expect([rows().at(-1), rows().length]).toEqual(["Soup ", 4]);
  });

  it("takes back what was done last, also when Undo is pressed before the Portal has answered", async () => {
    lunch(); await mount(); await open();
    await act(async () => { grid().focus(); });
    await key("Enter"); await words("Red rice"); await key("Enter", field());
    const first = rows()[0];
    let answer = () => { /* set below */ };
    team.state.answer = new Promise<void>((done) => { answer = done; });
    await press("Add a row");
    expect(rows()).toHaveLength(4);
    await key("z", grid(), { ctrlKey: true });
    // Not the cell from before: the row is still on its way, and it is what goes.
    expect([rows()[0], rows().length]).toEqual([first, 4]);
    await act(async () => { team.state.answer = undefined; answer(); }); await wait();
    expect([rows()[0], rows().length]).toEqual([first, 3]);
    await key("z", grid(), { ctrlKey: true });
    expect(rows()).toEqual(["Dal Asha", "Rice ", "Cake Vic"]);
  });

  it("keeps rows that anybody removed, and brings them back for everyone", async () => {
    lunch(); await mount(); await open();
    await act(async () => { document.querySelector(".tb-row .tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await wait();
    await press("Remove row"); await wait(40);
    // A teammate removed two more, some time ago; and one entry names somebody who did not write it.
    const theirs = (of: string, by: string, rows: unknown[]) => ({ v: 1, kind: "gone", of, by: { id: by, name: "Asha" }, at: Date.now() - 60_000, value: rows });
    await act(async () => {
      team.put("table-lunch-past", "asha", "g.aaaaaaaa", theirs("two0", "asha", [{ id: "pie0", row: { o: "d", c0: "Plum pie", c1: "Asha" } }, { id: "tea0", row: { o: "e", c0: "Tea" } }]));
      team.put("table-lunch-past", "vic", "g.bbbbbbbb", theirs("bad0", "asha", [{ id: "jam0", row: { o: "f", c0: "Jam" } }]));
    });
    await press("More"); await press("Recently deleted…"); await wait(40);
    expect(dialog()).toContain("Everyone in Flat 4 sees these.");
    expect(all("[role=dialog] li").map((l) => l.textContent)).toEqual([expect.stringMatching(/^Plum pie, AshaDeleted by Asha, .* · with 1 more row/), expect.stringMatching(/^Dal, AshaDeleted by you, /)]);
    await press("Bring back Dal, Asha"); await wait(40);
    expect([rows(), host.did.at(-1)?.words]).toEqual([["Dal Asha", "Rice ", "Cake Vic"], "brought back 1 row"]);
    await press("Bring back Plum pie, Asha"); await wait(40);
    expect(rows()).toEqual(["Dal Asha", "Rice ", "Cake Vic", "Plum pie Asha", "Tea "]);
    expect([dialog().includes("Nothing was deleted in the last 30 days."), team.all("table-lunch-past").map((e) => e.id)]).toEqual([true, ["g.bbbbbbbb"]]);
    // What was removed is nothing teammates are told in words.
    expect(JSON.stringify(host.did)).not.toMatch(/Dal|Plum/);
  });

  it("takes a removed row out of the list again with Undo, and lets it be deleted for good", async () => {
    lunch(); await mount(); await open();
    const removeFirst = async () => { await act(async () => { document.querySelector(".tb-row .tb-cell")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await wait(); await press("Remove row"); await wait(40); };
    await removeFirst();
    expect(team.all("table-lunch-past")).toHaveLength(1);
    await act(async () => host.press()); await wait(40);
    expect([rows().length, team.all("table-lunch-past")]).toEqual([3, []]);
    await removeFirst();
    await press("More"); await press("Recently deleted…"); await wait(40);
    await press("Delete Dal, Asha for good");
    expect(dialog()).toContain("Delete it for good? Nobody can bring it back then.");
    await press("Delete for good"); await wait(40);
    expect([rows().length, team.all("table-lunch-past")]).toEqual([2, []]);
  });

  it("finds rows, and keeps them still while others type", async () => {
    lunch(); await mount(); await open();
    await key("f", grid(), { ctrlKey: true });
    await words("a", document.querySelector('[aria-label="Find in this table"]') as HTMLInputElement);
    expect(rows()).toEqual(["Dal Asha", "Cake Vic"]);
    await act(async () => { team.put("table-lunch", "asha", "r:dal0", { o: "a", c0: "Pickle" }); team.put("table-lunch", "asha", "r:tea0", { o: "d", c0: "Tea" }); team.put("table-lunch", "asha", "r:pie0", { o: "e", c0: "Plum pie" }); }); await wait();
    expect(rows()).toEqual(["Pickle ", "Cake Vic", "Tea "]);
  });

  it("lets a viewer look, copy and nothing else", async () => {
    const who = vi.fn(); Object.assign(team.collab, { who });
    lunch(); await mount("viewer"); await open();
    expect(line()).toContain("You can look at this table but not change it.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    expect(button("Add a row")).toBeUndefined();
    await act(async () => grid().focus()); await key("Enter");
    expect(document.querySelector(".tb-field.open")).toBeNull();
    await press("More");
    expect(all("[role=menuitem]").map(name)).toEqual(["Save a copy…"]);
    await press("Save a copy…"); await press("Save table");
    expect(host.text("Lunch.csv")).toBe("Dish,Who\r\nDal,Asha\r\nRice,\r\nCake,Vic\r\n");
    expect([host.title, host.onShow]).toEqual(["Lunch.csv", null]);
  });

  it("gets another name for everyone from whoever may change it, and never comes back by it", async () => {
    lunch(); await mount(); await open();
    const field = () => document.querySelector("[role=dialog] input") as HTMLInputElement;
    await press("More"); await press("Rename…");
    expect([dialog().includes("Everyone in Flat 4 sees the new name."), field().value]).toEqual([true, "Lunch"]);
    await words("  ", field()); await press("Rename");
    expect(dialog()).toContain("Give the table a name.");
    await words(" Lunch  on Friday ", field()); await press("Rename"); await wait(40);
    expect(team.all("tables").map((e) => e.value)).toEqual([{ ...LUNCH, name: "Lunch on Friday" }]);
    expect([dialog(), host.onShow, host.did.at(-1), rows().length]).toEqual(["", { key: "lunch", title: "Lunch on Friday" }, { words: "renamed it", key: "lunch", title: "Lunch on Friday" }, 3]);
  });

  it("goes back to the team's table when the copy is not wanted", async () => {
    lunch(); await mount(); await open();
    await press("More"); await press("Save a copy…"); await press("Cancel");
    expect([host.title, rows().length, [...host.files.keys()]]).toEqual(["Lunch", 3, ["people.csv"]]);
  });

  it("is taken off by who shared it or who runs the place, after a question, and comes back with Undo", async () => {
    lunch(); await mount(); await open(); await press("More");
    team.put("table-lunch-past", "asha", "g.aaaaaaaa", { v: 1, kind: "gone", of: "pie0", by: { id: "asha", name: "Asha" }, at: Date.now(), value: [{ id: "pie0", row: { o: "d", c0: "Pie" } }] });
    expect(all("[role=menuitem]").map(name)).not.toContain("Take it off…");
    await key("Escape", document.body); await press("All tables");
    await act(async () => team.put("tables", "me1", "t:lunch", { ...LUNCH, by: { id: "me1", name: "Ben" } })); await wait();
    await open(); await press("More"); await press("Take it off…");
    expect(dialog()).toContain("It goes away for everyone in Flat 4.");
    await press("Take it off"); await wait(40);
    expect([team.all("tables"), host.toasts.at(-1)]).toEqual([[], { text: "Took Lunch off", action: "Undo" }]);
    await act(async () => host.press()); await wait(40);
    expect([team.all("tables").length, team.all("table-lunch").length, team.all("table-lunch-past").length, team.all("tables-past").length]).toEqual([1, 3, 1, 0]);
  });

  const mine = () => { lunch(); team.put("tables", "me1", "t:lunch", { ...LUNCH, by: { id: "me1", name: "Ben" } }); };
  const takeOff = async () => { await open(); await press("More"); await press("Take it off…"); await press("Take it off"); await wait(40); };

  it("retires a take-off confirmation when the viewer role takes away permission", async () => {
    mine(); await mount(); await open(); await press("More"); await press("Take it off…");
    expect(dialog()).toContain("Take “Lunch” off?");
    await act(async () => team.say({ ...team.scope({ role: "viewer" }), workspaceId: host.workspace })); await wait(300);
    expect(dialog()).not.toContain("Take “Lunch” off?");
    await act(async () => team.say({ ...team.scope(), workspaceId: host.workspace })); await wait(300);
    expect(dialog()).not.toContain("Take “Lunch” off?");
    expect(team.all("tables")).toHaveLength(1);
    expect(team.all("tables-past")).toHaveLength(0);
    await press("More"); await press("Take it off…");
    expect(dialog()).toContain("Take “Lunch” off?");
    await press("Keep it");
    expect(team.all("tables")).toHaveLength(1);
  });

  it("requires a new confirmation after the table was renamed while its take-off sheet was open", async () => {
    mine(); await mount(); await open(); await press("More"); await press("Take it off…");
    expect(dialog()).toContain("Take “Lunch” off?");
    await act(async () => team.put("tables", "me1", "t:lunch", { ...LUNCH, name: "New Lunch", by: { id: "me1", name: "Ben" } })); await wait(300);
    expect(dialog()).not.toContain("Take “New Lunch” off?");
    expect(dialog()).not.toContain("Take “Lunch” off?");
    expect(team.all("tables")).toHaveLength(1);
    expect(team.all("tables-past")).toHaveLength(0);
    await press("More"); await press("Take it off…");
    expect(dialog()).toContain("Take “New Lunch” off?");
    await press("Keep it");
    expect(team.all("tables")).toHaveLength(1);
  });

  it("comes back with its rows long after Undo is gone, from the list of deleted tables", async () => {
    mine(); await mount(); await takeOff();
    expect(team.all("tables")).toEqual([]);
    await act(() => render(null, root)); await mount(); await wait(60); // Mini was closed since
    await press("Recently deleted tables"); await wait(40);
    expect(dialog()).toContain("Lunch");
    expect(dialog()).toContain("Deleted by you");
    await press("Bring back Lunch"); await wait(40);
    expect([team.all("tables").length, team.all("tables-past").length]).toEqual([1, 0]);
    await press("Close"); await open();
    expect(rows().length).toBe(3);
  });

  it("goes for good with its rows when that is what is wanted, and never when a teammate brought it back first", async () => {
    mine(); await mount(); await takeOff();
    await press("Recently deleted tables"); await wait(40);
    const was = team.all("tables-past")[0]?.value.value;
    await press("Delete Lunch for good"); await act(async () => { team.put("tables", "asha", "t:lunch", was); all("[role=dialog] button").find((b) => name(b) === "Delete Lunch for good")?.click(); }); await wait(40);
    expect([team.all("tables").length, team.all("table-lunch").length]).toEqual([1, 3]);
  });

  it("lets the rows go once a table can no longer be brought back", async () => {
    mine(); team.put("tables", "me1", "t:old1", { ...LUNCH, name: "Old" }); team.put("table-old1", "me1", "r:aaaa", { o: "a", c0: "x" });
    const { name: _n, ...rest } = LUNCH, DAY = 86_400_000;
    team.drop("tables", "t:old1"); team.put("tables-past", "me1", "g.bbbbbbbb", { v: 1, kind: "gone", of: "t:old1", by: { id: "me1", name: "Ben" }, at: Date.now() - 31 * DAY, value: { ...rest, name: "Old" } });
    await mount(); await takeOff();
    expect([team.all("table-old1"), team.all("table-lunch").length]).toEqual([[], 3]);
    expect(team.all("tables-past").map((e) => e.value.of)).toEqual(["t:lunch"]);
  });

  it("is not taken off when no copy could be kept to bring it back", async () => {
    mine(); await mount(); await open(); await press("More"); await press("Take it off…");
    team.state.unreachable = true;
    await press("Take it off"); await wait(40);
    expect(host.toasts.at(-1)?.text).toContain("The table was not taken off.");
    team.state.unreachable = false;
    expect([team.all("tables").length, team.all("table-lunch").length]).toEqual([1, 3]);
  });

  it("offline it is not taken off, neither now nor later, and that is what is said", async () => {
    lunch(); team.put("tables", "me1", "t:lunch", { ...LUNCH, by: { id: "me1", name: "Ben" } });
    await mount(); await open();
    await act(async () => team.setStatus("offline")); await wait();
    await press("More"); await press("Take it off…"); await press("Take it off"); await wait(40);
    expect(host.toasts.at(-1)?.text).toBe("Mini cannot reach your team just now. The table was not taken off.");
    expect([team.all("tables").length, team.all("table-lunch").length]).toEqual([1, 3]);
  });

  it("opens from a teammate's link, and says so when the table is not there any more", async () => {
    lunch(); await mount();
    await act(async () => { for (const f of host.openers) f("lunch"); }); await wait(40);
    expect([host.title, host.linkable]).toEqual(["Lunch", { key: "lunch", title: "Lunch" }]);
    await act(async () => team.drop("tables", "t:lunch")); await wait();
    expect(host.linkable).toBeNull();
    expect([root.textContent?.includes("This table is not in Flat 4 any more."), host.onShow]).toEqual([true, null]);
    await press("All tables");
    expect(root.textContent).toContain("Open a table");
  });

  it("taken off while somebody was away and wrote in it, it says that their words are kept", async () => {
    lunch(); await mount(); await open();
    await act(async () => team.setStatus("offline"));
    await key("ArrowDown"); await key("Enter"); await words("Wild rice"); await key("Enter", field()); await wait(40);
    await act(async () => { team.setStatus("live"); team.drop("tables", "t:lunch"); }); await wait();
    expect(root.textContent).toContain("What you changed while you were offline is kept, and is in the table if somebody brings it back");
    await press("All tables");
    // Nothing waits in another table that goes.
    team.put("tables", "asha", "t:dinner", { ...LUNCH, name: "Dinner" }); await wait();
    await act(async () => { all(".files-open").find((b) => b.textContent?.includes("Dinner"))?.click(); }); await wait(40);
    await act(async () => team.drop("tables", "t:dinner")); await wait();
    expect([root.textContent?.includes("This table is not in Flat 4 any more."), root.textContent?.includes("while you were offline")]).toEqual([true, false]);
  });

  it("does not call a team's table empty that this device never had, and shows it once the team is reached", async () => {
    lunch(); await mount();
    const rowsOf = team.all("table-lunch"); for (const e of rowsOf) team.drop("table-lunch", e.id);
    await act(async () => team.setStatus("offline")); await open();
    expect(root.textContent).toContain("This table was never opened on this device, so its rows are not here yet.");
    expect([grid(), button("Add a row")]).toEqual([null, undefined]);
    await act(async () => { for (const e of rowsOf) team.put("table-lunch", "asha", e.id, e.value); team.setStatus("live"); }); await wait(40);
    expect(rows()[0]).toContain("Dal");
    // Emptied by hand on the way home, it is an empty table and nothing else.
    await act(async () => { team.setStatus("offline"); for (const e of rowsOf) team.drop("table-lunch", e.id); }); await wait(40);
    expect(root.textContent).not.toContain("never opened");
  });

  it("can be linked by somebody who may only look, and a file of one's own can not", async () => {
    lunch(); await mount("viewer"); await openFile();
    expect(host.linkable).toBeNull();
    await act(async () => { for (const f of host.openers) f("lunch"); }); await wait(40);
    expect(host.linkable).toEqual({ key: "lunch", title: "Lunch" });
  });
});
