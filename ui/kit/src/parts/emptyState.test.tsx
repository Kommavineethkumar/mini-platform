// @vitest-environment happy-dom
// EmptyPanel in a real DOM: the three sizes, the four kinds, the two actions and the slot, the roles a screen reader
// hears, focus and keys, and a stylesheet that takes every value from tokens.css.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, type ComponentChild } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmptyPanel, type EmptySize } from "./emptyState";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const show = (vnode: ComponentChild) => act(() => { render(vnode, root); });
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as T | null;
const panel = () => q(".mini-empty-panel")!;
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>(".mini-empty-panel-actions button")];

describe("EmptyPanel: rendering", () => {
  it("marks the panel to fill its parent only with fill", () => {
    show(<EmptyPanel title="Nothing here" size="compact" />);
    expect(panel().hasAttribute("data-fill")).toBe(false);
    show(<EmptyPanel title="Nothing here" size="compact" fill />);
    expect(panel().hasAttribute("data-fill")).toBe(true);
  });

  it("draws an icon tile, title, body and no action row by default (full size, empty kind)", () => {
    show(<EmptyPanel title="No tasks yet" body="Add the first task for your team." />);
    expect(panel().getAttribute("data-size")).toBe("full");
    expect(panel().getAttribute("data-kind")).toBe("empty");
    expect(q(".mini-empty-panel-art[data-icon] svg")).toBeTruthy();
    expect(q(".mini-empty-panel-title")!.textContent).toBe("No tasks yet");
    expect(q(".mini-empty-panel-body")!.textContent).toBe("Add the first task for your team.");
    expect(q(".mini-empty-panel-actions")).toBeNull();
  });

  it("leaves the body out when there is none, and the icon out with icon={null}", () => {
    show(<EmptyPanel title="Nothing yet" icon={null} />);
    expect(q(".mini-empty-panel-body")).toBeNull();
    expect(q(".mini-empty-panel-art")).toBeNull();
  });

  it("puts a picture in the slot instead of the tile, hidden from screen readers", () => {
    show(<EmptyPanel title="Open a document" art={<svg class="pic" viewBox="0 0 10 10" />} icon="book" />);
    const art = q(".mini-empty-panel-art")!;
    expect(art.hasAttribute("data-picture")).toBe(true);
    expect(art.hasAttribute("data-icon")).toBe(false);
    expect(art.getAttribute("aria-hidden")).toBe("true");
    expect(art.querySelector(".pic")).toBeTruthy();
  });

  it.each<[EmptySize, string, string, boolean]>([
    ["full", "btn primary", "btn", false],
    ["compact", "btn primary sm", "btn sm", true],
    ["inline", "btn sm", "btn ghost sm", true],
  ])("size %s: primary is %s, secondary is %s", (size, primary, secondary) => {
    show(<EmptyPanel size={size} title="Nothing matches" action={{ label: "Add", onClick: () => {} }} secondary={{ label: "Clear search", onClick: () => {} }} />);
    expect(panel().getAttribute("data-size")).toBe(size);
    const [a, b] = buttons();
    expect(a.className).toBe(primary);
    expect(b.className).toBe(secondary);
    expect([a.textContent, b.textContent]).toEqual(["Add", "Clear search"]);
  });

  it("adds extra action content after the two buttons", () => {
    show(<EmptyPanel title="No bots yet" action={{ label: "New bot", onClick: () => {} }} actions={<a href="#help" class="more">Learn more</a>} />);
    const row = q(".mini-empty-panel-actions")!;
    expect(row.children.length).toBe(2);
    expect(row.lastElementChild!.className).toBe("more");
  });

  it("passes an action's icon, disabled and haspopup to the kit Button", () => {
    show(<EmptyPanel title="No bots" action={{ label: "New bot", icon: "plus", haspopup: "dialog", onClick: () => {} }} secondary={{ label: "Import", disabled: true, onClick: () => {} }} />);
    const [a, b] = buttons();
    expect(a.querySelector("svg")).toBeTruthy();
    expect(a.getAttribute("aria-haspopup")).toBe("dialog");
    expect(a.getAttribute("type")).toBe("button");
    expect(b.disabled).toBe(true);
  });

  it("forwards class and attributes, keeping its own class", () => {
    show(<EmptyPanel title="Open something here" class="slot" attrs={{ id: "pane-1", class: "extra", "data-slot": "1" }} />);
    expect(panel().className).toBe("mini-empty-panel slot extra");
    expect(panel().id).toBe("pane-1");
    expect(panel().getAttribute("data-slot")).toBe("1");
  });
});

describe("EmptyPanel: kinds", () => {
  it.each(["empty", "error", "offline"] as const)("%s has its own default icon and keeps its actions", (kind) => {
    show(<EmptyPanel kind={kind} title="T" action={{ label: "Go", onClick: () => {} }} />);
    expect(panel().getAttribute("data-kind")).toBe(kind);
    expect(q(".mini-empty-panel-art[data-icon] svg")).toBeTruthy();
    expect(buttons()).toHaveLength(1);
  });

  it("draws different default icons for empty, error and offline", () => {
    const paths = (["empty", "error", "offline"] as const).map((kind) => {
      show(<EmptyPanel kind={kind} title="T" />);
      return q(".mini-empty-panel-art svg")!.innerHTML;
    });
    expect(new Set(paths).size).toBe(3);
  });

  it("loading shows the kit spinner hidden from screen readers, is never aria-busy, and drops actions and footer", () => {
    show(<EmptyPanel kind="loading" title="Loading tasks" action={{ label: "Add", onClick: () => {} }} secondary={{ label: "Clear", onClick: () => {} }} actions={<button type="button">X</button>}><p class="foot">Hint</p></EmptyPanel>);
    expect(q(".mini-empty-panel-art[data-spinner] .mini-spin")).toBeTruthy();
    expect(q(".mini-empty-panel-art")!.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector("[aria-busy]")).toBeNull();
    expect(q(".mini-empty-panel-actions")).toBeNull();
    expect(q(".mini-empty-panel-extra")).toBeNull();
  });

  it("renders children under the action row, outside it", () => {
    show(<EmptyPanel title="No sessions" action={{ label: "New session", onClick: () => {} }}><span class="keys">⌘T</span></EmptyPanel>);
    const extra = q(".mini-empty-panel-extra")!;
    expect(extra.querySelector(".keys")).toBeTruthy();
    expect(q(".mini-empty-panel-actions")!.contains(extra)).toBe(false);
    expect(q(".mini-empty-panel-actions")!.compareDocumentPosition(extra) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("EmptyPanel: aria", () => {
  it.each([
    ["empty", null],
    ["loading", "status"],
    ["error", "alert"],
    ["offline", "status"],
  ] as const)("%s has live role %s (as StatePanel) on an inner node, never on the panel or around the actions", (kind, role) => {
    show(<EmptyPanel kind={kind} title="T" action={{ label: "Go", onClick: () => {} }} />);
    expect(panel().hasAttribute("role")).toBe(false);
    const live = root.querySelectorAll("[role=status], [role=alert]");
    expect(live.length).toBe(role ? 1 : 0);
    if (role) {
      expect(live[0].getAttribute("role")).toBe(role);
      expect(live[0].querySelector("button")).toBeNull();
    }
    expect(root.querySelector("[aria-busy]")).toBeNull();
  });

  it("announces an empty result politely with announce", () => {
    show(<EmptyPanel announce size="compact" icon="search" title={'Nothing matches "zz".'} />);
    expect(q(".mini-empty-panel-live")!.getAttribute("role")).toBe("status");
  });

  it("mounts the live node empty and fills it with title and body after mount, so it is spoken", async () => {
    render(<EmptyPanel announce title="Nothing matches" body="Try another word." />, root); // no act: effects not yet run
    const live = q(".mini-empty-panel-live")!;
    expect(live.textContent).toBe("");
    await vi.waitFor(() => expect(live.textContent).toBe("Nothing matches Try another word."));
  });

  it("gives a new live node, mounted empty, when the role changes (loading to error)", () => {
    show(<EmptyPanel kind="loading" title="Loading" />);
    expect(q(".mini-empty-panel-live")!.textContent).toBe("Loading");
    render(<EmptyPanel kind="error" title="Couldn't load" />, root);
    const alert = q(".mini-empty-panel-live")!;
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe("");
  });

  it("keeps a caller's role on the panel and puts the live role inside it", () => {
    show(<EmptyPanel kind="error" title="Couldn't load" attrs={{ role: "region" }} action={{ label: "Retry", onClick: () => {} }} />);
    expect(panel().getAttribute("role")).toBe("region");
    expect(document.getElementById(panel().getAttribute("aria-labelledby")!)!.textContent).toBe("Couldn't load");
    const alert = q("[role=alert]")!;
    expect(panel().contains(alert)).toBe(true);
    expect(alert.contains(buttons()[0])).toBe(false);
  });

  it("makes the title a heading at the level asked for, and not otherwise", () => {
    show(<EmptyPanel title="Session ended" level={2} />);
    const t = q(".mini-empty-panel-title")!;
    expect(t.getAttribute("role")).toBe("heading");
    expect(t.getAttribute("aria-level")).toBe("2");
    show(<EmptyPanel title="Session ended" />);
    expect(q(".mini-empty-panel-title")!.hasAttribute("role")).toBe(false);
    expect(q(".mini-empty-panel-title")!.hasAttribute("aria-level")).toBe(false);
  });

  it("hides the icon tile from screen readers", () => {
    show(<EmptyPanel title="T" />);
    expect(q(".mini-empty-panel-art")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("names a region by its title unless the caller named it", () => {
    show(<EmptyPanel title="Open something here" attrs={{ role: "region" }} />);
    expect(panel().getAttribute("role")).toBe("region");
    const by = panel().getAttribute("aria-labelledby")!;
    expect(document.getElementById(by)!.textContent).toBe("Open something here");
    show(<EmptyPanel title="Open something here" attrs={{ role: "region", "aria-label": "Empty pane 1" }} />);
    expect(panel().hasAttribute("aria-labelledby")).toBe(false);
    expect(panel().getAttribute("aria-label")).toBe("Empty pane 1");
  });

  it("gives every panel its own title id", () => {
    show(<div><EmptyPanel title="A" attrs={{ role: "region" }} /><EmptyPanel title="B" attrs={{ role: "region" }} /></div>);
    const ids = [...root.querySelectorAll(".mini-empty-panel-title")].map((t) => t.id);
    expect(ids[0]).not.toBe(ids[1]);
  });
});

describe("EmptyPanel: focus and keys", () => {
  it("runs the primary and secondary actions on click", () => {
    const add = vi.fn(), clear = vi.fn();
    show(<EmptyPanel title="T" action={{ label: "Add", onClick: add }} secondary={{ label: "Clear", onClick: clear }} />);
    act(() => { buttons()[0].click(); buttons()[1].click(); });
    expect(add).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("orders the actions primary first, both native buttons in the Tab order", () => {
    show(<EmptyPanel title="T" action={{ label: "Add", onClick: () => {} }} secondary={{ label: "Clear", onClick: () => {} }} />);
    const [a, b] = buttons();
    expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([a.tabIndex, b.tabIndex]).toEqual([0, 0]);
    expect(panel().hasAttribute("tabindex")).toBe(false);
  });

  it("moves focus to the first action with focusAction", () => {
    show(<EmptyPanel kind="error" title="Couldn't load" focusAction action={{ label: "Retry", onClick: () => {} }} />);
    expect(document.activeElement).toBe(buttons()[0]);
  });

  it("skips a disabled primary when moving focus", () => {
    show(<EmptyPanel title="T" focusAction action={{ label: "Add", disabled: true, onClick: () => {} }} secondary={{ label: "Clear", onClick: () => {} }} />);
    expect(document.activeElement).toBe(buttons()[1]);
  });

  it("does not take focus without focusAction, nor while loading", () => {
    const before = document.activeElement;
    show(<EmptyPanel title="T" action={{ label: "Add", onClick: () => {} }} />);
    expect(document.activeElement).toBe(before);
    show(<EmptyPanel kind="loading" title="T" focusAction action={{ label: "Add", onClick: () => {} }} />);
    expect(document.activeElement).toBe(before);
  });

  it("keeps focus on the secondary when the primary goes away (keyed actions)", () => {
    show(<EmptyPanel title="T" action={{ label: "Add", onClick: () => {} }} secondary={{ label: "Clear", onClick: () => {} }} />);
    const clear = buttons()[1];
    act(() => { clear.focus(); });
    show(<EmptyPanel title="T" secondary={{ label: "Clear", onClick: () => {} }} />);
    expect(buttons()).toEqual([clear]);
    expect(clear.textContent).toBe("Clear");
    expect(document.activeElement).toBe(clear);
  });

  it("never drops focus to <body> through error, loading and error again", () => {
    const retry = { label: "Retry", onClick: () => {} };
    show(<EmptyPanel kind="error" title="Couldn't load" action={retry} />);
    act(() => { buttons()[0].focus(); });
    show(<EmptyPanel kind="loading" title="Loading" action={retry} />);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(q(".mini-empty-panel-title"));
    show(<EmptyPanel kind="error" title="Couldn't load" action={retry} />);
    expect(document.activeElement).toBe(buttons()[0]);
    expect(q(".mini-empty-panel-title")!.hasAttribute("tabindex")).toBe(false);
  });

  it("leaves the keyboard with a dialog that took it in the same render", () => {
    const Form = () => { const el = useRef<HTMLInputElement>(null); useLayoutEffect(() => { el.current?.focus(); }, []); return <input class="form" ref={el} />; };
    const page = (open: boolean) => <>{open && <Form />}<EmptyPanel title="T" action={{ label: "New", onClick: () => {} }} /></>;
    show(page(false));
    act(() => { buttons()[0].focus(); });
    show(page(true));
    expect(document.activeElement).toBe(q(".form"));
  });

  it("focuses the action once loading turns into an error", () => {
    show(<EmptyPanel kind="loading" title="Loading" focusAction action={{ label: "Retry", onClick: () => {} }} />);
    show(<EmptyPanel kind="error" title="Couldn't load" focusAction action={{ label: "Retry", onClick: () => {} }} />);
    expect(document.activeElement).toBe(buttons()[0]);
  });
});

describe("emptyState.css", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const css = strip(readFileSync(join(here, "emptyState.css"), "utf8"));
  const tokens = readFileSync(join(here, "../tokens.css"), "utf8");
  /** Every declaration as [property, value]. */
  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => [m[1], m[2].trim()] as const);
  /** The value with every var(...) removed, nested ones included. */
  const unvar = (v: string) => { let s = v, prev: string; do { prev = s; s = s.replace(/var\([^()]*\)/g, ""); } while (s !== prev); return s; };

  it("is parsed into declarations", () => {
    expect(decls.length).toBeGreaterThan(40);
  });

  it("has no colour literal: no hex, no colour function, no named colour other than system colours", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/i);
    const named = /\b(white|black|red|green|blue|gray|grey|silver|orange|yellow|purple)\b/i;
    for (const [prop, value] of decls) expect(`${prop}: ${unvar(value)}`).not.toMatch(named);
  });

  it("takes every size, space, radius, weight, shadow, opacity and duration from a var()", () => {
    const allowed = new Set(["0", "100%", "44ch"]); // 44ch: the text measure, a layout value with no token
    for (const [prop, value] of decls) {
      const left = unvar(value).match(/-?\d*\.?\d+[a-z%]*/gi) ?? [];
      for (const lit of left) expect(allowed.has(lit) ? lit : `${prop}: ${value}`).toBe(lit);
    }
  });

  it("names the measure in one place only", () => {
    expect(decls.filter(([, v]) => v.includes("44ch")).map(([p]) => p)).toEqual(["max-width"]);
  });

  it("uses only tokens that tokens.css declares", () => {
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/gi)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(20);
    for (const name of used) expect(tokens.includes(`${name}:`) || tokens.includes(`${name} :`) ? name : `${name} (missing)`).toBe(name);
  });

  it("respects reduced motion both ways and forced colours, like the kit's own CSS", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.mini-empty-panel \{ animation: none; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) \.mini-empty-panel \{ animation: none; \}/);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*CanvasText/);
  });

  it("draws compact as the vision's list empties: a bare faint icon, a medium ink2 title; a picture in muted", () => {
    const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? `${sel} (missing)`;
    const icon = rule('.mini-empty-panel[data-size="compact"] .mini-empty-panel-art[data-icon]');
    for (const d of ["background: transparent", "box-shadow: none", "color: var(--faint)"]) expect(icon).toContain(d);
    const title = rule('.mini-empty-panel[data-size="compact"] .mini-empty-panel-title');
    for (const d of ["font-weight: var(--fw-medium)", "color: var(--ink2)"]) expect(title).toContain(d);
    expect(rule(".mini-empty-panel-art[data-picture]")).toContain("color: var(--muted)");
    expect(css).toMatch(/:is\(\[data-size="compact"\], \[data-size="inline"\]\)\[data-kind="error"\] \.mini-empty-panel-art\[data-icon\] \{ background: transparent; \}/);
  });

  it("fills a flex parent and centres its content only when asked", () => {
    expect(css).toContain(".mini-empty-panel[data-fill] { flex: auto; min-height: 0; justify-content: center; }");
  });

  it("styles every size the component writes", () => {
    for (const size of ["compact", "inline"]) expect(css).toContain(`[data-size="${size}"]`);
    for (const kind of ["error", "loading"]) expect(css).toContain(`[data-kind="${kind}"]`);
  });
});
