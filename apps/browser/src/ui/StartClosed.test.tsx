// @vitest-environment happy-dom
// Recently closed on the new tab page: today's closed pages as rows, newest first, at most five; a press brings one back
// through the same reopen as the sidebar. When the page shows it, and in which tabs never: StartPage.lists.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const closedList = signal<{ url: string; title: string; name?: string; closedAt: number }[]>([]);
const reopenClosed = vi.fn(async (_ids: string[]) => [{ id: "t1" }]);
const toast = vi.fn();
const toastError = vi.fn();
vi.mock("../tabActions", () => ({ closedList, reopenClosed: (ids: string[]) => reopenClosed(ids) }));
vi.mock("../mini", () => ({ mini: { ui: { toast: (...a: unknown[]) => toast(...a), toastError: (...a: unknown[]) => toastError(...a) } } }));
vi.mock("./common", () => ({ SiteBadge: () => null }));

const { StartClosed, StartClosedAll, closedAgo, closedRows, START_CLOSED_MAX } = await import("./StartClosed");
const { closedIds } = await import("../core/closed");

let root: HTMLElement;
const mount = () => act(() => { render(<><StartClosedAll /><StartClosed /></>, root); });
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.start-closed-row")];
const names = () => rows().map((b) => b.querySelector(".n")?.textContent);
const page = (n: number, minsAgo: number) => ({ url: `https://s${n}.example/p`, title: `Page ${n}`, closedAt: Date.now() - minsAgo * 60_000 });

// Midday, so a page closed two hours ago is one of today's at whatever hour the tests run.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 25, 12) }); closedList.value = []; reopenClosed.mockClear(); toast.mockClear(); toastError.mockClear(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

describe("StartClosed", () => {
  it("has nothing to show when nothing was closed", () => {
    expect(closedRows()).toEqual([]);
    mount();
    expect(rows()).toEqual([]);
    expect(root.querySelector("button")).toBeNull();
  });

  it("lists today's closed pages newest first, at most five", () => {
    closedList.value = [0, 1, 2, 3, 4, 5, 6].map((i) => page(i, i));
    mount();
    expect(names()).toEqual(["Page 0", "Page 1", "Page 2", "Page 3", "Page 4"]);
    expect(rows()).toHaveLength(START_CLOSED_MAX);
    for (const b of rows()) expect(b.getAttribute("type")).toBe("button");
  });

  it("uses the person's tab names to distinguish recently closed pages with the same title", async () => {
    const time = Date.now();
    closedList.value = [
      { url: "https://docs.example/a", title: "Document", name: "Release checklist", closedAt: time },
      { url: "https://docs.example/b", title: "Document", name: "Team notes", closedAt: time },
    ];
    mount();
    expect(names()).toEqual(["Release checklist", "Team notes"]);
    const notes = rows().find(b => b.getAttribute("aria-label") === "Reopen Team notes, closed just now");
    expect(notes?.title).toContain("Team notes");
    await act(async () => notes?.click());
    expect(reopenClosed).toHaveBeenCalledExactlyOnceWith([closedIds(closedList.value)[1]]);
  });

  it("reopens the pressed page by its ring id", async () => {
    closedList.value = [page(1, 1), page(2, 3)];
    mount();
    await act(async () => { rows()[1]?.click(); await Promise.resolve(); });
    expect(reopenClosed).toHaveBeenCalledWith([closedIds(closedList.value)[1]]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("reopens every page shown with Reopen all, and offers it only for two or more", async () => {
    closedList.value = [0, 1, 2, 3, 4, 5, 6].map((i) => page(i, i));
    mount();
    const all = root.querySelector<HTMLButtonElement>("button[aria-label='Reopen all 5 recently closed pages']");
    expect(all?.getAttribute("type")).toBe("button");
    await act(async () => { all?.click(); await Promise.resolve(); });
    expect(reopenClosed).toHaveBeenCalledWith(closedIds(closedList.value).slice(0, START_CLOSED_MAX));
    act(() => { closedList.value = [page(1, 1)]; });
    expect(root.textContent).not.toContain("Reopen all");
  });

  it.each([[1, "Reopened 1 of 3 tabs."], [3, undefined]] as const)(
    "only reports a partial batch after reopening %s of the shown tabs",
    async (count, message) => {
      closedList.value = [page(1, 1), page(2, 2), page(3, 3)];
      const ids = closedIds(closedList.value);
      reopenClosed.mockResolvedValueOnce(ids.slice(0, count).map(id => ({ id })));
      mount();
      const all = root.querySelector<HTMLButtonElement>('button[aria-label="Reopen all 3 recently closed pages"]');
      if (!all) throw new Error("Missing Reopen all button");
      await act(async () => { all.click(); });
      expect(reopenClosed).toHaveBeenCalledExactlyOnceWith(ids);
      expect(toast.mock.calls).toEqual(message ? [[message]] : []);
      expect(toastError).not.toHaveBeenCalled();
    },
  );

  it("says so when the page is no longer kept", async () => {
    reopenClosed.mockResolvedValueOnce([]);
    closedList.value = [page(1, 1)];
    mount();
    await act(async () => { rows()[0]?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(toastError).toHaveBeenCalledWith("That page is no longer kept. Find it in History.");
  });
});

describe("StartClosed details", () => {
  it("says beside each page its site and when it was closed, and the time alone for a page with no title", () => {
    closedList.value = [page(1, 5), { url: "https://news.example/a", title: "", closedAt: Date.now() - 125 * 60_000 }];
    mount();
    expect(rows().map((b) => b.querySelector(".d")?.textContent)).toEqual(["s1.example · 5 min ago", "2 hr ago"]);
    expect(rows()[0]?.title).toBe("Page 1\nhttps://s1.example/p");
  });
});

describe("closedAgo", () => {
  it("says how long ago in plain words", () => {
    const now = 10_000_000;
    expect(closedAgo(now - 10_000, now)).toBe("Just now");
    expect(closedAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(closedAgo(now - 130 * 60_000, now)).toBe("2 hr ago");
  });
});
