// @vitest-environment happy-dom
// ListRow in a real DOM: what it renders as, its slots, its states and their aria, the keyboard, and a stylesheet made of tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { dropGated } from "../testing/lookHooks";
import { syncCutTip } from "../cutTip";
import { ListRow, listRowKind, type ListRowProps } from "./listRow";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (p: ListRowProps) => { act(() => { render(<ListRow {...p} />, root); }); return root.firstElementChild as HTMLElement; };
const key = (el: Element, k: string) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(ev); }); return ev; };
const click = (el: Element) => act(() => { (el as HTMLElement).click(); });

describe("ListRow: element", () => {
  it("picks a link, a button or a role element from its props", () => {
    expect(listRowKind({ href: "/x" })).toBe("a");
    expect(listRowKind({ href: "/x", role: "link" })).toBe("a");
    expect(listRowKind({ onClick: () => {} })).toBe("button");
    expect(listRowKind({ role: "button" })).toBe("button");
    expect(listRowKind({ role: "option", onClick: () => {} })).toBe("div");
    expect(listRowKind({ role: "option", href: "/x" })).toBe("a");
    expect(listRowKind({ role: "menuitem", href: "/x" })).toBe("a");
    expect(listRowKind({ role: "row", href: "/x" })).toBe("div"); // a row cannot be a link
    expect(listRowKind({})).toBe("div");
  });

  it("keeps href on a menuitem row: a link carrying the role, out of the Tab order", () => {
    const el = mount({ title: "Open docs", role: "menuitem", href: "https://example.com" });
    expect(el.tagName).toBe("A");
    expect(el.getAttribute("role")).toBe("menuitem");
    expect(el.getAttribute("href")).toBe("https://example.com");
    expect(el.getAttribute("tabindex")).toBe("-1");
  });

  it("forwards any other attribute, handlers and rowRef to the interactive element", () => {
    const onContextMenu = vi.fn();
    const onDblClick = vi.fn(); // happy-dom has no ondragstart, so Preact cannot bind drag handlers there; a dblclick stands in
    let ref: HTMLElement | null = null;
    const el = mount({ title: "Entry", onClick: () => {}, "data-entry": "e1", draggable: true, onContextMenu, onDblClick,
      "aria-keyshortcuts": "Meta+1", style: { color: "inherit" }, rowRef: (n: HTMLElement | null) => { ref = n; } } as ListRowProps);
    expect(el.getAttribute("data-entry")).toBe("e1");
    expect(el.getAttribute("draggable")).toBe("true");
    expect(el.getAttribute("aria-keyshortcuts")).toBe("Meta+1");
    expect(ref).toBe(el);
    act(() => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
    act(() => { el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(onDblClick).toHaveBeenCalledTimes(1);
  });

  it("indents by level and sets aria-level on a treeitem", () => {
    const el = mount({ title: "Child", role: "treeitem", level: 2, style: { color: "inherit" } });
    expect(el.style.getPropertyValue("--lr-level")).toBe("2");
    expect(el.style.color).toBe("inherit");
    expect(el.getAttribute("aria-level")).toBe("3");
    expect(mount({ title: "Top", onClick: () => {}, level: 1 }).hasAttribute("aria-level")).toBe(false);
    expect(mount({ title: "Str", onClick: () => {}, level: 1, style: "color: inherit" }).style.getPropertyValue("--lr-level")).toBe("1");
  });

  it("renders actions beside the button, never inside it, in a .mini-lr box that carries the state", () => {
    const onClick = vi.fn();
    const close = vi.fn();
    act(() => { render(<ListRow title="Tab" onClick={onClick} selected class="extra" actions={<button type="button" id="close" onClick={close}>x</button>} />, root); });
    const box = root.firstElementChild as HTMLElement;
    expect(box.tagName).toBe("DIV");
    expect(box.className).toBe("mini-lr extra");
    expect(box.hasAttribute("data-actions")).toBe(true);
    expect(box.hasAttribute("data-selected")).toBe(true);
    const main = box.querySelector(".mini-lr-main") as HTMLElement;
    expect(main.tagName).toBe("BUTTON");
    expect(main.getAttribute("aria-current")).toBe("true");
    expect(main.hasAttribute("data-selected")).toBe(false);
    const btn = root.querySelector("#close")!;
    expect(main.contains(btn)).toBe(false);
    expect(btn.closest(".mini-lr-actions")!.parentElement).toBe(box);
    click(btn);
    expect(close).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders a static row as a plain div, with no hover and no tab stop", () => {
    const el = mount({ title: "Static" });
    expect(el.tagName).toBe("DIV");
    expect(el.getAttribute("role")).toBeNull();
    expect(el.hasAttribute("tabindex")).toBe(false);
    expect(el.hasAttribute("data-interactive")).toBe(false);
    expect(el.textContent).toBe("Static");
  });

  it("renders a button of type button that calls onClick", () => {
    const onClick = vi.fn();
    const el = mount({ title: "Open", onClick });
    expect(el.tagName).toBe("BUTTON");
    expect(el.getAttribute("type")).toBe("button");
    expect(el.hasAttribute("data-interactive")).toBe(true);
    click(el);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders a link with href, and a safe rel for a new tab", () => {
    const el = mount({ title: "Docs", href: "https://example.com", target: "_blank" });
    expect(el.tagName).toBe("A");
    expect(el.getAttribute("href")).toBe("https://example.com");
    expect(el.getAttribute("rel")).toBe("noopener noreferrer");
    expect(mount({ title: "Docs", href: "/d", rel: "external" }).getAttribute("rel")).toBe("external");
  });

  it("passes a role through to a div that its list manages (tabindex -1 unless given)", () => {
    const el = mount({ title: "One", role: "option" });
    expect(el.tagName).toBe("DIV");
    expect(el.getAttribute("role")).toBe("option");
    expect(el.getAttribute("tabindex")).toBe("-1");
    expect(mount({ title: "One", role: "menuitem", tabIndex: 0 }).getAttribute("tabindex")).toBe("0");
  });

  it("forwards id, class and aria attributes", () => {
    const el = mount({ title: "T", role: "option", id: "opt-1", class: "extra", "aria-label": "Label", "aria-describedby": "d", "aria-posinset": 2, "aria-setsize": 5 });
    expect(el.id).toBe("opt-1");
    expect(el.className).toBe("mini-lr extra");
    expect(el.getAttribute("aria-label")).toBe("Label");
    expect(el.getAttribute("aria-describedby")).toBe("d");
    expect(el.getAttribute("aria-posinset")).toBe("2");
    expect(el.getAttribute("aria-setsize")).toBe("5");
    const menu = mount({ title: "More", onClick: () => {}, "aria-haspopup": "menu", "aria-expanded": false, "aria-controls": "m" });
    expect(menu.getAttribute("aria-haspopup")).toBe("menu");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(menu.getAttribute("aria-controls")).toBe("m");
  });
});

describe("ListRow: slots and truncation", () => {
  it("draws lead, title, sub, meta and trail in order", () => {
    const el = mount({ title: "Inbox", sub: "3 new", lead: <i id="lead" />, meta: "12:04", trail: <b id="trail" /> });
    const parts = [...el.children].map((c) => c.className);
    expect(parts).toEqual(["mini-lr-lead", "mini-lr-body", "mini-lr-meta", "mini-lr-trail"]);
    expect(el.querySelector(".mini-lr-title")!.textContent).toBe("Inbox");
    expect(el.querySelector(".mini-lr-sub")!.textContent).toBe("3 new");
    expect(el.querySelector(".mini-lr-meta")!.textContent).toBe("12:04");
    expect(el.querySelector(".mini-lr-lead #lead")).not.toBeNull();
    expect(el.querySelector(".mini-lr-trail #trail")).not.toBeNull();
    expect(el.hasAttribute("data-two")).toBe(true);
  });

  it("omits empty slots and keeps one line without a sub", () => {
    const el = mount({ title: "Plain" });
    expect([...el.children].map((c) => c.className)).toEqual(["mini-lr-body"]);
    expect(el.querySelector(".mini-lr-sub")).toBeNull();
    expect(el.hasAttribute("data-two")).toBe(false);
    expect(mount({ title: "Zero", meta: 0 }).querySelector(".mini-lr-meta")!.textContent).toBe("0");
  });

  it("renders the icon shorthand as a hidden kit icon, and lead wins over icon", () => {
    const el = mount({ title: "Files", icon: "box" });
    const lead = el.querySelector(".mini-lr-lead")!;
    expect(lead.getAttribute("aria-hidden")).toBe("true");
    expect(lead.querySelector("svg")).not.toBeNull();
    const both = mount({ title: "Files", icon: "box", lead: <span id="avatar">A</span> });
    expect(both.querySelector("#avatar")).not.toBeNull();
    expect(both.querySelector("svg")).toBeNull();
    expect(both.querySelector(".mini-lr-lead")!.hasAttribute("aria-hidden")).toBe(false);
  });

  it("lets a cut title show whole on hover, on the name and not on the row, which would be read out twice", () => {
    const name = (el: HTMLElement) => el.querySelector(".mini-lr-title")!;
    const plain = mount({ title: "A long name" });
    expect(plain.hasAttribute("title")).toBe(false);
    expect(name(plain).hasAttribute("data-cut-tip")).toBe(true);
    const tipped = mount({ title: "A long name", tip: "Full path" });
    expect(tipped.getAttribute("title")).toBe("Full path");
    expect(name(tipped).hasAttribute("data-cut-tip")).toBe(false);
    const wrapped = mount({ title: "A long name", wrap: true });
    expect(wrapped.title).toBe(""); // Preact clears the title property on a re-render, leaving an empty attribute
    expect(name(wrapped).hasAttribute("data-cut-tip")).toBe(false);
    expect(wrapped.hasAttribute("data-wrap")).toBe(true);
    expect(mount({ title: <b>Rich</b> }).title).toBe("");
  });

  it("retires a measured name tooltip on a renamed or wrapped row without replacing its focused button", () => {
    const onClick = vi.fn();
    const first = mount({ title: "Original long name", onClick });
    const name = first.querySelector<HTMLElement>(".mini-lr-title");
    if (!name) throw new Error("Expected the mounted ListRow title");
    Object.defineProperties(name, { scrollWidth: { value: 200, configurable: true }, clientWidth: { value: 80, configurable: true } });
    act(() => { first.focus(); syncCutTip(name); });
    expect(name.title).toBe("Original long name");

    const next = mount({ title: "Current name", onClick });
    expect(next).toBe(first);
    expect(next.querySelector(".mini-lr-title")).toBe(name);
    expect(name.hasAttribute("title")).toBe(false);
    expect(document.activeElement).toBe(first);

    act(() => { syncCutTip(name); });
    expect(name.title).toBe("Current name");
    expect(mount({ title: "Current name", onClick, wrap: true })).toBe(first);
    expect(name.hasAttribute("data-cut-tip")).toBe(false);
    expect(name.hasAttribute("title")).toBe(false);

    mount({ title: "Current name", onClick });
    act(() => { syncCutTip(name); });
    expect(name.title).toBe("Current name");
    expect(mount({ title: "Current name", onClick, tip: "Explicit description" })).toBe(first);
    expect(first.title).toBe("Explicit description");
    expect(name.hasAttribute("title")).toBe(false);
    expect(document.activeElement).toBe(first);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("marks the sizes; md is the default and carries no attribute", () => {
    expect(mount({ title: "x" }).hasAttribute("data-size")).toBe(false);
    expect(mount({ title: "x", size: "sm" }).getAttribute("data-size")).toBe("sm");
    expect(mount({ title: "x", size: "lg" }).getAttribute("data-size")).toBe("lg");
  });
});

describe("ListRow: states and aria", () => {
  it("announces selection with aria-selected on selectable roles", () => {
    for (const role of ["option", "row", "tab", "treeitem", "gridcell"] as const) {
      const on = mount({ title: "x", role, selected: true });
      expect(on.getAttribute("aria-selected")).toBe("true");
      expect(on.hasAttribute("data-selected")).toBe(true);
      expect(on.hasAttribute("aria-current")).toBe(false);
      expect(mount({ title: "x", role }).getAttribute("aria-selected")).toBe("false");
    }
  });

  it("announces selection with aria-current on buttons, links and plain rows", () => {
    expect(mount({ title: "x", onClick: () => {}, selected: true }).getAttribute("aria-current")).toBe("true");
    expect(mount({ title: "x", href: "/p", selected: true, current: "page" }).getAttribute("aria-current")).toBe("page");
    expect(mount({ title: "x", role: "menuitem", selected: true }).getAttribute("aria-current")).toBe("true");
    const off = mount({ title: "x", onClick: () => {} });
    expect(off.hasAttribute("aria-current")).toBe(false);
    expect(off.hasAttribute("aria-selected")).toBe(false);
  });

  it("announces menuitemradio / menuitemcheckbox state with aria-checked, never aria-current", () => {
    for (const role of ["menuitemradio", "menuitemcheckbox", "radio", "checkbox"] as const) {
      const on = mount({ title: "x", role, selected: true });
      expect(on.getAttribute("aria-checked"), role).toBe("true");
      expect(on.hasAttribute("aria-current"), role).toBe(false);
      expect(on.hasAttribute("aria-selected"), role).toBe(false);
      expect(mount({ title: "x", role }).getAttribute("aria-checked"), role).toBe("false");
    }
    expect(mount({ title: "x", role: "option", selected: true }).hasAttribute("aria-checked")).toBe(false);
  });

  it("keeps focus on the list's input when a row of an aria-activedescendant list is pressed", () => {
    const onMouseDown = vi.fn();
    const press = (el: Element) => { const ev = new MouseEvent("mousedown", { bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(ev); }); return ev; };
    const opt = mount({ title: "x", role: "option", active: false, onMouseDown });
    expect(press(opt).defaultPrevented).toBe(true);
    expect(onMouseDown).toHaveBeenCalledTimes(1);
    expect(press(mount({ title: "x", role: "option", active: true })).defaultPrevented).toBe(true);
    // Outside such a list a press focuses as usual.
    expect(press(mount({ title: "x", onClick: () => {}, onMouseDown })).defaultPrevented).toBe(false);
    expect(onMouseDown).toHaveBeenCalledTimes(2);
  });

  it("marks the keyboard cursor and danger", () => {
    const el = mount({ title: "x", role: "option", active: true, danger: true });
    expect(el.hasAttribute("data-active")).toBe(true);
    expect(el.hasAttribute("data-danger")).toBe(true);
    expect(mount({ title: "x" }).hasAttribute("data-active")).toBe(false);
  });

  it("disables a button natively and does not call onClick", () => {
    const onClick = vi.fn();
    const el = mount({ title: "x", onClick, disabled: true }) as HTMLButtonElement;
    expect(el.disabled).toBe(true);
    expect(el.hasAttribute("aria-disabled")).toBe(false);
    expect(el.hasAttribute("data-interactive")).toBe(false);
    click(el);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("disables a link: no href, out of the tab order, aria-disabled", () => {
    const onClick = vi.fn();
    const el = mount({ title: "x", href: "/p", target: "_blank", onClick, disabled: true });
    expect(el.tagName).toBe("A");
    expect(el.hasAttribute("href")).toBe(false);
    expect(el.hasAttribute("target")).toBe(false);
    expect(el.getAttribute("tabindex")).toBe("-1");
    expect(el.getAttribute("aria-disabled")).toBe("true");
    expect(el.getAttribute("role")).toBe("link"); // an <a> without href is generic and would ignore aria-disabled
    expect(mount({ title: "x", href: "/p" }).hasAttribute("role")).toBe(false);
    click(el);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("disables a role row with aria-disabled; clicks and keys do nothing", () => {
    const onClick = vi.fn();
    const el = mount({ title: "x", role: "option", onClick, disabled: true });
    expect(el.getAttribute("aria-disabled")).toBe("true");
    click(el);
    key(el, "Enter");
    key(el, " ");
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("ListRow: keyboard", () => {
  it("activates a role row on Enter and Space and stops Space from scrolling", () => {
    const onClick = vi.fn();
    const el = mount({ title: "x", role: "option", onClick });
    expect(key(el, "Enter").defaultPrevented).toBe(true);
    expect(key(el, " ").defaultPrevented).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(key(el, "a").defaultPrevented).toBe(false);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("lets onKeyDown run first and cancel the activation", () => {
    const onClick = vi.fn();
    const onKeyDown = vi.fn((e: KeyboardEvent) => e.preventDefault());
    const el = mount({ title: "x", role: "option", onClick, onKeyDown });
    key(el, "Enter");
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("leaves Enter and Space to the browser on a native button or link", () => {
    const onClick = vi.fn();
    const btn = mount({ title: "x", onClick });
    expect(key(btn, "Enter").defaultPrevented).toBe(false);
    expect(key(btn, " ").defaultPrevented).toBe(false);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("ignores keys from a control inside a role row", () => {
    const onClick = vi.fn();
    act(() => { render(<ListRow title="x" role="row" onClick={onClick} trail={<input id="inner" />} />, root); });
    key(root.querySelector("#inner")!, "Enter");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("does not make a role-less static row actionable", () => {
    const onClick = vi.fn();
    const el = mount({ title: "x", role: "listitem", onClick });
    expect(el.hasAttribute("data-interactive")).toBe(false);
    expect(el.hasAttribute("tabindex")).toBe(false);
    click(el);
    key(el, "Enter");
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("listRow.css", () => {
  const raw = readFileSync("src/parts/listRow.css", "utf8");
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  // The look's gated blocks are covered by lookGated.test.ts; only the ungated rules must be token-only.
  const ungated = dropGated(css);
  // Every declaration, var(...) removed (nested ones too), so only literals remain.
  const decls = [...ungated.matchAll(/\{([^{}]*)\}/g)]
    .flatMap(([, body]) => body.split(";"))
    .map((d) => /^\s*([a-z-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(([, prop, value]) => {
      let v = value;
      for (let prev = ""; prev !== v;) { prev = v; v = v.replace(/var\(--[a-z0-9-]+(?:,[^()]*)?\)/gi, ""); }
      return { prop, value, bare: v.trim() };
    });

  it("parses the stylesheet into declarations", () => {
    expect(decls.length).toBeGreaterThan(40);
    expect(decls.some((d) => d.prop === "min-height" && d.value === "var(--row)")).toBe(true);
  });

  it("holds no colour literal", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
    const named = /\b(?:white|black|red|green|blue|gray|grey|silver|orange|yellow|purple)\b/i;
    for (const d of decls) if (/color|background|border|outline|fill|stroke/.test(d.prop)) expect(d.bare, d.prop).not.toMatch(named);
  });

  it("takes every size, weight, opacity and duration from a token", () => {
    for (const d of decls) {
      // Lengths: only 0, a 1px hairline and percentages (layout) may stay literal.
      expect(d.bare.replace(/\b1px\b/g, ""), `${d.prop}: ${d.value}`).not.toMatch(/\d(?:\.\d+)?(?:px|rem|em|pt|vh|vw|ch)\b/);
      expect(d.bare, `${d.prop}: ${d.value}`).not.toMatch(/\d(?:\.\d+)?m?s\b/);
      if (/^(font-size|font-weight|opacity|line-height|letter-spacing|border-radius|gap|min-height|box-shadow)$/.test(d.prop) || /^(padding|margin)/.test(d.prop))
        expect(d.bare, `${d.prop}: ${d.value}`).not.toMatch(/(?:^|\s)-?(?:\d*\.\d+|[1-9]\d*)(?![%\d])/);
    }
  });

  it("styles every state the component writes, under every setting", () => {
    for (const sel of ['[data-size="sm"]', '[data-size="lg"]', "[data-two]", "[data-wrap]", "[data-selected]", "[data-active]", "[data-danger]", "[data-interactive]:hover",
      ":focus-visible", ':disabled', '[aria-disabled="true"]', '[data-material="liquid"]', '[data-motion="reduced"]', "prefers-reduced-motion", "forced-colors"])
      expect(css, sel).toContain(sel);
    expect(css).toMatch(/min-height:\s*var\(--row\)/);
    expect(css).toMatch(/min-height:\s*var\(--menu-row\)/);
    expect(css).toMatch(/min-height:\s*var\(--hit-lg\)/);
    expect(css).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("uses only tokens that tokens.css declares (and its own --lr-* set from them)", () => {
    const tokens = readFileSync("src/tokens.css", "utf8");
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/gi)].map((m) => m[1]));
    for (const name of used) {
      if (name.startsWith("--lr-") || name.startsWith("--c-")) continue; // --c-* are the look's own variables, declared nowhere in the kit
      expect(tokens, name).toMatch(new RegExp(`${name.replace(/-/g, "\\-")}\\s*:`));
    }
    for (const d of decls) if (d.prop.startsWith("--lr-")) expect(d.value, d.prop).toMatch(/^var\(--[a-z0-9-]+\)$/);
  });

  // Rules a reviewer found missing; happy-dom does not cascade :hover or forced colours, so the rules themselves are checked.
  const rule = (selector: RegExp) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => selector.test(sel))?.[2] ?? "";
  it("holds the row ink on a hovered or visited link against the global a:hover colour, keeping danger above it", () => {
    expect(rule(/a\.mini-lr:is\(:hover, :visited\)/)).toMatch(/color:\s*var\(--ink\)/);
    expect(rule(/a\.mini-lr\[data-danger\]:is\(:hover, :visited\)/)).toMatch(/color:\s*var\(--danger-ink\)/);
  });

  it("in forced colours, draws focus and the cursor in HighlightText on a selected (Highlight) row, over the global !important ring", () => {
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(forced).toMatch(/\.mini-lr\[data-selected\]:is\(:focus-visible, \[data-active\]\)[^{]*\{\s*outline-color:\s*HighlightText !important/);
    // The selection wins over every wash, Liquid's (0,3,0) and the Liquid hover included.
    expect(forced).toMatch(/\.mini-lr\[data-selected\] \{ background: Highlight !important; color: HighlightText !important/);
  });

  it("gives a selected row a distinct hover under Liquid", () => {
    expect(rule(/\[data-material="liquid"\] \.mini-lr\[data-selected\] $/)).toMatch(/var\(--sel-strong\)/);
    expect(rule(/\[data-material="liquid"\] \.mini-lr\[data-selected\]\[data-interactive\]:hover/)).toMatch(/var\(--sel-strong-line\)/);
  });
});
