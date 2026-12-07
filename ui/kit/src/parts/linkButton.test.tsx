// @vitest-environment happy-dom
// LinkButton: rendering, every tone / size / underline, the toggle and disclosure states, keyboard activation, aria, and a
// stylesheet that takes every value from tokens.css.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { ButtonLink, LinkButton, linkButtonClass, linkRel, type LinkButtonSize, type LinkButtonTone } from "./linkButton";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const mount = (node: preact.ComponentChild) => { act(() => { render(node, root); }); return root.querySelector("button") as HTMLButtonElement; };

describe("LinkButton", () => {
  it("renders a type=button <button> with the kit Button's btn class", () => {
    const b = mount(<LinkButton>Show all</LinkButton>);
    expect(b.tagName).toBe("BUTTON");
    expect(b.type).toBe("button");
    expect(b.textContent).toBe("Show all");
    expect(b.classList.contains("btn")).toBe(true);
    expect(b.className).toBe("btn mini-linkbtn mini-linkbtn-accent mini-linkbtn-sm mini-linkbtn-ul-always");
    expect(root.querySelector("a")).toBeNull();
  });

  it("type=submit passes through", () => {
    expect(mount(<LinkButton type="submit">Send</LinkButton>).type).toBe("submit");
  });

  it.each<LinkButtonTone>(["accent", "muted", "danger", "inherit"])("tone %s", (tone) => {
    expect(mount(<LinkButton tone={tone}>x</LinkButton>).classList.contains(`mini-linkbtn-${tone}`)).toBe(true);
  });

  it.each<LinkButtonSize>(["sm", "md", "inline"])("size %s", (size) => {
    const b = mount(<LinkButton size={size}>x</LinkButton>);
    expect(b.classList.contains(`mini-linkbtn-${size}`)).toBe(true);
    // never the push-button size classes
    expect(b.classList.contains("sm") || b.classList.contains("lg")).toBe(false);
  });

  it("underline defaults: hover for muted, always for the rest; explicit wins", () => {
    expect(linkButtonClass("muted")).toContain("mini-linkbtn-ul-hover");
    expect(linkButtonClass("accent")).toContain("mini-linkbtn-ul-always");
    expect(linkButtonClass("danger")).toContain("mini-linkbtn-ul-always");
    expect(linkButtonClass("muted", "sm", "always")).toContain("mini-linkbtn-ul-always");
    expect(linkButtonClass("accent", "sm", "hover")).toContain("mini-linkbtn-ul-hover");
  });

  it("appends the caller's class last", () => {
    expect(mount(<LinkButton class="extra">x</LinkButton>).className.endsWith(" extra")).toBe(true);
  });

  it("leading and trailing icons are decorative SVGs around the text", () => {
    const b = mount(<LinkButton icon="plus" trailingIcon="popout">Add</LinkButton>);
    const svgs = b.querySelectorAll("svg");
    expect(svgs.length).toBe(2);
    expect(b.firstElementChild).toBe(svgs[0]);
    expect(b.lastElementChild).toBe(svgs[1]);
    svgs.forEach((s) => expect(s.getAttribute("aria-hidden")).toBe("true"));
    expect(b.textContent).toBe("Add");
  });

  it("label, title and describedBy become aria-label, title and aria-describedby", () => {
    const b = mount(<LinkButton label="Open trace of sub-agent 3" title="Open trace" describedBy="hint">Open</LinkButton>);
    expect(b.getAttribute("aria-label")).toBe("Open trace of sub-agent 3");
    expect(b.getAttribute("title")).toBe("Open trace");
    expect(b.getAttribute("aria-describedby")).toBe("hint");
  });

  it("no stray aria attributes by default", () => {
    const b = mount(<LinkButton>x</LinkButton>);
    for (const a of ["aria-pressed", "aria-expanded", "aria-haspopup", "aria-label", "aria-describedby"]) expect(b.hasAttribute(a)).toBe(false);
  });

  it("pressed is a toggle (aria-pressed true / false)", () => {
    expect(mount(<LinkButton pressed>Bots only</LinkButton>).getAttribute("aria-pressed")).toBe("true");
    expect(mount(<LinkButton pressed={false}>Bots only</LinkButton>).getAttribute("aria-pressed")).toBe("false");
  });

  it("expanded and haspopup describe what it opens", () => {
    const b = mount(<LinkButton expanded={false} haspopup="menu">More</LinkButton>);
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-haspopup")).toBe("menu");
    expect(mount(<LinkButton expanded>Details</LinkButton>).getAttribute("aria-expanded")).toBe("true");
  });

  it("click fires onClick; disabled blocks it", () => {
    const onClick = vi.fn();
    const b = mount(<LinkButton onClick={onClick}>Go</LinkButton>);
    act(() => { b.click(); });
    expect(onClick).toHaveBeenCalledTimes(1);
    const d = mount(<LinkButton onClick={onClick} disabled>Go</LinkButton>);
    expect(d.disabled).toBe(true);
    act(() => { d.click(); });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is in the Tab order and keyboard-focusable; tabIndex -1 takes it out", () => {
    const b = mount(<LinkButton>Go</LinkButton>);
    b.focus();
    expect(document.activeElement).toBe(b);
    expect(b.tabIndex).toBe(0);
    expect(mount(<LinkButton tabIndex={-1}>Go</LinkButton>).getAttribute("tabindex")).toBe("-1");
  });

  it("keys are left to the native <button>: no key handler, and Enter/Space keydowns are neither prevented nor stopped", () => {
    // happy-dom does not turn keys into clicks, so this checks the contract that makes the browser do it: a real <button>,
    // enabled, with nothing of ours listening for keys.
    const onClick = vi.fn();
    const b = mount(<LinkButton onClick={onClick}>Go</LinkButton>);
    expect(b).toBeInstanceOf(HTMLButtonElement);
    expect(b.onkeydown).toBeNull();
    expect(b.onkeyup).toBeNull();
    const seen: string[] = [];
    const listen = (e: Event) => seen.push((e as KeyboardEvent).key);
    root.addEventListener("keydown", listen);
    for (const key of ["Enter", " "]) {
      const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      b.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    root.removeEventListener("keydown", listen);
    expect(seen).toEqual(["Enter", " "]);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("a lone trailing icon is marked as trailing, a lone leading icon as leading (inline margins key on these)", () => {
    const t = mount(<LinkButton size="inline" trailingIcon="popout">Open trace</LinkButton>);
    expect(t.classList.contains("mini-linkbtn-trail")).toBe(true);
    expect(t.classList.contains("mini-linkbtn-lead")).toBe(false);
    expect(t.lastElementChild?.tagName.toLowerCase()).toBe("svg");
    const l = mount(<LinkButton size="inline" icon="plus">Add</LinkButton>);
    expect(l.classList.contains("mini-linkbtn-lead")).toBe(true);
    expect(l.classList.contains("mini-linkbtn-trail")).toBe(false);
    const n = mount(<LinkButton size="inline">Plain</LinkButton>);
    expect(n.classList.contains("mini-linkbtn-lead") || n.classList.contains("mini-linkbtn-trail")).toBe(false);
  });

  it("current and busy become aria-current and aria-busy (absent when false)", () => {
    expect(mount(<LinkButton current>WO-12</LinkButton>).getAttribute("aria-current")).toBe("true");
    expect(mount(<LinkButton current="page">Home</LinkButton>).getAttribute("aria-current")).toBe("page");
    expect(mount(<LinkButton busy>Opening…</LinkButton>).getAttribute("aria-busy")).toBe("true");
    const b = mount(<LinkButton current={false} busy={false}>x</LinkButton>);
    expect(b.hasAttribute("aria-current")).toBe(false);
    expect(b.hasAttribute("aria-busy")).toBe(false);
  });

  it("linkButtonClass styles a raw element: it carries btn and matches .btn.mini-linkbtn", () => {
    const a = document.createElement("a");
    a.className = linkButtonClass("muted", "inline");
    expect(a.matches(".btn.mini-linkbtn.mini-linkbtn-muted.mini-linkbtn-inline.mini-linkbtn-ul-hover")).toBe(true);
    expect(mount(<LinkButton>x</LinkButton>).className).toBe(linkButtonClass());
  });
});

describe("ButtonLink", () => {
  const mountA = (node: preact.ComponentChild) => { act(() => { render(node, root); }); return root.querySelector("a") as HTMLAnchorElement; };

  it("is an <a href> with the push-button classes, no type and no disabled", () => {
    const a = mountA(<ButtonLink href="https://example.test/doc" kind="ghost" size="sm" label="Open the linked document">Open</ButtonLink>);
    expect(a.tagName).toBe("A");
    expect(a.getAttribute("href")).toBe("https://example.test/doc");
    expect(a.className).toBe("btn mini-btnlink ghost sm");
    expect(a.hasAttribute("type")).toBe(false);
    expect(a.hasAttribute("disabled")).toBe(false);
    expect(a.getAttribute("aria-label")).toBe("Open the linked document");
    expect(a.hasAttribute("rel")).toBe(false);
    expect(root.querySelector("button")).toBeNull();
  });

  it("target=_blank always gets noopener noreferrer, merged with the caller's rel", () => {
    expect(mountA(<ButtonLink href="/x" target="_blank">Join</ButtonLink>).getAttribute("rel")).toBe("noopener noreferrer");
    expect(mountA(<ButtonLink href="/x" target="_blank" rel="external noopener">Join</ButtonLink>).getAttribute("rel")).toBe("external noopener noreferrer");
    expect(linkRel(undefined, "me")).toBe("me");
    expect(linkRel()).toBeUndefined();
  });

  it("disabled drops href, target and click, and sets aria-disabled", () => {
    const onClick = vi.fn();
    const a = mountA(<ButtonLink href="/x" target="_blank" disabled onClick={onClick}>Join</ButtonLink>);
    expect(a.hasAttribute("href")).toBe(false);
    expect(a.hasAttribute("target")).toBe(false);
    expect(a.getAttribute("aria-disabled")).toBe("true");
    act(() => { a.click(); });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("leading icon is a decorative SVG", () => {
    const a = mountA(<ButtonLink href="/x" icon="popout">Open</ButtonLink>);
    expect(a.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("linkButton.css", () => {
  const css = readFileSync("src/parts/linkButton.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = readFileSync("src/tokens.css", "utf8");

  const decls = [...css.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => ({ prop: m[1], value: m[2].trim() }));

  it("declares every tone, size, underline and state", () => {
    for (const sel of ["mini-linkbtn-muted", "mini-linkbtn-danger", "mini-linkbtn-inherit", "mini-linkbtn-md", "mini-linkbtn-inline", "mini-linkbtn-ul-hover",
      ":hover:not(:disabled)", ":active:not(:disabled)", ":focus-visible", ":disabled", '[aria-pressed="true"]', "[aria-current]", "mini-btnlink", 'aria-disabled="true"', "prefers-reduced-motion", 'data-motion="reduced"', "forced-colors"]) {
      expect(css).toContain(sel);
    }
  });

  // selector → declarations, top level and inside @media (the forced-colours block keeps its own map).
  const rulesOf = (src: string) => {
    const out = new Map<string, Record<string, string>>();
    for (const m of src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const body: Record<string, string> = {};
      for (const d of m[2].matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) body[d[1]] = d[2].trim();
      for (const sel of m[1].split(",")) out.set(sel.trim().replace(/\s+/g, " "), body);
    }
    return out;
  };
  const fcStart = css.indexOf("@media (forced-colors: active)");
  const normal = rulesOf(css.slice(0, fcStart));
  const forced = rulesOf(css.slice(fcStart).replace(/^@media[^{]*\{/, ""));
  const spec = (sel: string) => {
    const s = sel.replace(/:not\(([^()]*)\)/g, " $1 ");
    return [(s.match(/#/g) ?? []).length, (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length, 0];
  };
  const beats = (a: string, b: string) => { const [x, y] = [spec(a), spec(b)]; return x[0] !== y[0] ? x[0] > y[0] : x[1] >= y[1]; };

  it("state rules set the expected underline: pressed/current and disabled hide it, ul-hover hides it until hover", () => {
    expect(normal.get('.btn.mini-linkbtn.mini-linkbtn.mini-linkbtn[aria-pressed="true"]')?.["text-decoration-color"]).toBe("transparent");
    expect(normal.get('.btn.mini-linkbtn.mini-linkbtn.mini-linkbtn[aria-current]:not([aria-current="false"])')?.["text-decoration-color"]).toBe("transparent");
    expect(normal.get(".btn.mini-linkbtn.mini-linkbtn:disabled")?.["text-decoration-color"]).toBe("transparent");
    expect(normal.get(".btn.mini-linkbtn.mini-linkbtn-ul-hover")?.["text-decoration-color"]).toBe("transparent");
    expect(normal.get(".btn.mini-linkbtn:hover:not(:disabled)")?.["text-decoration-color"]).toBe("currentColor");
  });

  it("the on state changes more than colour (weight), and outranks every tone and hover rule", () => {
    const on = '.btn.mini-linkbtn.mini-linkbtn.mini-linkbtn[aria-pressed="true"]';
    expect(Object.keys(normal.get(on) ?? {}).filter((p) => p !== "color").length).toBeGreaterThan(0);
    expect(normal.get(on)?.["font-weight"]).toBe("var(--fw-semibold)");
    for (const sel of [".btn.mini-linkbtn.mini-linkbtn-muted", ".btn.mini-linkbtn.mini-linkbtn-ul-hover", ".btn.mini-linkbtn.mini-linkbtn-muted:hover:not(:disabled)", ".btn.mini-linkbtn:hover:not(:disabled)"]) {
      expect(normal.has(sel), sel).toBe(true);
      expect(beats(on, sel), `${on} vs ${sel}`).toBe(true);
    }
  });

  it("forced colours: LinkText outranks every tone, underline and hover rule; disabled and on outrank LinkText", () => {
    const base = ".btn.mini-linkbtn.mini-linkbtn.mini-linkbtn";
    const hover = `${base}:hover:not(:disabled)`;
    expect(forced.get(base)?.color).toBe("LinkText");
    expect(forced.get(hover)?.color).toBe("LinkText");
    let checked = 0;
    for (const sel of normal.keys()) {
      // the on and disabled rules are overridden by their own forced-colours rules, checked below
      if (!sel.startsWith(".btn.mini-linkbtn") || sel.includes("[aria-") || sel.endsWith(":disabled")) continue;
      if (!normal.get(sel)?.color && !normal.get(sel)?.["text-decoration-color"]) continue;
      expect(beats(sel.includes(":hover") ? hover : base, sel), `forced LinkText vs ${sel}`).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(6);
    const dis = ".btn.mini-linkbtn.mini-linkbtn.mini-linkbtn.mini-linkbtn:disabled";
    const on = '.btn.mini-linkbtn.mini-linkbtn.mini-linkbtn.mini-linkbtn[aria-pressed="true"]';
    expect(forced.get(dis)?.color).toBe("GrayText");
    expect(forced.get(on)?.color).toBe("CanvasText");
    expect(beats(dis, hover) && beats(on, hover) && beats(dis, base) && beats(on, base)).toBe(true);
  });

  it("inline icon margins key on lead/trail classes, not on :first-child alone; the inline size is an inline-block", () => {
    expect(normal.get(".btn.mini-linkbtn.mini-linkbtn-inline.mini-linkbtn-trail > svg:last-child")?.["margin-inline-start"]).toBe("var(--sp-1)");
    expect(normal.get(".btn.mini-linkbtn.mini-linkbtn-inline.mini-linkbtn-lead > svg:first-child")?.["margin-inline-end"]).toBe("var(--sp-1)");
    expect(css).not.toMatch(/svg:last-child:not\(:first-child\)/);
    expect(normal.get(".btn.mini-linkbtn.mini-linkbtn-inline")?.display).toBe("inline-block");
    expect(normal.get(".btn.mini-linkbtn.mini-linkbtn-inline")?.["max-width"]).toBe("100%");
  });

  it("has no hex, rgb/hsl/oklch or named colours, and no px/rem/em/ms/s literals", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgba?|hsla?|oklch|lab|lch|color-mix)\(/i);
    for (const { prop, value } of decls) {
      const bare = value.replace(/var\(--[a-z0-9-]+\)/gi, "").replace(/^100%$/, "");
      expect(bare, `${prop}: ${value}`).not.toMatch(/\d*\.?\d+(px|rem|em|ms|s)\b/);
      expect(bare, `${prop}: ${value}`).not.toMatch(/\b(?!0\b)\d*\.?\d+\b/);
    }
  });

  it("every colour, size, weight, radius, border, opacity and duration comes from var()", () => {
    const keywords = /^(transparent|currentColor|inherit|none|0|100%|LinkText|GrayText|CanvasText)$/;
    const tokenised = ["color", "font-size", "font-weight", "line-height", "border-radius", "gap", "opacity", "min-height", "text-decoration-thickness", "text-underline-offset", "outline-offset"];
    for (const { prop, value } of decls) {
      if (tokenised.includes(prop) && !keywords.test(value)) expect(value, prop).toMatch(/^var\(--[a-z0-9-]+\)$/);
    }
  });

  it("only uses tokens that tokens.css declares", () => {
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)\)/gi)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(10);
    for (const t of used) expect(tokens, t).toMatch(new RegExp(`${t}\\s*:`));
  });
});
