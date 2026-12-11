// @vitest-environment happy-dom
// Chip in a real DOM: what each variant renders, its states and names, the keys that remove it, where focus goes after,
// and a stylesheet that takes every value from a token.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { ICONS } from "../icons";
import { stripHooks } from "../testing/lookHooks";
import { Chip, ChipGroup, type ChipTone } from "./chip";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "chip.css"), "utf8");
const tokens = readFileSync(join(here, "..", "tokens.css"), "utf8");

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (node: preact.ComponentChild) => act(() => { render(node, root); });
const key = (k: string, target: EventTarget) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { target.dispatchEvent(ev); }); return ev; };
const click = (el: Element) => act(() => { (el as HTMLElement).click(); });
const chip = () => root.querySelector<HTMLElement>(".mini-chip")!;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("Chip variants", () => {
  it("is a static span sized by its text when it has no action", () => {
    mount(<Chip icon="tag">design</Chip>);
    const c = chip();
    expect(c.tagName).toBe("SPAN");
    expect(c.className).toBe("chip mini-chip");
    expect(c.hasAttribute("data-static")).toBe(true);
    expect(c.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(c.querySelector(".mini-chip-t")?.textContent).toBe("design");
    expect(c.querySelector("button")).toBeNull();
  });

  it("names an icon-only static chip from a visually hidden span, never aria-label on a span", () => {
    mount(<Chip icon="lock" label="Private" />);
    expect(chip().hasAttribute("aria-label")).toBe(false);
    expect(chip().querySelector(".sr-only")?.textContent).toBe("Private");
  });

  it("reads a static chip once by its label: the visible body is aria-hidden, and describedBy reaches the span", () => {
    mount(<Chip label="Private notes" describedBy="why">Private</Chip>);
    const hidden = chip().querySelector(".mini-chip-v")!;
    expect(hidden.getAttribute("aria-hidden")).toBe("true");
    expect(hidden.querySelector(".mini-chip-t")?.textContent).toBe("Private");
    expect(chip().querySelector(".sr-only")?.closest("[aria-hidden]")).toBeNull();
    expect(chip().getAttribute("aria-describedby")).toBe("why");
    mount(<Chip onRemove={() => {}} label="Design tag">Design</Chip>);
    expect(chip().querySelector(".mini-chip-body .mini-chip-v")?.getAttribute("aria-hidden")).toBe("true");
    mount(<Chip>Plain</Chip>);
    expect(chip().querySelector("[aria-hidden='true'] .mini-chip-t")).toBeNull();
  });

  it("shows the check when pressed even with an icon, so an icon toggle is not colour alone either", () => {
    const icons = () => [...chip().querySelectorAll("svg")].map((s) => s.innerHTML);
    mount(<Chip icon="tag" pressed onClick={() => {}}>Tagged</Chip>);
    expect(icons()).toEqual([ICONS.check, ICONS.tag]);
    mount(<Chip icon="tag" pressed={false} onClick={() => {}}>Tagged</Chip>);
    expect(icons()).toEqual([ICONS.tag]);
  });

  it("describes a chip that opens something with expanded and haspopup, as Button does, and takes a style", () => {
    mount(<Chip onClick={() => {}} expanded={false} haspopup="menu" style={{ maxWidth: "50%" }}>Tabs</Chip>);
    expect(chip().getAttribute("aria-expanded")).toBe("false");
    expect(chip().getAttribute("aria-haspopup")).toBe("menu");
    expect(chip().style.maxWidth).toBe("50%");
    mount(<Chip onClick={() => {}} onRemove={() => {}} expanded haspopup="dialog">Ana</Chip>);
    const main = root.querySelector(".mini-chip-main")!;
    expect(main.getAttribute("aria-expanded")).toBe("true");
    expect(main.getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("is a toggle button with aria-pressed, and shows a check when on so the state is not colour alone", () => {
    const flip = vi.fn();
    mount(<Chip pressed={false} onClick={flip}>Mine</Chip>);
    expect(chip().tagName).toBe("BUTTON");
    expect(chip().getAttribute("type")).toBe("button");
    expect(chip().getAttribute("aria-pressed")).toBe("false");
    expect(chip().querySelector("svg")).toBeNull();
    click(chip());
    expect(flip).toHaveBeenCalledTimes(1);
    mount(<Chip pressed onClick={flip}>Mine</Chip>);
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(chip().querySelector("svg")).not.toBeNull();
  });

  it("toggles with the caller's state on click, Enter and Space (native button)", () => {
    function Host() { const [on, setOn] = useState(false); return <Chip pressed={on} onClick={() => setOn(!on)}>#ideas</Chip>; }
    mount(<Host />);
    click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    click(chip());
    expect(chip().getAttribute("aria-pressed")).toBe("false");
  });

  it("is a plain action button without aria-pressed when it only has onClick", () => {
    const run = vi.fn();
    mount(<Chip onClick={run} icon="sparkle" title="Run /summarise">/summarise</Chip>);
    expect(chip().tagName).toBe("BUTTON");
    expect(chip().hasAttribute("aria-pressed")).toBe(false);
    expect(chip().getAttribute("title")).toBe("Run /summarise");
    click(chip());
    expect(run).toHaveBeenCalled();
  });

  it("writes tone and size as data attributes, leaving the defaults off", () => {
    mount(<Chip>plain</Chip>);
    expect(chip().hasAttribute("data-tone")).toBe(false);
    expect(chip().hasAttribute("data-size")).toBe(false);
    for (const tone of ["ok", "agent", "warn", "danger", "progress", "private"] as ChipTone[]) {
      mount(<Chip tone={tone} size="sm">{tone}</Chip>);
      expect(chip().getAttribute("data-tone")).toBe(tone);
      expect(chip().getAttribute("data-size")).toBe("sm");
    }
  });

  it("renders the lead and count slots, and forwards id, class, describedBy, label and tabIndex", () => {
    mount(<Chip id="c1" class="extra" lead={<img alt="" src="data:," />} count={12} describedBy="hint" label="Notes, 12" tabIndex={-1} onClick={() => {}}>Notes</Chip>);
    const c = chip();
    expect(c.id).toBe("c1");
    expect(c.className).toBe("chip mini-chip extra");
    expect(c.querySelector("img")).not.toBeNull();
    expect(c.querySelector(".mini-chip-n")?.textContent).toBe("12");
    expect(c.querySelector(".mini-chip-n")?.classList.contains("num")).toBe(true);
    expect(c.getAttribute("aria-describedby")).toBe("hint");
    expect(c.getAttribute("aria-label")).toBe("Notes, 12");
    expect(c.tabIndex).toBe(-1);
  });

  it("disables a button chip, and marks a static one for the dimmed style only", () => {
    const run = vi.fn();
    mount(<Chip onClick={run} disabled>Off</Chip>);
    expect((chip() as HTMLButtonElement).disabled).toBe(true);
    mount(<Chip disabled>Off</Chip>);
    expect(chip().hasAttribute("data-disabled")).toBe(true);
    expect(chip().hasAttribute("aria-disabled")).toBe(false);
  });
});

describe("Removable chip", () => {
  it("adds a × button named after the chip's text; the frame is not a button", () => {
    const gone = vi.fn();
    mount(<Chip onRemove={gone}>ana@example.com</Chip>);
    const c = chip();
    expect(c.tagName).toBe("SPAN");
    expect(c.hasAttribute("data-removable")).toBe(true);
    const x = c.querySelector<HTMLButtonElement>(".mini-chip-x")!;
    expect(x.getAttribute("aria-label")).toBe("Remove ana@example.com");
    expect(x.getAttribute("type")).toBe("button");
    click(x);
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it("takes removeLabel, else the children's text (through arrays and elements), else the label", () => {
    const name = () => root.querySelector(".mini-chip-x")!.getAttribute("aria-label");
    mount(<Chip onRemove={() => {}} removeLabel="Detach notes.md"><b>notes.md</b></Chip>);
    expect(name()).toBe("Detach notes.md");
    mount(<Chip onRemove={() => {}}>#{"bug"}</Chip>);
    expect(name()).toBe("Remove #bug");
    mount(<Chip onRemove={() => {}}>@{"ana"} <b>({3})</b></Chip>);
    expect(name()).toBe("Remove @ana (3)");
    mount(<Chip onRemove={() => {}} icon="doc" label="notes.md" />);
    expect(name()).toBe("Remove notes.md");
    mount(<Chip onRemove={() => {}} icon="doc" />);
    expect(name()).toBe("Remove");
  });

  it("removes on Delete and Backspace from the × and from a toggle body; other keys do nothing", () => {
    const gone = vi.fn();
    mount(<Chip pressed onClick={() => {}} onRemove={gone}>Bug</Chip>);
    const main = root.querySelector<HTMLButtonElement>(".mini-chip-main")!;
    expect(main.getAttribute("aria-pressed")).toBe("true");
    expect(chip().hasAttribute("data-pressed")).toBe(true);
    expect(key("Delete", main).defaultPrevented).toBe(true);
    expect(key("Backspace", root.querySelector(".mini-chip-x")!).defaultPrevented).toBe(true);
    expect(key("a", main).defaultPrevented).toBe(false);
    expect(gone).toHaveBeenCalledTimes(2);
  });

  it("does not remove when disabled", () => {
    const gone = vi.fn();
    mount(<Chip onRemove={gone} disabled>Locked</Chip>);
    const x = root.querySelector<HTMLButtonElement>(".mini-chip-x")!;
    expect(x.disabled).toBe(true);
    key("Delete", x);
    expect(gone).not.toHaveBeenCalled();
    expect(chip().hasAttribute("data-disabled")).toBe(true);
  });

  it("moves focus to the next chip once the removed one is gone, else to the previous one", async () => {
    function Host() {
      const [items, setItems] = useState(["a", "b", "c"]);
      return <ChipGroup label="Recipients">{items.map((t) => <Chip key={t} onRemove={() => setItems(items.filter((x) => x !== t))}>{t}</Chip>)}</ChipGroup>;
    }
    mount(<Host />);
    const xs = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-chip-x")];
    xs()[1].focus();
    key("Delete", xs()[1]);
    await flush();
    expect(xs().map((x) => x.getAttribute("aria-label"))).toEqual(["Remove a", "Remove c"]);
    expect(document.activeElement).toBe(xs()[1]);
    key("Backspace", xs()[1]);
    await flush();
    expect(document.activeElement).toBe(xs()[0]);
  });

  it("moves focus to the token field's input after the last chip, past static and disabled chips, else to the group", async () => {
    function Field({ withInput }: { withInput: boolean }) {
      const [items, setItems] = useState(["a", "b"]);
      return (
        <ChipGroup label="Invite">
          <Chip disabled onRemove={() => {}}>locked</Chip>
          {items.map((t) => <Chip key={t} onRemove={() => setItems(items.filter((x) => x !== t))}>{t}</Chip>)}
          <Chip>static</Chip>
          {withInput && <input id="invite-emails" />}
        </ChipGroup>
      );
    }
    const xs = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-chip-x:not(:disabled)")];
    mount(<Field withInput />);
    key("Delete", xs()[1]);
    await flush();
    expect(document.activeElement).toBe(root.querySelector("#invite-emails"));
    key("Delete", xs()[0]);
    await flush();
    expect(document.activeElement).toBe(root.querySelector("#invite-emails"));

    act(() => { render(null, root); });
    mount(<Field withInput={false} />);
    key("Delete", xs()[1]);
    await flush();
    expect(document.activeElement).toBe(xs()[0]);
    key("Delete", xs()[0]);
    await flush();
    const group = root.querySelector<HTMLElement>(".mini-chips")!;
    expect(group.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(group);
  });

  it("keeps focus where it is when the caller keeps the chip (a confirm that was declined)", async () => {
    mount(<ChipGroup label="Tags"><Chip onRemove={() => {}}>keep</Chip><Chip onRemove={() => {}}>other</Chip></ChipGroup>);
    const x = root.querySelector<HTMLButtonElement>(".mini-chip-x")!;
    x.focus();
    key("Delete", x);
    await flush();
    expect(document.activeElement).toBe(x);
  });
});

describe("ChipGroup", () => {
  it("is a named group, by label or by a visible heading", () => {
    mount(<ChipGroup label="Filter by tag" class="tags"><Chip>a</Chip></ChipGroup>);
    const g = root.querySelector(".mini-chips")!;
    expect(g.getAttribute("role")).toBe("group");
    expect(g.getAttribute("aria-label")).toBe("Filter by tag");
    expect(g.className).toBe("mini-chips tags");
    mount(<ChipGroup labelledBy="h1"><Chip>a</Chip></ChipGroup>);
    expect(root.querySelector(".mini-chips")!.getAttribute("aria-labelledby")).toBe("h1");
  });
});

describe("chip.css", () => {
  // The look's hooks read as their fallbacks, so every shape check below holds with or without them.
  const code = stripHooks(css.replace(/\/\*[\s\S]*?\*\//g, ""));
  const decls = [...code.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map(([, p, v]) => [p, v.trim()] as const);

  it("has no colour literal: no hex, rgb/hsl/oklch or named colour outside the forced-colours system colours", () => {
    expect(code).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(code).not.toMatch(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
    const forced = /@media \(forced-colors: active\) \{([\s\S]*)\}\s*$/.exec(code)?.[1] ?? "";
    const outside = [...code.replace(forced, "").matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)]
      .filter(([, p]) => /^(color|background(-color|-image)?|border(-color)?|outline(-color)?|box-shadow|fill|stroke)$/.test(p));
    expect(outside.length).toBeGreaterThan(10);
    // A hover mixes a token colour toward another: `color-mix(in srgb, ...)` and its percentages are not colour literals.
    for (const [, p, v] of outside) expect(`${p}: ${v.replace(/color-mix\(in srgb,/g, "(").replace(/\b\d+%/g, "")}`).toMatch(/^[a-z-]+: (?:(?:var\(--[a-z0-9-]+\)|transparent|inherit|currentColor|none|inset|solid|0|calc|linear-gradient|[(),*\s-])+)$/);
  });

  it("takes every size, weight, radius, spacing, opacity, border width and duration from a var()", () => {
    const sized = /^(font-size|font-weight|line-height|letter-spacing|border-radius|padding.*|margin.*|gap|min-height|width|height|opacity|outline|outline-offset|border|transition|box-shadow)$/;
    const bad = decls.filter(([p, v]) => sized.test(p) && /\d*\.?\d+(px|rem|em|ms|s|%)?\b/.test(v.replace(/var\(--[a-z0-9-]+\)/g, "").replace(/\b0\b/g, "").replace(/-1\)/g, ")")));
    expect(bad).toEqual([]);
    expect(code).not.toMatch(/\d(px|rem|ms)\b/);
  });

  it("only uses tokens that tokens.css declares", () => {
    const used = new Set([...code.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]).filter((t) => !t.startsWith("--c-"))); // --c-* are the look's own variables, declared nowhere in the kit
    const missing = [...used].filter((t) => !tokens.includes(`${t}:`));
    expect(missing).toEqual([]);
  });

  // Rule bodies by selector (whitespace collapsed), for the stylesheet outside and inside forced colours.
  const forcedCss = /@media \(forced-colors: active\) \{([\s\S]*)\}\s*$/.exec(code)?.[1] ?? "";
  const rulesOf = (src: string) => {
    const map = new Map<string, string>();
    for (const [, sel, body] of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) map.set(sel.replace(/\s+/g, " ").trim(), body.trim());
    return map;
  };
  const rules = rulesOf(code.replace(forcedCss, ""));
  const forced = rulesOf(forcedCss);
  const body = (map: Map<string, string>, sel: string) => { expect([...map.keys()]).toContain(sel); return map.get(sel)!; };

  it("keeps every interactive chip, sm included, and the × at a full --hit-sm target; sm shrinks only type and padding", () => {
    expect(body(rules, ".chip.mini-chip")).toMatch(/min-height: var\(--hit-sm\)/);
    const sm = body(rules, '.chip.mini-chip[data-size="sm"]');
    expect(sm).not.toMatch(/min-height/);
    expect(sm).toMatch(/font-size: var\(--fs-meta\)/);
    expect(body(rules, '.chip.mini-chip[data-size="sm"][data-static]')).not.toMatch(/min-height/);
    expect(body(rules, ".chip.mini-chip[data-static]")).toMatch(/min-height: 0/);
    const x = body(rules, ".mini-chip-x");
    expect(x).toMatch(/width: var\(--hit-sm\);/);
    expect(x).toMatch(/min-height: var\(--hit-sm\);/);
    expect(x).toMatch(/margin: 0;/);
    expect(body(rules, ".mini-chip-x::before")).toMatch(/inset: var\(--sp-1\)/);
  });

  it("never dims a tone's count or ×: at --op-soft the agent and private inks miss 4.5:1 text and 3:1 control contrast", () => {
    expect(body(rules, ".chip.mini-chip[data-tone] .mini-chip-n")).not.toMatch(/opacity/);
    expect(body(rules, ".chip.mini-chip[data-tone] .mini-chip-x")).toBe("opacity: initial;");
    // The pressed count's dimming is for the ink fill only (on-ink passes there), not for a toned pressed chip.
    for (const [sel, b] of rules) if (/opacity: var\(--op-soft\)/.test(b) && /mini-chip-n/.test(sel)) expect(sel).toMatch(/:not\(\[data-tone\]\)/);
  });

  it("keeps a toned chip's wash when pressed (the ink fill is for untoned chips) and edges it in the tone's ink", () => {
    expect(body(rules, '.chip.mini-chip:not([data-tone]):is([aria-pressed="true"], [data-pressed])')).toBe("background: var(--ink-fill); color: var(--on-ink);");
    for (const [sel, b] of rules) if (/--ink-fill/.test(b)) expect(sel).toMatch(/:not\(\[data-tone\]\)/);
    expect(body(rules, '.chip.mini-chip[data-tone]:is([aria-pressed="true"], [data-pressed])')).toBe("box-shadow: inset 0 0 0 var(--bw) currentColor;");
  });

  it("gives a pressed (ink-filled) chip visible hover and press feedback by mixing its fill toward the opposite polarity, since the washes share its polarity", () => {
    expect(body(rules, 'button.mini-chip:not([data-tone])[aria-pressed="true"]:not(:disabled):hover')).toBe("background-color: color-mix(in srgb, var(--ink-fill), var(--on-ink) 8%);");
    expect(body(rules, 'button.mini-chip:not([data-tone])[aria-pressed="true"]:not(:disabled):active')).toBe("background-color: color-mix(in srgb, var(--ink-fill), var(--on-ink) 14%);");
    // A removable pressed chip's body and × lay the same opposite polarity over its ink fill.
    expect(body(rules, '.chip.mini-chip:not([data-tone])[aria-pressed="true"], .chip.mini-chip:not([data-tone])[data-pressed]')).toBe("--chip-wash: var(--on-ink);");
    expect(body(rules, ".chip.mini-chip")).toMatch(/opacity var\(--dur-fast\)/);
    expect(body(rules, ".chip.mini-chip")).toMatch(/background-color var\(--dur-fast\)/);
  });

  it("covers liquid glass, reduced motion and forced colours", () => {
    expect(code).toMatch(/\[data-material="liquid"\] \.chip\.mini-chip/);
    expect(code).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.chip\.mini-chip, \.mini-chip-main, \.mini-chip-x \{ transition: none; \}/);
    expect(body(forced, ".chip.mini-chip")).toBe("border: var(--bw) solid ButtonText;");
    expect(body(forced, '.chip.mini-chip[aria-pressed="true"], .chip.mini-chip[data-pressed]')).toMatch(/background: Highlight; color: HighlightText;/);
  });

  it("keeps a pressed removable chip's focus ring visible on its Highlight fill in forced colours", () => {
    expect(body(forced, ".chip.mini-chip[data-pressed] :is(.mini-chip-main, .mini-chip-x):focus-visible")).toBe("outline-color: HighlightText !important;");
  });

  it("paints a pressed and disabled chip GrayText on Canvas in forced colours, not GrayText on Highlight", () => {
    const keys = [...forced.keys()];
    const pressed = keys.indexOf('.chip.mini-chip[aria-pressed="true"], .chip.mini-chip[data-pressed]');
    const both = keys.indexOf('.chip.mini-chip:is([aria-pressed="true"], [data-pressed]):is(:disabled, [data-disabled])');
    expect(both).toBeGreaterThan(pressed);
    expect(forced.get(keys[both])).toBe("background: Canvas;");
    expect(body(forced, ".chip.mini-chip:disabled, .chip.mini-chip[data-disabled]")).toBe("color: GrayText; border-color: GrayText;");
  });
});
