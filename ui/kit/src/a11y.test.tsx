// @vitest-environment happy-dom
// Kit accessibility and density: sheets are real modal dialogs, tabs follow the keyboard, fields keep their ids, every
// custom control has a focus ring, and the tokens give fingers bigger targets than mice.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Checkbox, Field, IconButton, Segmented, Sheet, Tabs, Toggle, rovingNext } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (vnode: any) => act(() => { render(vnode, root); });
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const tokens = readFileSync("src/tokens.css", "utf8");
const tactile = readFileSync("src/tactile.css", "utf8");

describe("Sheet", () => {
  function Host({ modal, scrim }: { modal?: boolean; scrim?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <div>
        <button id="opener" onClick={() => setOpen(true)}>Open</button>
        {open && <Sheet title="Bot settings" sub="Role and permissions" onClose={() => setOpen(false)} modal={modal} scrim={scrim} footer={<button id="save">Save</button>}><input id="name" /></Sheet>}
      </div>
    );
  }
  it("is a labelled modal dialog that takes focus, keeps Tab inside, closes on Escape and gives focus back", () => {
    mount(<Host />);
    const opener = root.querySelector<HTMLButtonElement>("#opener")!;
    opener.focus();
    act(() => { opener.click(); });
    const sheet = root.querySelector<HTMLElement>(".mini-sheet")!;
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.getAttribute("aria-label")).toBe("Bot settings");
    const sub = sheet.getAttribute("aria-describedby");
    expect(sub && document.getElementById(sub)?.textContent).toBe("Role and permissions");
    expect(document.activeElement?.id).toBe("name"); // the body's first control, not the close button
    root.querySelector<HTMLElement>("#save")!.focus();
    key(document.activeElement!, "Tab");
    expect(sheet.contains(document.activeElement)).toBe(true);
    key(document.activeElement!, "Escape");
    expect(root.querySelector(".mini-sheet")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
  it("can be a non-modal panel, and its scrim closes it", () => {
    mount(<Host modal={false} scrim />);
    act(() => { root.querySelector<HTMLButtonElement>("#opener")!.click(); });
    expect(root.querySelector(".mini-sheet")!.hasAttribute("aria-modal")).toBe(false);
    const scrim = root.querySelector<HTMLElement>(".mini-sheet-scrim")!;
    expect(scrim.getAttribute("aria-hidden")).toBe("true");
    act(() => { scrim.click(); });
    expect(root.querySelector(".mini-sheet")).toBeNull();
  });
});

describe("Tabs and Segmented", () => {
  function Host({ seg }: { seg?: boolean }) {
    const [v, setV] = useState<"a" | "b" | "c">("a");
    const items = [{ value: "a" as const, label: "A" }, { value: "b" as const, label: "B" }, { value: "c" as const, label: "C" }];
    return seg ? <Segmented items={items} value={v} onChange={setV} label="Pick" /> : <Tabs items={items} value={v} onChange={setV} label="Sections" />;
  }
  it("tabs have one tab stop and follow arrow keys, Home and End", () => {
    mount(<Host />);
    const tabs = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    key(tabs()[0]!, "ArrowRight");
    expect(tabs()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    key(tabs()[1]!, "End");
    expect(tabs()[2]!.getAttribute("aria-selected")).toBe("true");
    key(tabs()[2]!, "ArrowRight"); // wraps
    expect(tabs()[0]!.getAttribute("aria-selected")).toBe("true");
    key(tabs()[0]!, "ArrowLeft");
    expect(tabs()[2]!.getAttribute("aria-selected")).toBe("true");
  });
  it("segmented controls take Home and End too", () => {
    mount(<Host seg />);
    const btn = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
    key(btn()[0]!, "End");
    expect(btn()[2]!.getAttribute("aria-selected")).toBe("true");
    key(btn()[2]!, "Home");
    expect(btn()[0]!.getAttribute("aria-selected")).toBe("true");
  });
  it("rovingNext ignores other keys and empty lists", () => {
    expect(rovingNext([{ value: 1 }], 1, "Enter")).toBeUndefined();
    expect(rovingNext([], 1, "ArrowRight")).toBeUndefined();
  });
});

describe("fields and controls", () => {
  it("a field keeps its id across renders and points at its hint or error", () => {
    function Host() {
      const [v, setV] = useState("");
      return <Field label="Name" value={v} onInput={setV} hint="Up to 80 characters" error={v === "!" ? "No symbols" : undefined} />;
    }
    mount(<Host />);
    const input = root.querySelector<HTMLInputElement>("input")!;
    const id = input.id;
    expect(root.querySelector("label")!.getAttribute("for")).toBe(id);
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("Up to 80 characters");
    act(() => { input.value = "!"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(input.id).toBe(id);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("No symbols");
  });
  it("switches, checkboxes and toggle buttons expose state and a focus hook", () => {
    mount(<><Toggle on label="Quiet hours" /><Checkbox checked label="Read only" /><IconButton icon="note" label="Memory" pressed={false} active /></>);
    const sw = root.querySelector<HTMLElement>('[role="switch"]')!;
    expect(sw.classList.contains("mini-switch")).toBe(true);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(root.querySelector(".mini-check > input + .box")).not.toBeNull();
    const ib = root.querySelector<HTMLElement>('button[aria-label="Memory"]')!;
    expect(ib.getAttribute("aria-pressed")).toBe("false");
    expect(ib.dataset.active).toBe("1");
  });
});

describe("density, contrast and motion tokens", () => {
  it("mouse density by default, finger targets under a coarse pointer, safe areas from env()", () => {
    expect(tokens).toMatch(/--hit:\s*28px/);
    // A coarse pointer, unless html says fine; or html[data-pointer="coarse"] (platform.ts, or a host).
    expect(tokens).toMatch(/@media \(pointer: coarse\)\s*\{\s*:root:not\(\[data-pointer="fine"\]\)\s*\{[^}]*--hit:\s*44px[^}]*--icon-hit:\s*40px[^}]*--menu-row:\s*40px/);
    expect(tokens).toMatch(/:root\[data-pointer="coarse"\] \{[^}]*--hit:\s*44px[^}]*--icon-hit:\s*40px[^}]*--menu-row:\s*40px/);
    for (const side of ["top", "right", "bottom", "left"]) expect(tokens).toContain(`--safe-${side}: env(safe-area-inset-${side}, 0px)`);
    expect(tokens).toMatch(/\.btn\{min-height:var\(--hit\)/);
    expect(tokens).toMatch(/\.ib\{width:var\(--icon-hit\);height:var\(--icon-hit\)/);
    expect(tokens).toMatch(/\.mi \{ min-height: var\(--menu-row\)/);
    expect(tactile).toMatch(/:root\[data-pointer="coarse"\] \.mk-swap-ib \{ min-width: var\(--icon-hit\)/);
  });
  it("forced colours, more contrast and reduced motion are all handled", () => {
    expect(tokens).toMatch(/@media \(forced-colors: active\)[\s\S]*outline: 2px solid Highlight !important/);
    expect(tokens).toMatch(/@media \(prefers-contrast: more\)/);
    expect(tokens).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.mini-switch/);
    expect(tokens).toMatch(/\.mini-check > input:focus-visible \+ \.box/);
  });
  it("dialogs and sheets fit a phone screen", () => {
    expect(tokens).toMatch(/@media \(max-width: 560px\)[\s\S]*\.mini-sheet \{[^}]*bottom: 0[^}]*padding-bottom: var\(--bottom-inset\)/);
    expect(tokens).toMatch(/\.mini-dialog \{ --dlg-top: calc\(12 \* var\(--dvh\)\);[^}]*max-height: min\(calc\(76 \* var\(--dvh\)\), calc\(100 \* var\(--dvh\) - var\(--dlg-top\) - 12px - var\(--bottom-inset\)\)\)/);
  });
});
