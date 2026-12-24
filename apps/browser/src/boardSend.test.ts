// "Put on a board" from the Browser: a group per page with its highlights and thoughts, a tab group as a note per page, and
// nothing at all from a private page or a private tab.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "./core/types";

const opened: { app: string; params: { handoff: Record<string, unknown> } }[] = [];
let apps: unknown = [{ id: "dev.mini.canvas", enabled: true }];
const request = vi.fn(async () => apps);
vi.mock("./mini", () => ({ mini: { request, ui: { openView: (v: (typeof opened)[number]) => { opened.push(v); } } } }));
const toasts: string[] = [];
vi.mock("./live", () => ({ quietToast: (m: string) => { toasts.push(m); } }));
const { highlightsBoard, sendToBoard, tabGroupBoard } = await import("./boardSend");

const mark = (text: string, block = 0, note?: string) => ({ parts: [{ block, start: 0, end: text.length, text }], ...(note ? { note } : {}) });
const tab = (id: string, extra: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/page?token=s3cret#top`, title: `Title ${id}`, group: "g", ...extra }) as Tab;
const group = { id: "g", name: "Trip to Hull", color: "#123456", collapsed: false };
beforeEach(() => { opened.length = 0; toasts.length = 0; request.mockClear(); apps = [{ id: "dev.mini.canvas", enabled: true }]; });

describe("highlights on a board", () => {
  it("makes a group for the page, in reading order, with the thought under the words and the passage as the source", async () => {
    expect(await sendToBoard(highlightsBoard([{ url: "https://a.example/tides?sid=1#x", title: "Tides", items: [mark("Second", 4), mark("First", 1, "Check the date")] }]))).toBe(true);
    const h = opened[0]?.params.handoff;
    expect(opened[0]?.app).toBe("dev.mini.canvas");
    expect(Object.keys(h ?? {}).sort()).toEqual(["about", "at", "from", "groups", "id", "title", "v"]);
    expect(h).toMatchObject({ from: "browser", title: "Tides", about: "Highlights", groups: [{ title: "Tides", items: [
      { text: "“First”\n\nCheck the date", from: { kind: "page", url: "https://a.example/tides", title: "Tides", quote: "First" } },
      { text: "“Second”", from: { kind: "page", url: "https://a.example/tides", title: "Tides", quote: "Second" } }] }] });
    expect(toasts).toEqual([]);
  });
  it("makes a group for each page that was found", async () => {
    await sendToBoard(highlightsBoard([{ url: "https://a.example/", title: "A", items: [mark("one")] }, { url: "https://b.example/", title: "", items: [mark("two")] }], "Highlights: tide"));
    expect(opened[0]?.params.handoff).toMatchObject({ title: "Highlights: tide", about: "Highlights from 2 pages", groups: [{ title: "A" }, { title: "b.example" }] });
  });
  it("sends nothing from a private page, and does not even ask for the apps", async () => {
    expect(await sendToBoard(highlightsBoard([{ url: "https://a.example/", title: "A", items: [mark("one")] }]), { private: true })).toBe(false);
    expect([opened.length, request.mock.calls.length, toasts]).toEqual([0, 0, ["Private pages are not shared with other apps."]]);
  });
  it("says when Canvas is not here, and how many did not fit", async () => {
    const lots = Array.from({ length: 100 }, (_, i) => mark(`Mark ${i}`, i));
    apps = [];
    expect(await sendToBoard(highlightsBoard([{ url: "https://a.example/", title: "A", items: lots }]))).toBe(false);
    apps = [{ id: "dev.mini.canvas" }];
    await sendToBoard(highlightsBoard([1, 2].map((n) => ({ url: `https://a.example/${n}`, title: `A${n}`, items: lots })), "Highlights from my reading"));
    expect(toasts).toEqual(["Canvas is not installed here. Install it from the Library, then try again.", "50 more did not fit on the board."]);
    expect(opened).toHaveLength(1);
  });
});

describe("a tab group on a board", () => {
  it("makes a note for each page: its title, its site and the page as the source", () => {
    expect(tabGroupBoard({ tabs: [tab("a"), tab("b", { name: "My name" }), tab("c", { group: "other" })], groups: [group] }, "g")).toEqual({
      from: "browser", title: "Trip to Hull", about: "2 pages", groups: [{ title: "Trip to Hull", items: [
        { text: "Title a\na.example", from: { kind: "page", url: "https://a.example/page?token=s3cret#top", title: "Title a" } },
        { text: "My name\nb.example", from: { kind: "page", url: "https://b.example/page?token=s3cret#top", title: "My name" } }] }],
    });
  });
  it("never lists a private tab or one an agent drives, and is nothing when no page is left", async () => {
    const tabs = [tab("secret", { private: true }), tab("bot", { agent: { run: "r" } as never }), tab("a")];
    await sendToBoard(tabGroupBoard({ tabs, groups: [group] }, "g"));
    const sent = JSON.stringify(opened);
    expect(sent).toContain("a.example/page");
    expect(sent).not.toMatch(/secret|bot|s3cret|#top/);
    expect(tabGroupBoard({ tabs: tabs.slice(0, 2), groups: [group] }, "g")).toBeNull();
    expect(await sendToBoard(null)).toBe(false);
  });
});
