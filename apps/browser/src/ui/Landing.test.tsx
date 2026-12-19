// Downloads land (Labs, browse.html#downloads-land): a download this pane started lands as a card at the bottom of the pane when
// it finishes, settles onto the shelf after a while (never while the pointer is on it), can be dragged (it carries the file's
// location), opened in Reader when it is a PDF (only on a press, through the open.file intent), or taken off the shelf.
// With the switch off nothing lands and nothing is drawn.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { DEFAULT_SETTINGS } from "../core/types";

const must = <T,>(value: T | null | undefined): T => {
  if (value == null) throw new Error("Expected the element to be on the page.");
  return value;
};

const storage = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: { app: { id: "dev.mini.browser" }, on: () => () => {}, cap: vi.fn(async () => ({})),
    kv: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => { storage.set(k, v); } },
    ui: { toast: vi.fn() }, intents: { send: vi.fn(async () => ({ ok: true })) },
  },
}));
vi.mock("../tabActions", () => ({ copyText: vi.fn(async () => true) }));

const live = await import("../live");
const state = await import("../state");
const L = await import("../landing");
const { mini } = await import("../mini");
const { copyText } = await import("../tabActions");
const { DownloadLanding } = await import("./Landing");
const { DownloadsPopover } = await import("./Downloads");
const { addLanded, SETTLE_MS } = await import("../core/landing");

let root: HTMLElement;
const on = (v: boolean) => { state.settings.value = { ...DEFAULT_SETTINGS, labsDownloads: v }; };
const show = () => act(() => { render(h(DownloadLanding, {}), root); });
const strip = () => root.querySelector<HTMLElement>(".dl-land");
const cards = () => [...root.querySelectorAll<HTMLElement>(".dll-card")];
const btn = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const finish = (id: string, name: string, extra: Record<string, unknown> = {}) => act(() => {
  live.noteDownload({ downloadId: id, state: "started", suggestedFilename: name, url: `https://files.example/${name}?sig=abc` }, { wvId: "w1" });
  live.noteDownload({ downloadId: id, state: "completed", path: `/Users/me/Downloads/${name}`, totalBytes: 212_000, ...extra }, { wvId: "w1" });
});

beforeEach(() => {
  storage.clear(); live.downloads.value = []; live.downloadsUnseen.value = 0; L.resetLandingForTest();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); on(false); vi.useRealTimers(); vi.clearAllMocks(); });

describe("Downloads land", () => {
  it("draws nothing and lands nothing with the switch off", async () => {
    on(false); await show();
    await finish("a", "invoice-0412.pdf");
    expect(strip()).toBeNull();
    expect(L.landedIds.value).toEqual([]);
    expect(live.downloads.value).toHaveLength(1); // the Downloads list works as before
  });

  it("lands a finished download as a card at the bottom of the pane, without opening it", async () => {
    on(true); await show();
    await act(() => { live.noteDownload({ downloadId: "a", state: "started", suggestedFilename: "invoice-0412.pdf" }, { wvId: "w1" }); });
    expect(strip()).toBeNull(); // still downloading: nothing lands yet
    await act(() => { live.noteDownload({ downloadId: "a", state: "completed", path: "/Users/me/Downloads/invoice-0412.pdf", totalBytes: 212_000 }, { wvId: "w1" }); });
    expect(strip()?.getAttribute("aria-label")).toBe("Downloads that landed");
    expect(cards()).toHaveLength(1);
    expect(cards()[0]!.textContent).toContain("invoice-0412.pdf");
    expect(cards()[0]!.textContent).toContain("Landed");
    expect(cards()[0]!.textContent).toContain("212 KB");
    expect(mini.intents.send).not.toHaveBeenCalled();
  });

  it("does not land failed, blocked or reloaded downloads", async () => {
    on(true); await show();
    await act(() => { live.noteDownload({ downloadId: "f", state: "failed", suggestedFilename: "x.zip" }, {}); });
    await act(() => { live.noteDownload({ downloadId: "b", state: "completed", suggestedFilename: "y.zip", path: "/tmp/y.zip" }, { blocked: true }); });
    storage.set("browser.downloads", [{ id: "old", name: "old.pdf", url: "", state: "completed", startedAt: Date.now() - 5000, endedAt: Date.now() - 4000, path: "/tmp/old.pdf" }]);
    await act(async () => { await live.loadDownloads(); });
    expect(strip()).toBeNull();
  });

  it("opens a PDF in Reader only on a press, through the open.file intent", async () => {
    on(true); await show();
    await finish("a", "report.pdf");
    await act(async () => { btn("Open report.pdf in Reader")!.click(); });
    expect(mini.intents.send).toHaveBeenCalledWith({ intent: "open.file", data: { path: "/Users/me/Downloads/report.pdf", mime: "application/pdf" } });
  });

  it("offers no Open for a file Reader cannot take, only copy and drag", async () => {
    on(true); await show();
    await finish("a", "setup.dmg");
    expect(btn("Open setup.dmg in Reader")).toBeUndefined();
    await act(async () => { btn("Copy the location of setup.dmg")!.click(); });
    expect(copyText).toHaveBeenCalledWith("/Users/me/Downloads/setup.dmg", expect.any(Function));
    expect(mini.intents.send).not.toHaveBeenCalled();
  });

  it("a drag carries the file's location and never the address it came from", async () => {
    on(true); await show();
    await finish("a", "crossings 2026.csv");
    const data = new Map<string, string>();
    const dt = { effectAllowed: "", dropEffect: "none", setData: (k: string, v: string) => data.set(k, v) };
    const card = cards()[0]!;
    expect(card.getAttribute("draggable")).toBe("true");
    const ev = (n: string) => ("ondragstart" in card ? n : n === "dragstart" ? "DragStart" : "DragEnd");
    const start = new Event(ev("dragstart"), { bubbles: true }); Object.defineProperty(start, "dataTransfer", { value: dt });
    await act(() => { card.dispatchEvent(start); });
    expect(dt.effectAllowed).toBe("copy");
    expect(data.get("text/uri-list")).toBe("file:///Users/me/Downloads/crossings%202026.csv");
    expect(data.get("text/plain")).toBe("/Users/me/Downloads/crossings 2026.csv");
    expect([...data.values()].join(" ")).not.toContain("files.example");
    // A drop somewhere else settles the card onto the shelf.
    dt.dropEffect = "copy";
    const end = new Event(ev("dragend"), { bubbles: true }); Object.defineProperty(end, "dataTransfer", { value: dt });
    await act(() => { card.dispatchEvent(end); });
    expect(cards()).toHaveLength(0);
    expect(L.shelf.value.map((d) => d.name)).toEqual(["crossings 2026.csv"]);
  });

  it("cancels a drag from a retained card after clearing its download", async () => {
    on(true); await show();
    await finish("a", "cleared.csv");
    const card = must(cards()[0]);
    const data = new Map<string, string>();
    const dt = { effectAllowed: "", setData: (k: string, v: string) => data.set(k, v) };
    const start = new Event("ondragstart" in card ? "dragstart" : "DragStart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: dt });
    await act(() => { live.clearDownloads(); card.dispatchEvent(start); });
    expect(start.defaultPrevented).toBe(true);
    expect(data.size).toBe(0);
  });

  it("a card without a saved path cannot be dragged", async () => {
    on(true); await show();
    await act(() => { live.noteDownload({ downloadId: "a", state: "completed", suggestedFilename: "a.txt" }, {}); });
    expect(cards()[0]!.getAttribute("draggable")).not.toBe("true");
    expect(btn("Copy the location of a.txt")).toBeUndefined();
  });

  it("settles onto the shelf after a while, but not while the pointer is on the strip", async () => {
    vi.useFakeTimers();
    on(true); await show();
    await finish("a", "a.pdf");
    await act(() => { strip()!.dispatchEvent(new Event("pointerenter")); });
    await act(() => { vi.advanceTimersByTime(SETTLE_MS * 2); });
    expect(cards()).toHaveLength(1);
    await act(() => { strip()!.dispatchEvent(new Event("pointerleave")); });
    await act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(strip()).toBeNull();
    expect(L.shelf.value).toHaveLength(1);
  });

  it.each(["pointer leaves", "focus leaves"])("does not settle a card until both holds end (%s)", async (leavesFirst) => {
    vi.useFakeTimers();
    on(true); await show();
    await finish("a", "a.pdf");
    const area = strip(), control = btn("Copy the location of a.pdf");
    if (!area || !control) throw new Error("Missing landed download control");
    const hover = (event: string) => { area.dispatchEvent(new Event(event)); };
    await act(() => { hover("pointerenter"); control.focus(); });
    expect(document.activeElement).toBe(control);
    await act(() => { if (leavesFirst === "pointer leaves") hover("pointerleave"); else control.blur(); });
    await act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(cards()).toHaveLength(1);
    if (leavesFirst === "pointer leaves") expect(document.activeElement).toBe(control);
    await act(() => { if (leavesFirst === "pointer leaves") control.blur(); else hover("pointerleave"); });
    await act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(strip()).toBeNull();
    expect(L.shelf.value).toHaveLength(1);
  });

  it("lets a fresh download settle after its focused shelf neighbor is removed", async () => {
    vi.useFakeTimers();
    on(true); await show();
    await finish("a", "a.pdf");
    await act(() => { must(btn("Put a.pdf on the shelf")).click(); });
    await act(async () => { await L.openShelf(); });
    await finish("b", "b.pdf");

    const remove = must(btn("Take a.pdf off the shelf"));
    await act(() => { remove.focus(); });
    expect(document.activeElement).toBe(remove);
    await act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(btn("Put b.pdf on the shelf")).toBeDefined();

    await act(() => { remove.click(); });
    expect(remove.isConnected).toBe(false);
    expect(strip()?.contains(document.activeElement)).toBe(false);
    expect(btn("Hide shelf")).toBeDefined();
    await act(() => { vi.advanceTimersByTime(SETTLE_MS + 10); });
    expect(btn("Put b.pdf on the shelf")).toBeUndefined();
    expect(btn("Take b.pdf off the shelf")).toBeDefined();
  });

  it("keeps at most three landed cards, and the shelf opens with the rest", async () => {
    on(true); await show();
    for (const n of ["a", "b", "c", "d"]) await finish(n, `${n}.pdf`);
    expect(cards().map((c) => c.querySelector(".dll-name")!.textContent)).toEqual(["d.pdf", "c.pdf", "b.pdf"]);
    await act(() => { btn("Shelf · 4")!.click(); });
    expect(cards()).toHaveLength(4);
    expect(btn("Hide shelf")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps keyboard focus at the shelf when a new landing displaces the focused fresh card", async () => {
    vi.useFakeTimers();
    on(true);
    const now = Date.now();
    const row = (id: string, age: number) => ({
      id, name: `Display ${id.toUpperCase()}`, url: "", state: "completed" as const,
      startedAt: now - age - 1, endedAt: now - age,
    });
    const a = row("a", 4), b = row("b", 3), c = row("c", 2), d = row("d", 1);
    live.downloads.value = [c, b, a];
    L.landedIds.value = ["c", "b", "a"];
    await show();
    const freshIds = () => cards().filter(card => card.classList.contains("fresh")).map(card => card.dataset.download);
    expect(freshIds()).toEqual(["c", "b", "a"]);

    const from = must(btn("Put Display A on the shelf"));
    await act(() => { from.focus(); });
    expect(document.activeElement).toBe(from);
    // Only project the regular cap update into the local view. No download event, files, or Shelf action.
    await act(() => {
      live.downloads.value = [d, c, b, a];
      L.landedIds.value = addLanded(L.landedIds.peek(), d.id);
    });

    expect(freshIds()).toEqual(["d", "c", "b"]);
    expect(from.isConnected).toBe(false);
    expect(L.shelf.peek().map(item => item.id)).toEqual(["d", "c", "b", "a"]);
    expect(L.shelfOpen.peek()).toBe(false);
    expect(mini.intents.send).not.toHaveBeenCalled();
    expect(mini.cap).not.toHaveBeenCalled();
    expect(copyText).not.toHaveBeenCalled();
    expect(storage.size).toBe(0);
    expect(document.activeElement).toBe(must(strip()?.querySelector(".dll-shelf-toggle")));
  });

  it.each(["the action owns focus", "a newer outside control owns focus"] as const)(
    "preserves keyboard position after explicitly putting a fresh card on the closed shelf (%s)", async (focusOwner) => {
      vi.useFakeTimers();
      on(true);
      const now = Date.now();
      const row = (id: string, age: number) => ({
        id, name: `Display ${id.toUpperCase()}`, url: "", state: "completed" as const,
        startedAt: now - age - 1, endedAt: now - age,
      });
      const a = row("a", 2), b = row("b", 1);
      // Project two metadata-only rows, without a download event, file, URL, or host work.
      live.downloads.value = [b, a];
      L.landedIds.value = ["b", "a"];
      const rows = live.downloads.peek();
      const history = L.shelfHistory.peek();
      await show();
      const area = must(strip());
      const shelfToggle = must(area.querySelector<HTMLButtonElement>(".dll-shelf-toggle"));
      const staying = must(cards().find(card => card.dataset.download === b.id));
      const down = must(btn("Put Display A on the shelf"));
      expect(staying.classList.contains("fresh")).toBe(true);
      expect(shelfToggle.getAttribute("aria-expanded")).toBe("false");
      const outside = document.createElement("button");
      outside.textContent = "Unrelated local control";
      root.append(outside);
      await act(() => { down.focus(); });
      expect(document.activeElement).toBe(down);

      await act(() => {
        down.click(); // Activate the already-focused button; Happy DOM need not synthesize keyboard activation.
        if (focusOwner === "a newer outside control owns focus") outside.focus();
      });
      expect(down.isConnected).toBe(false);
      expect(strip()).toBe(area);
      expect(cards()).toEqual([staying]);
      expect(staying.classList.contains("fresh")).toBe(true);
      expect(area.querySelector(".dll-shelf-toggle")).toBe(shelfToggle);
      expect(shelfToggle.getAttribute("aria-expanded")).toBe("false");
      expect(L.landedIds.peek()).toEqual(["b"]);
      expect(L.shelf.peek().map(item => item.id)).toEqual(["b", "a"]);
      expect(L.shelfHistory.peek()).toBe(history);
      expect(live.downloads.peek()).toBe(rows);
      expect(mini.intents.send).not.toHaveBeenCalled();
      expect(mini.cap).not.toHaveBeenCalled();
      expect(copyText).not.toHaveBeenCalled();
      expect(storage.size).toBe(0);
      expect(document.activeElement).toBe(focusOwner === "the action owns focus" ? shelfToggle : outside);
    },
  );

  it("takes a download off the shelf without touching the Downloads list, and remembers only its id", async () => {
    on(true); await show();
    await finish("a", "a.pdf");
    await act(() => { btn("Put a.pdf on the shelf")!.click(); });
    expect(strip()).toBeNull();
    await act(async () => { await L.openShelf(); });
    expect(cards()).toHaveLength(1);
    await act(() => { btn("Take a.pdf off the shelf")!.click(); });
    expect(cards()).toHaveLength(0);
    expect(root.textContent).toContain("The shelf is empty");
    expect(live.downloads.value).toHaveLength(1);
    const id = live.downloads.value[0]!.id;
    await vi.waitFor(() => expect(storage.get("browser.downloadShelf")).toEqual([id]));
  });

  it("the Downloads list opens the shelf when the switch is on, and has no Shelf button when it is off", async () => {
    on(false);
    await act(async () => { render(h("div", {}, h(DownloadsPopover, { x: 0, y: 0, onClose: () => {} }), h(DownloadLanding, {})), root); });
    expect(btn("Shelf")).toBeUndefined();
    on(true);
    const close = vi.fn();
    await act(async () => { render(h("div", {}, h(DownloadsPopover, { x: 0, y: 0, onClose: close }), h(DownloadLanding, {})), root); });
    await act(async () => { btn("Shelf")!.click(); });
    expect(close).toHaveBeenCalled();
    expect(L.shelfOpen.value).toBe(true);
  });

  it("closing the strip settles every card, and turning the switch off takes it away", async () => {
    on(true); await show();
    await finish("a", "a.pdf"); await finish("b", "b.pdf");
    await act(() => { btn("Close the downloads strip")!.click(); });
    expect(strip()).toBeNull();
    await finish("c", "c.pdf");
    expect(cards()).toHaveLength(1);
    await act(() => { on(false); });
    expect(strip()).toBeNull();
    expect(L.landedIds.value).toEqual([]);
  });
});
