// @vitest-environment happy-dom
// Start shows each app by its own icon and colour (core/pictures.ts `markOf`), and by its first letter when it has neither.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { styleElement } from "../src/core/app/look";
import { markOf } from "../src/core/pictures";
import { StartScreen } from "../src/ui/StartScreen";

const app = (html: string, icon = "users") => ({ html, header: { icon } });

describe("an app's mark", () => {
  it("takes the icon its header names and the colour its style sets", () => {
    const rust = styleElement({ layout: "focus", accent: "rust", density: "regular", display: "sans" });
    const own = styleElement({ layout: "focus", accent: "#0F766E", density: "regular", display: "sans" });
    expect(markOf(app(rust))).toMatchObject({ icon: "users", accent: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
    expect(markOf(app(own))?.accent).toBe("#0f766e");
    expect(markOf(app("<style>:root{--accent:#be185d}</style>"))?.accent).toBe("#be185d");
  });

  it("has none for an icon Mini does not know in an app with no colour", () => {
    expect(markOf(app("<h1>Hi</h1>", "constructor"))).toBeUndefined();
    expect(markOf(undefined)).toBeUndefined();
  });
});

describe("Start", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  it("shows the icon where an app has one and the letter where it has none", async () => {
    const row = (id: string, name: string) => ({ id, name, updatedAt: 1, createdAt: 1 }) as never;
    await act(async () => {
      render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, onOpenApp: () => {}, apps: [row("a", "Customer list"), row("b", "Tally")], marks: { a: { icon: "users", accent: "#0f766e" } } }), root);
    });
    const [first, second] = [...root.querySelectorAll<HTMLElement>(".bd-app-mark")];
    expect(first?.querySelector("svg")).toBeTruthy();
    expect(first?.style.getPropertyValue("--app-accent")).toBe("#0f766e");
    expect(second?.textContent).toBe("T");
  });

  it("says which apps this Mini has, and opens one from its menu", async () => {
    const row = (id: string, name: string) => ({ id, name, updatedAt: 1, createdAt: Date.now() }) as never;
    const onOpenInMini = vi.fn();
    await act(async () => {
      render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, onOpenApp: () => {}, onRenameApp: () => {}, onOpenInMini, inMini: new Set(["a"]), apps: [row("a", "Customer list"), row("b", "Tally")] }), root);
    });
    const metas = [...root.querySelectorAll(".bd-app-meta")].map((m) => m.textContent ?? "");
    expect(metas[0]).toMatch(/^In your Mini /);
    expect(metas[1]).toMatch(/^New /);
    const menuOf = async (i: number) => {
      await act(async () => { root.querySelectorAll<HTMLButtonElement>('.bd-app [aria-haspopup="menu"]')[i]?.click(); });
      return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    };
    const open = (await menuOf(0)).find((m) => m.textContent?.includes("Open the app"));
    await act(async () => { open?.click(); });
    expect(onOpenInMini).toHaveBeenCalledWith("a");
    expect((await menuOf(1)).some((m) => m.textContent?.includes("Open the app"))).toBe(false);
  });
});
