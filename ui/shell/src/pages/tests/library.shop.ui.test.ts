// @vitest-environment happy-dom
// A Library card is a shop in the vision: a striped awning over the top edge in the app's own hue.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CatalogGrid } from "../library";
import { appHue, type RichEntry } from "../library/logic";

const entry = (name: string): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local",
});

let root: HTMLElement;
beforeEach(() => { vi.stubGlobal("fetch", async () => new Response("", { status: 404 })); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

describe("the Library card's awning", () => {
  it("gives every card an awning in its own hue, hidden from assistive tech", () => {
    act(() => render(h(CatalogGrid, { entries: [entry("Agent"), entry("Browser")], tree: undefined, onOpen: () => {}, onGet: () => {}, onUpdate: () => {} }), root));
    const cards = [...root.querySelectorAll<HTMLElement>(".lib-card")];
    expect(cards).toHaveLength(2);
    for (const [i, c] of cards.entries()) {
      expect(c.querySelector(".lib-aw")?.getAttribute("aria-hidden")).toBe("true");
      expect(c.style.getPropertyValue("--h")).toBe(String(appHue(["dev.test.agent", "dev.test.browser"][i]!)));
    }
  });

  it("keeps an app's hue stable and inside the colour wheel", () => {
    expect(appHue("dev.test.agent")).toBe(appHue("dev.test.agent"));
    for (const id of ["a", "dev.mini.notes", "com.halcyon.focus", ""]) expect(appHue(id)).toBeGreaterThanOrEqual(0), expect(appHue(id)).toBeLessThan(360);
  });

  it("shapes the card and its awning from named properties", () => {
    const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
    expect(css).toMatch(/\.lib-grid \.lib-card\s*\{[^}]*padding:\s*var\(--lb-pad-top\) var\(--lb-pad-x\) var\(--sp-25\)/);
    expect(css).toMatch(/border-radius:\s*var\(--c-card-r, var\(--r-md\) var\(--r-md\) var\(--r-lg\) var\(--r-lg\)\)/);
    expect(css).toMatch(/--lb-aw-height:\s*16px/);
    // Whole stripes only, an odd number of them, so both corners end in the same colour.
    expect(css).toMatch(/--lb-aw-stripe:\s*calc\(100% \/ \d*[13579]\)/);
    expect(css).toMatch(/repeating-linear-gradient\(90deg/);
  });
});

describe("the Library card name", () => {
  it("gets a card wide enough for the icon, the name and the Install button, and wraps to two lines before it is cut", () => {
    const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
    const min = Number(/--lb-card-min:\s*(\d+)px/.exec(css)?.[1]);
    expect(min).toBeGreaterThanOrEqual(200);
    expect(css).toMatch(/\.lib-grid\[role="list"\]\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, var\(--lb-card-min\)\), 1fr\)\)/);
    expect(css).toMatch(/\.lib-grid \.lib-open\s*\{[^}]*white-space:\s*normal/);
    // WebKit ignores a clamp on a <button>, so it sits on the span inside it.
    expect(css).toMatch(/\.lib-grid \.lib-open-t\s*\{[^}]*-webkit-line-clamp:\s*2/);
  });
});

describe("the Library section tabs", () => {
  it("underline the selected tab in the accent colour at weight 600, as the vision's .lb-t does, only inside the Library bar", () => {
    const css = readFileSync(`${process.cwd()}/src/pages/library/library.css`, "utf8");
    expect(css).toMatch(/\.lib-bar \.mini-tabs \.bar\s*\{\s*background:\s*var\(--accent\)/);
    expect(css).toMatch(/\.lib-bar \.mini-tabs > button\[aria-selected="true"\]\s*\{\s*font-weight:\s*var\(--fw-semibold\)/);
    const src = readFileSync(`${process.cwd()}/src/pages/library/index.tsx`, "utf8");
    expect(src).toMatch(/<div class="lib-bar"[^>]*>\s*<Tabs<LibTab>/);
  });
});

describe("the Installed tab notes", () => {
  it("wrap the rolled-back and turned-off lines inside the App column instead of cutting them off at the kit table's nowrap cell", () => {
    const src = readFileSync(`${process.cwd()}/src/pages/library/index.tsx`, "utf8");
    expect(src).toMatch(/data-installed-note style=\{\{[^}]*whiteSpace: "normal"/);
    expect(src).toMatch(/data-installed-off style=\{\{[^}]*whiteSpace: "normal"/);
  });
});
