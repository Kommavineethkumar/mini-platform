// @vitest-environment happy-dom
// BecauseLine in a real DOM: the sentence, its source, the "Why?" fold, the way out, and a stylesheet made only of tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BecauseLine, type BecauseSource } from "./becauseLine";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const btn = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

describe("BecauseLine", () => {
  it("renders one sentence that starts with Because, as an inline note by default", () => {
    act(() => { render(<BecauseLine>Dana asked twice and your calendar is free.</BecauseLine>, root); });
    const el = q(".mini-because")!;
    expect(el.getAttribute("role")).toBe("note");
    expect(el.dataset.variant).toBe("inline");
    expect(el.dataset.source).toBe("work");
    const text = q(".mini-because-text")!;
    expect(text.textContent).toBe("Because Dana asked twice and your calendar is free.");
    expect(el.getAttribute("aria-labelledby")).toBe(text.id);
    expect(q(".mini-because-mark")!.getAttribute("aria-hidden")).toBe("true");
    expect(q(".mini-because-actions")).toBeNull();
  });

  it("marks every source", () => {
    for (const source of ["you", "work", "agent", "org"] as BecauseSource[]) {
      act(() => { render(<BecauseLine source={source}>x</BecauseLine>, root); });
      expect(q(".mini-because")!.dataset.source).toBe(source);
      expect(q(".mini-because-mark svg")).not.toBeNull();
    }
  });

  it("inline: folds the detail behind a Why? toggle with aria-expanded and aria-controls", () => {
    const onOpenChange = vi.fn();
    act(() => { render(<BecauseLine detail="Inferred from this week's activity." onOpenChange={onOpenChange}>you opened Atlas 3 times.</BecauseLine>, root); });
    const why = btn("Why?")!;
    expect(why.type).toBe("button");
    expect(why.getAttribute("aria-expanded")).toBe("false");
    expect(why.hasAttribute("aria-controls")).toBe(false);
    expect(q(".mini-because-detail")).toBeNull();
    act(() => { why.click(); });
    expect(why.getAttribute("aria-expanded")).toBe("true");
    const detail = q(".mini-because-detail")!;
    expect(detail.textContent).toBe("Inferred from this week's activity.");
    expect(why.getAttribute("aria-controls")).toBe(detail.id);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    act(() => { why.click(); });
    expect(q(".mini-because-detail")).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("inline: Why? is a native button, so Enter and Space reach it from the keyboard", () => {
    act(() => { render(<BecauseLine detail="d">r</BecauseLine>, root); });
    const why = btn("Why?")!;
    why.focus();
    expect(document.activeElement).toBe(why);
    expect(why.tagName).toBe("BUTTON");
    expect(why.tabIndex).toBe(0);
  });

  it("inline: open can be controlled and defaultOpen starts it open", () => {
    function Host() { const [open, setOpen] = useState(false); return <><span id="state">{String(open)}</span><BecauseLine detail="d" open={open} onOpenChange={setOpen}>r</BecauseLine></>; }
    act(() => { render(<Host />, root); });
    act(() => { btn("Why?")!.click(); });
    expect(q("#state")!.textContent).toBe("true");
    expect(q(".mini-because-detail")).not.toBeNull();
    act(() => { render(<BecauseLine detail="d" defaultOpen>r</BecauseLine>, root); });
    expect(q(".mini-because-detail")).not.toBeNull();
  });

  it("block: the detail is always shown and there is no Why? toggle", () => {
    act(() => { render(<BecauseLine variant="block" source="agent" detail="Gathered 3 sources.">Atlas is on track.</BecauseLine>, root); });
    expect(q(".mini-because")!.dataset.variant).toBe("block");
    expect(q(".mini-because-detail")!.textContent).toBe("Gathered 3 sources.");
    expect(btn("Why?")).toBeUndefined();
  });

  it("ends with a way out: Not this calls back, label can change", () => {
    const onNotThis = vi.fn();
    act(() => { render(<BecauseLine onNotThis={onNotThis}>r</BecauseLine>, root); });
    act(() => { btn("Not this")!.click(); });
    expect(onNotThis).toHaveBeenCalledTimes(1);
    act(() => { render(<BecauseLine onNotThis={onNotThis} notThisLabel="Don't allow">r</BecauseLine>, root); });
    expect(btn("Don't allow")).toBeDefined();
  });

  it("every action is a kit ghost sm button described by its own sentence, so several lines on a screen stay distinct", () => {
    act(() => { render(<><BecauseLine detail="d1" onNotThis={() => {}}>Maya wrote.</BecauseLine><BecauseLine detail="d2" onNotThis={() => {}}>Your calendar is clear.</BecauseLine></>, root); });
    const outs = [...root.querySelectorAll<HTMLButtonElement>(".mini-because-out")];
    const whys = [...root.querySelectorAll<HTMLButtonElement>(".mini-because-why")];
    expect(outs).toHaveLength(2);
    for (const b of [...outs, ...whys]) {
      expect(b.className.split(" ").slice(0, 3)).toEqual(["btn", "ghost", "sm"]);
      expect(b.type).toBe("button");
    }
    const describedText = (b: HTMLButtonElement) => document.getElementById(b.getAttribute("aria-describedby")!)!.textContent;
    expect(outs.map(describedText)).toEqual(["Because Maya wrote.", "Because Your calendar is clear."]);
    expect(whys.map(describedText)).toEqual(["Because Maya wrote.", "Because Your calendar is clear."]);
  });

  it("locked: no way out, a lock mark and who set it", () => {
    act(() => { render(<BecauseLine source="org" locked lockedBy="Halden Studio" onNotThis={() => {}} rule={{ trigger: "x", onEdit: () => {} }}>Mail is required in this workspace.</BecauseLine>, root); });
    expect(q(".mini-because")!.hasAttribute("data-locked")).toBe(true);
    expect(btn("Not this")).toBeUndefined();
    expect(btn("Edit rule")).toBeUndefined();
    expect(q(".mini-because-mark svg")).not.toBeNull();
    expect(q(".mini-because-locked")!.textContent).toBe("Set by Halden Studio. You cannot change it here.");
  });

  it("an editable rule says so, shows its trigger and offers Edit rule", () => {
    const onEdit = vi.fn();
    act(() => { render(<BecauseLine source="you" rule={{ trigger: "When you open a pull request", onEdit }} onNotThis={() => {}}>you set this up on Monday.</BecauseLine>, root); });
    expect(q(".mini-because-rule")!.textContent).toBe("This is a rule: When you open a pull request");
    const edit = btn("Edit rule")!;
    expect(edit.className).toContain("mini-because-edit");
    expect(edit.getAttribute("aria-describedby")).toBe(q(".mini-because-text")!.id);
    act(() => { edit.click(); });
    expect(onEdit).toHaveBeenCalledTimes(1);
    act(() => { render(<BecauseLine rule={{ trigger: "t", onEdit, editLabel: "Change trigger" }}>r</BecauseLine>, root); });
    expect(btn("Change trigger")).toBeDefined();
  });

  it("takes vision sentences as they are: lead and mark can be dropped or replaced", () => {
    // 03-approval.html: the sentence already starts with Because, and the line has no glyph.
    act(() => { render(<BecauseLine lead={false} mark={false}>Because you asked: <q>Send Northwind the note.</q> You can say no; the agent waits.</BecauseLine>, root); });
    expect(q(".mini-because-text")!.textContent).toBe("Because you asked: Send Northwind the note. You can say no; the agent waits.");
    expect(q(".mini-because-lead")).toBeNull();
    expect(q(".mini-because-mark")).toBeNull();
    // 04-trust-ledger.html: the line is swapped for a sentence that does not start with Because.
    act(() => { render(<BecauseLine lead={false} mark={false}>Kept for 30 days on 4 Dec. It ends 3 January.</BecauseLine>, root); });
    expect(q(".mini-because-text")!.textContent).toBe("Kept for 30 days on 4 Dec. It ends 3 January.");
    act(() => { render(<BecauseLine lead="Since" mark="lock">r</BecauseLine>, root); });
    expect(q(".mini-because-lead")!.textContent).toBe("Since");
    expect(q(".mini-because-mark svg")).not.toBeNull();
  });

  it("rule variant: folds the detail behind Why? like inline", () => {
    act(() => { render(<BecauseLine variant="rule" source="agent" detail="d">you asked it to tidy the launch folder.</BecauseLine>, root); });
    expect(q(".mini-because")!.dataset.variant).toBe("rule");
    expect(q(".mini-because-detail")).toBeNull();
    act(() => { btn("Why?")!.click(); });
    expect(q(".mini-because-detail")!.textContent).toBe("d");
  });

  it("gives every instance its own ids and passes a class through", () => {
    act(() => { render(<><BecauseLine class="x" detail="a" defaultOpen>a</BecauseLine><BecauseLine detail="b" defaultOpen>b</BecauseLine></>, root); });
    const ids = [...root.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(root.querySelector(".mini-because.x")).not.toBeNull();
  });
});

describe("becauseLine.css", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "becauseLine.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "tokens.css"), "utf8");
  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => ({ prop: m[1], value: m[2].trim() }));

  it("holds no colour literals", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
  });

  it("takes every size, weight, radius, spacing, shadow and duration from var(), with only 0 and 1px hairlines literal", () => {
    const sized = /^(font-size|font-weight|border-radius|padding|margin|gap|box-shadow|width|height|animation|transition|opacity|color|background|line-height)/;
    for (const { prop, value } of decls) {
      if (!sized.test(prop) || prop.startsWith("--")) continue;
      const stripped = value.replace(/var\(--[a-z0-9-]+\)/g, "").replace(/\b(1px|0|auto|none|inset|flex-start|center|calc|mini-because-in|CanvasText|Canvas)\b/g, "").replace(/[()*\s,]/g, "");
      expect(stripped, `${prop}: ${value}`).toBe("");
    }
  });

  it("only uses tokens that tokens.css declares", () => {
    const own = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    for (const [, name] of css.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
      if (own.has(name)) continue;
      expect(tokens, name).toMatch(new RegExp(`${name}\\s*:`));
    }
  });

  it("stops the fold-in under reduced motion and draws a border in forced colours", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce[^}]*mini-because-detail\s*\{\s*animation: none/);
    expect(css).toMatch(/forced-colors: active/);
    expect(css).toMatch(/forced-colors: active[\s\S]*data-variant="rule"\]\s*\{\s*border-inline-start-color: CanvasText/);
  });

  it("never colours text with the system accent: --accent only reaches the mark and the rule, through --because-tone", () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    // --accent may appear only as the value of --because-tone.
    for (const { sel, body } of rules) {
      for (const [, prop] of body.matchAll(/([a-z-]+)\s*:\s*var\(--accent\)/g)) expect(prop, sel).toBe("--because-tone");
    }
    // --because-tone (which can be the accent) is never a text colour, and the lead's ink is set away from the accent for "you".
    for (const { sel, body } of rules) {
      if (/(^|[\s;])color\s*:\s*var\(--because-tone\)/.test(body)) expect(sel, sel).toBe(".mini-because-mark");
    }
    const you = rules.find((r) => r.sel === '.mini-because[data-source="you"]')!;
    expect(you.body).toMatch(/--because-ink\s*:\s*var\(--ink\)/);
    expect(rules.find((r) => r.sel === ".mini-because-lead")!.body).toMatch(/color\s*:\s*var\(--because-ink\)/);
  });

  it("rule variant: an inline-start rule from tokens, no fill", () => {
    const body = css.match(/\.mini-because\[data-variant="rule"\]\s*\{([^}]*)\}/)![1];
    expect(body).toMatch(/border-inline-start:\s*var\(--bw-strong\) solid var\(--because-tone\)/);
    expect(body).toMatch(/padding-inline-start:\s*var\(--sp-25\)/);
    expect(body).not.toMatch(/background/);
  });
});
