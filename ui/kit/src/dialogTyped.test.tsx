// @vitest-environment happy-dom
// A form in a dialog: the ways out that come by accident ask before what was typed is lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Button, Dialog, Field } from "./components";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0)); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });

function Host({ start = "" }: { start?: string }) {
  const [open, setOpen] = useState(false);
  return <div><button type="button" id="opener" onClick={() => setOpen(true)}>Open</button>{open && <Form start={start} onClose={() => setOpen(false)} />}</div>;
}
function Form({ start, onClose }: { start: string; onClose: () => void }) {
  const [name, setName] = useState(start);
  return <Dialog title="Add a thing" typed={[name]} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}><Field label="Name" value={name} onInput={setName} autoFocus /></Dialog>;
}

const dialogs = () => root.querySelectorAll('[role="dialog"]').length;
const input = () => root.querySelector("input")!;
const opener = () => root.querySelector<HTMLButtonElement>("#opener")!;
const pressEscape = () => act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const type = (v: string) => act(() => { input().value = v; input().dispatchEvent(new Event("input", { bubbles: true })); });
const press = (label: string) => act(() => { [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)!.click(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const open = (start?: string) => { act(() => { render(<Host start={start} />, root); }); opener().focus(); act(() => { opener().click(); }); };

describe("a dialog that is told what its form holds", () => {
  it("closes at once while nothing was typed, or when what was typed was put back", () => {
    open("Lamp");
    pressEscape();
    expect(dialogs()).toBe(0);
    act(() => { opener().click(); });
    type("Lamps");
    type("Lamp");
    pressEscape();
    expect(dialogs()).toBe(0);
    expect(document.activeElement).toBe(opener());
  });

  it("asks on Escape, on the ✕ and on a press beside it, and Escape goes back to the form with its text", () => {
    open();
    type("Washing machine");
    for (const out of [pressEscape, () => press("Close"), () => act(() => { root.querySelector<HTMLElement>(".dialog-backdrop, .mini-scrim, [class*=scrim]")!.click(); })]) {
      out();
      expect(dialogs()).toBe(2);
      expect(root.textContent).toContain("Leave without saving?");
      expect(root.querySelectorAll('[role="dialog"]')[1]!.contains(document.activeElement)).toBe(true);
      pressEscape();
      expect(dialogs()).toBe(1);
      expect(input().value).toBe("Washing machine");
      expect(root.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true);
    }
  });

  it("goes back to what opened the form once it is discarded, and Cancel never asks", async () => {
    open();
    type("Washing machine");
    pressEscape();
    press("Discard");
    await settle();
    expect(dialogs()).toBe(0);
    expect(document.activeElement).toBe(opener());
    act(() => { opener().click(); });
    type("Sofa");
    press("Cancel");
    expect(dialogs()).toBe(0);
  });

  it("does not ask in a form it changed to from a list, until something in it changed", () => {
    const shut = vi.fn();
    const draw = (typed?: boolean | null) => act(() => { render(<Dialog title="Rules" typed={typed} onClose={shut}><input /></Dialog>, root); });
    for (const list of [undefined, null, false]) {
      draw(list);
      draw(false);
      input().focus();
      pressEscape();
      expect(dialogs()).toBe(1);
      expect(shut).toHaveBeenCalledTimes(1);
      draw(true);
      pressEscape();
      expect(dialogs()).toBe(2);
      expect(shut).toHaveBeenCalledTimes(1);
      act(() => { render(null, root); });
      shut.mockClear();
    }
  });

  it("tells the shell while something typed is not saved, so that quitting asks first, and when that is over", () => {
    const said: unknown[] = [];
    vi.stubGlobal("parent", { postMessage: (m: { type: string; on?: boolean }) => { if (m.type === "unsaved") said.push(m.on); } });
    open();
    expect(said).toEqual([]);
    type("Wash");
    type("Washing machine");
    expect(said).toEqual([true]);
    pressEscape();
    press("Discard");
    type("");
    expect(said).toEqual([true, false]);
    press("Cancel");
    expect(said).toEqual([true, false]);
  });
});
