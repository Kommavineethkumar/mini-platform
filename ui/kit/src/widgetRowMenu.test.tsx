// @vitest-environment happy-dom
// The other things to do with a row (`items[].more`, widgetRowMenu.tsx): its button, its menu, and the card it may sit in.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Popover } from "./components";
import { WidgetBody, type WgAction, type WgData } from "./widgets";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });

const later: WgAction = { id: "a.due.v1", label: "Move to tomorrow", icon: "clock", input: { id: "t1" }, done: "Moved", undo: { id: "a.due.v1" } };
const data: WgData = { kind: "list", items: [
  { id: "t1", title: "Send the invoice", action: { id: "a.done.v1", label: "Done", icon: "check" }, more: [later, { id: "a.start.v1", label: "Start", icon: "no-such-icon" }] },
  { id: "t2", title: "Read" },
] };
const get = <T extends Element>(sel: string): T => { const el = document.querySelector<T>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
const press = (el: HTMLElement) => act(() => { el.click(); });
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

describe("a row's More menu", () => {
  it("has one button on a row that has more to do, named for the row, and none where nothing may be pressed", () => {
    act(() => render(<WidgetBody data={data} act={{ run: () => true }} />, root));
    const all = root.querySelectorAll("button.wv-etc");
    expect(all).toHaveLength(1);
    expect(all[0]?.getAttribute("aria-label")).toBe("More for Send the invoice");
    expect(all[0]?.getAttribute("aria-haspopup")).toBe("menu");
    act(() => render(<WidgetBody data={data} />, root));
    expect(root.querySelector(".wv-etc, [data-etc]")).toBeNull();
  });

  it("runs what was picked with everything the app gave it, and closes", async () => {
    const run = vi.fn(async (_a: WgAction) => true);
    act(() => render(<WidgetBody data={data} act={{ run }} />, root));
    press(get("button.wv-etc"));
    expect(get("button.wv-etc").getAttribute("aria-expanded")).toBe("true");
    expect(rows().map((r) => r.textContent)).toEqual(["Move to tomorrow", "Start"]);
    await act(async () => { rows()[0]?.click(); });
    expect(run).toHaveBeenCalledExactlyOnceWith(later);
    expect(rows()).toHaveLength(0);
  });

  it("says which day a move means after its label, quietly", () => {
    const hinted: WgData = { kind: "list", items: [{ title: "Read", more: [{ ...later, label: "Move to next week", hint: "Mon 28 Dec" }] }] };
    act(() => render(<WidgetBody data={hinted} act={{ run: () => true }} />, root));
    press(get("button.wv-etc"));
    expect(rows()[0]?.querySelector(".mi-sub")?.textContent).toContain("Mon 28 Dec");
    expect(rows()[0]?.textContent).toBe("Move to next week, Mon 28 Dec");
    press(rows()[0] as HTMLElement);
  });

  it("opens by a right click on the row, which no card behind it hears, and by the context-menu key", () => {
    const heard = vi.fn();
    root.addEventListener("contextmenu", heard);
    act(() => render(<WidgetBody data={data} act={{ run: () => true }} />, root));
    const at = (n: number, o: MouseEventInit) => { const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, ...o }); act(() => { root.querySelectorAll(".wv-title")[n]?.dispatchEvent(e); }); return e; };
    expect(at(0, { clientX: 40, clientY: 50 }).defaultPrevented).toBe(true);
    expect(rows()).toHaveLength(2);
    press(rows()[1] as HTMLElement);
    at(0, {});
    expect(rows()).toHaveLength(2);
    press(rows()[1] as HTMLElement);
    expect(heard).not.toHaveBeenCalled();
    expect(at(1, { clientX: 1, clientY: 1 }).defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledOnce();
    root.removeEventListener("contextmenu", heard);
  });

  it("stands over the card it was opened from, which stays open when the menu closes", () => {
    const closed = vi.fn();
    act(() => render(<Popover x={10} y={10} role="dialog" modal label="Tasks" onClose={closed}><WidgetBody data={data} act={{ run: () => true }} /></Popover>, root));
    press(get("button.wv-etc"));
    expect(closed).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(rows()).toHaveLength(0);
    expect(closed).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(closed).toHaveBeenCalledOnce();
  });
});
