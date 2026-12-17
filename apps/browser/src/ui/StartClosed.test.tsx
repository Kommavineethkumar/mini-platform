// @vitest-environment happy-dom
// Recently closed on the new tab page: today's closed pages as chips, newest first, at most five; a press brings one back
// through the same reopen as the sidebar. Nothing in a private tab, nothing when nothing was closed today.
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

const { StartClosed, closedAgo, START_CLOSED_MAX } = await import("./StartClosed");
const { closedIds } = await import("../core/closed");

let root: HTMLElement;
const mount = (privateTab = false) => act(() => { render(<StartClosed privateTab={privateTab} />, root); });
const chips = () => [...root.querySelectorAll<HTMLButtonElement>("button.start-closed-chip")];
const page = (n: number, minsAgo: number) => ({ url: `https://s${n}.example/p`, title: `Page ${n}`, closedAt: Date.now() - minsAgo * 60_000 });

beforeEach(() => { closedList.value = []; reopenClosed.mockClear(); toast.mockClear(); toastError.mockClear(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

describe("StartClosed", () => {
  it("draws nothing when nothing was closed", () => {
    mount();
    expect(root.innerHTML).toBe("");
  });

  it("lists today's closed pages newest first, at most five", () => {
    closedList.value = [0, 1, 2, 3, 4, 5, 6].map((i) => page(i, i));
    mount();
    expect(root.querySelector("section")?.getAttribute("aria-labelledby")).toBe("start-closed-title");
    expect(root.textContent).toContain("Recently closed");
    expect(chips().map((b) => b.textContent?.trim())).toEqual(["Page 0", "Page 1", "Page 2", "Page 3", "Page 4"]);
    expect(chips()).toHaveLength(START_CLOSED_MAX);
    for (const b of chips()) expect(b.getAttribute("type")).toBe("button");
  });

  it("is never shown in a private tab", () => {
    closedList.value = [page(1, 1)];
    mount(true);
    expect(root.innerHTML).toBe("");
  });

  it("uses the person's tab names to distinguish recently closed pages with the same title", async () => {
    const time = Date.now();
    closedList.value = [
      { url: "https://docs.example/a", title: "Document", name: "Release checklist", closedAt: time },
      { url: "https://docs.example/b", title: "Document", name: "Team notes", closedAt: time },
    ];
    mount();
    expect(chips().map(b => b.textContent?.trim())).toEqual(["Release checklist", "Team notes"]);
    const notes = chips().find(b => b.getAttribute("aria-label") === "Reopen Team notes, closed just now");
    expect(notes?.title).toContain("Team notes");
    await act(async () => notes?.click());
    expect(reopenClosed).toHaveBeenCalledExactlyOnceWith([closedIds(closedList.value)[1]]);
  });

  it("reopens the pressed page by its ring id", async () => {
    closedList.value = [page(1, 1), page(2, 3)];
    mount();
    await act(async () => { chips()[1]?.click(); await Promise.resolve(); });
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
    await act(async () => { chips()[0]?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(toastError).toHaveBeenCalledWith("That page is no longer kept. Find it in History.");
  });
});

describe("StartClosed details", () => {
  it("says when each page was closed in its tooltip, and adds the site only beside a long title", () => {
    closedList.value = [page(1, 5), { url: "https://news.example/a", title: "A very long article title that keeps on going", closedAt: Date.now() - 125 * 60_000 }];
    mount();
    expect(chips()[0]?.getAttribute("title")).toBe("Page 1\ns1.example · closed 5 min ago");
    expect(chips()[0]?.querySelector(".start-closed-host")).toBeNull();
    expect(chips()[1]?.getAttribute("title")).toContain("closed 2 hr ago");
    expect(chips()[1]?.querySelector(".start-closed-host")?.textContent).toBe("news.example");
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
