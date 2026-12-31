// @vitest-environment happy-dom
// The form controls (controls.tsx) in a real DOM, and the stylesheet rules that make the browser's own controls safe.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Checkbox, ColorField, DateField, FilePicker, NumberField, Radio, Range, Select, SubNav, TextArea, TimeField, rangePercent, stepNumber } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "controls.css"), "utf8");
const tokens = readFileSync(join(here, "tokens.css"), "utf8");

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });
const mount = (ui: preact.ComponentChild) => act(() => { render(ui, root); });
const q = <T extends Element>(sel: string) => { const el = root.querySelector<T>(sel); if (!el) throw new Error(`missing ${sel}`); return el; };
const type = (el: HTMLInputElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("Range", () => {
  it("is a native range input named by its label, with the filled share in --p", () => {
    mount(<Range label="Volume" value={25} min={0} max={200} onInput={() => {}} />);
    const r = q<HTMLInputElement>("input.mini-range");
    expect(r.type).toBe("range");
    expect(root.querySelector("label")?.getAttribute("for")).toBe(r.id);
    expect(r.style.getPropertyValue("--p")).toBe("12.5%");
    expect(q("output").textContent).toBe("25");
  });
  it("reports numbers, not text", () => {
    const seen: unknown[] = [];
    function Host() { const [v, setV] = useState(10); return <Range ariaLabel="Size" value={v} onInput={(n) => { seen.push(n); setV(n); }} />; }
    mount(<Host />);
    type(q("input.mini-range"), "40");
    expect(seen).toEqual([40]);
    expect(q("output").textContent).toBe("40");
  });
  it("formats the shown value and gives assistive technology the same text; can hide it; disables", () => {
    mount(<Range ariaLabel="Zoom" value={150} min={50} max={300} format={(v) => `${v}%`} disabled />);
    const r = q<HTMLInputElement>("input.mini-range");
    expect(q("output").textContent).toBe("150%");
    expect(r.getAttribute("aria-valuetext")).toBe("150%");
    expect(r.disabled).toBe(true);
    mount(<Range ariaLabel="Zoom" value={1} showValue={false} />);
    expect(root.querySelector("output")).toBeNull();
  });
  it("clamps the filled share", () => {
    expect(rangePercent(-5, 0, 10)).toBe(0);
    expect(rangePercent(15, 0, 10)).toBe(100);
    expect(rangePercent(3, 5, 5)).toBe(0);
  });
});

describe("NumberField", () => {
  it("leaves 1.0 and -0 as they are typed, on the way to 1.05 and -0.5", () => {
    let set: (n: number | null) => void = () => {};
    function Host() { const [v, setV] = useState<{ n: number | null }>({ n: null }); set = (n) => setV({ n }); return <NumberField ariaLabel="n" value={v.n} step={0.01} onInput={(n) => setV({ n })} />; }
    mount(<Host />);
    const box = q<HTMLInputElement>("input");
    for (const [first, rest] of [["1.0", "5"], ["-0", ".5"], ["0.0", "5"]] as const) {
      type(box, first);
      expect(box.value).toBe(first);
      type(box, box.value + rest);
      expect(box.value).toBe(first + rest);
    }
    act(() => set(7));
    expect(box.value).toBe("7");
    act(() => set(null));
    expect(box.value).toBe("");
  });
  it("is a .inp number input; an empty field is null", () => {
    const seen: unknown[] = [];
    mount(<NumberField label="Retries" value={3} min={0} max={9} onInput={(v) => seen.push(v)} />);
    const i = q<HTMLInputElement>("input.inp");
    expect(i.type).toBe("number");
    type(i, "7");
    type(i, "");
    expect(seen).toEqual([7, null]);
  });
  it("steps with themed buttons inside the bounds, and disables a button at its bound", () => {
    const seen: unknown[] = [];
    function Host() { const [v, setV] = useState<number | null>(8); return <NumberField ariaLabel="n" value={v} min={0} max={9} steppers onInput={(n) => { seen.push(n); setV(n); }} />; }
    mount(<Host />);
    const [dec, inc] = [...root.querySelectorAll<HTMLButtonElement>(".mini-num-steps button")];
    act(() => inc.click());
    expect(seen).toEqual([9]);
    expect(q<HTMLButtonElement>('button[aria-label="Increase"]').disabled).toBe(true);
    act(() => dec.click());
    expect(seen).toEqual([9, 8]);
  });
  it("steps without float noise and starts an empty field at the minimum", () => {
    expect(stepNumber(0.1, 1, 0.2)).toBe(0.3);
    expect(stepNumber(5, 1, 1, 0, 5)).toBe(5);
    expect(stepNumber(null, 1, 1, 2, 9)).toBe(2);
    expect(stepNumber(null, -1, 1, 0, 9)).toBe(0);
  });
  it("tells the unit with the number, for somebody who cannot see it at the end of the box", () => {
    mount(<NumberField label="Due after" value={7} unit="days" hint="From the day it is sent" />);
    const said = q("input").getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(said).toEqual(["days", "From the day it is sent"]);
    mount(<NumberField label="Count" value={7} />);
    expect(q("input").hasAttribute("aria-describedby")).toBe(false);
  });
  it("shows a unit and an error with role alert", () => {
    mount(<NumberField label="Wait" value={5} unit="min" error="Too long" />);
    expect(q(".mini-num-unit").textContent).toBe("min");
    expect(q('[role="alert"]').textContent).toBe("Too long");
    expect(q("input").getAttribute("aria-invalid")).toBe("true");
    expect(q("input").getAttribute("aria-describedby")?.split(" ")).toContain(q('[role="alert"]').id);
  });
});

describe("DateField and TimeField", () => {
  it("keep the native input and its ISO value", () => {
    const seen: string[] = [];
    mount(<><DateField label="Due" value="2026-12-09" onInput={(v) => seen.push(v)} /><TimeField label="At" value="09:30" onInput={(v) => seen.push(v)} /></>);
    const [d, t] = [...root.querySelectorAll<HTMLInputElement>("input.inp.mini-datetime")];
    expect(d.type).toBe("date");
    expect(t.type).toBe("time");
    expect(d.value).toBe("2026-12-09");
    type(t, "10:15");
    expect(seen).toEqual(["10:15"]);
  });
  it("are named, bounded and can be invalid", () => {
    mount(<DateField ariaLabel="Start" value="" min="2026-01-01" max="2026-12-31" invalid />);
    const d = q<HTMLInputElement>("input");
    expect(d.getAttribute("aria-label")).toBe("Start");
    expect(d.min).toBe("2026-01-01");
    expect(d.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("ColorField", () => {
  it("is a colour input with the hex written beside it", () => {
    const seen: string[] = [];
    mount(<ColorField label="Accent" value="#3366ff" onInput={(v) => seen.push(v)} />);
    const c = q<HTMLInputElement>("input.mini-color");
    expect(c.type).toBe("color");
    expect(q("output").textContent).toBe("#3366FF");
    type(c, "#ff0000");
    expect(seen).toEqual(["#ff0000"]);
  });
});

describe("FilePicker", () => {
  it("opens the file dialog from a kit button and shows the name or the empty text", () => {
    mount(<FilePicker label="Attachment" accept=".pdf" fileNames={[]} />);
    const input = q<HTMLInputElement>("input.mini-file-in");
    const click = vi.spyOn(input, "click");
    expect(q(".mini-file-n").textContent).toBe("No file chosen");
    act(() => q<HTMLButtonElement>("button").click());
    expect(click).toHaveBeenCalledOnce();
    expect(input.accept).toBe(".pdf");
    expect(input.getAttribute("aria-hidden")).toBe("true");
    expect(input.tabIndex).toBe(-1);
    mount(<FilePicker ariaLabel="Files" multiple fileNames={["a.txt", "b.txt"]} />);
    expect(q("button").textContent).toBe("Choose files");
    expect(q(".mini-file-n").textContent).toBe("2 files");
  });
  it("says on its button what the file is for: a form can hold two of them", () => {
    mount(<FilePicker label="Logo" buttonLabel="Choose a picture" />);
    expect(q("button").getAttribute("aria-label")).toBe("Choose a picture, Logo");
    mount(<FilePicker ariaLabel="Backup file" />);
    expect(q("button").getAttribute("aria-label")).toBe("Choose file, Backup file");
    mount(<FilePicker buttonLabel="Add photos" />);
    expect(q("button").hasAttribute("aria-label")).toBe(false);
  });
  it("hands over the chosen files", () => {
    const got: File[][] = [];
    mount(<FilePicker ariaLabel="File" onFiles={(f) => got.push(f)} />);
    const input = q<HTMLInputElement>("input.mini-file-in");
    const file = new File(["x"], "x.txt");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(got[0][0]).toBe(file);
  });
  it("disables the button", () => {
    mount(<FilePicker ariaLabel="File" disabled />);
    expect(q<HTMLButtonElement>("button").disabled).toBe(true);
  });
});

describe("TextArea, Select", () => {
  it("TextArea has no inline resize (the grip is off unless resizable)", () => {
    mount(<><TextArea ariaLabel="a" value="" /><TextArea ariaLabel="b" value="" resizable /></>);
    const [a, b] = [...root.querySelectorAll<HTMLTextAreaElement>("textarea")];
    expect(a.style.resize).toBe("");
    expect(a.hasAttribute("data-resizable")).toBe(false);
    expect(b.hasAttribute("data-resizable")).toBe(true);
    expect(css).toMatch(/textarea\.inp\s*\{[^}]*resize:\s*none/);
  });
  it("Select draws no chevron of its own: the kit rule for select.inp draws it once", () => {
    mount(<Select label="L" value="a" options={[{ value: "a", label: "A" }]} onChange={() => {}} />);
    expect(root.querySelector("svg")).toBeNull();
    expect(q("select").className).toBe("inp");
  });
  it("Select popup renders the themed Listbox instead of a native select", () => {
    mount(<Select popup label="L" value="a" options={[{ value: "a", label: "A" }]} onChange={() => {}} />);
    expect(root.querySelector("select")).toBeNull();
    expect(root.querySelector("button.mini-listbox")).not.toBeNull();
  });
});

describe("stylesheet rules", () => {
  it("every select.inp loses the browser arrow and gets the token chevron", () => {
    const rule = css.match(/select\.inp\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toMatch(/appearance:\s*none/);
    expect(rule).toMatch(/-webkit-appearance:\s*none/);
    expect(rule).toMatch(/var\(--muted\)/);
  });
  it("the placeholder is --muted so it holds 4.5:1 on every pack's field", () => {
    expect(css).toMatch(/\.inp::placeholder[^}]*color:\s*var\(--muted\)/);
  });
  it("native checkboxes, radios and ranges take the theme accent", () => {
    expect(css).toMatch(/input\[type="checkbox"\][^{]*input\[type="radio"\][^{]*input\[type="range"\][^{]*\{\s*accent-color:\s*var\(--accent\)/);
  });
  it("date and time pickers are drawn from tokens, and the scheme drives color-scheme", () => {
    expect(css).toMatch(/calendar-picker-indicator[^}]*var\(--muted\)/s);
    expect(css).toMatch(/--picker-icon/);
    expect(tokens).toMatch(/:root:not\(\.dark\)[^}]*color-scheme:\s*light/);
    expect(tokens).toMatch(/\.dark\s*\{\s*color-scheme:\s*dark/);
  });
  it("the slider has a track, a fill, a thumb, a focus ring and a disabled state for both engines", () => {
    for (const part of ["::-webkit-slider-runnable-track", "::-webkit-slider-thumb", "::-moz-range-track", "::-moz-range-progress", "::-moz-range-thumb"]) expect(css).toContain(part);
    expect(css).toMatch(/\.mini-range:focus-visible::-webkit-slider-thumb[^}]*var\(--focus-ring\)/);
    expect(css).toMatch(/\.mini-range:disabled/);
  });
  it("a chip that is a control and the switch reach --hit-sm without changing the drawn size", () => {
    expect(css).toMatch(/\.chip:not\(\.mini-chip\):is\([^)]*button[^)]*\)::after[^}]*var\(--hit-sm\)/);
    expect(css).toMatch(/\.mini-switch::before[^}]*var\(--hit-sm\)/);
  });
  it("a checkbox and a radio row are --hit-sm tall to press, through a band the label owns, not a taller box", () => {
    expect(css).toMatch(/\.mini-check::before, \.mini-radio::before \{[^}]*position: absolute[^}]*var\(--hit-sm\)/);
  });
  it("the picker icon has its own reserved strip, so it never sits over the last segment (the M of AM)", () => {
    const rule = (sel: string) => css.match(new RegExp(`${sel.replace(/[[\]().*+?^${}|]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    // the input pads its right side by the strip, and the strip is built from tokens
    expect(rule('.inp[type="date"], .inp[type="time"], .inp[type="datetime-local"], .inp[type="month"], .inp[type="week"]')).toMatch(/padding-right:\s*var\(--picker-room\)/);
    expect(css).toMatch(/--picker-room:\s*calc\(var\(--sp-25\) \+ var\(--picker-w\) \+ var\(--sp-2\)\)/);
    // a day or time box in a row never shrinks to the width of its label
    expect(css).toContain('.inp:is([type="date"], [type="time"]) { min-width: var(--picker-natural); }');
    // the button is taken out of the flow into that strip, not left to share the line with the text
    expect(css).toMatch(/::-webkit-calendar-picker-indicator\s*\{[^}]*position:\s*absolute/);
    // and the edit area is limited to the content width left of the strip
    expect(css).toMatch(/::-webkit-datetime-edit\s*\{[^}]*max-width:\s*100cqw[^}]*overflow:\s*hidden/);
    expect(css).not.toMatch(/margin:\s*0 -3px 0 auto/);
  });
});

describe("Checkbox as a field's control", () => {
  it("passes its id and input to the caller, so a label and a focus call reach the real input", () => {
    const root = document.createElement("div"); document.body.appendChild(root);
    let got: HTMLInputElement | null = null;
    act(() => { render(<Checkbox id="pf_x" inputRef={(el) => { got = el; }} checked={false} onChange={() => {}} label="Yes" />, root); });
    const input = present(root.querySelector<HTMLInputElement>("input"));
    expect(input.id).toBe("pf_x");
    expect(got).toBe(input);
    root.remove();
  });
});

describe("TextArea", () => {
  it("keeps text a program reads as typed: mono turns the engine's spelling and dash/quote substitution off", () => {
    // A browser's element has a `spellcheck` property and Preact writes through it; this DOM has none, and Preact
    // would then drop a `false` attribute. Give the element the property the engines have, for this test only.
    const seen: boolean[] = [];
    Object.defineProperty(HTMLTextAreaElement.prototype, "spellcheck", { configurable: true, get: () => seen.at(-1) ?? true, set: (v: boolean) => { seen.push(v); } });
    mount(<TextArea ariaLabel="Mermaid text" mono value="" />);
    const code = q<HTMLTextAreaElement>("textarea");
    expect(seen).toEqual([false]);
    expect(code.getAttribute("autocorrect")).toBe("off");
    expect(code.getAttribute("autocapitalize")).toBe("off");
    mount(<TextArea ariaLabel="Notes" value="" />);
    const prose = q<HTMLTextAreaElement>("textarea");
    expect(seen.at(-1)).not.toBe(false);
    expect(prose.hasAttribute("autocorrect")).toBe(false);
    delete (HTMLTextAreaElement.prototype as { spellcheck?: boolean }).spellcheck;
  });
});

describe("Radio group", () => {
  it("shares one name so the browser gives the group one Tab stop and arrows within it; a disabled radio cannot be chosen", () => {
    const pick = vi.fn();
    mount(<div role="radiogroup">
      <Radio name="size" checked label="Small" onChange={() => pick("s")} />
      <Radio name="size" checked={false} label="Medium" disabled onChange={() => pick("m")} />
      <Radio name="size" checked={false} label="Large" onChange={() => pick("l")} />
    </div>);
    const inputs = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(inputs.map((i) => i.name)).toEqual(["size", "size", "size"]);
    expect(inputs.map((i) => i.disabled)).toEqual([false, true, false]);
    // Native radios skip a disabled member on arrow keys and when tabbing into the group; what the kit owns is that the
    // input is really disabled (not just dimmed), so neither a click on it nor on its label chooses it.
    act(() => { inputs[1].click(); });
    act(() => { present(inputs[1].closest("label")).click(); });
    expect(pick).not.toHaveBeenCalled();
    act(() => { inputs[2].click(); });
    expect(pick).toHaveBeenCalledWith("l");
  });
});

describe("SubNav", () => {
  const items: ({ group: string } | { value: "a" | "b" | "c"; label: string; icon: string })[] = [
    { group: "First" }, { value: "a", label: "A", icon: "file" }, { value: "b", label: "B", icon: "file" },
    { group: "Second" }, { value: "c", label: "C", icon: "file" },
  ];
  const rows = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-subnav-items > .row")];
  const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

  it("with roving on, the selected row is the one Tab stop and arrows move focus past headers without choosing", () => {
    const onChange = vi.fn();
    mount(<SubNav items={items} value="b" onChange={onChange} roving />);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    rows()[1].focus();
    press(rows()[1], "ArrowDown");
    expect(document.activeElement).toBe(rows()[2]);
    press(rows()[2], "ArrowDown");
    expect(document.activeElement).toBe(rows()[0]);
    press(rows()[0], "End");
    expect(document.activeElement).toBe(rows()[2]);
    press(rows()[2], "Home");
    expect(document.activeElement).toBe(rows()[0]);
    press(rows()[0], "ArrowUp");
    expect(document.activeElement).toBe(rows()[2]);
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement?.classList.contains("sec")).toBe(false);
    act(() => { rows()[2].click(); });
    expect(onChange).toHaveBeenCalledWith("c");
  });

  it("with roving on and nothing selected, the first row is the Tab stop", () => {
    mount(<SubNav items={items} value={"z" as "a"} onChange={() => {}} roving />);
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it("with roving off, every row stays its own Tab stop and arrows do nothing", () => {
    const onChange = vi.fn();
    mount(<SubNav items={items} value="b" onChange={onChange} />);
    expect(rows().every((r) => !r.hasAttribute("tabindex"))).toBe(true);
    rows()[1].focus();
    press(rows()[1], "ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("brings the open page's row into sight in a short window, and leaves a row in sight where it is", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const at = rows().indexOf(this as HTMLButtonElement);
      return (at < 0 ? new DOMRect(0, 0, 200, 50) : new DOMRect(0, at * 30, 200, 30)) as DOMRect;
    });
    mount(<SubNav items={items} value="a" onChange={() => {}} />);
    const nav = present(root.querySelector("nav"));
    expect(nav.scrollTop).toBe(0);
    mount(<SubNav items={items} value="c" onChange={() => {}} />);
    expect(nav.scrollTop).toBe(70);
    rect.mockRestore();
  });
});
