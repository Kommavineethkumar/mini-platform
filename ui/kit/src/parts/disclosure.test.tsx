// @vitest-environment happy-dom
// Disclosure: closed by default, opens on click, the aria wiring between the button and its region, controlled mode,
// defaultOpen, and a stylesheet that takes its values from tokens.css and stops moving under reduced motion.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Disclosure } from "./disclosure";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => render(null, root));
const mount = (v: VNode) => act(() => { render(v, root); });
const q = <T extends Element>(s: string) => root.querySelector(s) as T;
const click = (el: HTMLElement) => act(() => { el.click(); });

const here = dirname(fileURLToPath(import.meta.url));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip(readFileSync(join(here, "disclosure.css"), "utf8"));
const tokens = strip(readFileSync(join(here, "..", "tokens.css"), "utf8"));

describe("Disclosure", () => {
  it("is closed by default: a type=button header, and a hidden body", () => {
    mount(<Disclosure title="More options"><input class="inp" /></Disclosure>);
    const b = q<HTMLButtonElement>(".mini-disc-head");
    expect(b.tagName).toBe("BUTTON");
    expect(b.type).toBe("button");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(q(".mini-disc-title").textContent).toBe("More options");
    expect(q(".mini-disc-sub")).toBeNull();
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(true);
    expect(q(".mini-disc").hasAttribute("data-open")).toBe(false);
    expect(q(".mini-disc-chev").getAttribute("aria-hidden")).toBe("true");
    expect(q(".mini-disc-chev svg")).not.toBeNull();
  });

  it("opens on click and closes on the next, telling onToggle each time", () => {
    const onToggle = vi.fn();
    mount(<Disclosure title="More options" sub="Proxy and timeouts" onToggle={onToggle}><p>Inside</p></Disclosure>);
    const b = q<HTMLButtonElement>(".mini-disc-head");
    expect(q(".mini-disc-sub").textContent).toBe("Proxy and timeouts");
    click(b);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(false);
    expect(q(".mini-disc-body").textContent).toBe("Inside");
    expect(q<HTMLElement>(".mini-disc").dataset.open).toBe("true");
    click(b);
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(true);
    expect(onToggle.mock.calls).toEqual([[true], [false]]);
  });

  it("wires the button to its region both ways, open or closed", () => {
    mount(<Disclosure title="More options">Inside</Disclosure>);
    const b = q<HTMLButtonElement>(".mini-disc-head"), body = q<HTMLElement>(".mini-disc-body");
    expect(body.id).not.toBe("");
    expect(b.getAttribute("aria-controls")).toBe(body.id);
    expect(root.querySelectorAll(`#${body.id}`).length).toBe(1);
    expect(body.tagName).toBe("SECTION"); // named by the button below, so its role is region
    expect(body.getAttribute("aria-labelledby")).toBe(b.id);
    click(b);
    expect(b.getAttribute("aria-controls")).toBe(body.id);
    expect(q(".mini-disc-body")).toBe(body);
  });

  it("derives its ids from `id`, passes `class` through, and two of them never share an id", () => {
    mount(<div><Disclosure id="adv" class="mine" title="Advanced" /><Disclosure title="A" /><Disclosure title="B" /></div>);
    const first = q<HTMLElement>(".mini-disc");
    expect(first.id).toBe("adv");
    expect(first.className).toBe("mini-disc mine");
    expect(q(".mini-disc-head").id).toBe("adv-btn");
    expect(q(".mini-disc-body").id).toBe("adv-body");
    const ids = [...root.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("controlled: follows `open`, and a click only asks", () => {
    const onToggle = vi.fn();
    mount(<Disclosure title="More options" open={false} onToggle={onToggle}>Inside</Disclosure>);
    const b = q<HTMLButtonElement>(".mini-disc-head");
    click(b);
    expect(onToggle).toHaveBeenLastCalledWith(true);
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(true);
    mount(<Disclosure title="More options" open onToggle={onToggle}>Inside</Disclosure>);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(false);
    click(b);
    expect(onToggle).toHaveBeenLastCalledWith(false);
    expect(b.getAttribute("aria-expanded")).toBe("true");
  });

  it("defaultOpen starts open and still toggles", () => {
    mount(<Disclosure title="More options" defaultOpen>Inside</Disclosure>);
    const b = q<HTMLButtonElement>(".mini-disc-head");
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(false);
    click(b);
    expect(q<HTMLElement>(".mini-disc-body").hidden).toBe(true);
  });

  it("keeps the body mounted while closed, so a field keeps what was typed", () => {
    mount(<Disclosure title="More options" defaultOpen><input class="inp" /></Disclosure>);
    const input = q<HTMLInputElement>("input");
    input.value = "8080";
    click(q<HTMLButtonElement>(".mini-disc-head"));
    click(q<HTMLButtonElement>(".mini-disc-head"));
    expect(q<HTMLInputElement>("input")).toBe(input);
    expect(input.value).toBe("8080");
  });
});

describe("disclosure.css", () => {
  it("uses only tokens that tokens.css defines, and no literal colour or px size", () => {
    const used = [...new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1] ?? ""))];
    expect(used.length).toBeGreaterThan(5);
    for (const t of used) expect(tokens.includes(`${t}:`), t).toBe(true);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(css).not.toMatch(/\d(px|rem|em)\b/);
  });

  it("the header is a row-height target with the --r-md corner", () => {
    const head = /\.mini-disc-head\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(head).toMatch(/min-height:\s*var\(--row\)/);
    expect(head).toMatch(/border-radius:\s*var\(--r-md\)/);
    expect(head).toMatch(/width:\s*100%/);
  });

  it("hides the closed body whatever display a caller gives it, and stops moving under reduced motion", () => {
    expect(css).toMatch(/\.mini-disc-body\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
    expect(css).toContain(':root[data-motion="reduced"] :is(.mini-disc-head, .mini-disc-chev) { transition: none; }');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) :is\(\.mini-disc-head, \.mini-disc-chev\) \{ transition: none; \} \}/);
  });
});
