// @vitest-environment happy-dom
// Before and now (Labs `labsCompare`, docs/design/builder-compare.md): which version is "before", how the line moves, and the
// stage's Compare button and layer.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { beforeLabel, beforeOf, clampSplit, compareOn, splitKey } from "../src/core/compare";
import type { AppDraft, Draft, Turn } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";

const turn = (id: string, sha: string, parent?: string, ask = `ask ${id}`): Turn =>
  ({ id, at: 1, ask, sha, ...(parent ? { parent } : {}), status: "done", fixes: 0, added: [] });

const OLD = "<!doctype html><html><body><h1>Old</h1></body></html>";
const NEW = "<!doctype html><html><body><h1>New</h1></body></html>";

function app(over: Partial<AppDraft> = {}): AppDraft {
  return {
    html: NEW,
    header: { name: "Habits" } as AppDraft["header"],
    turns: [turn("a", "s1"), turn("b", "s2", "s1", "make it green")],
    head: 1,
    snapshots: { s1: OLD, s2: NEW },
    ...over,
  };
}

describe("which version is before", () => {
  it("is off unless the Builder setting says so", () => {
    expect(compareOn(undefined)).toBe(false);
    expect(compareOn({ labsCompare: true })).toBe(true);
    expect(compareOn({ labsCompare: 1 })).toBe(false);
  });

  it("is the version the current one replaced, named by the person's words", () => {
    expect(beforeOf(app())).toEqual({ html: OLD, ask: "make it green" });
    expect(beforeOf(undefined)).toBeNull();
    expect(beforeOf(app({ head: 0 }))).toBeNull();
    expect(beforeOf(app({ snapshots: { s2: NEW } }))).toBeNull();
    expect(beforeOf(app({ turns: [turn("a", "s1"), turn("b", "s1", "s1")] }))).toBeNull();
  });

  it("follows an undo: after going back, before is the one before that", () => {
    const three = app({ turns: [turn("a", "s1"), turn("b", "s2", "s1", "green"), turn("c", "s3", "s2", "bigger")], head: 1, snapshots: { s1: OLD, s2: NEW, s3: "x" } });
    expect(beforeOf(three)?.ask).toBe("green");
  });

  it("labels the before side with the ask, cut to fit, and leaves pointing notes out", () => {
    expect(beforeLabel({ html: "", ask: "make it green" })).toBe("Before “make it green”");
    expect(beforeLabel({ html: "", ask: "" })).toBe("Before");
    expect(beforeLabel({ html: "", ask: "x".repeat(80) }).length).toBeLessThan(48);
    const pointed = app({ turns: [turn("a", "s1"), turn("b", "s2", "s1", "bigger\n\nAbout what I pointed at:\n1. the button “Go”, at #go: <button>\nChange only what I pointed at, unless the change needs more.")] });
    expect(beforeOf(pointed)?.ask).toBe("bigger");
  });

  it("moves the line by keys and keeps it on the app", () => {
    expect(splitKey(50, "ArrowLeft")).toBe(45);
    expect(splitKey(50, "ArrowRight", true)).toBe(70);
    expect(splitKey(98, "ArrowRight")).toBe(100);
    expect(splitKey(50, "Home")).toBe(0);
    expect(splitKey(50, "End")).toBe(100);
    expect(splitKey(50, "a")).toBeNull();
    expect(clampSplit(Number.NaN)).toBe(50);
    expect(clampSplit(-3)).toBe(0);
  });
});

describe("the stage's Compare", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  const draft = (a: AppDraft): Draft => ({ ...draftOf("focus"), app: a });
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
  function stage(compare?: { before: ReturnType<typeof beforeOf> }, point?: { on: boolean; onToggle: (on: boolean) => void }) {
    const a = app();
    act(() => {
      render(h(AppStage, {
        draft: draft(a), theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(),
        ...(compare ? { compare } : {}),
        ...(point ? { point: { ...point, pins: [], onPointed: vi.fn() } } : {}),
      }), root);
    });
  }

  it("shows no Compare while the lab is off", () => {
    stage();
    expect(button("Compare")).toBeUndefined();
  });

  it("is off, and says why, until there is a change to compare", () => {
    stage({ before: null });
    expect(button("Compare")?.disabled).toBe(true);
    expect(button("Compare")?.title).toContain("make a change first");
  });

  it("lays the version before over the app, moves the line by keys, and Esc stops", async () => {
    stage({ before: beforeOf(app()) });
    await act(async () => { button("Compare")?.click(); });
    const frames = root.querySelectorAll("iframe");
    expect(frames).toHaveLength(2);
    const before = root.querySelector<HTMLIFrameElement>(".bd-compare-before");
    expect(before?.getAttribute("srcdoc")).toContain("Old");
    expect(before?.getAttribute("sandbox")).toBe("allow-scripts allow-modals allow-downloads");
    const line = root.querySelector<HTMLElement>('[role="slider"]');
    expect(line?.getAttribute("aria-valuenow")).toBe("50");
    await act(async () => { line?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(line?.getAttribute("aria-valuenow")).toBe("45");
    expect(before?.style.clipPath).toContain("55%");
    await act(async () => { button("Now")?.click(); });
    expect(line?.getAttribute("aria-valuenow")).toBe("0");
    expect(button("Before “make it green”")).toBeTruthy();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(root.querySelectorAll("iframe")).toHaveLength(1);
  });

  it.each(["inside", "outside"] as const)("closes on Escape and respects focus %s Compare", async (where) => {
    stage({ before: beforeOf(app()) });
    const opener = button("Compare");
    const other = button("Phone");
    if (!opener || !other) throw new Error("Expected the stage controls");
    opener.focus();
    await act(async () => { opener.click(); });
    const slider = root.querySelector('[role="slider"]');
    expect(document.activeElement).toBe(slider);
    if (where === "outside") other.focus();
    const focused = document.activeElement;
    await act(async () => { focused?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector('[role="slider"]')).toBeNull();
    expect(document.activeElement).toBe(where === "inside" ? opener : other);
  });

  it.each([
    ["turning the lab off", undefined],
    ["going back to the first version", { before: null }],
  ] as const)("does not reopen Compare and steal focus after %s", async (_, unavailable) => {
    const compare = { before: beforeOf(app()) };
    stage(compare);
    await act(async () => { button("Compare")?.click(); });
    expect(root.querySelectorAll("iframe")).toHaveLength(2);
    stage(unavailable);
    expect(root.querySelectorAll("iframe")).toHaveLength(1);
    const other = button("Phone");
    expect(other).toBeTruthy();
    other?.focus();
    stage(compare);
    expect(root.querySelectorAll("iframe")).toHaveLength(1);
    expect(document.activeElement).toBe(other);
    await act(async () => { button("Compare")?.click(); });
    expect(root.querySelectorAll("iframe")).toHaveLength(2);
  });

  it("stops pointing when comparing starts", async () => {
    const onToggle = vi.fn();
    stage({ before: beforeOf(app()) }, { on: true, onToggle });
    await act(async () => { button("Compare")?.click(); });
    expect(onToggle).toHaveBeenCalledWith(false);
  });
});
