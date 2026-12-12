// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ICONS } from "../icons";
import { PERMISSION_GLYPH, PERMISSION_WORD, PermissionMark, permissionText, type PermissionState } from "./permissionMark";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => render(null, root));
const q = <T extends Element>(s: string) => root.querySelector(s) as T;
const STATES: PermissionState[] = ["granted", "once", "limited", "denied", "expiring"];

/** The shape a glyph keeps at 10px: what it is made of, with dots narrower than the drawn stroke counted as merging. */
function outline(state: PermissionState, stroke: number) {
  const host = document.createElement("div");
  render(<PermissionMark state={state} variant="mark" />, host);
  const svg = host.querySelector("svg")!;
  const width = Number(svg.getAttribute("stroke-width"));
  expect(width).toBe(stroke);
  const parts = [...svg.children].map((el) => {
    if (el.tagName.toLowerCase() === "circle") return Number(el.getAttribute("r")) * 2 < width ? "dot" : "ring";
    const d = el.getAttribute("d") ?? "";
    return /^M[\d.]+ [\d.]+h[\d.]+$/.test(d) ? "hbar" : `path:${d}`;
  });
  render(null, host);
  return parts;
}

describe("PermissionMark words and glyphs", () => {
  it("gives every state its own word and its own glyph shape, so state is never colour alone", () => {
    expect(new Set(STATES.map((s) => PERMISSION_WORD[s])).size).toBe(STATES.length);
    expect(new Set(STATES.map((s) => ICONS[PERMISSION_GLYPH[s]])).size).toBe(STATES.length);
    for (const s of STATES) expect(ICONS[PERMISSION_GLYPH[s]]).toBeTruthy();
  });
  it("keeps the glyphs apart as drawn: no dots that the stroke fills into a bar, at most one plain bar", () => {
    const shapes = STATES.map((s) => outline(s, 3)); // stroke 2 in the old 16 space is 3 units on the 24 grid
    for (const [i, parts] of shapes.entries()) expect(parts, STATES[i]).not.toContain("dot");
    expect(shapes.filter((parts) => parts.length === 1 && parts[0] === "hbar").length).toBeLessThanOrEqual(1);
    expect(new Set(shapes.map((parts) => parts.join("|"))).size).toBe(STATES.length);
  });
  it("has the vision's three answers and no mark for a question left unanswered", () => {
    expect(PERMISSION_WORD.once).toBe("Allowed once");
    expect(Object.keys(PERMISSION_WORD)).not.toContain("asked");
  });
  it("says the whole answer as one phrase", () => {
    expect(permissionText("granted")).toBe("Allowed");
    expect(permissionText("denied", "Camera")).toBe("Camera: Blocked");
    expect(permissionText("expiring", "Location", "in 10 min")).toBe("Location: Expiring, in 10 min");
    expect(permissionText("limited", undefined, "approximate only")).toBe("Limited, approximate only");
  });
});

describe("PermissionMark pill", () => {
  it.each(STATES)("draws %s with its word, its glyph and its state", (state) => {
    render(<PermissionMark state={state} />, root);
    const el = q<HTMLElement>(".mini-perm-mark");
    expect(el.tagName).toBe("SPAN");
    expect(el.dataset.state).toBe(state);
    expect(el.dataset.variant).toBe("pill");
    expect(q(".mini-perm-word").textContent).toBe(PERMISSION_WORD[state]);
    const svg = q(".mini-perm-glyph svg");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.innerHTML).toBe(ICONS[PERMISSION_GLYPH[state]]);
  });
  it("draws the capability's icon, name and detail, and reads them as one phrase", () => {
    render(<PermissionMark state="expiring" icon="mic" label="Microphone" detail="in 10 min" />, root);
    expect(q(".mini-perm-icon svg").innerHTML).toBe(ICONS.mic);
    expect(q(".mini-perm-label").textContent).toBe("Microphone: ");
    expect(q(".mini-perm-detail").textContent).toBe(", in 10 min");
    expect(root.querySelectorAll(".mini-perm-mark .sr-only").length).toBe(2);
    expect(q(".mini-perm-mark").textContent).toBe("Microphone: Expiring, in 10 min");
  });
  it("leaves out what it is not given", () => {
    render(<PermissionMark state="granted" />, root);
    expect(q(".mini-perm-icon")).toBeNull();
    expect(q(".mini-perm-label")).toBeNull();
    expect(q(".mini-perm-detail")).toBeNull();
  });
  it("is not a control without onClick: no role, not in the Tab order", () => {
    render(<PermissionMark state="denied" label="Camera" />, root);
    const el = q<HTMLElement>(".mini-perm-mark");
    expect(el.getAttribute("role")).toBeNull();
    expect(el.hasAttribute("tabindex")).toBe(false);
    expect(el.hasAttribute("aria-label")).toBe(false);
  });
  it("adds classes after its own and takes a tooltip", () => {
    render(<PermissionMark state="granted" class="in-address" title="Change" />, root);
    expect(q(".mini-perm-mark").className).toBe("mini-perm-mark in-address");
    expect(q(".mini-perm-mark").getAttribute("title")).toBe("Change");
  });
  it("compact, draws the capability and the glyph and keeps the word for screen readers (the address chip)", () => {
    render(<PermissionMark state="once" icon="eye" label="Cam" detail="this visit" compact onClick={() => {}} />, root);
    const b = q<HTMLButtonElement>("button.mini-perm-mark");
    expect(b.hasAttribute("data-compact")).toBe(true);
    expect(q(".mini-perm-icon svg").innerHTML).toBe(ICONS.eye);
    expect(q(".mini-perm-glyph svg").innerHTML).toBe(ICONS[PERMISSION_GLYPH.once]);
    expect(q(".mini-perm-word").classList.contains("sr-only")).toBe(true);
    expect(q(".mini-perm-detail").classList.contains("sr-only")).toBe(true);
    expect(q(".mini-perm-label").classList.contains("sr-only")).toBe(false);
    expect(b.textContent).toBe("Cam: Allowed once, this visit");
    expect(b.getAttribute("title")).toBe("Cam: Allowed once, this visit");
    render(<PermissionMark state="once" label="Cam" compact title="Change" />, root);
    expect(q(".mini-perm-mark").getAttribute("title")).toBe("Change");
  });
  it("draws the word when not compact, with no tooltip of its own", () => {
    render(<PermissionMark state="once" label="Cam" />, root);
    expect(q(".mini-perm-mark").hasAttribute("data-compact")).toBe(false);
    expect(q(".mini-perm-word").classList.contains("sr-only")).toBe(false);
    expect(q(".mini-perm-mark").hasAttribute("title")).toBe(false);
  });
});

describe("PermissionMark as a control", () => {
  it("is a native button that opens what changes the answer", () => {
    const click = vi.fn();
    render(<PermissionMark state="granted" label="Location" onClick={click} haspopup="menu" expanded={false} describedBy="why" />, root);
    const b = q<HTMLButtonElement>("button.mini-perm-mark");
    expect(b.type).toBe("button");
    expect(b.getAttribute("aria-haspopup")).toBe("menu");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-describedby")).toBe("why");
    expect(b.textContent).toBe("Location: Allowed");
    act(() => b.click());
    expect(click).toHaveBeenCalledTimes(1);
  });
  it("takes focus from the keyboard (Enter and Space are the button's own) and leaves the Tab order with tabIndex -1", () => {
    render(<PermissionMark state="denied" onClick={() => {}} />, root);
    const b = q<HTMLButtonElement>("button.mini-perm-mark");
    b.focus();
    expect(document.activeElement).toBe(b);
    render(<PermissionMark state="denied" onClick={() => {}} tabIndex={-1} />, root);
    expect(q("button.mini-perm-mark").getAttribute("tabindex")).toBe("-1");
  });
  it("shows that its menu is open", () => {
    render(<PermissionMark state="limited" onClick={() => {}} haspopup="menu" expanded />, root);
    expect(q("button.mini-perm-mark").getAttribute("aria-expanded")).toBe("true");
  });
});

describe("PermissionMark mark", () => {
  it.each(STATES)("draws %s as a named round glyph, with no text drawn", (state) => {
    render(<PermissionMark state={state} variant="mark" label="Camera" />, root);
    const el = q<HTMLElement>(".mini-perm-mark");
    expect(el.tagName).toBe("SPAN");
    expect(el.dataset.variant).toBe("mark");
    expect(el.getAttribute("role")).toBe("img");
    expect(el.getAttribute("aria-label")).toBe(`Camera: ${PERMISSION_WORD[state]}`);
    expect(el.getAttribute("title")).toBe(`Camera: ${PERMISSION_WORD[state]}`);
    expect(el.textContent).toBe("");
    expect(q(".mini-perm-mark svg").innerHTML).toBe(ICONS[PERMISSION_GLYPH[state]]);
  });
  it("can sit inside the button that asked, since it is not a control", () => {
    render(<button type="button">Share my location<PermissionMark state="granted" variant="mark" label="Location" /></button>, root);
    expect(root.querySelectorAll("button").length).toBe(1);
  });
  it("as a button, is named by its full text", () => {
    const click = vi.fn();
    render(<PermissionMark state="expiring" variant="mark" label="Screen" detail="in 2 min" onClick={click} haspopup="dialog" />, root);
    const b = q<HTMLButtonElement>("button.mini-perm-mark");
    expect(b.getAttribute("aria-label")).toBe("Screen: Expiring, in 2 min");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    expect(b.getAttribute("role")).toBeNull();
    act(() => b.click());
    expect(click).toHaveBeenCalledTimes(1);
  });
});

describe("permissionMark.css", () => {
  const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "permissionMark.css"), "utf8");
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map(([, prop, value]) => [prop, value.trim()] as const);
  const bare = (v: string) => v.replace(/var\(--[a-z0-9-]+\)/g, "");

  it("holds no colour literal", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i);
  });
  it("takes every size, weight, radius, spacing, shadow, opacity and duration from a token", () => {
    const KEYS = /^(?:font-size|font-weight|line-height|border-radius|padding|margin|gap|width|height|box-shadow|opacity|transition|outline|outline-offset|inset|min-height|color|background|background-color)$/;
    const checked = decls.filter(([p]) => KEYS.test(p));
    expect(checked.length).toBeGreaterThan(20);
    for (const [prop, value] of checked) {
      // What is left after the tokens may be 0, keywords and a bare divisor inside calc(), never a length or a time.
      const left = bare(value);
      expect(left, `${prop}: ${value}`).not.toMatch(/(?<![\w-])(?:\d*\.)?\d+(?:px|rem|em|ms|s|%|vh|vw)/);
      if (!left.includes("calc(")) expect(left.replace(/(?<![\w.-])0(?![\w.])/g, ""), `${prop}: ${value}`).not.toMatch(/\d/);
    }
  });
  it("only uses bare 1px hairlines for forced-colours borders", () => {
    const px = [...css.matchAll(/(?<![\w-])\d*\.?\d+px/g)].map((m) => m[0]);
    expect(px.every((p) => p === "1px")).toBe(true);
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*border: 1px solid CanvasText/);
  });
  it("styles every state, and the button's focus ring", () => {
    for (const s of STATES) expect(css).toContain(`.mini-perm-mark[data-state="${s}"]`);
    expect(css).toMatch(/button\.mini-perm-mark:focus-visible\s*\{[^}]*var\(--focus-ring\)/);
  });
  it("draws state only in inks that Liquid Glass retunes (liquidTokens.test.ts INKS)", () => {
    const RETUNED = new Set(["--ink", "--ink2", "--muted", "--faint", "--link", "--agent-ink", "--ok-ink", "--warn-ink", "--danger-ink"]);
    const inks = [...css.matchAll(/(?:--perm-ink|[^-]color)\s*:\s*var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]).filter((n) => n !== "--perm-ink");
    expect(inks.length).toBeGreaterThan(4);
    for (const ink of inks) expect(RETUNED.has(ink), ink).toBe(true);
  });
  it("shows hover and open under forced colours, where box-shadow is dropped", () => {
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(forced).toMatch(/button\.mini-perm-mark:hover \{ border-color: Highlight; \}/);
    expect(forced).toMatch(/button\.mini-perm-mark\[aria-expanded="true"\] \{[^}]*outline: var\(--bw-strong\) solid Highlight/);
    expect(forced).toMatch(/button\.mini-perm-mark\[aria-expanded="true"\]:focus-visible \{ outline-offset: var\(--bw-strong\)/);
  });
  it("stops its fade under reduced motion, as the kit does", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) button\.mini-perm-mark \{ transition: none/);
    expect(css).toContain(':root[data-motion="reduced"] button.mini-perm-mark { transition: none; }');
  });
  it("grows a control to the density's hit target", () => {
    expect(css).toMatch(/button\.mini-perm-mark\[data-variant="pill"\] \{ min-height: var\(--hit-sm\)/);
    expect(css).toMatch(/button\.mini-perm-mark\[data-variant="mark"\]::after \{[^}]*var\(--hit-sm\)/);
  });
  it("refers only to tokens that tokens.css declares", () => {
    const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../tokens.css"), "utf8");
    const own = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    for (const [, name] of css.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
      if (own.has(name)) continue;
      expect(tokens, name).toMatch(new RegExp(`${name}\\s*:`));
    }
  });
});
