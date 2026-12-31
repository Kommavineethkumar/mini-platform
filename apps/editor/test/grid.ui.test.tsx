// @vitest-environment happy-dom
// "Tables as a grid" (Labs) through the app: the grid edits the tab's own CodeMirror document, so Save, Undo, Diff and the
// disk checks see it, and the switch off leaves a .csv as the text it was.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const TEXT = 'name,owner,amount\n"Desk, oak",Ana,120\nLamp,Bo,30.5\nChair,Ana,80\n';
const mocks = vi.hoisted(() => {
  const listeners = new Set<(s: Record<string, unknown>) => void>();
  return { write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), toastError: vi.fn(), listeners, settings: {} as Record<string, unknown> };
});
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, intents: { send: async () => ({ ok: true }) }, context: { workspace: "ws-grid" }, get settings() { return mocks.settings; },
  on: (name: string, fn: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.listeners.add(fn); return () => { mocks.listeners.delete(fn); }; },
  handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
} }));

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected element is missing"); return x; };
let root: HTMLDivElement, disk: string, mtime: number;
const open = async (name: string) => {
  await vi.waitFor(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { must(root.querySelector<HTMLElement>(`.trow[title="${name}"]`)).click(); });
  await vi.waitFor(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
};
const flip = async (on: boolean) => { mocks.settings = { labsGrid: on }; await act(async () => { for (const fn of [...mocks.listeners]) fn(mocks.settings); }); };
const modeTab = (label: string) => [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label);
const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"))));
const doc = () => editor().state.doc.toString();
const grid = () => must(root.querySelector<HTMLElement>('[role="grid"]'));
const shown = () => [...grid().querySelectorAll("[data-v]")].map((r) => [...r.querySelectorAll("[data-c]")].map((c) => c.textContent));
const key = async (k: string, more: KeyboardEventInit = {}, el: Element = grid()) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); };
const field = () => must(grid().querySelector<HTMLTextAreaElement>("textarea"));
const type = async (text: string, end = "Enter") => { await key(text[0] ?? "x"); field().value = text; await key(end, {}, field()); };
const status = () => must(root.querySelector(".status")).textContent ?? "";
const clip = async (what: "copy" | "cut" | "paste", text = "") => {
  const data = new Map([["text/plain", text]]);
  const e = new Event(what, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => data.get(t) ?? "", setData: (t: string, v: string) => { data.set(t, v); } } });
  await act(async () => { grid().dispatchEvent(e); });
  return data.get("text/plain") ?? "";
};
const ready = async () => { await vi.waitFor(() => expect(root.querySelector('[role="grid"]')).not.toBeNull()); await act(async () => { grid().focus(); }); };

beforeEach(async () => {
  disk = TEXT; mtime = 1; mocks.settings = { labsGrid: true }; mocks.listeners.clear();
  mocks.list.mockResolvedValue([{ name: "items.csv", kind: "file" }, { name: "a.ts", kind: "file" }]);
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: disk.length, mtime }));
  mocks.read.mockImplementation(async (p: string) => (p.endsWith("a.ts") ? "let a = 1;\n" : disk));
  mocks.write.mockReset().mockImplementation(async (_p: string, text: string) => { disk = text; mtime++; });
  mocks.toastError.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); localStorage.clear(); });

it("with the switch off a .csv is text, with no Table and no grid", async () => {
  await flip(false);
  await open("items.csv");
  expect(modeTab("Table")).toBeUndefined();
  expect(root.querySelector('[role="grid"]')).toBeNull();
  expect(root.querySelector(".cm-host.off")).toBeNull();
});

it("opens a .csv as a table, and other files as they were", async () => {
  await open("items.csv"); await ready();
  expect([...grid().querySelectorAll('[role="columnheader"][data-c] .g-tx')].map((h) => h.textContent)).toEqual(["name", "owner", "amount"]);
  expect(shown()).toEqual([["Desk, oak", "Ana", "120"], ["Lamp", "Bo", "30.5"], ["Chair", "Ana", "80"]]);
  expect(modeTab("Table")?.getAttribute("aria-selected")).toBe("true");
  expect(status()).toContain("3 rows · 3 columns");
  await open("a.ts");
  expect(modeTab("Table")).toBeUndefined();
  expect(root.querySelector('[role="grid"]')).toBeNull();
});

it("typing in a cell changes only that cell, Save writes it, and Undo and Redo take it back and forth", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("ArrowDown");
  await type("Lamp, tall");
  expect(doc()).toBe(TEXT.replace("Lamp", '"Lamp, tall"'));
  await key("s", { ctrlKey: true });
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
  expect(disk).toBe(TEXT.replace("Lamp", '"Lamp, tall"'));
  await key("z", { ctrlKey: true });
  expect(doc()).toBe(TEXT);
  expect(grid().querySelector(".g-cell.on")?.textContent).toBe("Lamp");
  await key("z", { ctrlKey: true, shiftKey: true });
  expect(doc()).toContain('"Lamp, tall"');
});

it("Escape leaves a cell as it was, Delete clears it, and Tab walks on", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("F2");
  expect(field().value).toBe("Desk, oak");
  field().value = "nothing"; await key("Escape", {}, field());
  expect(doc()).toBe(TEXT);
  await key("Tab"); await key("Delete");
  expect(doc()).toBe(TEXT.replace("Ana,120", ",120"));
});

it("a CRLF file is saved with CRLF, only its edited cell different", async () => {
  disk = TEXT.replaceAll("\n", "\r\n");
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("Tab");
  await type("Cy");
  await key("s", { ctrlKey: true });
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
  expect(disk).toBe(TEXT.replace("Ana,120", "Cy,120").replaceAll("\n", "\r\n"));
});

it("Diff shows what the table changed, Edit is one press away at the same cell, and an open cell is not lost", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("ArrowDown"); await key("L"); field().value = "Lantern";
  await act(async () => { must(modeTab("Changes")).click(); });
  await vi.waitFor(() => expect(root.querySelector(".diff .add")?.textContent).toContain("Lantern"));
  await act(async () => { must(modeTab("Table")).click(); }); await ready();
  await key("ArrowRight");
  await act(async () => { must(modeTab("Edit")).click(); });
  expect(root.querySelector('[role="grid"]')).toBeNull();
  const at = editor().state.selection.main.head;
  expect(doc().slice(at, at + 2)).toBe("Bo");
  await open("a.ts"); await open("items.csv");
  expect(root.querySelector('[role="grid"]')).toBeNull(); // the choice stays with the open file
});

it("typed text goes in when another file is opened", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("D"); field().value = "Desk";
  await open("a.ts"); await open("items.csv"); await ready();
  expect(doc()).toBe(TEXT.replace('"Desk, oak"', '"Desk"'));
  expect(shown()[0]?.[0]).toBe("Desk");
});

it("the switch flipped while a table is open keeps the text, both ways", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("D"); field().value = "Bench";
  await flip(false);
  expect(root.querySelector('[role="grid"]')).toBeNull();
  expect(doc()).toBe(TEXT.replace('"Desk, oak"', '"Bench"'));
  await flip(true); await ready();
  expect(shown()[0]?.[0]).toBe("Bench");
});

it("sorts and filters as a view only, and an edit in the sorted view lands in its own row", async () => {
  await open("items.csv"); await ready();
  await act(async () => { must(grid().querySelector<HTMLElement>('[aria-label="Sort by amount, small to large"]')).click(); });
  await vi.waitFor(() => { expect(shown().map((r) => r[0])).toEqual(["Lamp", "Chair", "Desk, oak"]); });
  expect(doc()).toBe(TEXT);
  await vi.waitFor(() => { expect(root.querySelector(".g-bar")?.textContent).toContain("The file keeps its own order."); });
  const filter = must(root.querySelector<HTMLInputElement>('[aria-label="Show only rows with this text"]'));
  await act(async () => { filter.value = "ana"; filter.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => { expect(shown().map((r) => r[0])).toEqual(["Chair", "Desk, oak"]); });
  await vi.waitFor(() => { expect(status()).toContain("2 of 3 rows"); });
  expect(root.querySelector('.status [role="status"]')?.textContent).toContain("2 of 3 rows");
  await act(async () => { grid().focus(); });
  await key("Home", { ctrlKey: true });
  await type("Stool");
  expect(doc()).toBe(TEXT.replace("Chair", "Stool"));
  await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent === "Show as in the file")).click(); });
  expect(shown().map((r) => r[0])).toEqual(["Desk, oak", "Lamp", "Stool"]);
});

it("adds and deletes rows and columns from the menu, and sums a selection", async () => {
  await open("items.csv"); await ready();
  await key("End", { ctrlKey: true });
  await key("ArrowUp", { shiftKey: true }); await key("ArrowUp", { shiftKey: true });
  expect(status()).toContain("Sum 230.5 · Average 76.83 · Count 3");
  const choose = async (label: string) => {
    await key("F10", { shiftKey: true });
    await vi.waitFor(() => expect([...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent === label)).toBe(true));
    await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === label)).click(); });
  };
  await choose("Delete 3 rows");
  expect(doc()).toBe("name,owner,amount\n");
  await key("z", { ctrlKey: true });
  await key("Home", { ctrlKey: true });
  await choose("Insert row below");
  expect(doc()).toBe(TEXT.replace("Lamp", ",,\nLamp"));
  await choose("Delete column");
  expect(doc().split("\n")[0]).toBe("owner,amount");
});

it("Undo and Redo of a deleted column keep the table sorted by the same column", async () => {
  await open("items.csv"); await ready();
  await act(async () => { must(grid().querySelector<HTMLElement>('[aria-label="Sort by amount, small to large"]')).click(); });
  await vi.waitFor(() => { expect(shown().map((r) => r[0])).toEqual(["Lamp", "Chair", "Desk, oak"]); });
  const widths = () => [...grid().querySelectorAll<HTMLElement>(".g-head [data-c]")].map((c) => c.style.width), were = widths();
  const sorted = () => must(grid().querySelector('[aria-sort="ascending"]')).textContent;
  await key("Home", { ctrlKey: true });
  await key("F10", { shiftKey: true });
  await vi.waitFor(() => expect([...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent === "Delete column")).toBe(true));
  await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "Delete column")).click(); });
  expect(sorted()).toBe("amount");
  await key("z", { ctrlKey: true });
  expect(doc()).toBe(TEXT);
  expect(sorted()).toBe("amount");
  expect(shown().map((r) => r[0])).toEqual(["Lamp", "Chair", "Desk, oak"]);
  expect(widths()).toEqual(were);
  await key("z", { ctrlKey: true, shiftKey: true });
  expect(sorted()).toBe("amount");
  expect(shown()).toEqual([["Bo", "30.5"], ["Ana", "80"], ["Ana", "120"]]);
});

it("fits a column to its text from the menu, as a double press on its edge does", async () => {
  await open("items.csv"); await ready();
  await key("Home", { ctrlKey: true });
  const width = () => must(grid().querySelector<HTMLElement>('.g-head [data-c="0"]')).style.width;
  const grip = must(grid().querySelector<HTMLElement>('.g-head [data-c="0"] .g-grip'));
  const pointer = async (type: string, clientX: number) => { await act(async () => { grip.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, buttons: 1 }), { pointerType: "mouse", pointerId: 1 })); }); };
  await pointer("pointerdown", 0); await pointer("pointermove", 300); await pointer("pointerup", 300);
  const wide = width();
  await key("F10", { shiftKey: true });
  await act(async () => { must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent === "Fit column to its text")).click(); });
  expect(Number.parseInt(width(), 10)).toBeLessThan(Number.parseInt(wide, 10));
});

it("copies a block and pastes one, making the rows it needs", async () => {
  await open("items.csv"); await ready();
  await key("Home", { ctrlKey: true }); await key("ArrowRight", { shiftKey: true }); await key("ArrowDown", { shiftKey: true });
  expect(await clip("copy")).toBe("Desk, oak\tAna\nLamp\tBo");
  await key("ArrowDown"); await key("ArrowDown"); await key("Home");
  await clip("paste", "Rug\tCy\t15\nMat\tDi\t9\n");
  expect(doc()).toBe(TEXT.replace("Chair,Ana,80", "Rug,Cy,15\nMat,Di,9"));
});

it("a file changed on disk shows its new rows, and what is being typed stays with its row", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("ArrowDown"); await key("L"); field().value = "Lantern";
  disk = TEXT.replace("Lamp", "Shelf,Cy,60\nLamp"); mtime = 9;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(shown()[1]?.[0]).toBe("Shelf"));
  await key("Enter", {}, field());
  expect(doc()).toBe(disk.replace("Lamp", "Lantern"));
});

it("a file whose quotes do not add up opens as text and says why; Table asks again", async () => {
  disk = 'a,b\n1,"open\n';
  await open("items.csv");
  await vi.waitFor(() => expect(root.textContent).toContain("the quotation mark on line 2 is never closed"));
  expect(root.querySelector(".cm-host.off")).toBeNull();
  await act(async () => { editor().dispatch({ changes: { from: doc().length - 1, insert: '"' } }); });
  await act(async () => { must(modeTab("Table")).click(); }); await ready();
  expect(shown()).toEqual([["1", "open"]]);
  expect(root.textContent).not.toContain("never closed");
});

it("an empty file starts with a name typed, or a table pasted", async () => {
  disk = "";
  await open("items.csv"); await ready();
  expect(root.textContent).toContain("Type a column name, or paste a table.");
  await clip("paste", "name\tdue\nAna\tMonday\n");
  expect(doc()).toBe("name,due\nAna,Monday\n");
  expect(shown()).toEqual([["Ana", "Monday"]]);
});

it("an empty file has no bar over its first column, and gets one with its first cell", async () => {
  disk = "";
  await open("items.csv"); await ready();
  expect(root.querySelector(".g-bar")).toBeNull();
  await type("name");
  await vi.waitFor(() => expect(root.querySelector(".g-bar")).not.toBeNull());
});

it("marks the row and the column of the cell in front", async () => {
  await open("items.csv"); await ready();
  await key("ArrowDown"); await key("ArrowRight");
  expect([...grid().querySelectorAll(".g-head .in .g-tx")].map((h) => h.textContent)).toEqual(["owner"]);
  expect([...grid().querySelectorAll(".g-num.in")].map((h) => h.textContent)).toEqual(["1"]);
});
