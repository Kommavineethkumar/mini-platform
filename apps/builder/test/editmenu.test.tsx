// @vitest-environment happy-dom
// The stage's Edit menu: two or more ways to change the app by hand (Point, Edit text, Style) share one button.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";

const PAGE = "<!doctype html><html><head><style>:root { --accent: #6d5efc; --accent-soft: color-mix(in srgb, #6d5efc 12%, transparent); --on-accent: #ffffff; } body { font-family: system-ui, sans-serif; }</style></head><body><h1>Habits</h1></body></html>";

describe("the stage's Edit menu", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

  const app: AppDraft = {
    html: PAGE, header: { name: "Habits" } as AppDraft["header"], turns: [{ id: "a", at: 1, ask: "habits", sha: "s1", status: "done", fixes: 0, added: [] }],
    head: 0, snapshots: { s1: PAGE },
  };
  const draft: Draft = { ...draftOf("focus"), app };
  const bar = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-stage-bar > button")].map((b) => b.textContent?.trim());
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const item = (name: string) => items().find((b) => b.textContent?.startsWith(name));

  interface Ways { point?: { on: boolean; onToggle: (on: boolean) => void }; words?: { on: boolean; onToggle: (on: boolean) => void; busy?: boolean }; look?: { onKeep: (l: unknown) => void; busy?: boolean } }
  function stage(w: Ways) {
    act(() => {
      render(h(AppStage, {
        draft, theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(),
        ...(w.point ? { point: { ...w.point, pins: [], onPointed: vi.fn() } } : {}),
        ...(w.words ? { words: { ...w.words, onRetext: vi.fn() } } : {}),
        ...(w.look ? { look: w.look } : {}),
      }), root);
    });
  }

  it("keeps a lone way as its own button", () => {
    stage({ look: { onKeep: vi.fn() } });
    expect(bar()).toContain("Style");
    expect(bar()).not.toContain("Edit");
  });

  it("puts two or more ways behind one Edit button, so the bar stays short", async () => {
    stage({ point: { on: false, onToggle: vi.fn() }, words: { on: false, onToggle: vi.fn() }, look: { onKeep: vi.fn() } });
    expect(bar()).toContain("Edit");
    for (const gone of ["Point", "Edit text", "Style"]) expect(bar()).not.toContain(gone);
    expect(button("Edit")?.getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => { button("Edit")?.click(); });
    expect(button("Edit")?.getAttribute("aria-expanded")).toBe("true");
    expect(items().map((b) => b.textContent?.split(",")[0])).toEqual(["Point at a part", "Edit text", "Style"]);
  });

  it("starts pointing from the menu, then names it on the button, and a press stops it", async () => {
    const point = vi.fn();
    stage({ point: { on: false, onToggle: point }, words: { on: false, onToggle: vi.fn() } });
    await act(async () => { button("Edit")?.click(); });
    await act(async () => { item("Point at a part")?.click(); });
    expect(point).toHaveBeenLastCalledWith(true);
    expect(items()).toHaveLength(0);
    stage({ point: { on: true, onToggle: point }, words: { on: false, onToggle: vi.fn() } });
    expect(button("Pointing")?.getAttribute("aria-pressed")).toBe("true");
    expect(button("Pointing")?.title).toContain("Esc");
    await act(async () => { button("Pointing")?.click(); });
    expect(point).toHaveBeenLastCalledWith(false);
  });

  it("opens Style from the menu and stops the other ways", async () => {
    const point = vi.fn();
    const words = vi.fn();
    stage({ point: { on: false, onToggle: point }, words: { on: false, onToggle: words }, look: { onKeep: vi.fn() } });
    await act(async () => { button("Edit")?.click(); });
    await act(async () => { item("Style")?.click(); });
    expect(document.querySelector('[role="dialog"][aria-label="Style"]')).toBeTruthy();
    expect(point).toHaveBeenCalledWith(false);
    expect(words).toHaveBeenCalledWith(false);
    await act(async () => { button("Cancel")?.click(); });
    expect(document.querySelector('[role="dialog"][aria-label="Style"]')).toBeNull();
  });

  it("holds back Edit text and Style while a change runs, but still lets you point", async () => {
    stage({ point: { on: false, onToggle: vi.fn() }, words: { on: false, onToggle: vi.fn(), busy: true }, look: { onKeep: vi.fn(), busy: true } });
    await act(async () => { button("Edit")?.click(); });
    expect(item("Point at a part")?.disabled).toBe(false);
    expect(item("Edit text")?.disabled).toBe(true);
    expect(item("Style")?.disabled).toBe(true);
  });
});
