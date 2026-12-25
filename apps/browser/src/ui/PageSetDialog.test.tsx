// @vitest-environment happy-dom
// "Open at a set time": what a press on a group's menu asks, what is kept, and what a set there is already offers.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { mini, ready as init } from "../mini";
import { pageSetAsk, askPageSet } from "../pageSetAsk";
import { handleSidebarCommand } from "../sidebar";
import { tabs } from "../state";
import { KV, type PageSet, type Tab } from "../core/types";
import { PageSetDialog } from "./PageSetDialog";

const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: `Page ${id}`, group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
const NOW = new Date(2026, 11, 24, 15, 42).getTime(); // a Thursday
const SET: PageSet = { id: "g1", name: "Morning", color: "#2f6fe4", when: { at: "08:30" }, day: "2026-12-25", pages: [{ id: "a", url: "https://a.example/", title: "Page a" }] };
const group = { id: "g1", name: "Morning", color: "#2f6fe4", collapsed: false };
let root: HTMLElement;
const originalUi = mini.ui;
const toast = vi.fn();
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (label: string) => must([...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label), label);
const boxes = () => [...must(dialog(), "dialog").querySelectorAll<HTMLInputElement>("input[type=checkbox]")];

const put = async (list: Tab[], sets?: PageSet[], groups = [group]) => {
  tabs.value = { tabs: list, groups, activeId: list[0]?.id ?? null, rev: 1, ...(sets ? { sets } : {}) };
  await mini.kv.set(KV.tabs, { ...tabs.value, tabs: list.filter((t) => !t.private) });
  await mini.kv.set(KV.private, { tabs: list.filter((t) => t.private), rev: 1 });
};
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(60); });
const show = async () => { act(() => render(<PageSetDialog />, root)); await settle(); };

beforeAll(async () => { await init(); });
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  toast.mockClear();
  Object.defineProperty(mini, "ui", { value: { ...originalUi, toast, toastError: vi.fn(), focus: vi.fn() }, configurable: true });
  root = document.body.appendChild(document.createElement("div"));
  pageSetAsk.value = null;
});
afterEach(() => { act(() => render(null, root)); root.remove(); Object.defineProperty(mini, "ui", { value: originalUi, configurable: true }); vi.useRealTimers(); });

describe("setting one up", () => {
  it("asks from the group's menu, with every page ticked and weekdays at nine, and keeps it in one press", async () => {
    await put([tab("a", { group: "g1" }), tab("b", { group: "g1" }), tab("p", { private: true }), tab("x")]);
    await handleSidebarCommand("sidebar.action", { id: "a", action: "pageSet" });
    await show();
    expect(dialog()?.textContent).toContain("Open “Morning” at a set time");
    expect(dialog()?.textContent).toMatch(/Every weekday.*First: .* at 9:00/);
    expect(dialog()?.textContent).not.toContain("Never");
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    act(() => { must(boxes()[1], "second page").click(); });
    act(() => button("Set time").click());
    await settle();
    expect(pageSetAsk.value).toBeNull();
    expect(tabs.value.sets).toMatchObject([{ id: "g1", name: "Morning", when: { at: "09:00", days: [1, 2, 3, 4, 5] }, day: "2026-12-25", pages: [{ id: "a" }] }]);
    expect(toast.mock.calls.at(-1)?.[0]).toMatch(/^Morning opens every weekday at 9:00.AM\. Next: Tomorrow 9:00.AM$/);
  });
  it("without a group offers the tabs that stand by themselves, the one in front ticked, and a name", async () => {
    await put([tab("a"), tab("b"), tab("c", { group: "g1" }), tab("d", { pinned: true })]);
    askPageSet();
    await show();
    expect(boxes().map((b) => b.checked)).toEqual([true, false]);
    expect(dialog()?.querySelector("input[placeholder='Your pages']")).not.toBeNull();
    act(() => button("Set time").click());
    await settle();
    expect(tabs.value.sets).toMatchObject([{ name: "", pages: [{ id: "a" }] }]);
    expect(tabs.value.tabs.every((t) => t.id === "c" || !t.group)).toBe(true); // nothing moves before the time
  });
  it("keeps nothing without a page", async () => {
    await put([tab("a", { url: "mini://newtab" })], undefined, []);
    askPageSet();
    await show();
    expect(dialog()?.textContent).toContain("Open the web pages you want first");
    expect(button("Set time").disabled).toBe(true);
  });
  it("is refused for a private tab, in plain words", async () => {
    await put([tab("a", { private: true })]);
    await expect(handleSidebarCommand("sidebar.action", { id: "a", action: "pageSet" })).rejects.toThrow("Private tabs can't open by themselves");
  });
});

describe("a set there is already", () => {
  it("is found with its group closed, and skips, opens or stops", async () => {
    await put([tab("x")], [SET], []);
    pageSetAsk.value = { id: "g1" };
    await show();
    expect(dialog()?.textContent).toContain("When “Morning” opens");
    expect(dialog()?.textContent).toMatch(/Next: Tomorrow 8:30.AM/);
    // The next time is said once, and the keyboard starts at the date, not on a button that leaves a morning out.
    expect(dialog()?.textContent).not.toContain("First:");
    expect((document.activeElement as HTMLInputElement).type).toBe("date");
    act(() => button("Skip this time").click());
    await settle();
    expect(tabs.value.sets?.[0]?.day).toBe("2026-12-26");

    act(() => { pageSetAsk.value = { id: "g1" }; });
    await settle();
    act(() => button("Open now").click());
    await settle();
    expect(tabs.value.tabs.map((t) => t.id)).toEqual(["x", "a"]);
    expect(tabs.value.activeId).toBe("a");

    act(() => { pageSetAsk.value = { id: "g1" }; });
    await settle();
    act(() => button("Stop opening these").click());
    await settle();
    expect(tabs.value.sets).toBeUndefined();
    expect(tabs.value.tabs).toHaveLength(2);
  });
});
