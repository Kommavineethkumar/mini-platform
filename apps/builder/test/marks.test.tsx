// @vitest-environment happy-dom
// Start shows each app by its own icon (core/appIcon.ts), and by its initials until that is known.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { faceFrom, faceUrl } from "../src/core/appIcon";
import { StartScreen } from "../src/ui/StartScreen";

describe("Start", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  it("shows the icon an app has, and its initials where it is not known yet", async () => {
    const row = (id: string, name: string) => ({ id, name, updatedAt: 1, createdAt: 1 }) as never;
    await act(async () => {
      render(h(StartScreen, { model: null, onSend: () => {}, onContinue: () => {}, onOpenApp: () => {}, apps: [row("a", "Customer list"), row("b", "Tally")], marks: { a: { glyph: "users", colour: "#0f766e" } } }), root);
    });
    const [first, second] = [...root.querySelectorAll<HTMLImageElement>("img.bd-face")];
    expect(first?.src).toBe(faceUrl({ glyph: "users", letters: "CL", colour: "#0f766e" }));
    expect(second?.src).toBe(faceUrl(faceFrom({ id: "b", name: "Tally" })));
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
