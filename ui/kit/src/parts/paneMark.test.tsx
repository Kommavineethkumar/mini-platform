// @vitest-environment happy-dom
// The pane mark in a real DOM: who owns the pane, how much it needs you, and that its CSS speaks only in tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PANE_MARK_OWNERS, PANE_MARK_STATES, PANE_POSITIONS, PaneMark, PanePositionMark, paneMarkDetail, paneMarkName } from "./paneMark";
import { PermissionMark } from "./permissionMark";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mark = () => root.querySelector<HTMLElement>(".mini-pane-mark")!;

describe("PaneMark", () => {
  it("renders the vision's six examples", () => {
    const cases = [
      [{ label: "Notes" }, "Notes · yours"],
      [{ label: "Browser", state: "dim" as const }, "Browser · can wait"],
      [{ label: "Mail", state: "held" as const, count: 3 }, "Mail · 3 held"],
      [{ label: "Browser", owner: "agent" as const, detail: "agent working" }, "Browser · agent working"],
      [{ label: "Terminal", owner: "guest" as const, detail: "guest codex-bridge" }, "Terminal · guest codex-bridge"],
      [{ label: "Agent", owner: "agent" as const, state: "wait" as const }, "Agent · needs you"],
    ] as const;
    for (const [props, text] of cases) {
      act(() => { render(<PaneMark {...props} />, root); });
      expect(mark().querySelector(".mini-pane-mark-text")!.textContent).toBe(text);
    }
  });

  it("carries every owner and state as data attributes, defaulting to you and lit", () => {
    act(() => { render(<PaneMark label="Notes" />, root); });
    expect([mark().dataset.owner, mark().dataset.state]).toEqual(["you", "lit"]);
    for (const owner of PANE_MARK_OWNERS) for (const state of PANE_MARK_STATES) {
      act(() => { render(<PaneMark label="P" owner={owner} state={state} />, root); });
      expect([mark().dataset.owner, mark().dataset.state]).toEqual([owner, state]);
      expect(mark().querySelector(".mini-pane-mark-dot")!.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("shows a count when held and never a count otherwise", () => {
    expect(paneMarkDetail({ state: "held", count: 3 })).toBe("3 held");
    expect(paneMarkDetail({ state: "held" })).toBe("held");
    expect(paneMarkDetail({ state: "held", count: 0 })).toBe("held");
    expect(paneMarkDetail({ state: "lit", count: 3 })).toBe("yours");
    expect(paneMarkDetail({ owner: "private" })).toBe("private");
  });

  it("keeps whose pane it is visible when it is not lit, and says 'needs you' whenever it waits", () => {
    expect(paneMarkDetail({ label: "Browser", owner: "agent", state: "held", count: 2 })).toBe("agent · 2 held");
    expect(paneMarkDetail({ label: "Terminal", owner: "guest", state: "wait" })).toBe("guest · needs you");
    expect(paneMarkDetail({ label: "Notes", owner: "private", state: "dim" })).toBe("private · can wait");
    // The label already names the owner: not repeated.
    expect(paneMarkDetail({ label: "Agent", owner: "agent", state: "wait" })).toBe("needs you");
    // A caller's detail on a waiting mark still shows the attention word, so waiting is never the amber ring alone.
    expect(paneMarkDetail({ label: "Mail", state: "wait", detail: "reply drafted" })).toBe("reply drafted · needs you");
    expect(paneMarkDetail({ label: "Mail", state: "wait", detail: "needs you now" })).toBe("needs you now");
    act(() => { render(<PaneMark label="Browser" owner="agent" state="held" count={2} />, root); });
    expect(mark().querySelector(".mini-pane-mark-text")!.textContent).toBe("Browser · agent · 2 held");
  });

  it("draws private as a lock, so it is never a second guest dot", () => {
    act(() => { render(<PaneMark label="T" owner="guest" />, root); });
    const guest = mark().querySelector(".mini-pane-mark-dot")!;
    expect(guest.querySelector("svg")).toBeNull();
    act(() => { render(<PaneMark label="T" owner="private" />, root); });
    const priv = mark().querySelector(".mini-pane-mark-dot")!;
    expect(priv.classList.contains("mini-pane-mark-lock")).toBe(true);
    expect(priv.querySelector("svg")).not.toBeNull();
    expect(priv.getAttribute("aria-hidden")).toBe("true");
  });

  it("names owner and attention in words, not colour alone", () => {
    expect(paneMarkName({ label: "Notes" })).toBe("Notes, yours");
    expect(paneMarkName({ label: "Agent", owner: "agent", state: "wait" })).toBe("Agent, needs you, agent pane");
    expect(paneMarkName({ label: "Browser", owner: "agent", detail: "agent working" })).toBe("Browser, agent working");
    expect(paneMarkName({ label: "Notes", owner: "private", state: "dim" })).toBe("Notes, private, can wait");
    expect(paneMarkName({ label: "Mail", state: "held", count: 3 })).toBe("Mail, 3 held, yours");
    act(() => { render(<PaneMark label="Terminal" owner="guest" />, root); });
    expect(mark().querySelector(".sr-only")!.textContent).toBe("Terminal, guest");
    expect(mark().querySelector(".mini-pane-mark-text")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("announces 'needs you' through a polite region that was already there before the change", () => {
    const region = () => root.querySelector<HTMLElement>("[role=status]")!;
    act(() => { render(<PaneMark label="Agent" owner="agent" />, root); });
    expect(mark().tagName).toBe("SPAN");
    expect(mark().getAttribute("role")).toBeNull();
    expect(mark().getAttribute("aria-live")).toBeNull();
    expect(root.querySelectorAll("[role=status]").length).toBe(1);
    const before = region();
    expect(before.getAttribute("aria-live")).toBe("polite");
    expect(before.textContent).toBe("");
    for (const state of ["dim", "held"] as const) {
      act(() => { render(<PaneMark label="Agent" owner="agent" state={state} />, root); });
      expect(region().textContent).toBe("");
    }
    act(() => { render(<PaneMark label="Agent" owner="agent" state="wait" />, root); });
    expect(region()).toBe(before);
    expect(region().getAttribute("aria-live")).toBe("polite");
    expect(region().textContent).toBe("Agent, needs you");
  });

  it("announces a clickable mark too, from outside the button so it never joins the button's name", () => {
    act(() => { render(<PaneMark label="Mail" onClick={() => {}} />, root); });
    const before = root.querySelector<HTMLElement>("[role=status]")!;
    expect(mark().contains(before)).toBe(false);
    act(() => { render(<PaneMark label="Mail" state="wait" onClick={() => {}} />, root); });
    expect(root.querySelector("[role=status]")).toBe(before);
    expect(before.textContent).toBe("Mail, needs you");
  });

  it("describes the popup a button opens and shows its full text as a tooltip", () => {
    act(() => { render(<PaneMark label="Mail" state="held" count={2} onClick={() => {}} expanded haspopup="dialog" describedBy="d" tabIndex={-1} />, root); });
    const b = mark();
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    expect(b.getAttribute("aria-describedby")).toBe("d");
    expect(b.getAttribute("tabindex")).toBe("-1");
    expect(b.getAttribute("title")).toBe("Mail · 2 held");
    act(() => { render(<PaneMark label="Notes" title="Notes, open in the left pane" />, root); });
    expect(mark().getAttribute("title")).toBe("Notes, open in the left pane");
  });

  it("is an address chip without a dot that can hold a permission mark", () => {
    act(() => { render(<PaneMark label="tideline.example" dot={false}><PermissionMark variant="mark" state="granted" /></PaneMark>, root); });
    expect(mark().querySelector(".mini-pane-mark-dot")).toBeNull();
    expect(mark().dataset.owner).toBeUndefined();
    expect(mark().querySelector(".mini-pane-mark-text")!.textContent).toBe("tideline.example");
    expect(mark().querySelector(".sr-only")!.textContent).toBe("tideline.example");
    expect(mark().querySelector(".mini-pane-mark-end .mini-perm-mark")).not.toBeNull();
  });

  it("becomes a focusable button when it does something, reachable by keyboard", () => {
    const onClick = vi.fn();
    act(() => { render(<PaneMark label="Mail" state="held" count={2} onClick={onClick} class="x" id="m" />, root); });
    const b = mark() as HTMLButtonElement;
    expect(b.tagName).toBe("BUTTON");
    expect(b.type).toBe("button");
    expect(b.className).toBe("mini-pane-mark x");
    expect(b.id).toBe("m");
    expect(b.getAttribute("role")).toBeNull();
    b.focus();
    expect(document.activeElement).toBe(b);
    // A native button turns Enter and Space into a click; the click is what the mark listens to.
    act(() => { b.click(); });
    expect(onClick).toHaveBeenCalledTimes(1);
    act(() => { b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("PanePositionMark", () => {
  const glyph = () => root.querySelector<HTMLElement>(".mini-pane-pos")!;
  it("names each position and fills its slot", () => {
    const xs: string[] = [];
    for (const position of PANE_POSITIONS) {
      act(() => { render(<PanePositionMark position={position} panes={3} />, root); });
      const name = position === "dock" ? "In the dock" : `In ${position} pane`;
      expect([glyph().getAttribute("role"), glyph().getAttribute("aria-label"), glyph().title]).toEqual(["img", name, name]);
      expect(glyph().querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
      expect(glyph().dataset.position).toBe(position);
      xs.push(glyph().querySelector(".mini-pane-pos-slot")!.getAttribute("x")!);
    }
    expect(new Set(xs).size).toBe(4);
  });

  it("draws one divider per extra pane and takes the accent when focused", () => {
    act(() => { render(<PanePositionMark position="right" panes={2} />, root); });
    expect(glyph().querySelectorAll("path").length).toBe(1);
    expect(glyph().hasAttribute("data-focused")).toBe(false);
    act(() => { render(<PanePositionMark position="middle" focused />, root); });
    expect(glyph().querySelectorAll("path").length).toBe(2);
    expect(glyph().hasAttribute("data-focused")).toBe(true);
  });
});

describe("paneMark.css", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "paneMark.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "tokens.css"), "utf8");
  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => [m[1], m[2].trim()] as const);

  it("has no hex, rgb, hsl or oklch colour", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|color-mix)\(/i);
  });

  it("takes every length, size, weight, opacity and duration from a token", () => {
    const literal = /(?<![\w-])(\d*\.)?\d+(px|rem|em|ms|s|%)?(?![\w-])/g;
    for (const [prop, value] of decls) {
      const bare = value.replace(/var\(--[\w-]+\)/g, "").replace(/\b(100%|0)\b/g, "");
      if (prop === "min-width" || prop === "max-width") continue; // 0 and 100% only, checked below
      expect([prop, bare.match(literal)]).toEqual([prop, null]);
    }
    expect(decls.filter(([p]) => p === "max-width" || p === "min-width").map(([, v]) => v)).toEqual(["100%", "0"]);
  });

  it("uses only tokens that tokens.css declares", () => {
    for (const [, name] of css.matchAll(/var\((--[\w-]+)/g)) expect(tokens, name).toContain(`${name}:`);
  });

  it("covers every owner and state, reduced motion and forced colours", () => {
    for (const s of ["dim", "held", "wait"]) expect(css).toContain(`[data-state="${s}"]`);
    for (const o of ["agent", "guest", "private"]) expect(css).toContain(`[data-owner="${o}"]`);
    expect(css).toContain('[data-motion="reduced"]');
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("forced-colors");
    expect(css).toContain(".mini-pane-pos[data-focused]");
  });

  it("keeps a dimmed mark's text readable: no opacity on the chip, no disabled token", () => {
    expect(css).not.toContain("--op-disabled");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const);
    for (const [sel, body] of rules) if (/opacity/.test(body)) expect(sel).toMatch(/\.mini-pane-mark-dot$/);
  });

  it("sizes the static chip from spacing and only the button from the hit-target tokens", () => {
    const rule = (sel: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1].trim() === sel)?.[2] ?? "";
    expect(rule(".mini-pane-mark")).toContain("min-height: var(--sp-6)");
    expect(rule(".mini-pane-mark")).not.toContain("--seg-h");
    expect(rule("button.mini-pane-mark")).toContain("min-height: var(--seg-h)");
  });
});
