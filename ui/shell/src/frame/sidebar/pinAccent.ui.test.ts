// @vitest-environment happy-dom
// The site's colour on the selected pinned tile: the tile carries the accent attribute and the two colours only while it is
// selected and the colour is worth showing; the label, title and press do not change. (happy-dom cannot resolve color-mix or
// the dark-scheme cascade, so how it looks is checked in a real window, not here.)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";
import { PinButton } from "./Arc";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));

const pinned = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id: "t1", kind: "tab", title: "A forum thread", url: "https://forum.example/t/1", pinned: true, actions: [], ...extra } as SbEntry);

describe("the pinned tile's accent", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.mocked(sidebarCommand).mockClear(); });
  afterEach(() => { render(null, root); root.remove(); });
  const tile = (e: SbEntry) => { act(() => { render(h(PinButton, { e }), root); }); const el = root.querySelector<HTMLButtonElement>(".sb-pin"); if (!el) throw new Error("no pinned tile rendered"); return el; };

  it("the selected tile carries the site's colour in both schemes", () => {
    const t = tile(pinned({ selected: true, accent: "#2f6fe4" }));
    expect(t.hasAttribute("data-accent")).toBe(true);
    expect(t.style.getPropertyValue("--pin-a-l")).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
    expect(t.style.getPropertyValue("--pin-a-d")).toMatch(/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/);
  });

  it("a tile that is not selected keeps today's look", () => {
    const t = tile(pinned({ selected: false, accent: "#2f6fe4" }));
    expect(t.hasAttribute("data-accent")).toBe(false);
    expect(t.getAttribute("style")).toBeNull();
  });

  it.each([
    ["no colour", undefined], ["white", "#ffffff"], ["black", "#000000"], ["grey", "#8a8a8a"], ["hostile text", "url(https://evil.example/x.png)"], ["see-through", "rgba(40, 90, 220, 0.4)"],
  ])("a selected tile with %s keeps today's selected look", (_n, accent) => {
    const t = tile(pinned({ selected: true, accent }));
    expect(t.hasAttribute("data-accent")).toBe(false);
    expect(t.getAttribute("style")).toBeNull();
    expect(t.classList.contains("sel")).toBe(true);
  });

  it("a private or placeholder row never draws one", () => {
    expect(tile(pinned({ selected: true, accent: "#2f6fe4", private: true })).hasAttribute("data-accent")).toBe(false);
    expect(tile(pinned({ selected: true, accent: "#2f6fe4", redacted: true })).hasAttribute("data-accent")).toBe(false);
  });

  it("the tile's name, current mark and press are the same with the colour", () => {
    const plain = tile(pinned({ selected: true }));
    const [name, title] = [plain.getAttribute("aria-label"), plain.title];
    const t = tile(pinned({ selected: true, accent: "#2f6fe4" }));
    expect(t.getAttribute("aria-label")).toBe(name);
    expect(t.title).toBe(title);
    expect(t.getAttribute("aria-current")).toBe("true");
    act(() => { t.click(); });
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), "activate");
  });

  it("the tint and ring stay out of forced-colours mode, and nothing reverts the tile's own selected look", () => {
    const css = readFileSync(resolve(__dirname, "../../sidebar.css"), "utf8");
    expect(css).not.toMatch(/\.sb-pin\[data-accent\][^}]*revert-layer/);
    expect(css).toMatch(/@media not \(forced-colors: active\) \{\s*:root:not\(\[data-contrast="more"\]\) \.sb-pin\[data-accent\] \{[^}]*color-mix/);
  });
});
