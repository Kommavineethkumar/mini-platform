// @vitest-environment happy-dom
// "Your apps" search: a pill that "/" jumps to, which narrows the list by name.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectInfo } from "../src/core/persist";
import { StartScreen, matchApps } from "../src/ui/StartScreen";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

const app = (id: string, name: string, updatedAt = 1): ProjectInfo => ({ id, name, blueprint: "quick", updatedAt });
const APPS = [app("a", "Habit tracker", 4), app("b", "Recipe box", 3), app("c", "Budget planner", 2), app("d", "Habit coach", 1)];
const names = () => [...root.querySelectorAll(".bd-app-name")].map((n) => n.textContent);
const search = () => root.querySelector<HTMLInputElement>('input[aria-label="Search your apps"]');

describe("Your apps search", () => {
  it("matches every word, in any case", () => {
    expect(matchApps(APPS, "HABIT").map((a) => a.id)).toEqual(["a", "d"]);
    expect(matchApps(APPS, "habit coach").map((a) => a.id)).toEqual(["d"]);
    expect(matchApps(APPS, "  ")).toHaveLength(4);
  });

  it("is offered once there are enough apps, filters, and / jumps to it", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS }), root); });
    const field = search();
    expect(field).toBeTruthy();
    // A screen reader hears the count: the line is there from the start, and only its words change.
    const said = field!.closest(".bd-apps-head")!.querySelector('.sr-only[role="status"]')!;
    expect(said.textContent).toBe("");
    expect(field!.placeholder).toBe("Search 4 apps");
    // "/" from the describe box is a character, not the shortcut.
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(field);
    await act(async () => { field!.value = "habit"; field!.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(names()).toEqual(["Habit tracker", "Habit coach"]);
    expect(said.textContent).toBe("2 of 4 apps");
    await act(async () => { field!.value = "zzz"; field!.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No apps match “zzz”.");
    expect(said.isConnected && said.textContent).toBe("No apps match “zzz”.");
    await act(async () => { field!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(names()).toHaveLength(4);
  });

  it("stays out of the way with only a few apps", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS.slice(0, 2) }), root); });
    expect(search()).toBeNull();
  });
});

describe("Your apps order", () => {
  it("sorts by name or by last change", async () => {
    const { orderApps } = await import("../src/ui/StartScreen");
    expect(orderApps(APPS, "name").map((a) => a.name)).toEqual(["Budget planner", "Habit coach", "Habit tracker", "Recipe box"]);
    expect(orderApps(APPS, "recent").map((a) => a.id)).toEqual(["a", "b", "c", "d"]);
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS }), root); });
    const az = [...root.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Sort apps"] [role="radio"]')].find((b) => b.textContent === "A–Z")!;
    await act(async () => { az.click(); });
    expect(names()).toEqual(["Budget planner", "Habit coach", "Habit tracker", "Recipe box"]);
  });
});

describe("New apps", () => {
  it("marks an app New for a day after it was first kept", async () => {
    const { isNewApp, NEW_FOR_MS } = await import("../src/ui/StartScreen");
    const now = 10 * NEW_FOR_MS;
    expect(isNewApp({ createdAt: now - 1000 }, now)).toBe(true);
    expect(isNewApp({ createdAt: now - NEW_FOR_MS }, now)).toBe(false);
    expect(isNewApp({}, now)).toBe(false);
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: [{ ...app("n", "Fresh"), createdAt: Date.now() }, app("o", "Old")] }), root); });
    expect([...root.querySelectorAll(".bd-app-new")].map((b) => b.closest(".bd-app")?.querySelector(".bd-app-name")?.textContent)).toEqual(["Fresh"]);
  });

  it("the store notes when a project was first kept, and keeps that time on later saves", async () => {
    const { Store } = await import("../src/core/persist");
    const mem = new Map<string, unknown>();
    const kv = { get: async (k: string) => mem.get(k), set: async (k: string, v: unknown) => { mem.set(k, v); } };
    const s = new Store(kv as never);
    const d = await s.create("Tally");
    const first = (await s.projects()).find((p) => p.id === d.projectId);
    expect(typeof first?.createdAt).toBe("number");
    await s.save({ ...d, name: "Tally 2" });
    expect((await s.projects()).find((p) => p.id === d.projectId)?.createdAt).toBe(first?.createdAt);
  });
});

describe("Duplicate an app", () => {
  it("names the copy so it never clashes", async () => {
    const { duplicateName } = await import("../src/core/duplicateName");
    expect(duplicateName("Tally")).toBe("Tally copy");
    expect(duplicateName("Tally", ["Tally copy"])).toBe("Tally copy 2");
    expect(duplicateName("Tally copy", ["Tally copy", "tally copy 2"])).toBe("Tally copy 3");
    expect(duplicateName("")).toBe("Untitled app copy");
    expect(duplicateName("x".repeat(40)).length).toBeLessThanOrEqual(40);
  });

  it("offers Duplicate in an app's More menu", async () => {
    const onDuplicateApp = vi.fn();
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: [app("a", "Tally")], onDuplicateApp }), root); });
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="More for Tally"]')!.click(); });
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find((b) => b.textContent?.trim() === "Duplicate");
    expect(item).toBeTruthy();
    await act(async () => { item!.click(); });
    expect(onDuplicateApp).toHaveBeenCalledWith("a");
  });
});

describe("Surprise me and Clear", () => {
  it("fills a fresh idea, and Clear empties the box", async () => {
    const { SURPRISES, surprise } = await import("../src/core/examples");
    expect(surprise(SURPRISES[0], 0)).not.toBe(SURPRISES[0]);
    expect(SURPRISES).toContain(surprise("", 0.999));
    const onSend = vi.fn();
    await act(async () => { render(h(StartScreen, { model: null, onSend, onContinue: vi.fn() }), root); });
    const btn = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
    await act(async () => { btn("Surprise me")!.click(); });
    const area = root.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(SURPRISES).toContain(area.value);
    expect(onSend).not.toHaveBeenCalled();
    await act(async () => { btn("Clear")!.click(); });
    expect(area.value).toBe("");
    expect(btn("Surprise me")).toBeTruthy();
  });
});

describe("Your apps count", () => {
  it("counts the apps, and how many match a search", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS }), root); });
    expect(root.querySelector(".bd-apps-count")?.textContent).toBe("4");
    const field = search()!;
    await act(async () => { field.value = "habit"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".bd-apps-count")?.textContent).toBe("2 of 4");
  });
});

describe("Search marks", () => {
  it("marks the words a search found in each name", async () => {
    const { highlightParts } = await import("../src/ui/StartScreen");
    expect(highlightParts("Habit tracker", "hab")).toEqual([{ text: "Hab", hit: true }, { text: "it tracker", hit: false }]);
    expect(highlightParts("Habit tracker", "")).toEqual([{ text: "Habit tracker", hit: false }]);
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS }), root); });
    const field = search()!;
    await act(async () => { field.value = "box"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...root.querySelectorAll("mark.bd-app-hit")].map((m) => m.textContent)).toEqual(["box"]);
    expect(names()).toEqual(["Recipe box"]);
  });
});

describe("Search keys", () => {
  it("Enter opens the first match, and Down moves into the list", async () => {
    const onOpenApp = vi.fn();
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS, onOpenApp }), root); });
    const field = search()!;
    await act(async () => { field.value = "budget"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(onOpenApp).toHaveBeenCalledWith("c");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(document.activeElement?.classList.contains("bd-app-open")).toBe(true);
  });
});

describe("Edited time", () => {
  it("the full time is in the tooltip beside the short one", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: [app("a", "Tally", Date.UTC(2026, 11, 17, 12))] }), root); });
    const when = root.querySelector<HTMLElement>(".bd-app-when")!;
    expect(when.title).toMatch(/^Last edited .*2026/);
  });
});

describe("Pin to top", () => {
  it("keeps pinned apps first", async () => {
    const { pinnedFirst } = await import("../src/ui/StartScreen");
    expect(pinnedFirst(APPS, ["c"]).map((a) => a.id)).toEqual(["c", "a", "b", "d"]);
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS, onDeleteApp: vi.fn() }), root); });
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="More for Recipe box"]')!.click(); });
    const pin = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim() === "Pin to top");
    await act(async () => { pin!.click(); });
    expect(names()[0]).toBe("Recipe box");
    expect(root.querySelectorAll(".bd-app-pin")).toHaveLength(1);
  });
});

describe("Copy name", () => {
  it("copies the app's name from its More menu", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS, onDeleteApp: vi.fn() }), root); });
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="More for Recipe box"]')!.click(); });
    const copy = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.textContent?.trim() === "Copy name");
    await act(async () => { copy!.click(); });
    expect(writeText).toHaveBeenCalledWith("Recipe box");
  });
});

describe("Start shortcuts", () => {
  it("? outside a field, or the link at the foot, lists Start's keys", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn() }), root); });
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true })); });
    expect(document.body.textContent).toContain("Search your apps");
    expect(document.body.textContent).toContain("Keyboard shortcuts");
  });

  it("? typed in the describe box is just a character", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn() }), root); });
    const area = root.querySelector("textarea")!;
    await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true })); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("Describe hint", () => {
  it("nudges for a few more words when the description is very short", async () => {
    const { startHint } = await import("../src/ui/StartScreen");
    expect(startHint("")).toMatch(/^Enter to make it/);
    expect(startHint("timer")).toMatch(/^A few more words help/);
    expect(startHint("a timer for my tea")).toMatch(/^Enter to make it/);
    expect(startHint("", [], true)).toBe("Tap Make it when you are ready");
    expect(startHint("timer", [], true)).toMatch(/^A few more words help/);
    const { WORK_STARTERS } = await import("../src/core/examples");
    expect(WORK_STARTERS.map((x) => startHint(x.text))).toContain("Change any of it first, or make it as it is");
  });
});

describe("Arrow keys in Your apps", () => {
  it("move the way the cards stand on screen, and Up from the top row goes to the search", async () => {
    await act(async () => { render(h(StartScreen, { model: null, onSend: vi.fn(), onContinue: vi.fn(), apps: APPS }), root); });
    // Two cards a row: 0 1 / 2 3.
    [...root.querySelectorAll<HTMLElement>(".bd-app")].forEach((card, i) => { card.getBoundingClientRect = () => new DOMRect((i % 2) * 260, Math.floor(i / 2) * 60, 250, 52); });
    const opens = [...root.querySelectorAll<HTMLButtonElement>(".bd-app-open")];
    const press = async (key: string) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      await act(async () => { document.activeElement?.dispatchEvent(e); });
      const at = opens.indexOf(document.activeElement as HTMLButtonElement);
      return at < 0 ? document.activeElement : at;
    };
    opens[0]?.focus();
    expect(await press("ArrowRight")).toBe(1);
    expect(await press("ArrowDown")).toBe(3);
    expect(await press("ArrowDown")).toBe(3);
    expect(await press("ArrowLeft")).toBe(2);
    expect(await press("ArrowLeft")).toBe(1);
    expect(await press("ArrowUp")).toBe(search());
    opens[2]?.focus();
    expect(await press("ArrowUp")).toBe(0);
    expect(await press("ArrowLeft")).toBe(search());
  });
});

describe("Make from a search", () => {
  it("a search with no match offers to make that app, filling the box and sending nothing", async () => {
    const onSend = vi.fn();
    await act(async () => { render(h(StartScreen, { model: null, onSend, onContinue: vi.fn(), apps: APPS }), root); });
    const field = search()!;
    await act(async () => { field.value = "tea timer"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    const make = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Make “tea timer”");
    await act(async () => { make!.click(); });
    expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]')!.value).toBe("tea timer");
    expect(onSend).not.toHaveBeenCalled();
  });
});
