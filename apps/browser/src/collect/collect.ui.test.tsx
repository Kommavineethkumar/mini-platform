import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openView = vi.fn(), openTab = vi.fn(), release = vi.fn(), occlude = vi.fn(() => release);
vi.mock("../mini", () => ({ mini: { context: { workspace: "ws" }, cap: vi.fn(async () => ({ status: "denied" })), ui: { openView }, kv: { get: vi.fn(), set: vi.fn(), list: vi.fn(async () => []), delete: vi.fn() } }, standalone: false, viewInstance: () => "v1", viewParams: () => ({}), ready: async () => ({}) }));
vi.mock("../pages", async () => { const { signal } = await import("@preact/signals"); return { evalIn: vi.fn(async () => null), onPageClosed: vi.fn(), pages: signal({ t1: { wvId: "w" } }) }; });
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ openTab }));
vi.mock("../shell", () => ({ occlude, occlusionReady: () => null, occlusionHolders: () => [] }));

const S = await import("../state");
const L = await import("./live");
const { CollectLayer } = await import("./CollectLayer");
const { findAll, firstTicks } = await import("./found");
const { file, picture, scan } = await import("./rows.fixture");

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const found = findAll(scan([file("w1.pdf", "Week 1"), file("w2.pdf", "Week 2"), file("w3.pdf", "Week 3"), file("v.exe", "Map viewer"), { ...file("", "Atlas"), u: "https://library.example/atlas.pdf" }, picture("a.jpg", "The harbour")]));
const key = (words: string) => must([...found.documents, ...found.pictures].find((x) => x.words === words)).key;
let root: HTMLDivElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const show = async (by: Record<string, unknown> = {}) => {
  await act(async () => {
    L.collect.value = { id: "c", tabId: "t1", private: false, phase: "pick", page: { url: "https://a.example/course", title: "Course | Fernhill", host: "a.example" }, found, small: 3, streams: 1, cut: false, known: { [key("Atlas")]: { bad: "away" }, [key("Week 1")]: { size: 1000 }, [key("Week 2")]: { size: 2000 }, [key("Week 3")]: { size: 3000 } }, thumbs: {}, was: null, news: null, ticks: new Set([...firstTicks(found)].filter((k) => k !== key("Atlas"))), touched: true, folder: "Course", there: [], rows: {}, ...by } as never;
    render(h(CollectLayer, {}), root);
  });
  await settle();
};
const named = (text: string) => must([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes(text) || b.getAttribute("aria-label") === text));
const press = async (e: HTMLElement) => { await act(async () => { e.click(); }); await settle(); };
const box = (words: string) => must([...root.querySelectorAll("li")].find((r) => r.textContent?.includes(words))?.querySelector<HTMLInputElement>("input[type=checkbox]"));
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  S.tabs.value = { tabs: [{ id: "t1", url: "https://a.example/course", title: "Course" } as never, { id: "t2", url: "https://b.example/", title: "B" } as never], activeId: "t1", groups: [] } as never;
});
afterEach(async () => { await act(async () => { L.collect.value = null; render(null, root); }); root.remove(); });

describe("the list", () => {
  it("has one main button that says how many, and rows a person can read", async () => {
    await show();
    expect(root.querySelectorAll(".btn.primary, .btn-primary").length).toBeLessThanOrEqual(1);
    expect(named("Save 3 files")).toBeTruthy();
    expect(root.textContent).toContain("Week 1"); expect(root.textContent).not.toContain("w1.pdf");
    expect(box("Map viewer").checked).toBe(false); expect(root.textContent).toContain("save it only if you trust this site");
    expect(root.textContent).toContain("3 small pictures, such as icons, are left out. 1 player on this page streams its sound or video. Mini leaves it alone.");
  });
  it("what cannot be had says why, cannot be ticked, and opens in a tab of its own", async () => {
    await show();
    expect(box("Atlas").disabled).toBe(true);
    await press(named("Open Atlas"));
    expect(openTab).toHaveBeenCalledWith("https://library.example/atlas.pdf", { after: "t1", private: false });
  });
  it("one press unticks a group, and ticking it again never takes in a program", async () => {
    await show();
    await press(named("Untick all documents"));
    expect((named("Save") as HTMLButtonElement).disabled).toBe(true);
    await press(named("Tick all documents"));
    expect(named("Save 3 files")).toBeTruthy();
    expect(box("Map viewer").checked).toBe(false);
  });
  it("coming back shows what is new and folds the rest away", async () => {
    const news = Object.fromEntries([...found.documents, ...found.pictures].map((x) => [x.key, x.words === "Week 3" ? "new" : x.words === "Week 2" ? "changed" : "saved"]));
    await show({ news, was: { v: 1, at: new Date(2020, 11, 12).getTime(), folder: "Course", n: 0, files: {} }, there: ["Course"], ticks: new Set([key("Week 2"), key("Week 3")]) });
    expect(root.querySelector(".clt-news")?.textContent).toMatch(/^1 new and 1 changed since .*2020/);
    expect(root.querySelector("details")?.open).toBe(false);
    expect(root.querySelector("summary")?.textContent).toBe("3 more from last time");
    expect(root.textContent).toContain("From last time. What is in it stays as it is.");
  });
  it("shows only with its own tab, lets go of the page when closed, and Escape closes it", async () => {
    await show();
    await act(async () => { S.tabs.value = { ...S.tabs.value, activeId: "t2" }; }); expect(root.querySelector(".clt")).toBeNull();
    await act(async () => { S.tabs.value = { ...S.tabs.value, activeId: "t1" }; }); await settle();
    release.mockClear();
    await act(async () => { must(root.querySelector(".clt")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
    expect(L.collect.peek()).toBeNull(); expect(release).toHaveBeenCalled();
  });
});
describe("while it saves, and after", () => {
  const rows = { [key("Week 1")]: { state: "done" }, [key("Week 2")]: { state: "now", share: .5 }, [key("Week 3")]: { state: "wait" } };
  it("says how far it is, with Stop, and cannot be closed by accident", async () => {
    await show({ phase: "saving", rows });
    expect(root.textContent).toContain("Saving 2 of 3");
    expect(root.textContent).not.toContain("Map viewer");
    expect((named("Close") as HTMLButtonElement).disabled).toBe(true);
    await press(named("Stop")); expect(L.collect.peek()?.stopping).toBe(true);
  });
  it("says what did not arrive first, with Try again and Undo, and leads to the folder", async () => {
    await show({ phase: "done", rows: { ...rows, [key("Week 2")]: { state: "done" }, [key("Week 3")]: { state: "bad", why: "The site did not send it.", open: true } }, saved: { folder: "Course", count: 2, bytes: 5, missed: 1, stopped: false } });
    expect(root.querySelector("li")?.textContent).toContain("The site did not send it.");
    expect(root.querySelector(".clt-said")?.textContent).toBe("Saved 2 files in “Course”1 file did not arrive.");
    expect(named("Try again")).toBeTruthy(); expect(named("Undo")).toBeTruthy();
    await press(named("Show in Files"));
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.files", view: "main", params: { folder: "Course" } });
  });
  it("a page with nothing on it says so", async () => {
    await show({ phase: "problem", problem: "none", found: { documents: [], pictures: [], media: [] } });
    expect(root.textContent).toContain("Nothing to save on this page"); expect(named("Look again")).toBeTruthy();
  });
});
