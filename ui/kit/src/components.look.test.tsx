// @vitest-environment happy-dom
// Theme format 2, K1: the checkbox, badge, tile and segmented fallback draw from classes, not inline styles, and the new
// Group and the tile's accent tone exist. Their CSS rules carry today's values when no look is set.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ComponentChild, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Badge, Checkbox, Field, Group, Segmented, SubNav, Tile } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (vnode: ComponentChild) => act(() => { render(vnode, root); });
/** The one element matching `sel`, or a failure that says so. */
function one<T extends Element>(sel: string): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`no element matches ${sel}`);
  return el;
}
const css = readFileSync("src/tokens.css", "utf8").replace(/\s+/g, " ");
const STYLE_KEYS = ["border", "boxShadow", "outline", "borderRadius"] as const;

describe("Checkbox", () => {
  for (const checked of [false, true]) {
    it(`renders no inline border, box-shadow, outline or border-radius when ${checked ? "checked" : "unchecked"}, and data-checked follows the prop`, () => {
      mount(<Checkbox checked={checked} onChange={() => {}} label="x" />);
      const box = one<HTMLElement>(".box");
      for (const k of STYLE_KEYS) expect(box.style[k], k).toBe("");
      expect(box.style.background).toBe("");
      expect(box.style.transition).toBe("");
      expect(box.hasAttribute("data-checked")).toBe(checked);
    });
  }

  it("still shows data-checked when a checked box with no onChange is clicked twice (the refused change cannot disagree)", () => {
    mount(<Checkbox checked label="x" />);
    const input = one<HTMLInputElement>("input");
    act(() => { input.click(); });
    act(() => { input.click(); });
    expect(one<HTMLElement>(".box").hasAttribute("data-checked")).toBe(true);
  });

  it("has its ring and ticked state in CSS, and no new rule keys on :checked", () => {
    expect(css).toMatch(/\.mini-check > \.box \{[^}]*border-radius: var\(--r-xs\);[^}]*box-shadow: inset 0 0 0 1\.5px var\(--ctl-line\);[^}]*transition: background-color var\(--dur-fast\) var\(--ease\), box-shadow var\(--dur-fast\) var\(--ease\);/);
    expect(css).toContain(".mini-check > .box[data-checked] { background-color: var(--accent-fill); color: var(--on-accent); box-shadow: inset 0 1px 0 rgba(255,255,255,.22), inset 0 0 0 .5px rgba(0,0,0,.18); }");
    expect(css.match(/\.mini-check > input:checked/g)).toBeNull();
  });
});

describe("Badge", () => {
  it("renders num mini-badge, with no data-kind for no kind and for an explicit neutral, and the same markup for both", () => {
    mount(<Badge>a</Badge>);
    const plain = root.innerHTML;
    const el = one<HTMLElement>("span");
    expect(el.className).toBe("num mini-badge");
    expect(el.hasAttribute("data-kind")).toBe(false);
    expect(el.style.background).toBe("");
    expect(el.style.borderRadius).toBe("");
    mount(<Badge kind="neutral">a</Badge>);
    expect(root.innerHTML).toBe(plain);
  });

  it("has data-kind and its own inline colours for any other kind", () => {
    mount(<Badge kind="ok">a</Badge>);
    const el = one<HTMLElement>("span");
    expect(el.getAttribute("data-kind")).toBe("ok");
    expect(el.className).toBe("num mini-badge");
    expect(el.style.background).toBe("var(--ok-wash)");
    expect(el.style.color).toBe("var(--ok-ink)");
  });

  it("puts the neutral radius, fill and ink in CSS", () => {
    expect(css).toContain(".mini-badge { border-radius: var(--c-badge-r, var(--r-sm)); }");
    expect(css).toContain(".mini-badge:not([data-kind]) { background: var(--c-badge-c, var(--fill2)); color: var(--muted); }");
  });
});

describe("Tile", () => {
  it("draws an icon that came with a listed app as a picture, so nothing in it becomes part of the page", () => {
    for (const drawn of ["#234", "currentColor"]) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path stroke="${drawn}" d="M2 8h12"/><foreignObject><img src="x" onerror="globalThis.__iconRan = true"/></foreignObject><a href="javascript:void 0"><text>x</text></a></svg>`;
      mount(<Tile icon="box" size={50} svg={svg} />);
      const tile = root.querySelector<HTMLElement>(".mini-tile")!;
      expect(tile.querySelector("svg, path, foreignObject, a, [onerror]")).toBeNull();
      const pic = tile.firstElementChild as HTMLElement;
      const from = pic.tagName === "IMG" ? pic.getAttribute("src")! : pic.getAttribute("style")!;
      expect(from).toContain("data:image/svg+xml");
      expect(pic.tagName).toBe(drawn === "currentColor" ? "SPAN" : "IMG");
    }
  });
  it("renders the mini-tile class and no inline fill, radius, elevation or ink unless passed", () => {
    mount(<Tile icon="box" />);
    const el = one<HTMLElement>(".mini-tile");
    expect(el.style.background).toBe("");
    expect(el.style.borderRadius).toBe("");
    expect(el.style.boxShadow).toBe("");
    expect(el.style.color).toBe("");
    expect(el.hasAttribute("data-tone")).toBe(false);
  });

  it("keeps the inline style of a bg, radius or color the caller passes", () => {
    mount(<Tile icon="box" bg="red" radius={3} color="blue" />);
    const el = one<HTMLElement>(".mini-tile");
    expect(el.style.background).toBe("red");
    expect(el.style.borderRadius).toBe("3px");
    expect(el.style.color).toBe("blue");
  });

  it('sets data-tone="accent" for tone="accent", and a caller colour still wins', () => {
    mount(<Tile icon="box" tone="accent" color="red" />);
    const el = one<HTMLElement>(".mini-tile");
    expect(el.getAttribute("data-tone")).toBe("accent");
    expect(el.style.color).toBe("red");
  });

  it("carries today's values in CSS when no --c-* is set", () => {
    expect(css).toContain(".mini-tile { display: inline-flex; align-items: center; justify-content: center; color: var(--ink); background: var(--c-tile-c, var(--raised)); border-radius: var(--c-tile-r, 8px); box-shadow: var(--c-tile-sh, var(--pill-shadow)); }");
  });

  it("declares the accent tone's glyph, fill and elevation exactly", () => {
    expect(css).toContain('.mini-tile[data-tone="accent"] { color: var(--accent-text); background: var(--c-tilea-c, var(--fill2)); box-shadow: var(--c-tilea-sh, none); }');
  });
});

describe("Group", () => {
  it("renders the mini-group class with no inline style", () => {
    mount(<Group>x</Group>);
    const el = one<HTMLElement>(".mini-group");
    expect(el.textContent).toBe("x");
    expect(el.getAttribute("style")).toBeNull();
  });

  it("carries today's values in CSS, and a forced-colours border in its own block", () => {
    expect(css).toContain(".mini-group { background: var(--c-group-c, var(--fill)); border-radius: var(--c-group-r, var(--r-xl)); box-shadow: var(--c-group-sh, none); }");
    expect(css).toContain("@media (forced-colors: active) { .mini-group { border: 1px solid ButtonText; } }");
  });
});

describe("Segmented before it has measured", () => {
  it("marks the selected button data-fallback, with no inline background or shadow", () => {
    // Rendered outside act: the first commit is all there is until the measurement lands.
    render(<Segmented items={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} value="a" onChange={() => {}} />, root);
    const [a, b] = Array.from(root.querySelectorAll<HTMLElement>("button"));
    expect(a?.hasAttribute("data-fallback")).toBe(true);
    expect(b?.hasAttribute("data-fallback")).toBe(false);
    expect(a?.getAttribute("style")).toBeNull();
    expect(css).toContain(".mini-seg [data-fallback] { background: var(--c-thumb-c, var(--raised)); box-shadow: var(--c-thumb-sh, var(--pill-shadow)); }");
  });
});

describe("Segmented when its items resize", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("moves the thumb to the selected button's new box without a change of selection", () => {
    // Text size, font and density all resize the buttons while the value stays the same.
    const fired: (() => void)[] = [];
    const seen: Element[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { fired.push(cb); } observe(el: Element) { seen.push(el); } disconnect() {} });
    let size = { x: 2, w: 60 };
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(() => size.x);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => size.w);
    mount(<Segmented items={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} value="b" onChange={() => {}} />);
    const thumb = () => one<HTMLElement>(".thumb");
    expect(thumb().style.width).toBe("60px");
    expect(seen).toContain(one(".mini-seg"));
    expect(seen).toContain(one('button[aria-selected="true"]'));

    size = { x: 71, w: 84 };
    act(() => { for (const cb of fired) cb(); });
    expect(thumb().style.width).toBe("84px");
    expect(thumb().style.transform).toBe("translateX(71px)");
  });
});

describe("Field with an error", () => {
  it("leaves its ring to the stylesheet, so the focus ring can replace the red one while the person types", () => {
    mount(<Field label="Email" value="nope" error="Enter a valid email" />);
    expect(one<HTMLInputElement>("input").getAttribute("aria-invalid")).toBe("true");
    expect(one<HTMLInputElement>("input").style.boxShadow).toBe("");
    const controls = readFileSync("src/controls.css", "utf8");
    // The focus rule comes last, after the 1x form of the red ring, at the same weight or more.
    expect(controls.indexOf('.inp[aria-invalid="true"]:focus {')).toBeGreaterThan(controls.lastIndexOf('.inp[aria-invalid="true"], .mini-color'));
  });
});

describe("SubNav count", () => {
  it("is the shared count pill, drawn by its class", () => {
    mount(<SubNav items={[{ value: "a", label: "Requests", icon: "inbox", right: 3 }]} value="a" onChange={() => {}} />);
    expect(one<HTMLElement>(".mini-subnav-n").textContent).toBe("3");
    expect(one<HTMLElement>(".mini-subnav-n").getAttribute("style")).toBeNull();
  });
});
