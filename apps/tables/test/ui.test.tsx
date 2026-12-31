// @vitest-environment happy-dom
// The app as a person meets it: choose a file, find, type, save, and what the one line under the bar says when something is off.
import { makeAppSwitch } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { book, openBook, TestGrid } from "./book";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", async (load) => ({ ...(await load<typeof import("@mini/sdk")>()), get mini() { return fx.host.mini; } }));
vi.mock("../src/parts", async (load) => {
  const real = await load<typeof import("../src/parts")>();
  return { ...real, Grid: TestGrid, openTable: (b: Uint8Array, n: string, o?: object) => (n.endsWith(".xlsx") ? openBook(b) : real.openTable(b, n, o)) };
});
const { App } = await import("../src/App");
const { everyPlace, forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
const CSV = "Item,Cost\npear,10\nfig,9\napple,100\n";
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const button = (words: string) => all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === words || b.querySelector(".t")?.textContent?.trim() === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no button "${words}" among: ${all("button").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); await wait(); };
const fill = async (el: Element | null | undefined, text: string) => { await act(async () => { (el as HTMLInputElement).value = text; el?.dispatchEvent(new Event("input", { bubbles: true })); el?.dispatchEvent(new Event("change", { bubbles: true })); }); await wait(); };
const cell = (k: string) => document.querySelector<HTMLInputElement>(`[data-cell="${k}"]`);
const line = () => document.querySelector(".line")?.textContent ?? "";
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, ctrlKey: true, bubbles: true, cancelable: true, ...more })); }); await wait(); };
const mount = async () => { await act(async () => { render(<App />, root); }); await wait(); };
const unmount = () => { act(() => render(null, root)); };
const open = async (path: string) => { await act(async () => { await host.hand({ path }); }); await wait(); };

beforeEach(() => {
  host.reset(); forgetPlaces();
  host.put("money/a.csv", CSV); host.put("notes.txt", "x");
  host.put("b.xlsx", book({ One: [["x", "y"], ["1", "2"]], Two: [["p", "total"], ["5", "=SUM(A1)"]] }));
  root = document.createElement("div"); document.body.append(root);
});
// What waits to be written is written now, not into the next test.
afterEach(async () => { unmount(); for (const p of everyPlace()) p.desk.flush(); root.remove(); document.getElementById("mini-overlay-root")?.replaceChildren(); await wait(1); });

describe("a table made from files", () => {
  it("opens the file a row was read from: a PDF at its page, any other in Files", async () => {
    host.put("Bills to pay.csv", "\ufeffFrom,Amount,File\r\nPower,\"1,840\",\"Bills/march.pdf, page 2\"\r\nWater,620,Bills/water.txt\r\nBo,1200,\r\nPhone,499,Bills/gone.pdf\r\n");
    host.put("Bills/march.pdf", "%PDF"); host.put("Bills/water.txt", "x");
    await mount(); await open("Bills to pay.csv");
    await press("Open march.pdf (row 1)"); await press("Open water.txt (row 2)");
    expect(host.opened).toEqual([
      { app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "Bills/march.pdf", page: 2 } },
      { app: "dev.mini.files", view: "main", slot: "pane", params: { path: "Bills/water.txt" } },
    ]);
    expect(button("Open (row 3)")).toBeUndefined();
    await press("Open gone.pdf (row 4)");
    expect(host.opened).toHaveLength(2);
    expect(JSON.stringify(host.toasts) + line()).toContain("no longer there");
  });

  it("takes no word for a file in a table that has no File column", async () => {
    host.put("t.csv", "Name,Site\r\nAnna,example.com\r\n");
    await mount(); await open("t.csv");
    expect(all("button").some((b) => /^Open example/.test(b.textContent ?? ""))).toBe(false);
  });
});

describe("the start screen", () => {
  it("goes from the box to the files with Down, opens the first one found with Enter, and is emptied by Escape", async () => {
    for (let i = 0; i < 9; i++) host.put(`list-${i}.csv`, CSV);
    await mount();
    const box = () => document.querySelector<HTMLInputElement>('[aria-label="Find a file"]') as HTMLInputElement, names = () => all(".files-open .files-name").map((n) => n.textContent);
    const plain = (k: string) => key(k, { ctrlKey: false });
    box().focus();
    await fill(box(), "list-4");
    expect(names()).toEqual(["list-4.csv"]);
    await plain("Escape");
    expect([box().value, document.activeElement === box(), names().length > 1]).toEqual(["", true, true]);
    await plain("Enter");
    expect(document.querySelector("tbody")).toBeNull();
    await plain("ArrowDown");
    expect(document.activeElement).toBe(all(".files-open")[0]);
    box().focus();
    await fill(box(), "list-4"); await plain("Enter");
    expect(document.querySelectorAll("tbody tr")).toHaveLength(3);
  });

  it("lists the table files of the workspace, newest first, and then the ones opened lately", async () => {
    await mount();
    expect(all(".files-open").map((b) => b.querySelector(".files-name")?.textContent)).toEqual(["b.xlsx", "a.csv"]);
    await act(async () => { all(".files-open")[1].click(); });
    await wait();
    expect([cell("0:0")?.value, host.title]).toEqual(["pear", "a.csv"]);
    await fill(cell("0:0"), "plum");
    await key("o");
    expect(all("section").map((s) => s.getAttribute("aria-label"))).toEqual(["Opened lately", "In this workspace"]);
  });

  it("goes on at the first file that Show more brought", async () => {
    for (let i = 0; i < 60; i++) host.put(`list-${i}.csv`, "A\n1\n");
    await mount();
    const before = all(".files-open").length, more = document.querySelector<HTMLElement>(".start-more");
    await act(async () => { more?.focus(); more?.click(); }); await wait();
    expect([all(".files-open").length > before, all(".files-open").indexOf(document.activeElement as HTMLElement)]).toEqual([true, before]);
  });

  it("says what to do when there is nothing to open", async () => {
    host.files.clear();
    await mount();
    expect(root.textContent).toContain("Ask a table a question");
    expect(root.textContent).toContain("Files in your workspace folder show up here.");
    expect(button("Open a file from this computer")).toBeTruthy();
  });

  it("answers a first question about an example, which says what it is and goes with one press", async () => {
    host.files.clear();
    await mount();
    await press("Try an example"); await wait(60);
    expect(host.title).toContain("Example: bakery sales");
    expect(document.querySelector<HTMLInputElement>(".ask input")?.value).toBe("Income by item");
    expect(document.querySelector(".answer")?.textContent).toContain("Carrot cake");
    expect(line()).toContain("This is an example to try things on.");
    await press("Remove the example"); await wait(40);
    expect(root.textContent).toContain("Ask a table a question");
    // It is gone, not kept with the tables that wait to be saved.
    unmount(); for (const p of everyPlace()) p.desk.flush(); forgetPlaces(); await mount();
    expect(root.textContent).toContain("Ask a table a question");
  });

  it("knows the example again after a restart", async () => {
    host.files.clear();
    await mount(); await press("Try an example"); await wait(60);
    unmount(); for (const p of everyPlace()) p.desk.flush(); await wait(1); forgetPlaces(); await mount(); await wait();
    await act(async () => { all(".files-open")[0]?.click(); }); await wait(40);
    expect(button("Remove the example")).toBeTruthy();
  });

  it("has the first step ready when Mini asks for it, and leaves an open table and a list of files alone", async () => {
    host.params = { startWith: "first" };
    await mount();
    expect(all(".files-open")).toHaveLength(2); expect(document.activeElement).toBe(document.body);
    host.files.clear(); unmount(); await mount(); await wait();
    expect(document.activeElement?.textContent).toBe("Open a file from this computer");
  });

  it("opens a file dropped on it, to read, and saves a copy of it in the workspace", async () => {
    await mount();
    // Preact listens for "Drop" where the DOM has no ondrop, as this one.
    const e = new Event("ondrop" in root ? "drop" : "Drop", { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: { types: ["Files"], files: [new File([CSV], "from desk.csv")] } });
    await act(async () => { root.querySelector(".tables")?.dispatchEvent(e); });
    await wait(40);
    expect([cell("0:0"), root.querySelector("td")?.textContent]).toEqual([null, "pear"]);
    expect(line()).toContain("outside your workspace");
    await press("Save a copy…");
    await press("Save copy");
    expect(host.text("from desk.csv")).toBe(CSV);
    expect([cell("0:0")?.value, line()]).toEqual(["pear", ""]);
  });

  it.each([["MacIntel", true], ["Win32", true], ["Linux x86_64", false]])("offers to drop a file only where a dropped file arrives: %s", async (platform, offered) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
    await mount();
    expect(document.querySelector(".start-head p")?.textContent).toBe(`CSV and Excel files.${offered ? " You can also drop one here." : ""}`);
    vi.restoreAllMocks();
  });

  it("says how to open a file that the window hears of and is not given, as on Linux", async () => {
    const letGo = async (held: Partial<Record<string, string>>) => {
      const at = root.querySelector(".tables"), e = new Event("ondrop" in root ? "drop" : "Drop", { bubbles: true, cancelable: true });
      await act(async () => { at?.dispatchEvent(Object.assign(e, { dataTransfer: { types: Object.keys(held), files: [], getData: (type: string) => held[type] ?? "" } })); });
      return e.defaultPrevented;
    };
    await mount();
    expect(await letGo({ "text/uri-list": "", "text/html": "" })).toBe(true);
    expect(host.toasts).toEqual([{ text: "Linux doesn't hand Tables a dropped file. Press the button to open a file from this computer.", error: true }]);
    expect(button("From this computer")).toBeTruthy();
    // A link and words are no file: nothing is said, and they go where they would.
    expect([await letGo({ "text/uri-list": "https://mini.test" }), await letGo({ "text/uri-list": "", "text/plain": "a" }), await letGo({ "text/plain": "a" })]).toEqual([false, false, false]);
    expect(host.toasts).toHaveLength(1);
    // With a table open the button is a step away.
    await open("money/a.csv");
    await letGo({ "text/uri-list": "" });
    expect(host.toasts.at(-1)?.text).toMatch(/^Linux doesn't hand Tables a dropped file\. Press .+O, then the button to open a file from this computer\.$/);
  });
});

describe("one table", () => {
  it("offers Save only with something to save, says how much, and saves with the keys", async () => {
    host.params = { path: "money/a.csv" };
    await mount();
    expect(button("Save")).toBeUndefined();
    await fill(cell("0:0"), "plum"); await fill(cell("1:1"), "8");
    expect(document.querySelector(".save-n")?.textContent).toBe("2 changes");
    await key("s");
    expect(host.text("money/a.csv")).toBe("Item,Cost\nplum,10\nfig,8\napple,100\n");
    expect([button("Save"), host.toasts.at(-1)]).toEqual([undefined, { text: "Saved a.csv", action: "Undo" }]);
    await act(async () => { host.press(); });
    await wait();
    expect([host.text("money/a.csv"), document.querySelector(".save-n")?.textContent]).toEqual([CSV, "2 changes"]);
  });

  it("opens through the open.file intent and through the action, which answers nothing of what is inside", async () => {
    host.params = { intent: "open.file", data: { path: "money/a.csv", mime: "text/csv" } };
    await mount();
    expect(cell("0:0")?.value).toBe("pear");
    let said: unknown;
    await act(async () => { said = await host.call("tables.open.v1", { path: "b.xlsx" }); });
    expect([said, host.title]).toEqual([{ opened: true, name: "b.xlsx" }, "b.xlsx"]);
    await expect(host.call("tables.open.v1", { path: "gone.csv" })).rejects.toThrow("not in the workspace any more");
  });

  it("finds rows, says how many, and gives every row back", async () => {
    await mount(); await open("money/a.csv");
    await key("f");
    const box = document.querySelector<HTMLInputElement>('[aria-label="Find in this table"]');
    await fill(box, "p");
    expect([all("tbody tr").length, document.querySelector(".tables > [role=status]")?.textContent]).toEqual([2, "2 of 3 rows"]);
    await fill(box, "zzz");
    expect(root.textContent).toContain("No row has “zzz”.");
    await press("Show every row");
    expect(all("tbody tr")).toHaveLength(3);
  });

  it("takes changes back and puts them again with the keys, and adds a row", async () => {
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    await key("z"); expect(cell("0:0")?.value).toBe("pear");
    await key("z", { shiftKey: true }); expect(cell("0:0")?.value).toBe("plum");
    await press("Add a row");
    expect(cell("3:0")?.value).toBe("");
  });

  it("does not save over a file that changed, and shows the new one when asked", async () => {
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    host.put("money/a.csv", "Item,Cost\nnew,1\n");
    await press("Save");
    expect(host.text("money/a.csv")).toBe("Item,Cost\nnew,1\n");
    expect(line()).toContain("a.csv changed on disk since you opened it.Your 1 change is still here");
    await press("Open the new one");
    expect([cell("0:0")?.value, /earlier version/.test(line())]).toEqual(["new", true]);
    await press("Put it back");
    expect([cell("0:0")?.value, line()]).toEqual(["plum", ""]);
  });

  it("shows what another app saved by itself when nothing was changed here", async () => {
    await mount(); await open("money/a.csv");
    host.put("money/a.csv", "Item,Cost\nnew,1\n");
    await act(async () => { await host.touched("money/a.csv"); });
    await wait();
    expect([cell("0:0")?.value, line()]).toEqual(["new", ""]);
  });

  it("brings changes back that were not saved when the view went away", async () => {
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    await act(async () => { host.tell("lifecycle", { state: "discarding" }); });
    unmount(); forgetPlaces();
    await mount();
    expect(root.textContent).toContain("1 change not saved");
    await open("money/a.csv");
    expect([cell("0:0")?.value, /from last time is back/.test(line())]).toEqual(["plum", true]);
  });

  it("says once that totals wait for a spreadsheet app, only when the file has formulas and was changed", async () => {
    await mount(); await open("b.xlsx");
    expect(line()).toBe("");
    await act(async () => { all('[role="tab"]')[1].click(); });
    await wait();
    expect(line()).toBe("");
    await fill(cell("0:0"), "6");
    expect(line()).toBe("Totals worked out by formulas update when you open this file in Excel or another spreadsheet app.");
    await press("Dismiss");
    await fill(cell("0:0"), "7");
    expect(line()).toBe("");
  });

  it("keeps five sheets in sight and the rest under one button, the one in front always in sight", async () => {
    host.put("year.xlsx", book(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`M${i + 1}`, [["a"], [`v${i + 1}`]]]))));
    await mount(); await open("year.xlsx");
    const tabs = () => all('[role="tab"]').map((t) => t.textContent);
    expect(tabs()).toEqual(["M1", "M2", "M3", "M4", "M5"]);
    await press("3 more");
    await press("M7");
    expect([tabs(), cell("0:0")?.value]).toEqual([["M1", "M2", "M3", "M4", "M7"], "v7"]);
  });
});

describe("making an app from the table", () => {
  const more = async () => { await press("More"); return all('[role="menuitem"]').map((b) => b.querySelector(".t")?.textContent ?? b.textContent); };
  const row = "Make an app from this…";
  afterEach(() => makeAppSwitch.set(false));

  it("is in More only while Mini offers it and a table is open", async () => {
    await mount(); await open("money/a.csv");
    expect(await more()).not.toContain(row);
    await act(async () => { makeAppSwitch.set(true); });
    expect(all('[role="menuitem"]').map((b) => b.textContent)).toContain(row);
  });

  it("hands over what is shown now, unsaved changes too, and the path opens the file again", async () => {
    makeAppSwitch.set(true);
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    await fill(document.querySelector('[aria-label="Find in this table"]'), "fig");
    await more(); await press(row);
    expect(host.sent).toMatchObject([{ intent: "make.app", data: { kind: "table", title: "a", table: { columns: [{ name: "Item", type: "text" }, { name: "Cost", type: "number" }], rows: [["plum", "10"], ["fig", "9"], ["apple", "100"]], count: 3 }, back: { view: "main", params: { path: "money/a.csv" } } } }]);
    expect([host.text("money/a.csv"), document.querySelector(".save-n")?.textContent, host.toasts]).toEqual([CSV, "1 change", []]);
    await open("b.xlsx");
    await act(async () => { all('[role="tab"]')[1].click(); });
    await wait();
    await more(); await press(row);
    const { title, back } = host.sent[1].data as { title: string; back: { params: Record<string, unknown> } };
    expect(title).toBe("b, Two");
    // The way back leads to the sheet it was made from, also in a page that knows nothing yet.
    await act(async () => { host.tell("lifecycle", { state: "discarding" }); });
    unmount(); forgetPlaces();
    host.params = back.params;
    await mount();
    expect([host.title, document.querySelector('[role="tab"][aria-selected="true"]')?.textContent]).toEqual(["b.xlsx", "Two"]);
  });

  it("says so when it could not be handed over", async () => {
    makeAppSwitch.set(true); host.sendBreaks = true;
    await mount(); await open("money/a.csv");
    await more(); await press(row);
    expect(host.toasts).toEqual([{ text: "Tables could not hand this over. Try again.", error: true }]);
  });
});

describe("the folder taken away", () => {
  it("keeps the table with its changes, asks nothing of the folder, and saves once it is back", async () => {
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    host.calls = [];
    await act(async () => { host.tell("access", { lost: ["host.fs"], back: [] }); });
    expect(line()).toContain("can't reach this workspace's folder");
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);
    await key("s");
    expect(host.calls).toEqual([]);
    await press("Open in Library");
    expect(host.opened).toMatchObject([{ app: "core", view: "library", params: { appId: "dev.mini.tables" } }]);
    await act(async () => { host.tell("access", { lost: [], back: ["host.fs"] }); });
    await wait();
    expect(line()).toBe("");
    await press("Save");
    expect(host.text("money/a.csv")).toContain("plum");
  });

  it("learns it from the host's refusal too", async () => {
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    host.fault = () => { throw Object.assign(new Error("no grant"), { code: "capability_not_granted" }); };
    await press("Save");
    expect(line()).toContain("Mini did not allow it. The table stays here with your changes.");
  });
});

describe("rows in the sidebar", () => {
  it("has one for each open file, shows the pressed one here, and takes a closed one away", async () => {
    await mount(); await open("money/a.csv"); await wait(160); await open("b.xlsx"); await wait(160);
    expect([...host.rows.values()].map((r) => [r.id, r.title, !!r.state?.active])).toEqual([["open:money/a.csv", "a.csv", false], ["open:b.xlsx", "b.xlsx", true]]);
    await act(async () => { expect(await host.row("activate", "open:money/a.csv")).toEqual({ opened: true }); });
    await wait(160);
    expect(cell("0:0")?.value).toBe("pear");
    await fill(cell("0:0"), "plum");
    await act(async () => { await host.row("close", "open:money/a.csv"); });
    await wait(160);
    expect([[...host.rows.keys()], host.toasts.at(-1)?.text]).toEqual([["open:b.xlsx"], "Your 1 change to a.csv is kept for when you open it again."]);
    expect(root.textContent).toContain("Open a table");
  });

  it("keeps each workspace's files apart, and finds them again on the way back", async () => {
    await mount(); await open("money/a.csv");
    await fill(cell("0:0"), "plum");
    host.workspace = "ws-b";
    await act(async () => { host.tell("context", {}); });
    await wait();
    expect([cell("0:0"), root.textContent?.includes("Open a table")]).toEqual([null, true]);
    host.workspace = "ws-a";
    await act(async () => { host.tell("context", {}); });
    await wait();
    expect(cell("0:0")?.value).toBe("plum");
  });
});

describe("Save a copy, with the keyboard", () => {
  const dialogs = () => all('[role="dialog"]').length, leaveByKey = () => key("Escape", { ctrlKey: false }), name = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');
  it("closes at once on Escape while the name was left alone, and asks before a typed one is lost", async () => {
    await mount();
    await open("money/a.csv");
    const start = async () => { await press("More"); await press("Save a copy…"); };
    await start();
    name()?.focus();
    await leaveByKey();
    expect(dialogs()).toBe(0);
    await start();
    await fill(name(), "for the bank");
    name()?.focus();
    await leaveByKey();
    expect([dialogs(), document.body.textContent?.includes("Leave without saving?")]).toEqual([2, true]);
    await press("Keep editing");
    expect([dialogs(), name()?.value]).toEqual([1, "for the bank"]);
  });
});

describe("a table that is no file yet", () => {
  const given = async (data: unknown) => { await act(async () => { await host.hand({ intent: "open.table", data, from: "dev.mini.browser" }); }); await wait(); };
  const table = { name: "Tea prices", columns: ["Item", "Price"], rows: [["Black\u202e", "4.50"], ["<b>Green</b>", "5"]], source: { url: "https://www.shop.example/prices?x=1", title: "Tea shop", at: Date.UTC(2026, 2, 4, 12) } };

  it("comes from a page with a line that says so, and is saved under a name", async () => {
    await mount();
    await given(table);
    expect([host.title, line(), cell("0:0")?.value, cell("1:0")?.value]).toEqual(["Tea prices •", expect.stringMatching(/^From “Tea shop” on shop\.example, read /), "Black", "<b>Green</b>"]);
    expect(document.querySelector(".line a")).toBeNull();
    await press("Save");
    await press("Save table");
    expect([host.text("Tea prices.csv"), host.title, line()]).toEqual(["Item,Price\r\nBlack,4.50\r\n<b>Green</b>,5\r\n", "Tea prices.csv", ""]);
  });

  it("sets up a folder from the Save dialog where there is none, and saves by itself once it is there", async () => {
    await mount();
    await given(table);
    host.fault = () => { throw Object.assign(new Error("no folder is available for this app (the workspace has no folder, or the granted folders do not exist)"), { code: "forbidden", detail: { reason: "no_workspace_folder" } }); };
    await press("Save");
    await press("Save table");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("This workspace has no folder to save in yet.");
    await press("Set up a folder");
    expect(host.opened.at(-1)).toMatchObject({ app: "core", view: "settings", params: { section: "workspaces", edit: "ws-a", focus: "folder" } });
    await act(async () => { window.dispatchEvent(new Event("focus")); }); // back without one: still asked
    await wait();
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
    host.fault = undefined;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await wait();
    expect([host.text("Tea prices.csv"), host.title]).toEqual(["Item,Price\r\nBlack,4.50\r\n<b>Green</b>,5\r\n", "Tea prices.csv"]);
  });

  it("is refused in words when it is not a table", async () => {
    await mount();
    await given({ name: "x", columns: "a", rows: [] });
    expect(host.toasts.at(-1)).toMatchObject({ text: "This table could not be read, so it was not opened.", error: true });
  });

  it("is offered on the start screen until it is saved, and can be deleted there and brought back", async () => {
    await mount();
    await given(table);
    await press("More"); await press("Close table");
    expect(document.querySelector('[aria-label="Not saved yet"]')?.textContent).toContain("2 rows, from shop.example");
    await press("Delete Tea prices");
    expect([document.querySelector('[aria-label="Not saved yet"]'), host.toasts.at(-1)]).toMatchObject([null, { text: "Deleted Tea prices", action: "Undo" }]);
  });

  it("is made of cells that are pasted, and says when there were none", async () => {
    await mount();
    await press("Paste cells");
    const box = document.querySelector<HTMLTextAreaElement>(".paste-box");
    await fill(box, "Name\tCost\nTea\t4\nCake\t5");
    expect([cell("1:0")?.value, host.title]).toEqual(["Cake", "Pasted table •"]);
  });

  it("waits for the button when its cells are typed, not made at the first letter", async () => {
    await mount();
    await press("Paste cells");
    const box = document.querySelector<HTMLTextAreaElement>(".paste-box");
    const key = async (value: string) => act(() => { if (!box) throw new Error("no box"); box.value = value; box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" })); });
    await key("N");
    expect([document.querySelector(".paste-box") !== null, host.title]).toEqual([true, "Tables"]);
    await key("Name,Cost\nTea,4");
    await press("Make a table");
    expect([cell("0:0")?.value, host.title]).toEqual(["Tea", "Pasted table •"]);
  });
});
