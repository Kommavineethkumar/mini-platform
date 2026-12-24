// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beyondFocus, host } from "./labHost";
import type { NextStep } from "../src/nextSteps";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LAB = "labsNextStep", KEY = "focus.nextSteps";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const input = (sel: string) => { const i = root.querySelector<HTMLInputElement>(sel); if (!i) throw new Error(`No ${sel}`); return i; };
const type = (sel: string, text: string) => act(async () => { input(sel).value = text; input(sel).dispatchEvent(new Event("input", { bubbles: true })); });
const enter = async (sel: string) => { await act(async () => { input(sel).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush(); };
const INTENT = "label.intention input", ASK = ".next-ask input";
const card = () => root.querySelector(".next-card p")?.textContent;
const kept = (ws?: string) => (host.store(ws).get(KEY) ?? []) as NextStep[];
const seed = (...s: [title: string, step: string][]) => host.store().set(KEY, s.map(([title, step], i) => ({ id: `s${i}`, title, step, at: Date.now() - 100_000 + i })));
const block = async (title: string) => { await type(INTENT, title); await press("Start"); await press("Finish early"); };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 3, 10) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("off: asks nothing, offers nothing, reads nothing", async () => {
  seed(["Spec", "hidden"]);
  const cap = vi.spyOn(host.mini, "cap");
  await mount();
  await block("Spec");
  expect(root.querySelector("[class*='next-']")).toBeNull();
  expect(root.textContent).not.toContain("hidden");
  expect(beyondFocus(cap.mock.calls)).toEqual([]);
  cap.mockRestore();
});

describe("on", () => {
  beforeEach(() => { host.state.settings = { [LAB]: true }; });

  it("keeps a line after a block, offers it on the next opening, fills the intention and goes once that block is done", async () => {
    await mount();
    await block("Write spec");
    expect(input(ASK).getAttribute("aria-label")).toBe("What comes next for Write spec? (optional)");
    expect(card()).toBeUndefined();
    await type(ASK, "  draft the risks section ");
    await enter(ASK);
    expect(root.querySelector(".lab-line")?.textContent).toContain("Kept for next time: draft the risks section");
    expect(document.activeElement?.textContent).toBe("Change");
    expect(card()).toBeUndefined();
    act(() => render(null, root));
    await mount();
    expect(root.querySelector(ASK)).toBeNull();
    expect(card()).toBe("Next step for Write spec: draft the risks section");
    const starts = host.callsTo("focus.session.start.v1").length;
    await press("Start with this");
    expect(input(INTENT).value).toBe("draft the risks section");
    expect(document.activeElement).toBe(input(INTENT));
    expect(host.callsTo("focus.session.start.v1")).toHaveLength(starts);
    expect(card()).toBeUndefined();
    vi.setSystemTime(new Date(2026, 5, 3, 11));
    await press("Start another 25m");
    expect(kept()[0]?.taken).toBe(new Date(2026, 5, 3, 11).toISOString());
    await press("Finish early");
    expect(kept()).toEqual([]);
    expect(input(ASK).getAttribute("aria-label")).toContain("draft the risks section");
  });

  it("offers it again when the block begun with it is cancelled", async () => {
    seed(["Spec", "outline"]);
    await mount();
    await press("Start with this"); await press("Start 25m"); await press("Cancel");
    expect(card()).toBeUndefined();
    await type(INTENT, "");
    expect(card()).toContain("outline");
  });

  it("offers the one for the same intention, typed or by Again, and nothing for another", async () => {
    await host.mini.call("focus.session.start.v1", { title: "Spec" });
    await host.mini.call("focus.session.complete.v1", {});
    vi.setSystemTime(new Date(2026, 5, 3, 13));
    seed(["Spec", "outline"], ["Budget", "ask"]);
    await mount();
    expect(card()).toContain("Budget");
    await type(INTENT, "Holiday");
    expect(card()).toBeUndefined();
    await type(INTENT, "spec ");
    expect(card()).toContain("outline");
    await type(INTENT, "");
    await press("Again");
    expect(card()).toContain("outline");
    expect(root.querySelectorAll(".next-card")).toHaveLength(1);
  });

  it("Done with it clears one, brings no other at once, and can be undone", async () => {
    seed(["Spec", "outline"], ["Budget", "ask"]);
    await mount();
    await press("Done with it");
    expect(kept().map((s) => s.title)).toEqual(["Spec"]);
    expect(card()).toBeUndefined();
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    expect(card()).toContain("Budget");
    expect(kept().map((s) => s.title)).toEqual(["Spec", "Budget"]);
    expect(document.activeElement?.textContent).toBe("Start with this");
    await press("Done with it");
    await act(async () => host.emit("visibility", true)); await flush();
    expect(card()).toContain("outline");
  });

  it("changes a line just kept, and leaves it alone when emptied", async () => {
    await mount();
    await block("Spec");
    await type(ASK, "one"); await press("Keep");
    await press("Change");
    expect(document.activeElement).toBe(input(ASK));
    await type(ASK, "two"); await enter(ASK);
    expect(kept().map((s) => s.step)).toEqual(["two"]);
    await press("Change"); await type(ASK, ""); await enter(ASK);
    expect(kept().map((s) => s.step)).toEqual(["two"]);
    expect(root.querySelector(ASK)).toBeNull();
  });

  it("never needs an answer, and stops asking after an hour", async () => {
    await mount();
    await block("Spec");
    await enter(ASK);
    expect(kept()).toEqual([]);
    await press("Start another"); await press("Finish early");
    expect(root.querySelector(ASK)).not.toBeNull();
    vi.setSystemTime(new Date(2026, 5, 3, 11, 1));
    await act(async () => host.emit("visibility", true)); await flush();
    expect(root.querySelector(ASK)).toBeNull();
  });

  it("keeps a line that was written but not kept when the next block starts", async () => {
    await mount();
    await block("Spec");
    await type(ASK, "outline");
    vi.setSystemTime(new Date(2026, 5, 3, 11));
    await type(INTENT, "Email"); await press("Start another");
    expect(kept().map((s) => [s.title, s.step])).toEqual([["Spec", "outline"]]);
    await press("Finish early");
    expect(input(ASK).value).toBe("");
    await type(INTENT, "Spec");
    expect(card()).toContain("outline");
  });

  it("does not take a line still being composed", async () => {
    await mount();
    await block("Spec");
    await act(async () => { input(ASK).dispatchEvent(new CompositionEvent("compositionstart")); });
    await type(ASK, "つぎ"); await enter(ASK);
    expect(kept()).toEqual([]);
  });

  it("keeps the line in place when it cannot be saved, and says so", async () => {
    await mount();
    await block("Spec");
    host.state.failKeys = /nextSteps/;
    await type(ASK, "outline"); await enter(ASK);
    expect(input(ASK).value).toBe("outline");
    expect(root.querySelector(".next-ask [role=alert]")?.textContent).toContain("could not be saved");
    expect(document.activeElement).toBe(input(ASK));
    host.state.failKeys = undefined;
    await enter(ASK);
    expect(kept().map((s) => s.step)).toEqual(["outline"]);
  });

  it("puts a card back when Done could not be saved", async () => {
    seed(["Spec", "outline"]);
    await mount();
    host.state.failKeys = /nextSteps/;
    await press("Done with it");
    expect(card()).toContain("outline");
    expect(root.querySelector(".next-step [role=alert]")?.textContent).toContain("could not be saved");
  });

  it("offers nothing when the list cannot be read or is not one, and a block still starts", async () => {
    host.store().set(KEY, { not: "a list" });
    await mount();
    expect(card()).toBeUndefined();
    host.state.failKeys = /nextSteps/;
    act(() => render(null, root));
    await mount();
    await press("Start 25m");
    expect(host.store().get("focus.session")).toMatchObject({ status: "active" });
  });

  it("keeps each workspace's own", async () => {
    seed(["Spec", "outline"]);
    await mount();
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    expect(card()).toBeUndefined();
    await block("Other"); await type(ASK, "there"); await enter(ASK);
    expect(kept("local:two").map((s) => s.step)).toEqual(["there"]);
    await act(async () => host.setContext({ workspace: "local:one" })); await flush();
    expect(card()).toContain("outline");
    expect(kept("local:one")).toHaveLength(1);
  });

  it("goes at once when switched off, and what was kept comes back", async () => {
    seed(["Spec", "outline"]);
    await mount();
    await act(async () => host.setLab(LAB, false));
    expect(root.querySelector("[class*='next-']")).toBeNull();
    await block("Spec");
    expect(root.querySelector("[class*='next-']")).toBeNull();
    expect(kept()).toHaveLength(1);
    await type(INTENT, "");
    await act(async () => host.setLab(LAB, true)); await flush();
    expect(root.querySelector(ASK)).not.toBeNull();
  });
});
