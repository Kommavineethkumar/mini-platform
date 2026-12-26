// @vitest-environment happy-dom
// Edit mode on the stage bar: two or more ways to change the app by hand (select a part, edit text, style) sit beside Try it;
// one way alone keeps its own button.
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";

const PAGE = "<!doctype html><html><head><style>:root { --accent: #6d5efc; --accent-soft: color-mix(in srgb, #6d5efc 12%, transparent); --on-accent: #ffffff; } body { font-family: system-ui, sans-serif; }</style></head><body><h1>Habits</h1></body></html>";

type Way = { point?: boolean; words?: boolean; look?: boolean; busy?: boolean; compare?: boolean; test?: boolean; picked?: boolean };

describe("Try it and Edit", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

  const app: AppDraft = {
    html: PAGE, header: { name: "Habits" } as AppDraft["header"], turns: [{ id: "a", at: 1, ask: "habits", sha: "s1", status: "done", fixes: 0, added: [] }],
    head: 0, snapshots: { s1: PAGE },
  };
  const draft: Draft = { ...draftOf("focus"), app };
  const onKeep = vi.fn();
  const pin = { kind: "heading", text: "Habits", path: "body > h1", html: "<h1>" };

  /** The stage with the state App.tsx keeps for it: whether pointing and editing text are on. */
  function Stage({ point, words, look, busy = false, compare, test, picked }: Way) {
    const [pointing, setPointing] = useState(false);
    const [typing, setTyping] = useState(false);
    const [width, setWidth] = useState<"phone" | "tablet" | "wide">("wide");
    return h(AppStage, {
      draft, theme: "light", data: "empty", onData: vi.fn(), width, onWidth: setWidth,
      ...(point ? { point: { on: pointing, onToggle: setPointing, pins: picked ? [pin] : [], onPointed: vi.fn() } } : {}),
      ...(words ? { words: { on: typing, onToggle: setTyping, onRetext: vi.fn(), busy } } : {}),
      ...(look ? { look: { onKeep, busy } } : {}),
      ...(compare ? { compare: { before: { html: PAGE, ask: "make it green" } } } : {}),
      ...(test ? { test: { smoke: async () => ({ problems: [] }) as never, onKeep: async () => null, onAsk: async () => null, onUndo: vi.fn(), onStop: vi.fn(), model: true, busy: false } } : {}),
    });
  }
  const show = (w: Way) => act(() => { render(h(Stage, w), root); });
  const ALL: Way = { point: true, words: true, look: true, compare: true };

  const words = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
  const bar = () => [...root.querySelectorAll(".bd-stage-bar button")].map(words);
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b) === name);
  const press = (name: string) => act(async () => { button(name)?.click(); });
  const picked = (name: string) => button(name)?.getAttribute("aria-selected") === "true";
  const inHand = () => ["Select a part", "Edit text"].filter((n) => button(n)?.getAttribute("aria-pressed") === "true");
  const hint = () => root.querySelector(".bd-point-hint")?.textContent ?? "";
  const style = () => document.querySelector('[role="dialog"][aria-label="Style"]');

  it("keeps a lone way as its own button, with no switch", () => {
    show({ look: true });
    expect(bar()).toContain("Style");
    expect(bar()).not.toContain("Try it");
    expect(bar()).not.toContain("Edit");
  });

  it("starts on Try it, with what matters while trying and none of the ways to edit", () => {
    show(ALL);
    expect(bar()).toEqual(["Try it", "Edit", "Empty", "With sample data", "Compare", "Phone", "Tablet", "Wide", "Reload the app"]);
    expect(picked("Try it")).toBe(true);
    expect(hint()).toBe("");
  });

  it("Edit shows the ways to edit as named buttons, with Select a part on and one line saying what to do", async () => {
    show(ALL);
    await press("Edit");
    expect(bar()).toEqual(["Try it", "Edit", "Select a part", "Edit text", "Style", "Phone", "Tablet", "Wide"]);
    expect(picked("Edit")).toBe(true);
    expect(inHand()).toEqual(["Select a part"]);
    expect(hint()).toContain("Press a part of your app");
    await press("Edit text");
    expect(inHand()).toEqual(["Edit text"]);
    expect(hint()).toContain("type over them");
    await press("Try it");
    expect(picked("Try it")).toBe(true);
    expect(inHand()).toEqual([]);
    expect(button("Reload the app")).toBeTruthy();
  });

  it("points to the quick changes once a part is selected", async () => {
    show({ ...ALL, picked: true });
    await press("Edit");
    expect(hint()).toContain("pick a quick change");
  });

  it("Style opens its panel in place of the others, and closing it goes back to Select a part", async () => {
    show(ALL);
    await press("Edit");
    await press("Style");
    expect(style()).toBeTruthy();
    expect(button("Style")?.getAttribute("aria-expanded")).toBe("true");
    expect(inHand()).toEqual([]);
    expect(picked("Edit")).toBe(true);
    await press("Cancel");
    expect(style()).toBeNull();
    expect(inHand()).toEqual(["Select a part"]);
  });

  it("holds back Edit text and Style while a change runs and says so, but still selects parts", async () => {
    show({ ...ALL, busy: true });
    await press("Edit");
    expect(button("Select a part")?.disabled).toBe(false);
    expect(button("Edit text")?.disabled).toBe(true);
    expect(button("Style")?.disabled).toBe(true);
    expect(hint()).toContain("Edit text and Style wait until this change is done.");
  });

  it("with no parts to select, Edit waits for the change that runs, then starts on Edit text; Esc leaves", async () => {
    show({ words: true, look: true, busy: true });
    await press("Edit");
    expect(picked("Edit")).toBe(true);
    expect(inHand()).toEqual([]);
    expect(hint()).toBe("Edit text and Style wait until this change is done.");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(picked("Try it")).toBe(true);
    await press("Edit");
    show({ words: true, look: true });
    await act(async () => {});
    expect(inHand()).toEqual(["Edit text"]);
  });

  it("ends comparing when editing starts, and the test and Edit take each other's place", async () => {
    show({ ...ALL, test: true });
    await press("Compare");
    expect(root.querySelectorAll("iframe")).toHaveLength(2);
    await press("Edit");
    expect(root.querySelectorAll("iframe")).toHaveLength(1);
    await press("Try it");
    await press("Test");
    expect(root.querySelector('[aria-label="Test your app"]')).not.toBeNull();
    await press("Edit");
    expect(root.querySelector('[aria-label="Test your app"]')).toBeNull();
  });
});
