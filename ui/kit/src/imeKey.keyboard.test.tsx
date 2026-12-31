// @vitest-environment happy-dom
// The Return that ends a word written with an input method, as WebKit sends it: after the composition, with `isComposing` false.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { MenuItem, Popover, useFocusScope } from "./index";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => { render(null, root); }); });
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => { el.dispatchEvent(e); });
  return e;
};
const field = () => { const f = document.createElement("input"); root.append(f); return f; };

describe("a key that belongs to a word still being written", () => {
  it("says so to every listener, also where the engine only leaves the old key code", () => {
    const f = field();
    let saved = 0;
    f.addEventListener("keydown", (e) => { if (!e.isComposing && e.key === "Enter") saved++; });
    press(f, "Enter", { keyCode: 229 });
    expect(saved).toBe(0);
    press(f, "Enter", { keyCode: 13 });
    expect(saved).toBe(1);
    f.remove();
  });
  it("Escape takes back the word and closes nothing around the box", () => {
    let closed = 0;
    act(() => { render(<form onKeyDown={(e) => { if (e.key === "Escape") closed++; }}><input id="words" /></form>, root); });
    const f = document.getElementById("words") as HTMLInputElement;
    press(f, "Escape", { isComposing: true });
    press(f, "Escape", { keyCode: 229 });
    expect(closed).toBe(0);
    press(f, "Escape", { keyCode: 27 });
    expect(closed).toBe(1);
  });
  it("leaves dead keys and chords as they are: they may be shortcuts", () => {
    const f = field();
    expect(press(f, "Dead", { keyCode: 229, altKey: true }).isComposing).toBe(false);
    expect(press(f, "Enter", { keyCode: 229, metaKey: true }).isComposing).toBe(false);
    f.remove();
  });
});

describe("a field in a menu", () => {
  const menu = () => {
    act(() => { render(<Popover x={0} y={0} onClose={() => {}}><input id="find" /><input id="n" type="number" /><textarea id="note" /><MenuItem>One</MenuItem><MenuItem>Two</MenuItem></Popover>, root); });
    const go = (id: string) => { const f = document.getElementById(id) as HTMLElement; f.focus(); return f; };
    return { go, at: () => document.activeElement?.id || document.activeElement?.textContent };
  };
  it("keeps the keys that choose a word, and those that move in what was typed", () => {
    const { go, at } = menu();
    press(go("find"), "ArrowDown", { isComposing: true });
    expect(at()).toBe("find");
    press(go("find"), "ArrowDown", { keyCode: 229 });
    expect(at()).toBe("find");
    for (const key of ["Home", "End"]) { expect(press(go("find"), key).defaultPrevented).toBe(false); expect(at()).toBe("find"); }
    for (const id of ["n", "note"]) { press(go(id), "ArrowDown"); expect(at()).toBe(id); }
    // From a filter Down goes to the rows, as it always has.
    press(go("find"), "ArrowDown");
    expect(at()).toBe("One");
  });
});

describe("a menu opened from a row of another", () => {
  function Menu({ id }: { id: string }) {
    const ref = useRef<HTMLDivElement>(null);
    useFocusScope(ref, { menu: true, autofocus: false });
    return <div ref={ref} role="menu" class="mini-menu">{["a", "b", "c"].map((r) => <button key={r} type="button" role="menuitem" id={id + r}>{id + r}</button>)}</div>;
  }
  it("has the arrows and the letters to itself", () => {
    act(() => { render(<><Menu id="under" /><Menu id="over" /></>, root); });
    document.getElementById("overa")?.focus();
    press(document.activeElement as Element, "ArrowDown");
    expect(document.activeElement?.id).toBe("overb");
    press(document.activeElement as Element, "ArrowDown");
    expect(document.activeElement?.id).toBe("overc");
    press(document.activeElement as Element, "u");
    expect(document.activeElement?.id).toBe("overc");
  });
});
