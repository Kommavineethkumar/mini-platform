// @vitest-environment happy-dom
// The Appearance panel and the column edges in a real DOM: a choice shows at once and is saved as the app's setting.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOOK_COLUMNS } from "../src/core/look";
import { ColumnResizer, LookPanel } from "../src/ui/LookPanel";
import { applyLook } from "../src/ui/look";

/** The value, or the test fails here saying it was missing. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}

let root: HTMLElement;
let saved: Record<string, unknown>[];
const mini = { settings: {}, updateSettings: async (patch: Record<string, unknown>) => { saved.push(patch); return patch; } };
const html = document.documentElement;

beforeEach(() => { root = document.createElement("div"); document.body.append(root); saved = []; applyLook({}); });
afterEach(() => { render(null, root); root.remove(); });

const press = (el: Element | null) => act(() => { (el as HTMLElement).click(); });
const key = (el: Element | null, k: string) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

describe("the Appearance panel", () => {
  it("marks the look in force, and a pick shows at once and is saved", async () => {
    let closed = 0;
    await act(() => { render(<LookPanel mini={mini} onClose={() => { closed++; }} />, root); });
    expect(root.querySelector('[data-look="backdrop:plain"]')?.getAttribute("aria-pressed")).toBe("true");
    await press(root.querySelector('[data-look="backdrop:forest"]'));
    await press(root.querySelector('[data-look="accent:violet"]'));
    expect(saved).toEqual([{ lookBackdrop: "forest" }, { lookAccent: "violet" }]);
    expect(html.dataset.agBackdrop).toBe("forest");
    expect(html.dataset.agAccent).toBe("violet");
    expect(root.querySelector('[data-look="backdrop:forest"]')?.getAttribute("aria-pressed")).toBe("true");
    await key(root.querySelector(".ag-look-pop"), "Escape");
    expect(closed).toBe(1);
  });

  it("returns keyboard focus to the opener on Escape, but not on an outside click", async () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return <>
        <button id="appearance" type="button" aria-label="Appearance" onClick={() => setOpen(true)}>Appearance</button>
        <button id="chat" type="button">Chat</button>
        {open && <LookPanel mini={mini} onClose={() => setOpen(false)} />}
      </>;
    }
    await act(() => render(<Host />, root));
    const opener = must(root.querySelector<HTMLButtonElement>("#appearance"), "#appearance");
    const chat = must(root.querySelector<HTMLButtonElement>("#chat"), "#chat");
    const panel = () => root.querySelector('[role="dialog"][aria-label="Appearance"]');
    opener.focus();
    await press(opener);
    expect(document.activeElement).toBe(panel());
    const choice = must(root.querySelector<HTMLButtonElement>('[data-look="accent:violet"]'), "violet choice");
    choice.focus();
    await key(choice, "Escape");
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener);
    await press(opener);
    await act(() => {
      chat.focus();
      chat.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(chat);
    expect(saved).toEqual([]);
  });

  it("resets every choice and both columns in one save", async () => {
    applyLook({ lookDensity: "roomy", lookListWidth: 300 });
    await act(() => { render(<LookPanel mini={mini} onClose={() => undefined} />, root); });
    const reset = root.querySelector(".ag-look-reset") as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    await press(reset);
    expect(saved[0]).toMatchObject({ lookDensity: "regular", lookListWidth: LOOK_COLUMNS.list.default, lookInspectorWidth: LOOK_COLUMNS.inspector.default });
    expect(html.dataset.agDensity).toBe("regular");
    expect(reset.disabled).toBe(true);
  });
});

describe("a column edge", () => {
  it("restores the saved width when the pointer cancels a resize", async () => {
    const width = LOOK_COLUMNS.list.default;
    await act(() => { render(<ColumnResizer mini={mini} col="list" />, root); });
    const edge = root.querySelector(".ag-resizer") as HTMLElement;
    const pointer = (type: string, clientX: number) => act(() => {
      edge.dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1, button: 0, bubbles: true }));
    });
    await pointer("pointerdown", 100);
    await pointer("pointermove", 132);
    expect(html.style.getPropertyValue("--ag-list-w")).toBe(`${width + 32}px`);
    await pointer("pointercancel", 132);
    expect(saved).toEqual([]);
    expect(html.style.getPropertyValue("--ag-list-w")).toBe(`${width}px`);
    expect(edge.classList.contains("dragging")).toBe(false);

    await pointer("pointerdown", 100);
    await pointer("pointermove", 132);
    await pointer("pointerup", 132);
    expect(saved).toEqual([{ lookListWidth: width + 32 }]);
  });

  it.each(["pointerup", "pointercancel"] as const)("keeps an Agent resize with its starting pointer across another %s", async (foreignEnd) => {
    const width = LOOK_COLUMNS.list.default;
    await act(() => render(<ColumnResizer mini={mini} col="list" />, root));
    const edge = must(root.querySelector<HTMLElement>(".ag-resizer"), ".ag-resizer");
    const pointer = (type: string, pointerId: number, clientX: number) => act(() => {
      edge.dispatchEvent(new PointerEvent(type, { clientX, pointerId, pointerType: "touch", button: 0, bubbles: true }));
    });
    await pointer("pointerdown", 1, 100);
    await pointer("pointermove", 1, 132);
    expect(html.style.getPropertyValue("--ag-list-w")).toBe(`${width + 32}px`);
    await pointer("pointerdown", 2, 250);
    await pointer("pointermove", 2, 300);
    await pointer(foreignEnd, 2, 300);
    expect(edge.classList.contains("dragging")).toBe(true);
    expect(html.style.getPropertyValue("--ag-list-w")).toBe(`${width + 32}px`);
    expect(saved).toEqual([]);

    await pointer("pointermove", 1, 148);
    await pointer("pointerup", 1, 148);
    expect(edge.classList.contains("dragging")).toBe(false);
    expect(saved).toEqual([{ lookListWidth: width + 48 }]);
  });

  it("steps with the arrow keys, stops at its range, and resets on a double-click", async () => {
    await act(() => { render(<ColumnResizer mini={mini} col="list" />, root); });
    const edge = root.querySelector(".ag-resizer") as HTMLElement;
    expect(edge.getAttribute("aria-valuenow")).toBe(String(LOOK_COLUMNS.list.default));
    await key(edge, "ArrowRight");
    expect(saved.at(-1)).toEqual({ lookListWidth: LOOK_COLUMNS.list.default + 16 });
    expect(html.style.getPropertyValue("--ag-list-w")).toBe(`${LOOK_COLUMNS.list.default + 16}px`);
    await key(edge, "Home");
    expect(saved.at(-1)).toEqual({ lookListWidth: LOOK_COLUMNS.list.min });
    await key(edge, "ArrowLeft");
    expect(saved.at(-1)).toEqual({ lookListWidth: LOOK_COLUMNS.list.min });
    await act(() => { edge.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(saved.at(-1)).toEqual({ lookListWidth: LOOK_COLUMNS.list.default });
  });

  it("accumulates arrow presses before repaint without resizing the other column", async () => {
    await act(() => { render(<><ColumnResizer mini={mini} col="list" /><ColumnResizer mini={mini} col="inspector" /></>, root); });
    const list = must(root.querySelector<HTMLElement>('[aria-label="Resize chat list"]'), "chat list resizer");
    const inspector = must(root.querySelector<HTMLElement>('[aria-label="Resize inspector"]'), "inspector resizer");
    const arrow = (edge: HTMLElement, key: string, repeat = false) =>
      edge.dispatchEvent(new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true }));
    await act(() => {
      arrow(list, "ArrowRight");
      arrow(list, "ArrowRight", true);
      arrow(inspector, "ArrowLeft");
      arrow(list, "ArrowRight", true);
    });
    const listBase = LOOK_COLUMNS.list.default;
    const inspectorBase = LOOK_COLUMNS.inspector.default;
    expect(saved).toEqual([
      { lookListWidth: listBase + 16 },
      { lookListWidth: listBase + 32 },
      { lookInspectorWidth: inspectorBase + 16 },
      { lookListWidth: listBase + 48 },
    ]);
    expect(list.getAttribute("aria-valuenow")).toBe(String(listBase + 48));
    expect(inspector.getAttribute("aria-valuenow")).toBe(String(inspectorBase + 16));
    expect(html.style.getPropertyValue("--ag-list-w")).toBe(`${listBase + 48}px`);
    expect(html.style.getPropertyValue("--ag-insp-w")).toBe(`${inspectorBase + 16}px`);
  });

  it("opens Mini's Appearance settings for the theme, and offers nothing where the host has no views", async () => {
    const opened: unknown[] = [];
    let closed = 0;
    await act(() => { render(<LookPanel mini={{ ...mini, ui: { openView: (spec: never) => opened.push(spec) } }} onClose={() => { closed++; }} />, root); });
    const theme = [...root.querySelectorAll("button")].find((b) => b.textContent === "Theme and text size") as HTMLButtonElement;
    await act(() => theme.click());
    expect(opened).toEqual([{ app: "core", view: "settings", params: { section: "appearance" } }]);
    expect(closed).toBe(1);
    await act(() => { render(<LookPanel mini={mini} onClose={() => {}} />, root); });
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Theme and text size")).toBe(false);
  });

  it("grows the other way when the list is on the right, and the inspector mirrors the list", async () => {
    applyLook({ lookSide: "right" });
    await act(() => { render(<><ColumnResizer mini={mini} col="list" /><ColumnResizer mini={mini} col="inspector" /></>, root); });
    const [list, insp] = [...root.querySelectorAll(".ag-resizer")];
    await key(list, "ArrowLeft");
    expect(saved.at(-1)).toEqual({ lookListWidth: LOOK_COLUMNS.list.default + 16 });
    await key(insp, "ArrowRight");
    expect(saved.at(-1)).toMatchObject({ lookInspectorWidth: LOOK_COLUMNS.inspector.default + 16 });
  });
});
