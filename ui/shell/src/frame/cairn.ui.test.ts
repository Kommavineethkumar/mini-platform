// @vitest-environment happy-dom
// Cairn (Labs): with the switch off, leaving a pane drafts nothing and nothing draws. On, focus that stayed on a pane and then
// stayed away drafts a dashed stone; coming back sooner drafts nothing; a private row never drafts; closing a pane you worked in
// drafts at once; the list keeps, edits, takes down and reopens a stone, which dissolves it, and "Put the stone back" restores it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CairnChip, CairnMount, STAY_LINE } from "./Cairn";
import { apps, focusedId, layout, titles, toasts } from "../state/store";
import { labCairn } from "../state/labs";
import { sidebarEntries } from "../state/sidebar";
import { DWELL_MS, LEAVE_MS } from "../state/cairn";
import { cairnKey, cairnState, editStone, flushCairn, keepMyStones, noteWindowAway, resetCairnForTest, stones, stonesOpen, wireCairn } from "../state/cairnStore";
import type { ShellLayout } from "../state/layout";
import { api } from "../api/client";
import { must } from "../testSupport";

const BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes";
const two: ShellLayout = { mode: 2, items: [
  { id: "b1", appId: BROWSER, viewId: "main", slot: "pane", params: { url: "https://example.com/start" } },
  { id: "n1", appId: NOTES, viewId: "main", slot: "pane", params: { note: "venues" } },
] };

let root: HTMLElement;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const focus = (id: string | null) => act(() => { focusedId.value = id; });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 10, 0, 0));
  resetCairnForTest();
  localStorage.clear();
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "relayDevices").mockResolvedValue({ devices: [] });
  apps.value = [
    { id: BROWSER, enabled: true, manifest: { name: "Browser", category: "browser", views: [{ id: "main", title: "Browser", slots: ["pane"] }] } },
    { id: NOTES, enabled: true, manifest: { name: "Notes", category: "tool", views: [{ id: "main", title: "Notes", slots: ["pane", "dock"] }] } },
  ] as never;
  sidebarEntries.value = [
    { appId: BROWSER, id: "t1", kind: "tab", title: "Release notes", url: "https://example.com/notes?utm=1", state: { active: true } },
    { appId: NOTES, id: "x1", kind: "doc", title: "Venue shortlist", state: { active: true } },
  ] as never;
  titles.value = {};
  layout.value = two;
  focusedId.value = "b1";
  root = document.createElement("div");
  document.body.append(root);
  act(() => render(h("div", {}, h(CairnChip, { rail: false }), h(CairnMount, {})), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  resetCairnForTest();
  labCairn.value = false; apps.value = []; sidebarEntries.value = []; titles.value = {}; toasts.value = [];
  layout.value = { mode: 1, items: [] }; focusedId.value = null;
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Cairn", () => {
  it("drafts nothing and draws nothing while the lab is off", () => {
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 1000);
    expect(cairnState.value.stones).toHaveLength(0);
    act(() => { stonesOpen.value = true; });
    expect($('[role="dialog"]')).toBeNull();
  });

  it("drafts a stone when you leave a pane you worked in, and not when you come back soon", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    // Passing through: focus on Notes for a moment, back to Browser.
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS - 1000);
    focus("b1");
    advance(LEAVE_MS + 1000);
    expect(cairnState.value.stones).toHaveLength(0);
    // Real leave: Browser had focus long enough, then focus stays on Notes.
    advance(DWELL_MS);
    focus("n1");
    advance(LEAVE_MS + 10);
    expect(stones.value).toHaveLength(1);
    expect(stones.value[0]).toMatchObject({ state: "draft", paneId: "b1", app: "Browser", title: "Release notes", where: { url: "https://example.com/notes" }, about: "Finish reading Release notes.", how: "left" });
    // The chip counts it.
    expect($(".cn-chip")?.getAttribute("aria-label")).toBe("1 pane note, 1 draft");
  });

  it("keeps the words written on a stone when another window saves its own a moment later", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 1000);
    const mine = stones.value[0];
    if (!mine) throw new Error("no stone");
    editStone(mine.id, "Ask Ana about the last paragraph");
    const key = cairnKey(""), was = JSON.parse(localStorage.getItem(key) ?? "null");
    localStorage.setItem(key, JSON.stringify({ ...was, stones: [...was.stones, { ...was.stones[0], id: "cn_there001", about: "Theirs" }] }));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
    advance(1000);
    expect(JSON.parse(localStorage.getItem(key) ?? "null").stones.map((s: { about: string }) => s.about).sort()).toEqual(["Ask Ana about the last paragraph", "Theirs"]);
  });

  it("never drafts for a private row", () => {
    act(() => { labCairn.value = true; });
    sidebarEntries.value = [{ appId: BROWSER, id: "t1", kind: "tab", title: "Secret", url: "https://bank.example/", private: true, state: { active: true } }] as never;
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 1000);
    act(() => { layout.value = { mode: 1, items: [two.items[1]] }; });
    noteWindowAway();
    expect(cairnState.value.stones.filter((s) => s.appId === BROWSER)).toHaveLength(0);
  });

  it("names only the app for one that calls all its rows private, as Notes and the Terminal do: no title, address or params", () => {
    act(() => { labCairn.value = true; });
    const was = apps.value;
    apps.value = was.map((a) => a.id !== BROWSER ? a : { ...a, manifest: { ...a.manifest, capabilities: [{ id: "shell.sidebar", privacy: "private" }] } }) as never;
    sidebarEntries.value = [{ appId: BROWSER, id: "t1", kind: "tab", title: "My diary", url: "https://bank.example/", state: { active: true } }] as never;
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 1000);
    const [stone] = cairnState.value.stones;
    expect(stone).toMatchObject({ appId: BROWSER, title: stone?.app, where: {} });
    expect(JSON.stringify(cairnState.value)).not.toMatch(/diary|bank/);
    apps.value = was;
  });

  it("drafts at once when a pane you worked in closes, and when the window goes away", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    act(() => { layout.value = { mode: 1, items: [two.items[1]] }; focusedId.value = "n1"; });
    expect(stones.value[0]).toMatchObject({ paneId: "b1", how: "closed" });
    advance(DWELL_MS + 1000);
    noteWindowAway();
    expect(stones.value.map((s) => s.how).sort()).toEqual(["closed", "window"]);
    // Written at once when the window goes.
    expect(localStorage.getItem(cairnKey(""))).toContain("Venue shortlist");
  });

  it("follows Keep my pane notes from the core settings, and keeps at once with it on", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({ cairn: { keepStones: true } });
    act(() => { labCairn.value = true; });
    wireCairn();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(keepMyStones.value).toBe(true);
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 10);
    expect(stones.value[0].state).toBe("kept");
  });

  it("the list keeps, edits, gives a time and reopens a stone, and the stone can be put back", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 10);
    act(() => { stonesOpen.value = true; });
    const dlg = $('[role="dialog"][aria-labelledby="cn-t"]')!;
    expect(dlg).not.toBeNull();
    expect(dlg.textContent).toContain(STAY_LINE);
    expect(dlg.textContent).toContain("It never drafts one for a private window.");
    const row = () => $(".cn-stone")!;
    expect(row().dataset.state).toBe("draft");
    expect(row().textContent).toContain("Browser: Release notes · example.com/notes");
    expect(row().textContent).not.toMatch(/[—–]/);

    // Edit the line.
    click(byText(".cn-stone button", "Edit"));
    const input = $(".cn-edit") as HTMLInputElement;
    act(() => { input.value = "Reply to the pricing thread"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })); });
    expect($(".cn-edit")).toBe(input);
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(row().textContent).toContain("Reply to the pricing thread");

    // Keep it with one press.
    click(byText(".cn-stone button", "Keep"));
    expect(row().dataset.state).toBe("kept");
    expect(byText(".cn-stone button", "Keep")).toBeUndefined();

    // Give it a time.
    const sel = $(".cn-time") as HTMLSelectElement;
    act(() => { sel.value = "tomorrow9"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(cairnState.value.stones[0].trigger?.at).toBe(new Date(2026, 11, 10, 9, 0).getTime());
    expect(row().textContent).toContain("tomorrow");

    // Reopen: the Browser pane is still open, so it takes focus, and the stone dissolves.
    click(byText(".cn-stone button", "Reopen"));
    expect(focusedId.value).toBe("b1");
    expect(stones.value).toHaveLength(0);
    expect(cairnState.value.stones[0].state).toBe("dissolved");
    expect(toasts.value.at(-1)?.action).toBe("Put the note back");

    // Put it back from the list.
    act(() => { stonesOpen.value = true; });
    click(byText(".sl-ft button", "Put the note back"));
    expect(stones.value).toHaveLength(1);
    expect(stones.value[0].state).toBe("kept");
  });

  it("Not what I was doing takes a draft down and drafts nothing more for it today", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 10);
    act(() => { stonesOpen.value = true; });
    click(byText(".cn-stone button", "Not what I was doing"));
    expect(stones.value).toHaveLength(0);
    focus("b1");
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 10);
    expect(stones.value).toHaveLength(0);
    flushCairn();
  });

  it("with the lab off again, stored stones stay put, nothing new is written, and they return when it is turned on", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    act(() => { layout.value = { mode: 1, items: two.items.slice(1, 2) }; focusedId.value = "n1"; });
    expect(stones.value).toHaveLength(1);
    noteWindowAway();
    const before = localStorage.getItem(cairnKey(""));
    act(() => { labCairn.value = false; });
    advance(DWELL_MS + 1000);
    act(() => { layout.value = two; focusedId.value = "b1"; });
    advance(DWELL_MS + 1000);
    act(() => { layout.value = { mode: 1, items: [two.items[0]] }; focusedId.value = "n1"; });
    noteWindowAway();
    advance(LEAVE_MS + 1000);
    expect(cairnState.value.stones).toHaveLength(stones.value.length);
    expect(localStorage.getItem(cairnKey(""))).toBe(before);
    expect($(".cn-chip")).toBeNull();
    act(() => { labCairn.value = true; });
    expect(stones.value.map((s) => s.paneId)).toContain("b1");
  });

  it("the stones list is modal: focus comes in, Tab stays inside, Escape closes it alone and focus goes back", () => {
    act(() => { labCairn.value = true; });
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    act(() => { stonesOpen.value = true; });
    const dlg = must($('[role="dialog"][aria-labelledby="cn-t"]'), "dialog");
    const done = must(byText(".sl-ft button", "Done"), "Done button");
    // No stones yet: the first thing to press is Done.
    expect(document.activeElement).toBe(done);
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => { done.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byText(".sl-ft button", "Hand-off settings"));
    expect(dlg.contains(document.activeElement)).toBe(true);
    const under = vi.fn();
    document.addEventListener("keydown", under);
    act(() => { must(document.activeElement, "focused element").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    document.removeEventListener("keydown", under);
    expect(stonesOpen.value).toBe(false);
    expect(under).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("Escape in a stone's edit field ends the edit and keeps the list open", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 10);
    act(() => { stonesOpen.value = true; });
    expect(document.activeElement).toBe(byText(".cn-stone button", "Keep"));
    click(byText(".cn-stone button", "Edit"));
    const input = $(".cn-edit") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect($(".cn-edit")).toBeNull();
    expect(stonesOpen.value).toBe(true);
  });

  it("closes an open stones list when the lab goes off", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    act(() => { stonesOpen.value = true; });
    act(() => { labCairn.value = false; });
    expect(stonesOpen.value).toBe(false);
  });

  it("reopens a closed pane through the ordinary open", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    act(() => { layout.value = { mode: 1, items: [two.items[1]] }; focusedId.value = "n1"; });
    const id = stones.value[0].id;
    act(() => { stonesOpen.value = true; });
    click(byText(".cn-stone button", "Reopen"));
    expect(layout.value.items.some((i) => i.appId === BROWSER)).toBe(true);
    expect(cairnState.value.stones.find((s) => s.id === id)?.state).toBe("dissolved");
  });

  it("reopens the stone's address when its pane has moved on to another page", () => {
    act(() => { labCairn.value = true; });
    wireCairn();
    advance(DWELL_MS + 1000);
    focus("n1");
    advance(LEAVE_MS + 10);
    sidebarEntries.value = [{ appId: BROWSER, id: "t1", kind: "tab", title: "Elsewhere", url: "https://other.example/", state: { active: true } }] as never;
    act(() => { stonesOpen.value = true; });
    click(byText(".cn-stone button", "Reopen"));
    const opened = layout.value.items.filter((i) => i.appId === BROWSER);
    expect(opened.some((i) => (i.params as { url?: string } | undefined)?.url === "https://example.com/notes")).toBe(true);
    expect(stones.value).toHaveLength(0);
  });
});
