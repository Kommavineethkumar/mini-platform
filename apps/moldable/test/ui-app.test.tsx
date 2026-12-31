// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { zipFile } from "@mini/bring/zip";
import { EXAMPLE_TITLE, EXAMPLE_VIEW, FIRST_SCRIPT } from "../src/core/samples";
import { App } from "../src/ui/App";
import { click, fakeServices, key, menuItem, mount, must, settle } from "./ui-helpers";

// What the app fetches when it is first used is here already: how long a first read from disk takes is not what is tested.
beforeAll(() => Promise.all([import("../src/ui/Notebook"), import("../src/ui/Examples"), import("../src/ui/Coder"), import("../src/ui/Tools"), import("../src/ui/Inspector"), import("../src/ui/Spotter"), import("@mini/bring/sheet")]), 60_000);

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

async function open(script?: string) {
  const f = fakeServices();
  if (script !== undefined) await f.store.set("play:source", script);
  current = mount(<App services={f.services} />);
  await settle();
  return { ...f, ...current };
}
const editor = () => current!.q("textarea")!;
const panes = () => current!.qa("[data-pane]");
const runKey = (shift = false) => key(editor(), "Enter", { ctrlKey: true, shiftKey: shift });
const typeInto = (el: HTMLElement, value: string) => act(() => { (el as HTMLTextAreaElement).value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("Play", () => {
  it("starts with the first script and runs it with Mod+Enter, saying how long it took", async () => {
    await open();
    expect((editor() as HTMLTextAreaElement).value).toBe(FIRST_SCRIPT);
    runKey();
    await settle();
    expect(current!.q(".mo-result [role='status']")!.textContent).toMatch(/^\s*Done in \d+ ms\.$/);
    await vi.waitFor(() => expect(current!.qa(".mo-peek tbody tr").length).toBe(5));
    expect(current!.q(".mo-peek-foot")!.textContent).toBe("First 5 of 8 rowsInspect");
    expect(current!.q(".mo-dock")).toBeNull();
  });

  it("shows what the script printed", async () => {
    await open('print("hello"); 1 + 1');
    runKey();
    await settle();
    expect(current!.q(".mo-printed")!.textContent).toBe("hello");
    expect(current!.q(".mo-peek-foot code")!.textContent).toBe("2");
  });

  it("Mod+Shift+Enter opens the result in the inspector; the pane is labelled and tabbed", async () => {
    await open("[{ a: 1 }, { a: 2 }]");
    runKey(true);
    await vi.waitFor(() => { expect(panes().length).toBeGreaterThan(0); });
    await settle();
    const pane = panes()[0];
    expect(pane.getAttribute("aria-label")).toBe("Array(2), pane 1 of 1");
    expect(current!.q('.mo-tabs [role="tab"][aria-selected="true"]')!.textContent).toBe("Table");
    expect(current!.qa('.mo-tabs [role="tab"]').map((t) => t.textContent)).toEqual(expect.arrayContaining(["Table", "Items", "Raw", "Meta"]));
  });

  it("a script that calls inspect() opens it without asking", async () => {
    await open("inspect({ x: 1 }); 5");
    runKey();
    await settle();
    expect(panes()).toHaveLength(1);
  });

  it("shows the kept script once Mini answers, when it could not be read at first", async () => {
    const f = fakeServices();
    await f.store.set("play:source", "6 * 7");
    const get = f.store.get.bind(f.store);
    let away = true;
    f.store.get = (async (name: string) => { if (away) throw Object.assign(new Error("Mini is not answering."), { code: "network_error" }); return get(name); }) as typeof f.store.get;
    current = mount(<App services={f.services} />);
    await settle();
    expect(current.q("textarea")).toBeNull();
    away = false;
    await vi.waitFor(() => expect((current!.q("textarea") as HTMLTextAreaElement | null)?.value).toBe("6 * 7"), { timeout: 5000 });
  });

  it("keeps the text across a visit to another surface", async () => {
    await open("1");
    const area = editor() as HTMLTextAreaElement;
    area.value = "42";
    act(() => { area.dispatchEvent(new Event("input", { bubbles: true })); });
    key(area, "2", { altKey: true, code: "Digit2" });
    await settle();
    key(current!.q("textarea") ?? current!.host, "1", { altKey: true, code: "Digit1" });
    await settle();
    expect((editor() as HTMLTextAreaElement).value).toBe("42");
  });

});

describe("errors", () => {
  it("replace the result with the debugger: message, frames, locals and the marked line", async () => {
    await open("function f(n) {\n  const k = 5;\n  return n.x;\n}\nf(null)");
    runKey();
    await settle();
    expect(current!.q(".mo-result")).toBeNull();
    expect(current!.q('[role="alert"]')!.textContent).toContain("Script stopped: Cannot read properties of null");
    expect(current!.q('[role="alert"]')!.textContent).toContain("Line 3.");
    const frames = current!.qa('[aria-label="Frames"] [role="option"]');
    expect(frames.map((f) => f.textContent)).toEqual(["fline 3", "(top level)line 5"]);
    expect(current!.qa(".mo-debugger [role='option']").some((o) => o.textContent?.startsWith("k"))).toBe(true);
    expect(current!.q(".mo-debugger .mo-line[aria-current]")!.textContent).toContain("return n.x;");
    expect(current!.q(".mo-editor-gutter .err")!.textContent).toBe("3");
    click(frames[1]);
    expect(current!.q(".mo-debugger .mo-line[aria-current]")!.textContent).toContain("f(null)");
  });

  it("keep what the script printed before it stopped, and leave that out when it printed nothing", async () => {
    await open('console.log("Best city", "Pune");\nprint([1, 2]);\nnull.x');
    runKey();
    await settle();
    expect(current!.q('[role="alert"]')!.textContent).toContain("Line 3.");
    expect(current!.q(".mo-debugger .mo-printed")!.textContent).toBe("Best city Pune\nArray(2)");
    current!.unmount();
    await open("null.x");
    runKey();
    await settle();
    expect(current!.q(".mo-debugger")).not.toBeNull();
    expect(current!.q(".mo-debugger .mo-printed")).toBeNull();
  });

  it("offers Copy error from the debugger's More, and Run runs again", async () => {
    const { services } = await open("null.x");
    runKey();
    await settle();
    click(must(current).q('.mo-debugger button[aria-label="More"]'));
    click(menuItem("Copy error"));
    await settle();
    expect(services.copy).toHaveBeenCalledWith(expect.stringContaining("Cannot read properties of null"));
    expect(current!.q('.mo-sr[role="status"]')!.textContent).toBe("Copied.");
    expect(must(current).byText(".mo-debugger button", "Run again")).toBeUndefined();
    runKey();
    await settle();
    expect(current!.q('[role="alert"]')).not.toBeNull();
  });

  it("brings back an earlier script, and saves the one in the editor as a notebook page", async () => {
    await open("// Sum\n1 + 1");
    runKey();
    await settle();
    typeInto(editor(), "// Product\n2 * 3");
    await settle();
    const more = () => click(must(must(current).q('.mo-toolbar button[aria-label="More"]')));
    more();
    click(menuItem("Sum"));
    await settle();
    expect((editor() as HTMLTextAreaElement).value).toBe("// Sum\n1 + 1");
    more();
    expect(menuItem("Sum")).toBeUndefined();
    expect(menuItem("Product")).not.toBeUndefined();
    click(menuItem("Save as a notebook page"));
    await settle();
    await vi.waitFor(() => expect(must(current).q("article")?.getAttribute("aria-label")).toBe("Sum"));
  });

  it("lists all the scripts it keeps, the older ones after one more press", async () => {
    const { store } = await open("// Now\n0");
    current?.unmount();
    await store.set("play:history", Array.from({ length: 9 }, (_, i) => `// Script ${i}\n${i}`));
    current = mount(<App services={{ ...fakeServices().services, store }} />);
    await settle();
    click(must(must(current).q('.mo-toolbar button[aria-label="More"]')));
    expect(menuItem("Script 5")).not.toBeUndefined();
    expect(menuItem("Script 8")).toBeUndefined();
    click(menuItem("3 more…"));
    await settle();
    expect(document.activeElement?.textContent).toContain("Script 6");
    click(menuItem("Script 8"));
    await settle();
    expect((editor() as HTMLTextAreaElement).value).toBe("// Script 8\n8");
  });

  it("opens a data file as an object, and says the name scripts can use", async () => {
    await open("1");
    const pick = async (name: string, text: string) => {
      const input = must(must(current).q("[data-data-file]")) as HTMLInputElement;
      Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      await settle();
    };
    await pick("Orders 2026.csv", "id,total\n7,12.5\n8,3");
    const play = () => must(must(current).q(".mo-play")).textContent;
    expect(play()).toContain("Orders 2026.csv is open. Scripts can use it as orders2026.");
    await vi.waitFor(() => expect(must(current).qa(".mo-pane tbody tr").map((r) => r.textContent)).toEqual(["712.5", "83"]));
    await pick("bad.json", "{");
    expect(play()).toContain("Couldn't open bad.json. The file is not valid JSON.");
    await pick("Orders.ods", "PK\u0003\u0004\u0000junk");
    expect(play()).toContain("Couldn't open Orders.ods. Play can’t read this kind of spreadsheet. Save it as .xlsx or CSV"); expect(play()).not.toContain("is open");
  });

  it("opens cells pasted from a spreadsheet, and puts them in the script when asked", async () => {
    await open("1 + 1");
    const script = () => must(must(current).q("textarea.mo-editor-input")) as HTMLTextAreaElement;
    const paste = async (cells: string) => {
      script().setSelectionRange(5, 5);
      const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => cells } });
      await act(async () => { script().dispatchEvent(e); });
      await settle();
      return e.defaultPrevented;
    };
    expect(await paste("just words")).toBe(false);
    expect(await paste("City\tSold\nOslo\t12\nRome\t7")).toBe(true);
    const play = () => must(must(current).q(".mo-play"));
    expect(play().textContent).toContain("Your pasted table is open, 2 rows. Scripts can use it as pasted.");
    expect(script().value).toBe("1 + 1");
    await vi.waitFor(() => expect(must(current).qa(".mo-pane tbody tr").map((r) => r.textContent)).toEqual(["Oslo12", "Rome7"]));
    // The next one keeps the first.
    await paste("A\tB\nx\ty");
    expect(play().textContent).toContain("1 row. Scripts can use it as pasted2.");
    click([...play().querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Paste as text instead"));
    await settle();
    expect(script().value).toBe("1 + 1A\tB\nx\ty");
    await vi.waitFor(() => expect(document.activeElement).toBe(script()));
  });

  it("opens the table of an Excel file, and says why when it can't", async () => {
    const sheet = (rows: string[][]) => `<worksheet><sheetData>${rows.map((r) => `<row>${r.map((c) => `<c t="str"><v>${c}</v></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`;
    const book = zipFile([
      ["xl/workbook.xml", '<workbook xmlns:r="r"><sheets><sheet name="May" r:id="a"/><sheet name="June" r:id="b"/></sheets></workbook>'],
      ["xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>'],
      ["xl/worksheets/sheet1.xml", sheet([["City", "Total"], ["Oslo", "12.5"], ["Rome", "3"]])],
      ["xl/worksheets/sheet2.xml", sheet([["City", "Total"], ["Bergen", "7"]])],
    ]);
    await open("1");
    const pick = async (name: string, bytes: Uint8Array) => {
      const input = must(must(current).q("[data-data-file]")) as HTMLInputElement;
      Object.defineProperty(input, "files", { configurable: true, value: [new File([bytes as BlobPart], name)] });
      await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    };
    const play = () => must(must(current).q(".mo-play")).textContent;
    await pick("Sales.xlsx", book);
    await vi.waitFor(() => expect(play()).toContain("The sheet “May” of Sales.xlsx is open, not its other one. Scripts can use it as sales."));
    await vi.waitFor(() => expect(must(current).qa(".mo-pane tbody tr").map((r) => r.textContent)).toEqual(["Oslo12.5", "Rome3"]));
    await pick("Old.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0]));
    await vi.waitFor(() => expect(play()).toContain("Couldn't open Old.xls. This is an older Excel file, or one with a password."));
  });

  it("keeps what was typed after a paste when its cells go into the script after all", async () => {
    await open("1 + 1");
    const script = () => must(must(current).q("textarea.mo-editor-input")) as HTMLTextAreaElement;
    const type = async (value: string) => { await act(async () => { script().value = value; script().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
    const paste = async () => {
      script().setSelectionRange(5, 5);
      await act(async () => { script().dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "A\tB\nx\ty" } })); });
      await settle();
    };
    const asText = async () => { click(must(current).qa(".mo-play button").find((b) => b.textContent === "Paste as text instead")); await settle(); };
    await paste(); await type("1 + 1\npasted.length"); await asText();
    expect(script().value).toBe("1 + 1A\tB\nx\ty\npasted.length");
    // Another script altogether: they stand at its end.
    await type("1 + 1"); await paste(); await type("table(pasted2)\n"); await asText();
    expect(script().value).toBe("table(pasted2)\nA\tB\nx\ty");
  });

  it("says that a table closed with Moldable when a script misses it, and what to do", async () => {
    const { store } = await open("pasted.length");
    await store.set("play:tables", [{ name: "sales", file: "Sales.csv" }]);
    const script = () => must(must(current).q("textarea.mo-editor-input")) as HTMLTextAreaElement, note = () => must(current).q(".mo-debugger .mo-note")?.textContent ?? "";
    const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "City\tSold\nOslo\t12\nRome\t7" } });
    await act(async () => { script().dispatchEvent(e); }); await settle();
    runKey(); await settle();
    expect(must(current).q(".mo-debugger")).toBeNull();
    const kept = await store.get("play:tables");
    expect(kept).toEqual([{ name: "pasted", file: "" }]);
    // Mini was closed: another view on the same store, and nothing in memory.
    must(current).unmount();
    const f = fakeServices();
    await f.store.set("play:source", "pasted.length + sales.length"); await f.store.set("play:tables", [{ name: "pasted", file: "" }, { name: "sales", file: "Sales.csv" }]);
    current = mount(<App services={f.services} />); await settle();
    runKey(); await settle();
    expect(note()).toBe("Your pasted table was open as pasted, and closed with Moldable. Copy it and paste it here again, then run the script.");
    await typeInto(script(), "sales.length"); runKey(); await settle();
    expect(note()).toContain("Sales.csv was open as sales, and closed with Moldable."); expect(must(current).q(".mo-debugger .mo-note button")?.textContent).toBe("Open a data file…");
    await typeInto(script(), "sale.length"); runKey(); await settle();
    expect(must(current).q(".mo-debugger")?.textContent).not.toContain("closed with Moldable");
  });

  it("opens pasted JSON records the same way, but not where the script waits for a value", async () => {
    await open("1 + 1");
    const script = () => must(must(current).q("textarea.mo-editor-input")) as HTMLTextAreaElement;
    const json = '[{"city": "Oslo", "sold": 12}, {"city": "Rome", "sold": 7}]';
    const paste = async (at: number) => {
      script().setSelectionRange(at, at);
      const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => json } });
      await act(async () => { script().dispatchEvent(e); });
      await settle();
      return e.defaultPrevented;
    };
    expect(await paste(3)).toBe(false); // after "1 +"
    expect(await paste(5)).toBe(true);
    const play = () => must(must(current).q(".mo-play"));
    expect(play().textContent).toContain("Your pasted table is open, 2 rows. Scripts can use it as pasted.");
    await vi.waitFor(() => expect(must(current).qa(".mo-pane tbody tr").map((r) => r.textContent)).toEqual(["Oslo12", "Rome7"]));
    click([...play().querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Paste as text instead"));
    await settle();
    expect(script().value).toBe(`1 + 1${json}`);
  });

  it("Print and Clear live in the toolbar's More", async () => {
    await open('print("hello"); 1 + 1');
    const toolbar = () => must(must(current).q(".mo-toolbar"));
    const buttons = () => [...toolbar().querySelectorAll<HTMLElement>("button")];
    expect(buttons().map((b) => b.textContent)).not.toContain("Print");
    expect(buttons().map((b) => b.textContent)).not.toContain("Clear");
    expect(buttons().filter((b) => (b as HTMLButtonElement).disabled)).toHaveLength(0);
    click(toolbar().querySelector<HTMLElement>('button[aria-label="More"]'));
    expect(menuItem("Clear result")).toBeUndefined();
    click(menuItem("Run and print"));
    await settle();
    expect(must(must(current).q(".mo-printed")).textContent).toBe("hello");
    click(toolbar().querySelector<HTMLElement>('button[aria-label="More"]'));
    click(menuItem("Clear result"));
    await settle();
    expect(must(current).q(".mo-result")).toBeNull();
    key(editor(), "p", { ctrlKey: true });
    await settle();
    expect(must(must(current).q(".mo-printed")).textContent).toBe("hello");
  });

  it("Variables shows a count only above 0", async () => {
    await open("const a = 1; a");
    const summary = () => must(must(current).q(".mo-vars summary")).textContent;
    expect(summary()).toBe("Variables");
    runKey();
    await settle();
    expect(summary()).toMatch(/^Variables \(\d+\)$/);
  });
});

describe("inspector dock", () => {
  async function openRaw() {
    await open("[{ a: 1 }, { a: 2 }]");
    runKey(true);
    await settle();
    // A list of records opens on Table; these tests walk the tree in Raw.
    click(current!.byText('.mo-tabs [role="tab"]', "Raw"));
    await settle();
  }
  const rows = (pane: number) => panes()[pane].querySelectorAll<HTMLElement>('[role="row"]');

  it("activating an item opens a new pane to the right and moves focus there", async () => {
    await openRaw();
    key(rows(0)[0], "Enter");
    await settle();
    expect(panes().map((p) => p.getAttribute("aria-label"))).toEqual(["Array(2), pane 1 of 2", "0: { a }, pane 2 of 2"]);
    expect(document.activeElement).toBe(panes()[1]);
    expect(current!.q('nav[aria-label="Inspector path"]')!.textContent).toBe("Array(2)0: { a }");
  });

  it("activating in pane 1 again replaces the pane on its right, unless that pane is pinned", async () => {
    await openRaw();
    key(rows(0)[0], "Enter");
    await settle();
    key(rows(0)[1], "Enter");
    await settle();
    expect(panes()).toHaveLength(2);
    expect(panes()[1].getAttribute("aria-label")).toContain("1: { a }");

    click(must(panes()[1]).querySelector<HTMLElement>('button[aria-label="More"]'));
    click(menuItem("Keep this pane open"));
    key(rows(0)[0], "Enter");
    await settle();
    expect(panes()).toHaveLength(3);
  });

  it("Alt+W closes the pane and focus goes to its left neighbour; Alt+Left moves between panes", async () => {
    await openRaw();
    key(rows(0)[0], "Enter");
    await settle();
    key(panes()[1], "ArrowLeft", { altKey: true, code: "ArrowLeft" });
    expect(document.activeElement).toBe(panes()[0]);
    key(panes()[1], "w", { altKey: true, code: "KeyW" });
    await settle();
    expect(panes()).toHaveLength(1);
    expect(document.activeElement).toBe(panes()[0]);
  });

  it("the dock head has no second Hide inspector", async () => {
    await openRaw();
    expect(must(must(current).q(".mo")).getAttribute("data-layout")).toBe("right");
    expect(must(current).qa('button[aria-label="Hide inspector"]')).toHaveLength(1);
    expect(must(current).q('.mo-dock-head button[aria-label="Hide inspector"]')).toBeNull();
    click(must(current).q('button[aria-label="Hide inspector"]'));
    await settle();
    expect(must(current).q(".mo-dock")).toBeNull();
    expect(must(current).q('button[aria-label="Show inspector"]')).not.toBeNull();
  });

  it("is a full layer with Back on narrow containers, and the surface is hidden behind it", async () => {
    const original = globalThis.ResizeObserver;
    let notify: (width: number) => void = () => {};
    globalThis.ResizeObserver = class { constructor(cb: ResizeObserverCallback) { notify = (w) => cb([{ contentRect: { width: w } } as ResizeObserverEntry], this); } observe() {} disconnect() {} unobserve() {} };
    try {
      await open("[1]");
      act(() => notify(500));
      runKey(true);
      await settle();
      expect(current!.q(".mo")!.getAttribute("data-layout")).toBe("full");
      expect(current!.q("main")!.hidden).toBe(true);
      click(current!.byText("button", "Back"));
      await settle();
      expect(current!.q("main")!.hidden).toBe(false);
      act(() => notify(800));
      expect(current!.q(".mo")!.getAttribute("data-layout")).toBe("bottom");
    } finally { globalThis.ResizeObserver = original; }
  });
});

describe("navigation", () => {
  it("Alt+2 switches to the Notebook and announces it; Alt+1 returns", async () => {
    await open();
    const selected = () => current!.q('header [role="tab"][aria-selected="true"]')!.textContent;
    expect(selected()).toBe("Play");
    key(editor(), "2", { altKey: true, code: "Digit2" });
    await settle();
    expect(selected()).toBe("Notebook");
    expect(current!.q("main")!.getAttribute("aria-label")).toBe("Notebook");
    expect(current!.q('.mo-sr[role="status"]')!.textContent).toBe("Notebook");
  });

  it("Mod+K opens the spotter while focus is inside the app", async () => {
    await open();
    key(editor(), "k", { metaKey: true });
    await vi.waitFor(() => { expect(current!.q('[role="dialog"]')).not.toBeNull(); });
  });

  it("F6 moves focus from the surface to the navigation and on", async () => {
    await open("1");
    runKey(true);
    await settle();
    editor().focus();
    key(editor(), "F6");
    expect(document.activeElement?.closest("[data-region]")?.getAttribute("data-region")).toBe("dock");
    key(document.activeElement as HTMLElement, "F6");
    expect(document.activeElement?.closest("[data-region]")?.getAttribute("data-region")).toBe("nav");
  });
});

describe("Coach", () => {
  const coach = () => current!.q(".mo-coach")?.textContent ?? "";
  const run = async () => { click(current!.q(".mo-toolbar")!.querySelectorAll<HTMLElement>("button")[1]); await settle(); };

  it("opens a working example view with one press, then one changed word makes it the person's own", async () => {
    const { services, store } = await open();
    expect(coach()).toContain("For people who write a little JavaScript.");
    click(current!.byText(".mo-coach button", "Open an example view"));
    await settle();
    expect((editor() as HTMLTextAreaElement).value).toBe(EXAMPLE_VIEW);
    // The chart is what the pane shows, with nothing else to press.
    expect(current!.q('.mo-tabs [role="tab"][aria-selected="true"]')!.textContent).toBe(EXAMPLE_TITLE);
    expect(coach()).toContain('change "status" to "customer"');
    expect(store.data.get("play:history")).toEqual([EXAMPLE_VIEW]);

    typeInto(editor(), EXAMPLE_VIEW.replace('by = "status"', 'by = "customer"'));
    await settle();
    await run();
    expect(services.session.listTools()).toHaveLength(1);
    expect(coach()).toContain("That view is yours");
    click(current!.byText(".mo-coach button", "Done"));
    await settle();
    expect(current!.q(".mo-coach")).toBeNull();
  });

  it("makes room once a script of the person's own has run, and stays gone", async () => {
    const { store } = await open();
    typeInto(editor(), "[1, 2].mapp((n) => n)");
    await settle();
    await run();
    expect(current!.q(".mo-coach")).not.toBeNull(); // it stopped: the way in is still of use
    typeInto(editor(), "[1, 2].map((n) => n * 2)");
    await settle();
    await run();
    expect(current!.q(".mo-coach")).toBeNull();
    expect(store.data.get("coach")).toMatchObject({ dismissed: true });
  });

  it("asks whether a near name was meant, and puts it right and runs it with one press", async () => {
    await open();
    typeInto(editor(), "const rows = [1, 2];\nrows.mapp((n) => n * 2)");
    await settle();
    await run();
    expect(current!.q(".mo-debugger")!.textContent).toContain("Did you mean map?");
    click(current!.byText(".mo-debugger button", "Change it and run"));
    await settle();
    expect((editor() as HTMLTextAreaElement).value).toBe("const rows = [1, 2];\nrows.map((n) => n * 2)");
    expect(current!.q(".mo-debugger")).toBeNull();
    expect(current!.q('[role="alert"]')).toBeNull();
  });

  it("keeps the script the example takes the place of", async () => {
    const { store } = await open();
    typeInto(editor(), "1 + 1");
    await settle();
    click(current!.byText(".mo-coach button", "Open an example view"));
    await settle();
    expect(store.data.get("play:history")).toEqual([EXAMPLE_VIEW, "1 + 1"]);
  });

  it("Skip dismisses it for good", async () => {
    const { store } = await open();
    click(current!.byText(".mo-coach button", "Skip"));
    await settle();
    expect(current!.q(".mo-coach")).toBeNull();
    expect(store.data.get("coach")).toEqual({ dismissed: true });
  });

  it("stays away once dismissed in an earlier session", async () => {
    const f = fakeServices();
    await f.store.set("coach", { dismissed: true });
    current = mount(<App services={f.services} />);
    await settle();
    expect(current.q(".mo-coach")).toBeNull();
  });

  it("Load sample notebook loads it and goes to the Notebook", async () => {
    const { services } = await open();
    click(current!.byText(".mo-coach button", "Load sample notebook"));
    await settle();
    expect(services.loadSample).toHaveBeenCalledOnce();
    expect(current!.q('header [role="tab"][aria-selected="true"]')!.textContent).toBe("Notebook");
  });
});
