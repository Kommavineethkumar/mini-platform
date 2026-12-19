// Downloads land (Labs, `labsDownloads`): unhappy paths. A private download can be taken off the shelf (for the session only),
// a strip closed under the pointer does not keep the next card from settling, several downloads finishing together all land,
// a failed copy says so, and the switch flipping while a card shows takes it away and does not bring it back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { DEFAULT_SETTINGS } from "../core/types";

const storage = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: { app: { id: "dev.mini.browser" }, on: () => () => {}, cap: vi.fn(async () => ({})),
    kv: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => { storage.set(k, v); } },
    ui: { toast: vi.fn(), toastError: vi.fn() }, intents: { send: vi.fn(async () => ({ ok: true })) },
  },
}));
vi.mock("../tabActions", () => ({ copyText: vi.fn(async () => true) }));

const live = await import("../live");
const state = await import("../state");
const L = await import("../landing");
const { mini } = await import("../mini");
const { copyText } = await import("../tabActions");
const { DownloadLanding } = await import("./Landing");
const { SETTLE_MS } = await import("../core/landing");

let root: HTMLElement;
const on = (v: boolean) => { state.settings.value = { ...DEFAULT_SETTINGS, labsDownloads: v }; };
const show = () => act(() => { render(h(DownloadLanding, {}), root); });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const strip = () => root.querySelector<HTMLElement>(".dl-land");
const cards = () => [...root.querySelectorAll<HTMLElement>(".dll-card")];
const find = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const btn = (label: string) => must(find(label));
const finish = (id: string, name: string, ctx: { private?: boolean } = {}) => act(() => {
  live.noteDownload({ downloadId: id, state: "started", suggestedFilename: name }, { wvId: "w1", ...ctx });
  live.noteDownload({ downloadId: id, state: "completed", path: `/Users/me/Downloads/${name}`, totalBytes: 1000 }, { wvId: "w1", ...ctx });
});

beforeEach(() => {
  storage.clear(); live.downloads.value = []; live.downloadsUnseen.value = 0; L.resetLandingForTest();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); on(false); vi.useRealTimers(); vi.clearAllMocks(); });

describe("Downloads land: unhappy paths", () => {
  it("shows loading and retry instead of an empty shelf when saved downloads cannot be read", async () => {
    on(true);
    await show();
    storage.set("browser.downloads", [{ id: "saved", name: "kept.pdf", url: "", state: "completed", startedAt: Date.now() - 5000, endedAt: Date.now() - 4000, path: "/fixture/kept.pdf" }]);
    const get = mini.kv.get.bind(mini.kv);
    let fail = () => {};
    const held = new Promise<never>((_resolve, reject) => { fail = () => reject(new Error("Fixture read failed")); });
    let reads = 0;
    const spy = vi.spyOn(mini.kv, "get").mockImplementation((key, workspace) => {
      if (key === "browser.downloads" && ++reads === 1) return held;
      return get(key, workspace);
    });
    let first: Promise<void> | undefined;
    try {
      await act(() => { first = L.openShelf(); });
      expect(root.textContent).not.toContain("The shelf is empty");
      expect(root.querySelector('[role="status"]')?.textContent).toContain("Loading the download shelf");
      await act(async () => { fail(); await first; });
      expect(root.textContent).not.toContain("The shelf is empty");
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t load the download shelf");

      const retry = btn("Retry shelf");
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(cards().map(card => card.querySelector(".dll-name")?.textContent)).toEqual(["kept.pdf"]));
      expect(reads).toBe(2);
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(mini.intents.send).not.toHaveBeenCalled();
    } finally {
      fail();
      await first;
      spy.mockRestore();
    }
  });

  it("does not flash previously hidden cached cards while shelf removals are loading", async () => {
    const now = Date.now();
    const row = (id: string, name: string, endedAt: number) => ({ id, name, url: "", state: "completed" as const, startedAt: endedAt - 100, endedAt });
    const cached = [
      row("fresh", "Fresh fixture.txt", now - 100),
      row("hidden", "Previously hidden fixture.txt", now - 500),
      row("retained", "Retained fixture.txt", now - 900),
    ];
    // Preload only inert metadata, with no download event or file path.
    on(true);
    await act(() => {
      live.downloads.value = cached;
      L.landedIds.value = ["fresh"];
    });
    await show();

    let release!: (ids: string[]) => void;
    const removals = new Promise<string[]>(resolve => { release = resolve; });
    const get = mini.kv.get.bind(mini.kv);
    const read = vi.spyOn(mini.kv, "get").mockImplementation((key, workspace) =>
      key === "browser.downloadShelf" ? removals : get(key, workspace));
    const write = vi.spyOn(mini.kv, "set");
    const ids = () => cards().map(card => card.dataset.download);
    let opening: Promise<void> | undefined;
    try {
      expect(ids()).toEqual(["fresh"]);
      await act(() => { opening = L.openShelf(); });
      expect(read.mock.calls.filter(([key]) => key === "browser.downloadShelf")).toHaveLength(1);
      expect(root.querySelector('[role="status"]')?.textContent).toBe("Loading the download shelf…");
      const whileLoading = ids();
      expect(root.querySelector('.dll-card.fresh[data-download="fresh"]')).not.toBeNull();

      await act(async () => { release(["hidden"]); await opening; });
      expect(ids()).toEqual(["fresh", "retained"]);
      expect(root.querySelector('.dll-card.fresh[data-download="fresh"]')).not.toBeNull();
      expect(root.querySelector('[role="status"]')).toBeNull();
      expect(live.downloads.peek()).toBe(cached);
      expect(write).not.toHaveBeenCalled();
      expect(mini.intents.send).not.toHaveBeenCalled();
      expect(copyText).not.toHaveBeenCalled();
      expect(whileLoading, "unconfirmed cached cards cannot flash as shelf entries").not.toContain("hidden");
    } finally {
      release(["hidden"]);
      await opening;
      read.mockRestore();
      write.mockRestore();
    }
  });

  it("shows a closed shelf count only after its removals have been confirmed", async () => {
    const now = Date.now();
    const row = (id: string, name: string, endedAt: number) => ({ id, name, url: "", state: "completed" as const, startedAt: endedAt - 100, endedAt });
    const cached = [
      row("fresh", "Fresh fixture.txt", now - 100),
      row("hidden", "Previously hidden fixture.txt", now - 500),
      row("retained", "Retained fixture.txt", now - 900),
    ];
    on(true);
    await act(() => {
      live.downloads.value = cached;
      L.landedIds.value = ["fresh"];
    });
    await show();

    const label = () => must(root.querySelector<HTMLButtonElement>(".dll-shelf-toggle")).textContent?.trim();
    const ids = () => cards().map(card => card.dataset.download);
    let release!: (ids: string[]) => void;
    const removals = new Promise<string[]>(resolve => { release = resolve; });
    const get = mini.kv.get.bind(mini.kv);
    let historyReads = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation((key, workspace) => {
      if (key === "browser.downloadShelf") return removals;
      if (key === "browser.downloads" && ++historyReads === 2) return Promise.reject(new Error("Fixture history read failed"));
      return get(key, workspace);
    });
    const write = vi.spyOn(mini.kv, "set");
    let first: Promise<void> | undefined;
    try {
      expect(ids()).toEqual(["fresh"]);
      const beforeFirstRead = label();
      await act(() => { first = L.openShelf(); });
      expect(root.querySelector('[role="status"]')?.textContent).toBe("Loading the download shelf…");
      await act(() => { btn("Hide shelf").click(); });
      expect(L.shelfOpen.peek()).toBe(false);
      expect(L.shelfRemovalsKnown.peek()).toBe(false);
      expect(ids()).toEqual(["fresh"]);
      const whileFirstReadIsHeld = label();

      await act(async () => { release(["hidden"]); await first; });
      expect(L.shelfHistory.peek()).toBe("ready");
      expect(L.shelfRemovalsKnown.peek()).toBe(true);
      expect(ids()).toEqual(["fresh"]);
      expect(label()).toBe("Shelf · 2");

      await act(async () => { await L.openShelf(); });
      expect(root.querySelector('[role="alert"]')?.textContent).toBe("Couldn’t load the download shelf.");
      expect(ids()).toEqual(["fresh", "retained"]);
      await act(() => { btn("Hide shelf").click(); });
      expect(ids()).toEqual(["fresh"]);
      expect(label()).toBe("Shelf · 2");
      expect(read.mock.calls.map(([key]) => key)).toEqual(["browser.downloadShelf", "browser.downloads", "browser.downloads"]);
      expect(live.downloads.peek()).toBe(cached);
      expect(write).not.toHaveBeenCalled();
      expect(mini.intents.send).not.toHaveBeenCalled();
      expect(mini.cap).not.toHaveBeenCalled();
      expect(copyText).not.toHaveBeenCalled();
      expect({ beforeFirstRead, whileFirstReadIsHeld }).toEqual({ beforeFirstRead: "Shelf", whileFirstReadIsHeld: "Shelf" });
    } finally {
      release(["hidden"]);
      await first;
      read.mockRestore();
      write.mockRestore();
    }
  });

  it("keeps confirmed cached shelf cards after a later history read fails", async () => {
    const now = Date.now();
    const cached = [
      { id: "hidden", name: "Previously hidden fixture.txt", url: "", state: "completed" as const, startedAt: now - 200 },
      { id: "retained", name: "Retained fixture.txt", url: "", state: "completed" as const, startedAt: now - 100 },
    ];
    const get = mini.kv.get.bind(mini.kv);
    let historyReads = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation((key, workspace) => {
      if (key === "browser.downloadShelf") return Promise.resolve(["hidden"]);
      if (key === "browser.downloads" && ++historyReads === 2) return Promise.reject(new Error("Fixture history read failed"));
      return get(key, workspace);
    });
    const write = vi.spyOn(mini.kv, "set");
    const ids = () => cards().map(card => card.dataset.download);
    try {
      on(true);
      await act(() => { live.downloads.value = cached; });
      await show();
      await act(async () => { await L.openShelf(); });
      expect(L.shelfHistory.peek()).toBe("ready");
      expect(ids()).toEqual(["retained"]);

      await act(() => { L.shelfOpen.value = false; });
      await act(async () => { await L.openShelf(); });
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t load the download shelf");
      expect(btn("Retry shelf")).not.toBeNull();
      expect(ids()).toEqual(["retained"]);
      expect(historyReads).toBe(2);
      expect(read.mock.calls.filter(([key]) => key === "browser.downloadShelf")).toHaveLength(1);
      expect(live.downloads.peek()).toBe(cached);
      expect(write).not.toHaveBeenCalled();
      expect(mini.intents.send).not.toHaveBeenCalled();
      expect(copyText).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });

  it.each(["refused", "recovered", "focus moved"] as const)("keeps the keyboard place through a shelf Retry (%s)", async result => {
    on(true);
    await show();
    const row = { id: "saved", name: "kept.pdf", url: "", state: "completed", startedAt: Date.now(), path: "/fixture/kept.pdf" };
    const get = mini.kv.get.bind(mini.kv);
    let finish!: (value: unknown) => void;
    let fail!: (error: Error) => void;
    const hold = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    let reads = 0;
    const read = vi.spyOn(mini.kv, "get").mockImplementation((key, workspace) => {
      if (key !== "browser.downloads") return get(key, workspace);
      return ++reads === 1 ? Promise.reject(new Error("first read failed")) : hold;
    });
    const write = vi.spyOn(mini.kv, "set");
    const other = document.createElement("button");
    document.body.append(other);
    try {
      other.focus();
      await act(async () => { await L.openShelf(); });
      expect(document.activeElement).toBe(other);
      const retry = btn("Retry shelf");
      retry.focus();
      await act(() => { retry.click(); retry.click(); });
      const during = document.activeElement;
      if (result === "focus moved") other.focus();
      await act(async () => { if (result === "recovered") finish([row]); else fail(new Error("retry failed")); });
      await vi.waitFor(() => expect(L.shelfHistory.peek()).toBe(result === "recovered" ? "ready" : "unavailable"));
      expect(during).toBe(btn("Hide shelf"));
      await vi.waitFor(() => {
        const expected = result === "focus moved" ? other : result === "refused" ? btn("Retry shelf") : btn("Hide shelf");
        expect(document.activeElement).toBe(expected);
      });
      expect(reads).toBe(2);
      expect(write).not.toHaveBeenCalled();
      expect(mini.intents.send).not.toHaveBeenCalled();
    } finally { other.remove(); write.mockRestore(); read.mockRestore(); }
  });

  it.each(["read refused", "write refused", "saved"] as const)("reports only an unconfirmed shelf removal (%s)", async outcome => {
    const key = "browser.downloadShelf";
    const row = { id: "fixture-card", name: "fixture.pdf", url: "", state: "completed", startedAt: Date.now(), path: "/synthetic/fixture.pdf" };
    storage.set("browser.downloads", [row]);
    on(true); await show();
    await act(async () => { await L.openShelf(); });
    const previousNotice = live.toasts.peek().at(-1)?.id ?? 0;
    const get = mini.kv.get.bind(mini.kv), set = mini.kv.set.bind(mini.kv);
    const read = vi.spyOn(mini.kv, "get").mockImplementation((k, workspace) =>
      k === key && outcome === "read refused" ? Promise.reject(new Error("Synthetic list read refused")) : get(k, workspace));
    const write = vi.spyOn(mini.kv, "set").mockImplementation((k, value, workspace) =>
      k === key && outcome === "write refused" ? Promise.reject(new Error("Synthetic list write refused")) : set(k, value, workspace));
    try {
      await act(async () => { btn("Take fixture.pdf off the shelf").click(); });
      expect(cards()).toHaveLength(0);
      expect(live.downloads.value.map(item => item.id)).toEqual([row.id]);
      expect(read.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
      expect(write.mock.calls.filter(([k]) => k === key)).toHaveLength(outcome === "read refused" ? 0 : 1);
      expect(storage.get(key)).toEqual(outcome === "saved" ? [row.id] : undefined);
      await vi.waitFor(() => {
        expect(live.toasts.peek().filter(item => item.id > previousNotice).map(item => item.text)).toEqual(outcome === "saved" ? [] : [
          "Couldn’t confirm this shelf change was saved. The download may reappear on the shelf.",
        ]);
      }, { timeout: 250 });
      expect(mini.intents.send).not.toHaveBeenCalled();
    } finally {
      read.mockRestore(); write.mockRestore();
    }
  });

  it("takes a private download off the shelf for the session, and never saves its id", async () => {
    on(true); await show();
    await finish("p", "secret.pdf", { private: true });
    await act(() => { btn("Put secret.pdf on the shelf").click(); });
    await act(async () => { await L.openShelf(); });
    expect(cards()).toHaveLength(1);
    await act(() => { btn("Take secret.pdf off the shelf").click(); });
    expect(cards()).toHaveLength(0);
    expect(L.shelf.value).toHaveLength(0);
    expect(storage.has("browser.downloadShelf")).toBe(false);
  });

  it("keeps a private removal when a saved removal is read back later", async () => {
    storage.set("browser.downloadShelf", ["saved-one"]);
    on(true); await show();
    await finish("p", "secret.pdf", { private: true });
    await act(() => { btn("Put secret.pdf on the shelf").click(); });
    await act(() => { L.takeOffShelf(must(live.downloads.value[0]).id); });
    await act(async () => { await L.openShelf(); });
    expect(L.shelf.value).toHaveLength(0);
  });

  it("does not forget previous shelf removals when a new removal happens before the list loads", async () => {
    on(false);
    await finish("old", "old.pdf");
    await finish("next", "next.pdf");
    await act(() => { on(true); });
    await show();
    const old = must(live.downloads.value.find(d => d.name === "old.pdf")).id;
    const next = must(live.downloads.value.find(d => d.name === "next.pdf")).id;
    const key = "browser.downloadShelf";
    storage.set(key, [old]);
    let release!: (value: unknown) => void;
    const held = new Promise(resolve => { release = resolve; });
    const get = mini.kv.get.bind(mini.kv);
    let observed = false;
    const spy = vi.spyOn(mini.kv, "get").mockImplementation((k, workspace) => {
      if (k === key && !observed) { observed = true; return held as ReturnType<typeof mini.kv.get>; }
      return get(k, workspace);
    });
    const opened = L.openShelf();
    try {
      expect(observed).toBe(true);
      await act(() => { L.takeOffShelf(next); });
      release([old]);
      await opened;
      await vi.waitFor(() => expect(storage.get(key)).toEqual([next, old]));
      expect(L.shelf.value).toEqual([]);
    } finally { release([old]); spy.mockRestore(); }
  });

  it("reloads saved shelf removals on the next open after a temporary read failure", async () => {
    on(false);
    await finish("dismissed", "dismissed.pdf");
    await finish("kept", "kept.pdf");
    const dismissed = must(live.downloads.value.find(d => d.name === "dismissed.pdf")).id;
    const key = "browser.downloadShelf";
    storage.set(key, [dismissed]);
    const get = mini.kv.get.bind(mini.kv);
    let reads = 0;
    const spy = vi.spyOn(mini.kv, "get").mockImplementation((name, workspace) => {
      if (name === key && ++reads === 1) return Promise.reject(new Error("Temporary storage outage"));
      return get(name, workspace);
    });
    try {
      on(true);
      await show();
      await act(async () => { await L.openShelf(); });
      expect(reads).toBe(1);
      await act(() => { L.closeStrip(); });
      await act(async () => { await L.openShelf(); });
      expect(L.shelf.value.map(row => row.name)).toEqual(["kept.pdf"]);
      expect(reads).toBe(2);
    } finally { spy.mockRestore(); }
  });

  it("rechecks the seven-day display window when the shelf is reopened", async () => {
    const start = Date.UTC(2026, 11, 19, 12, 0);
    const week = 7 * 86_400_000;
    const row = (id: string, name: string, endedAt: number) => ({ id, name, url: "", state: "completed" as const, startedAt: endedAt - 100, endedAt });
    const cached = [
      row("recent", "Recent fixture.txt", start - 100),
      row("boundary", "Threshold fixture.txt", start - week),
    ];
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const read = vi.spyOn(mini.kv, "get").mockImplementation(key => {
      if (key === "browser.downloadShelf" || key === "browser.downloads") return Promise.resolve([]);
      throw new Error("Unexpected read in the shelf age fixture.");
    });
    const write = vi.spyOn(mini.kv, "set").mockImplementation(async () => { throw new Error("No writes in the shelf age fixture."); });
    const ids = () => cards().map(card => card.dataset.download);
    try {
      on(true);
      await act(() => { live.downloads.value = cached; });
      await show();
      await act(async () => { await L.openShelf(); });
      expect(L.shelfHistory.peek()).toBe("ready");
      expect(L.shelfRemovalsKnown.peek()).toBe(true);
      expect(ids()).toEqual(["recent", "boundary"]);
      const knownRemovals = L.shelfHidden.peek();

      await act(() => { btn("Hide shelf").click(); });
      expect(strip()).toBeNull();
      clock.mockReturnValue(start + 1);
      await act(async () => { await L.openShelf(); });
      expect(L.shelfHistory.peek()).toBe("ready");
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(read.mock.calls.map(([key]) => key)).toEqual(["browser.downloadShelf", "browser.downloads", "browser.downloads"]);
      expect(live.downloads.peek()).toBe(cached);
      expect(L.shelfHidden.peek()).toBe(knownRemovals);
      expect(L.landedIds.peek()).toEqual([]);
      expect(live.downloadsUnseen.peek()).toBe(0);
      expect(write).not.toHaveBeenCalled();
      expect(mini.intents.send).not.toHaveBeenCalled();
      expect(mini.cap).not.toHaveBeenCalled();
      expect(copyText).not.toHaveBeenCalled();
      expect(ids()).toEqual(["recent"]);
    } finally {
      clock.mockRestore();
      read.mockRestore();
      write.mockRestore();
    }
  });

  it("settles the next card even when the strip was closed with the pointer on it", async () => {
    vi.useFakeTimers();
    on(true); await show();
    await finish("a", "a.pdf");
    await act(() => { must(strip()).dispatchEvent(new Event("pointerenter")); });
    await act(() => { btn("Close the downloads strip").click(); });
    expect(strip()).toBeNull();
    await finish("b", "b.pdf");
    expect(cards()).toHaveLength(1);
    await act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(strip()).toBeNull();
  });

  it("lands several downloads that finish together, newest first", async () => {
    on(true); await show();
    await finish("a", "a.pdf");
    await finish("b", "b.zip");
    expect(cards().map((c) => c.getAttribute("data-download"))).toHaveLength(2);
    expect(must(cards()[0]).textContent).toContain("b.zip");
    expect(must(cards()[1]).textContent).toContain("a.pdf");
  });

  it("does not copy a cleared download from an old shelf card", async () => {
    on(true); await show();
    await finish("old", "old.pdf", { private: true });
    await act(() => { btn("Put old.pdf on the shelf").click(); });
    await act(async () => { await L.openShelf(); });
    const retained = btn("Copy the location of old.pdf");
    await act(async () => { live.clearDownloads(); retained.click(); });
    expect(copyText).not.toHaveBeenCalled();
    expect(mini.ui.toast).not.toHaveBeenCalled();

    await finish("new", "new.pdf", { private: true });
    await act(async () => { btn("Copy the location of new.pdf").click(); });
    expect(copyText).toHaveBeenCalledExactlyOnceWith("/Users/me/Downloads/new.pdf", expect.any(Function));
  });

  it("retires actions and late copy feedback when a download shelf card is hidden", async () => {
    on(true); await show();
    await finish("shelf", "shelf.pdf", { private: true });
    await act(() => { btn("Put shelf.pdf on the shelf").click(); });
    await act(async () => { await L.openShelf(); });
    let finishCopy!: (ok: boolean) => void;
    vi.mocked(copyText).mockReturnValueOnce(new Promise(resolve => { finishCopy = resolve; }));
    const copy = btn("Copy the location of shelf.pdf");
    const open = btn("Open shelf.pdf in Reader");
    await act(() => copy.click());
    expect(copyText).toHaveBeenCalledTimes(1);
    await act(() => { btn("Hide shelf").click(); open.click(); copy.click(); });
    expect(mini.intents.send).not.toHaveBeenCalled();
    expect(copyText).toHaveBeenCalledTimes(1);
    await act(async () => { finishCopy(true); });
    expect(mini.ui.toast).not.toHaveBeenCalled();
    expect(mini.ui.toastError).not.toHaveBeenCalled();
    await act(async () => { await L.openShelf(); });
    await act(async () => { btn("Open shelf.pdf in Reader").click(); });
    expect(mini.intents.send).toHaveBeenCalledTimes(1);
  });

  it("says so when the location cannot be copied", async () => {
    vi.mocked(copyText).mockResolvedValueOnce(false);
    on(true); await show();
    await finish("a", "a.pdf");
    await act(async () => { btn("Copy the location of a.pdf").click(); });
    expect(mini.ui.toastError).toHaveBeenCalledWith("Couldn't copy the location");
    expect(mini.ui.toast).not.toHaveBeenCalled();
  });

  it("takes the card away when the switch goes off, and does not bring it back when it goes on", async () => {
    on(true); await show();
    await finish("a", "a.pdf");
    expect(cards()).toHaveLength(1);
    await act(() => { on(false); });
    expect(strip()).toBeNull();
    await finish("b", "b.pdf");
    expect(strip()).toBeNull();
    await act(() => { on(true); });
    expect(strip()).toBeNull();
    expect(L.landedIds.value).toEqual([]);
  });
});
