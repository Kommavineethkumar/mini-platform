import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { guardedHostFixture } from "../../../../tools/e2e/guarded-host-fixture";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MAX_DOWNLOADS, type Download } from "../core/downloads";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v === undefined || v === null) throw new Error(`missing ${what}`);
  return v;
};

function buttonWithText(text: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text);
  if (!found) throw new Error(`expected a button reading ${text}`);
  return found;
}

const storage = new Map<string, unknown>();
const cap = vi.fn(async (..._args: unknown[]) => ({}));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: { app: { id: "dev.mini.browser" }, on: () => () => {}, cap,
    // The SDK's page handle, as the real one: `call` adds the page id and goes to `host.webview`.
    webview: { attach: (id: string) => ({ call: (op: string, a: Record<string, unknown> = {}) => cap("host.webview", op, { ...a, id }) }) },
    kv: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => { storage.set(k, v); } },
    ui: { toast: vi.fn() }, intents: { send: vi.fn(async () => ({ ok: true })) },
  },
}));
const live = await import("../live"), pages = await import("../pages"), state = await import("../state");
const { wv } = await import("../webview");
const { mini } = await import("../mini");
const { DownloadsPopover } = await import("./Downloads");
const { TabStrip } = await import("./TabStrip");
const { handleSidebarCommand } = await import("../sidebar");
let root: HTMLElement;
beforeEach(() => {
  storage.clear(); cap.mockClear(); live.downloads.value = []; live.downloadsUnseen.value = 0; pages.pages.value = {}; pages.audible.value = new Set();
  state.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

it.each([0, undefined])("labels a new zero-byte download with unknown total %s as Downloading", async (totalBytes) => {
  const initial: Download = {
    id: "transfer-start-fixture", name: "Transfer fixture", url: "", state: "started",
    startedAt: Date.now(), receivedBytes: 0, totalBytes,
  };
  live.downloads.value = [initial];
  const read = vi.spyOn(mini.kv, "get");
  const write = vi.spyOn(mini.kv, "set");
  const cancel = vi.spyOn(wv, "cancelDownload");
  const row = () => must(document.body.querySelector<HTMLElement>('.dl-row[aria-label="Transfer fixture"]'), "transfer row");
  const status = () => must(row().querySelector(".dl-sub"), "transfer status").textContent;
  const progress = () => row().querySelector('[role="progressbar"]');
  const update = (patch: Partial<Download>) => act(() => { live.downloads.value = [{ ...initial, ...patch }]; });

  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  expect(status()).toMatch(/^Downloading(?: · |$)/);
  expect(progress()?.hasAttribute("aria-valuenow")).toBe(false);
  const cancelButton = buttonWithText("Cancel");
  const removeButton = must(row().querySelector('button[aria-label^="Cancel and remove"]'));
  expect(cancelButton.disabled).toBe(false);

  await update({ receivedBytes: 0, totalBytes: 400 });
  expect(status()).toBe("0 B / 400 B");
  expect(progress()?.getAttribute("aria-valuenow")).toBe("0");
  await update({ receivedBytes: 120, totalBytes: 400 });
  expect(status()).toBe("120 B / 400 B");
  expect(progress()?.getAttribute("aria-valuenow")).toBe("30");
  await update({ receivedBytes: 120 });
  expect(status()).toBe("120 B");
  expect(progress()?.hasAttribute("aria-valuenow")).toBe(false);
  expect(buttonWithText("Cancel")).toBe(cancelButton);
  expect(row().querySelector('button[aria-label^="Cancel and remove"]')).toBe(removeButton);

  await update({ state: "completed", endedAt: initial.startedAt });
  expect(status()).toBe("Done");
  expect(progress()).toBeNull();
  await update({ state: "failed" });
  expect(status()).toBe("Failed. Try the link again");
  await update({ state: "cancelled" });
  expect(status()).toBe("Cancelled");

  expect(read.mock.calls.filter(([key]) => key === "browser.downloads")).toHaveLength(1);
  expect(write).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
  expect(cap).not.toHaveBeenCalled();
});

it("retries unreadable saved downloads without calling the list empty", async () => {
  const saved = { id: "saved-file", name: "Previously downloaded.pdf", state: "completed", path: "/fixture/saved.pdf", startedAt: 1 };
  const read = vi.spyOn(mini.kv, "get").mockRejectedValueOnce(new Error("Fixture history unavailable")).mockResolvedValueOnce([saved]);
  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Saved downloads couldn’t be loaded"));
  expect(document.body.textContent).not.toContain("No downloads yet");
  const retry = buttonWithText("Retry downloads");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain(saved.name));
  expect(read).toHaveBeenCalledTimes(2);
  expect(live.downloads.value).toMatchObject([{ id: saved.id }]);
});

it.each(["failed", "succeeded", "moved"] as const)("keeps keyboard place while saved Downloads Retry is %s", async result => {
  let finish!: (value: unknown) => void, fail!: (error: Error) => void;
  const held = new Promise<unknown>((resolve, reject) => { finish = resolve; fail = reject; });
  const read = vi.spyOn(mini.kv, "get").mockRejectedValueOnce(new Error("Fixture initial read refused")).mockReturnValueOnce(held);
  const done: Download = { id: "saved", url: "", name: "Confirmed fixture", state: "completed", startedAt: 1 };
  const outside = document.body.appendChild(document.createElement("input"));
  try {
    await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.body.textContent).toContain("Saved downloads couldn’t be loaded"));
    const retry = buttonWithText("Retry downloads");
    const heading = must(document.querySelector('.dl-head h2'));
    retry.focus();
    await act(() => { retry.click(); retry.click(); });
    expect(document.body.textContent).toContain("Loading downloads…");
    expect(document.activeElement).toBe(heading);

    if (result === "moved") outside.focus();
    await act(async () => {
      if (result === "succeeded") finish([done]);
      else fail(new Error("Fixture retry refused"));
      await held.catch(() => undefined);
    });
    expect(read.mock.calls.filter(([key]) => key === "browser.downloads")).toHaveLength(2);
    if (result === "succeeded") expect(document.body.textContent).toContain("Confirmed fixture");
    expect(document.activeElement).toBe(result === "succeeded" ? heading : result === "moved" ? outside : buttonWithText("Retry downloads"));
  } finally { finish([]); outside.remove(); }
});

it.each(["opening", "retrying"] as const)("announces saved Downloads loading with a visible running transfer while %s", async (phase) => {
  const running: Download = { id: "warm-transfer", name: "Current transfer fixture", url: "", state: "started", startedAt: Date.now() };
  const saved: Download = { id: "saved-transfer", name: "Recovered download fixture", url: "", state: "completed", startedAt: 1 };
  live.downloads.value = [running];
  let finish!: (value: Download[]) => void;
  const held = new Promise<Download[]>(resolve => { finish = resolve; });
  const read = vi.spyOn(mini.kv, "get");
  if (phase === "retrying") read.mockRejectedValueOnce(new Error("Synthetic saved list unavailable"));
  read.mockReturnValueOnce(held);
  const write = vi.spyOn(mini.kv, "set");
  const status = () => [...document.body.querySelectorAll('[role="status"]')]
    .find(node => node.textContent?.includes("Loading saved downloads…"));
  try {
    await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
    if (phase === "retrying") {
      await vi.waitFor(() => expect(document.body.textContent).toContain("Saved downloads couldn’t be loaded"));
      const retry = buttonWithText("Retry downloads");
      await act(() => { retry.click(); retry.click(); });
    }
    const current = must(document.body.querySelector('.dl-row[aria-label="Current transfer fixture"]'), "running transfer");
    expect(current.textContent).toContain("Downloading");
    expect(buttonWithText("Cancel").disabled).toBe(false);
    expect(document.body.textContent).not.toMatch(/No downloads yet|Recovered download fixture/);
    expect(status()).toBeDefined();

    await act(async () => { finish([saved]); });
    await vi.waitFor(() => expect(document.body.textContent).toContain(saved.name));
    expect(status()).toBeUndefined();
    expect(document.body.querySelector('.dl-row[aria-label="Current transfer fixture"]')).toBe(current);
    expect(read.mock.calls.filter(([key]) => key === "browser.downloads")).toHaveLength(phase === "opening" ? 1 : 2);
    expect(write).not.toHaveBeenCalled();
    expect(cap).not.toHaveBeenCalled();
  } finally { finish([]); }
});

it.each([
  { malformed: [null], active: false },
  { malformed: [{ id: "partial", name: "Invalid fixture row" }], active: true },
])("keeps Retry for an incomplete saved download list (live row: $active)", async ({ malformed, active }) => {
  const key = "browser.downloads";
  const liveRow: Download = { id: "running", name: "Existing transfer fixture", url: "", state: "started", startedAt: Date.now() };
  const saved: Download = { id: "recovered", name: "Recovered download fixture", url: "", state: "completed", startedAt: 1 };
  live.downloads.value = active ? [liveRow] : [];
  storage.set(key, malformed);
  const read = vi.spyOn(mini.kv, "get");
  const write = vi.spyOn(mini.kv, "set");
  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Saved downloads couldn’t be loaded"));
  expect(document.body.textContent).not.toMatch(/No downloads yet|Invalid fixture row/);
  expect(live.downloads.peek()).toEqual(active ? [liveRow] : []);
  expect(storage.get(key)).toEqual(malformed);
  storage.set(key, [saved]);
  const retry = buttonWithText("Retry downloads");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain(saved.name));
  expect(document.body.textContent).not.toContain("Saved downloads couldn’t be loaded");
  expect(live.downloads.peek().map(row => row.id)).toEqual(active ? [liveRow.id, saved.id] : [saved.id]);
  expect(read.mock.calls.filter(([name]) => name === key)).toHaveLength(2);
  expect(write).not.toHaveBeenCalled();
});

it("keeps the oldest active transfer cancellable beyond the Downloads history limit", async () => {
  const saved = { id: "older-finished", name: "Previously finished fixture", state: "completed", url: "", startedAt: 1 };
  storage.set("browser.downloads", [saved]);
  const read = vi.spyOn(mini.kv, "get");
  const cancel = vi.spyOn(wv, "cancelDownload").mockResolvedValue({ ok: true });
  const oldest = "Transfer fixture 0";
  await act(() => {
    for (let i = 0; i <= MAX_DOWNLOADS; i++) live.noteDownload({
      downloadId: `overflow-fixture-${i}`, state: "started", suggestedFilename: `Transfer fixture ${i}`,
    }, { now: i + 2, wvId: "overflow-fixture-page" });
  });
  const list = () => live.downloads.peek().filter(row => row.state === "started");
  const popup = () => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root);
  const rowOfOldest = () => [...document.body.querySelectorAll(".dl-row")].find(row => row.querySelector(".dl-name")?.textContent === oldest);
  for (let view = 1; view <= 2; view++) {
    if (view > 1) await act(() => render(null, root));
    await act(popup);
    await vi.waitFor(() => expect(read.mock.calls.filter(([key]) => key === "browser.downloads")).toHaveLength(view));
    expect(rowOfOldest()?.textContent ?? "", "oldest transfer should remain visible in Downloads").toContain("Downloading");
    expect(list()).toHaveLength(MAX_DOWNLOADS + 1);
  }
  const button = must([...must(rowOfOldest()).querySelectorAll("button")].find(button => button.textContent?.trim() === "Cancel"));
  await act(async () => { button.click(); });
  await vi.waitFor(() => expect(rowOfOldest()?.textContent).toContain("Cancelled"));
  expect(cancel).toHaveBeenCalledExactlyOnceWith("overflow-fixture-page", "overflow-fixture-0");
  expect(list()).toHaveLength(MAX_DOWNLOADS);
});

it("does not remove a newly finished download from an old in-progress row", async () => {
  live.noteDownload({ downloadId: "transition", state: "started", suggestedFilename: "transition.pdf" }, { private: true });
  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  const remove = () => document.querySelector<HTMLButtonElement>('[aria-label$="transition.pdf from the list"]');
  const old = must(remove());
  await act(() => {
    live.noteDownload({ downloadId: "transition", state: "completed", path: "/fixture/transition.pdf" }, { private: true });
    old.click();
  });
  expect(live.downloads.value).toMatchObject([{ downloadId: "transition", state: "completed" }]);
  await act(() => must(remove()).click());
  expect(live.downloads.value).toHaveLength(0);
});

it.each(["next", "previous", "heading", "deliberate move"] as const)("keeps keyboard focus after removing a finished download: %s", async (destination) => {
  const newer: Download = { id: "newer", state: "completed", name: "newer.pdf", url: "", startedAt: 2 };
  const older: Download = { id: "older", state: "completed", name: "older.pdf", url: "", startedAt: 1 };
  const target = destination === "previous" ? older : newer;
  const adjacent = target === older ? newer : older;
  storage.set("browser.downloads", destination === "heading" ? [target] : [newer, older]);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const remove = (name: string) => must(document.querySelector<HTMLButtonElement>(`[aria-label="Remove ${name} from the list"]`));
  await vi.waitFor(() => { expect(remove(target.name)).toBeTruthy(); });
  const trigger = remove(target.name);
  const neighbour = destination === "heading" ? null : must(remove(adjacent.name).closest(".dl-row"));
  const outside = document.createElement("button");
  root.append(outside);
  try {
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    await act(() => {
      trigger.click();
      if (destination === "deliberate move") outside.focus();
    });
    expect(live.downloads.peek().map(d => d.id)).toEqual(destination === "heading" ? [] : [adjacent.id]);
    expect(trigger.isConnected).toBe(false);
    const focus = document.activeElement;
    if (destination === "heading") {
      expect(focus?.matches(".dl-head h2")).toBe(true);
      expect(focus?.textContent).toBe("Downloads");
    } else {
      expect(focus).toBe(destination === "deliberate move" ? outside : neighbour);
    }
    expect(focus?.getAttribute("aria-label") ?? "").not.toContain("Remove ");
    expect(cap).not.toHaveBeenCalled();
  } finally {
    outside.remove();
  }
});

it.each(["Remove", "Clear"] as const)("keeps saved Downloads history when %s only dismisses a session item before history loads", async action => {
  const earlier: Download = { id: "saved-public", state: "completed", name: "saved.pdf", url: "", startedAt: 1 };
  const session: Download = { id: "session-only", state: "completed", name: "session.pdf", url: "", startedAt: 2, private: true };
  const key = "browser.downloads";
  storage.set(key, [earlier]);
  live.downloads.value = [session];
  let release!: (rows: Download[]) => void;
  const held = new Promise<Download[]>(resolve => { release = resolve; });
  const read = vi.spyOn(mini.kv, "get").mockReturnValueOnce(held);
  const write = vi.spyOn(mini.kv, "set");
  const remove = (name: string) => must(document.querySelector<HTMLButtonElement>(`[aria-label="Remove ${name} from the list"]`));
  try {
    await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
    expect(read).toHaveBeenCalledWith(key);
    const dismiss = action === "Remove" ? remove("session.pdf") : buttonWithText("Clear");
    await act(() => dismiss.click());
    expect(live.downloads.peek()).toEqual([]);
    expect(storage.get(key)).toEqual([earlier]);
    expect(write).not.toHaveBeenCalled();

    await act(async () => { release([earlier]); await held; });
    expect(live.downloads.peek()).toEqual([earlier]);
    await act(() => remove("saved.pdf").click());
    await vi.waitFor(() => expect(storage.get(key)).toEqual([]));
    expect(write).toHaveBeenCalledExactlyOnceWith(key, []);
  } finally { release([earlier]); }
});

it("reports when removing a Browser download from saved history cannot be confirmed", async () => {
  live.downloads.value = [{ id: "remove-failure", state: "completed", name: "fixture.pdf", path: "/fixture/fixture.pdf", url: "", startedAt: 1 }];
  const save = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("Fixture storage unavailable"));
  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  await act(() => must(document.querySelector<HTMLButtonElement>('[aria-label="Remove fixture.pdf from the list"]')).click());
  await vi.waitFor(() => expect(live.toasts.value.at(-1)?.text).toBe("Browser couldn’t confirm the Downloads list was saved."));
  expect(save).toHaveBeenCalledTimes(1);
  expect(live.downloads.value).toHaveLength(0);
  expect(cap).not.toHaveBeenCalled();
});

it.each(["heading", "deliberate move", "unfocused Clear", "Clear still present", "new completion after Clear"] as const)(
  "keeps useful focus after clearing finished downloads: %s",
  async (destination) => {
    const finished: Download = { id: "finished", state: "completed", name: "finished.pdf", url: "", startedAt: 1 };
    const active: Download = { id: "active", state: "started", name: "active.pdf", url: "", startedAt: 2, receivedBytes: 12 };
    const newFinished: Download = { ...active, state: "completed" };
    const loss = destination !== "Clear still present" && destination !== "new completion after Clear";
    storage.set("browser.downloads", [finished]);
    live.downloads.value = [active];
    await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
    await vi.waitFor(() => expect(live.downloads.peek()).toContainEqual(finished));
    const trigger = buttonWithText("Clear");
    const heading = must(document.querySelector<HTMLElement>('.dl-head h2'));
    const outside = root.appendChild(document.createElement("button"));
    const nextControl = buttonWithText("Cancel");
    const priorIntents = vi.mocked(mini.intents.send).mock.calls.length;
    try {
      (destination === "unfocused Clear" ? nextControl : trigger).focus();
      await act(() => {
        if (destination === "Clear still present") live.downloads.value = [newFinished, ...live.downloads.peek().filter(d => d.id !== active.id)];
        trigger.click(); trigger.click();
        if (destination === "new completion after Clear") live.downloads.value = [newFinished];
        if (destination === "deliberate move") outside.focus();
      });
      expect(live.downloads.peek()).toEqual([loss ? active : newFinished]);
      expect(trigger.isConnected).toBe(!loss);
      const expectedFocus = destination === "heading" ? heading : destination === "deliberate move" ? outside :
        destination === "unfocused Clear" ? nextControl : trigger;
      expect(document.activeElement).toBe(expectedFocus);
      expect(heading.tabIndex).toBe(-1);
      if (destination === "new completion after Clear") {
        // The same Clear survived the click. Its eventual unrelated removal must not claim focus.
        await act(() => { live.downloads.value = [active]; });
        expect(trigger.isConnected).toBe(false);
        expect(document.activeElement).not.toBe(heading);
      }
      expect(cap).not.toHaveBeenCalled();
      expect(vi.mocked(mini.intents.send).mock.calls).toHaveLength(priorIntents);
    } finally { outside.remove(); }
  },
);

it("does not clear the download list from a dismissed popover", async () => {
  live.noteDownload({ downloadId: "old", state: "completed", path: "/fixture/old.pdf" }, { private: true });
  const onClose = vi.fn();
  const mount = () => act(async () => { render(<DownloadsPopover x={0} y={0} onClose={onClose} />, root); });
  const clear = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Clear");
  await mount();
  const obsolete = clear();
  expect(obsolete).toBeDefined();
  await act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    obsolete?.click();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(live.downloads.value).toHaveLength(1);
  await act(() => render(null, root));
  await mount();
  await act(() => clear()?.click());
  expect(live.downloads.value).toHaveLength(0);
});

it("does not fall back to copying a download after the popup closes", async () => {
  live.noteDownload({ downloadId: "file", state: "completed", suggestedFilename: "fixture.pdf", path: "/fixture/fixture.pdf" }, { private: true });
  let fail!: (error: Error) => void;
  const pending = new Promise<void>((_resolve, reject) => { fail = reject; });
  void pending.catch(() => {});
  const writeText = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
  const fallback = vi.fn(() => true);
  const original = Object.getOwnPropertyDescriptor(document, "execCommand");
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
  const copy = async () => {
    await act(() => document.querySelector<HTMLButtonElement>('[aria-label="More for fixture.pdf"]')?.click());
    return [...document.querySelectorAll<HTMLButtonElement>(".dl-more button")].find(b => b.textContent === "Copy file location");
  };
  const mount = () => act(() => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  try {
    await mount();
    const old = await copy();
    if (!old) throw new Error("Missing copy location control");
    await act(() => old.click());
    expect(writeText).toHaveBeenCalledExactlyOnceWith("/fixture/fixture.pdf");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await act(async () => { fail(new Error("Fixture clipboard denied")); await pending.catch(() => {}); });
    expect(fallback).not.toHaveBeenCalled();
    await act(() => render(null, root));
    await mount();
    const again = await copy();
    await act(async () => { again?.click(); });
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith("/fixture/fixture.pdf");
  } finally {
    fail(new Error("Fixture cleanup"));
    if (original) Object.defineProperty(document, "execCommand", original); else Reflect.deleteProperty(document, "execCommand");
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("preserves a download that finishes before an older Clear button repaints", async () => {
  live.noteDownload({ downloadId: "old-finished", state: "completed", path: "/fixture/old.pdf" }, { private: true });
  live.noteDownload({ downloadId: "new", state: "started", suggestedFilename: "new.pdf" }, { private: true });
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const clear = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Clear");
  const old = clear();
  if (!old) throw new Error("Missing Clear control");
  await act(() => {
    live.noteDownload({ downloadId: "new", state: "completed", path: "/fixture/new.pdf" }, { private: true });
    old.click(); old.click();
  });
  expect(live.downloads.value.map(d => d.downloadId)).toEqual(["new"]);
  expect(clear()).toBeTruthy();
  await act(() => clear()?.click());
  expect(live.downloads.value).toEqual([]);
});

it("shows byte progress, cancels from the button, and cancels on removal", async () => {
  const cancel = vi.spyOn(wv, "cancelDownload").mockResolvedValue({ ok: true });
  live.noteDownload({ downloadId: "dl", state: "progress", suggestedFilename: "report.pdf", receivedBytes: 1_200_000, totalBytes: 4_000_000 }, { wvId: "cr" });
  storage.set("browser.downloads", live.downloads.value.map((d) => d.state === "started" ? { ...d, state: "failed" } : d));
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(document.body.textContent).toContain("1.2 MB / 4.0 MB");
  const button = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!;
  await act(async () => { button.click(); });
  expect(cancel).toHaveBeenCalledWith("cr", "dl"); expect(document.body.textContent).toContain("Cancelled");
  await act(async () => { live.noteDownload({ downloadId: "two", state: "started", suggestedFilename: "second.pdf" }, { wvId: "cr" }); });
  await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Cancel and remove second.pdf from the list"]')!.click(); });
  expect(cancel).toHaveBeenLastCalledWith("cr", "two"); expect(live.downloads.value).toHaveLength(1);
});

it("keeps a transfer visible when removal is refused or completion wins the race", async () => {
  const cancel = vi.spyOn(wv, "cancelDownload").mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true });
  const ctx = { wvId: "cr", private: true };
  live.noteDownload({ downloadId: "keep", state: "started", suggestedFilename: "keep.pdf" }, ctx);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const remove = () => must(document.querySelector<HTMLButtonElement>('[aria-label="Cancel and remove keep.pdf from the list"]'));
  const bar = () => must(document.querySelector('[role="progressbar"]'));
  expect(bar().hasAttribute("aria-valuenow")).toBe(false);
  await act(async () => { remove().click(); remove().click(); });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(live.downloads.value[0]?.state).toBe("started");
  await act(() => { live.noteDownload({ downloadId: "keep", state: "progress", receivedBytes: 3, totalBytes: 10 }, ctx); });
  expect(bar().getAttribute("aria-valuenow")).toBe("30");
  expect(must(bar().querySelector("span")).style.width).toBe("30%");
  await act(async () => {
    remove().click();
    live.noteDownload({ downloadId: "keep", state: "completed", path: "/fixture/keep.pdf" }, ctx);
  });
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(live.downloads.value[0]?.state).toBe("completed");
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
});

it.each(["surviving row", "newer focus", "moved then left", "last row"] as const)("preserves keyboard position after Cancel and remove (%s)", async where => {
  let finish!: (result: { ok: boolean }) => void;
  const receipt = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const cancel = vi.spyOn(wv, "cancelDownload").mockReturnValueOnce(receipt);
  const ctx = { wvId: "cancel-remove-view", private: true };
  live.noteDownload({ downloadId: "target", state: "started", suggestedFilename: "target.pdf" }, ctx);
  if (where !== "last row") live.noteDownload({ downloadId: "other", state: "started", suggestedFilename: "other.pdf" }, ctx);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const trigger = must(document.querySelector<HTMLButtonElement>('[aria-label="Cancel and remove target.pdf from the list"]'));
  const neighbour = document.querySelector('fieldset.dl-row[aria-label="other.pdf"]');
  const heading = must(document.querySelector('.dl-head h2'));
  const outside = document.body.appendChild(document.createElement("input"));
  try {
    trigger.focus();
    await act(() => { trigger.click(); });
    expect(cancel).toHaveBeenCalledExactlyOnceWith("cancel-remove-view", "target");
    await act(() => { live.noteDownload({ downloadId: "target", state: "progress", receivedBytes: 2, totalBytes: 10 }, ctx); });
    if (where === "newer focus" || where === "moved then left") outside.focus();
    if (where === "moved then left") outside.blur();
    await act(async () => { finish({ ok: true }); await receipt; });
    expect(trigger.isConnected).toBe(false);
    expect(document.activeElement).toBe(where === "newer focus" ? outside : where === "moved then left" ? document.body : (neighbour ?? heading));
  } finally { finish({ ok: true }); outside.remove(); }
});

it.each([false, true])("preserves keyboard focus after a download cancellation (deliberate move: %s)", async (moved) => {
  let finish!: (result: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { finish = resolve; });
  const cancel = vi.spyOn(wv, "cancelDownload").mockReturnValueOnce(pending);
  live.noteDownload({ downloadId: "target-fixture", state: "started", suggestedFilename: "cancel-fixture.pdf" }, { wvId: "fixture-view", private: true });
  live.noteDownload({ downloadId: "other-fixture", state: "started", suggestedFilename: "other-fixture.pdf" }, { wvId: "fixture-view", private: true });
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const row = (filename: string) => must([...document.querySelectorAll(".dl-row")].find(row => row.querySelector(".dl-name")?.textContent === filename));
  const target = row("cancel-fixture.pdf");
  const trigger = must([...target.querySelectorAll("button")].find(button => button.textContent === "Cancel"));
  const elsewhere = must(row("other-fixture.pdf").querySelector<HTMLButtonElement>('[aria-label^="Cancel and remove"]'));
  trigger.focus();
  expect(document.activeElement).toBe(trigger);
  await act(() => { trigger.click(); });
  expect(cancel).toHaveBeenCalledExactlyOnceWith("fixture-view", "target-fixture");
  if (moved) elsewhere.focus();
  await act(async () => { finish({ ok: true }); await pending; });
  expect(target.textContent).toContain("Cancelled");
  expect(trigger.isConnected).toBe(false);
  const remove = must(target.querySelector<HTMLButtonElement>('[aria-label="Remove cancel-fixture.pdf from the list"]'));
  expect(document.activeElement?.getAttribute("aria-label")).toBe((moved ? elsewhere : remove).getAttribute("aria-label"));
  expect(document.activeElement).toBe(moved ? elsewhere : remove);
});

it.each([
  { result: "completed", next: "row" },
  { result: "failed", next: "row" },
  { result: "completed", next: "outside" },
  { result: "failed", next: "focus moved then left" },
  { result: "completed", next: "replacement" },
  { result: "completed", next: "another part of Mini" },
] as const)("keeps useful focus after natural download $result ($next)", async ({ result, next }) => {
  const cancel = vi.spyOn(wv, "cancelDownload");
  const ctx = { wvId: "fixture-view", private: true };
  const started = live.noteDownload({ downloadId: "terminal-fixture", state: "started", suggestedFilename: "transfer-fixture.pdf" }, ctx);
  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  const row = must(document.querySelector<HTMLElement>('.dl-row[aria-label="transfer-fixture.pdf"]'));
  const trigger = buttonWithText("Cancel");
  const outside = document.body.appendChild(document.createElement("button"));
  try {
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    if (next === "outside" || next === "focus moved then left") outside.focus();
    if (next === "focus moved then left") outside.blur();
    // The sidebar has the keyboard now, so nothing in this frame does.
    if (next === "another part of Mini") { vi.spyOn(document, "hasFocus").mockReturnValue(false); trigger.blur(); }
    await act(() => {
      if (next === "replacement") {
        // Same rendered row key, but a different transfer should not inherit focus.
        live.downloads.value = [{ ...started, downloadId: "replacement-fixture", startedAt: started.startedAt + 1, state: result }];
      } else live.noteDownload({ downloadId: "terminal-fixture", state: result, suggestedFilename: "transfer-fixture.pdf" }, ctx);
    });
    expect(row.isConnected).toBe(true);
    expect(trigger.isConnected).toBe(false);
    expect(live.downloads.peek()[0]?.state).toBe(result);
    expect(document.activeElement).toBe(next === "row" ? row : next === "outside" ? outside : document.body);
    expect(cancel).not.toHaveBeenCalled();
    expect(mini.intents.send).not.toHaveBeenCalled();
  } finally { outside.remove(); }
});

it("keeps downloading when cancellation is refused and allows one deliberate retry", async () => {
  let reply!: (value: { ok: boolean }) => void;
  const pending = new Promise<{ ok: boolean }>(resolve => { reply = resolve; });
  const cancel = vi.spyOn(wv, "cancelDownload").mockReturnValueOnce(pending).mockResolvedValueOnce({ ok: true });
  live.noteDownload({ downloadId: "active", state: "started", suggestedFilename: "in-progress.pdf" }, { wvId: "cr", private: true });
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const control = (text: string) => buttonWithText(text);
  const button = control("Cancel");
  await act(() => { button.click(); button.click(); });
  expect(cancel).toHaveBeenCalledExactlyOnceWith("cr", "active");
  expect(live.downloads.value[0]?.state).toBe("started");
  expect(control("Cancelling…").disabled).toBe(true);
  await act(async () => { reply({ ok: false }); await pending; });
  expect(live.downloads.value[0]?.state).toBe("started");
  expect(live.toasts.value.at(-1)?.text).toBe("Couldn’t confirm download cancellation.");
  await act(async () => { control("Cancel").click(); });
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(live.downloads.value[0]?.state).toBe("cancelled");
  expect(storage.get("browser.downloads")).toBeUndefined();
});

it("offers Reader for a completed PDF with a UUID path and handles unsupported cancel", async () => {
  live.noteDownload({ downloadId: "dl", state: "started", suggestedFilename: "report.pdf" }, { wvId: "cr" });
  live.noteDownload({ downloadId: "dl", state: "completed", path: "/Downloads/raw-uuid" }, { wvId: "cr" });
  storage.set("browser.downloads", live.downloads.value.map((d) => d.state === "started" ? { ...d, state: "failed" } : d));
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const reader = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Open in Reader")!;
  expect(reader).toBeTruthy(); await act(async () => { reader.click(); });
  expect(mini.intents.send).toHaveBeenCalledWith({ intent: "open.file", data: { path: "/Downloads/raw-uuid", mime: "application/pdf" } });
  vi.spyOn(wv, "cancelDownload").mockRejectedValueOnce(new Error("unsupported"));
  const d = live.noteDownload({ downloadId: "old", state: "started" }, { wvId: "old-page" });
  await expect(live.cancelDownload(d.id)).resolves.toBeUndefined();
  expect(live.downloads.value.find((row) => row.id === d.id)?.state).toBe("started");
  expect(live.toasts.value.at(-1)?.text).toBe("Couldn’t confirm download cancellation.");
});

it("opens a downloaded PDF once while Reader is responding", async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const send = vi.spyOn(mini.intents, "send").mockImplementationOnce(async () => {
    await pending;
    return { ok: true, handler: "dev.mini.reader" };
  });
  send.mockClear();
  const pdf = live.noteDownload({ downloadId: "report", state: "completed", path: "/fixture/report.pdf" }, {});
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const button = (label: string) => buttonWithText(label);
  const open = button("Open in Reader");
  try {
    await act(() => { open.click(); open.click(); void live.openDownloadInReader(pdf); });
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path: "/fixture/report.pdf", mime: "application/pdf" } });
    expect(button("Opening…").disabled).toBe(true);
  } finally { await act(async () => { release(); await pending; }); }
  await vi.waitFor(() => expect(button("Open in Reader")?.disabled).toBe(false));
  await act(async () => { button("Open in Reader").click(); });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([
  ["none", "Reader isn’t available to open this download."],
  ["denied", "Browser wasn’t allowed to open this download in Reader."],
  ["cancelled", null],
] as const)("handles Reader’s %s reply without losing the download", async (status, notice) => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValueOnce({ ok: false, handler: null, status });
  send.mockClear();
  const prior = live.toasts.value.at(-1)?.id ?? 0;
  const pdf = live.noteDownload({ downloadId: "reader-refused", state: "completed", path: "/fixture/review.pdf" }, {});
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  await act(async () => { buttonWithText("Open in Reader").click(); });
  expect(live.toasts.value.filter(t => t.id > prior).map(t => t.text)).toEqual(notice ? [notice] : []);
  expect(live.downloads.value).toEqual([pdf]);
  expect(buttonWithText("Open in Reader").disabled).toBe(false);
  const exact = { intent: "open.file", data: { path: "/fixture/review.pdf", mime: "application/pdf" } };
  expect(send).toHaveBeenCalledExactlyOnceWith(exact);

  await act(async () => { buttonWithText("Open in Reader").click(); });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(exact);
  expect(live.toasts.value.filter(t => t.id > prior).map(t => t.text)).toEqual(notice ? [notice] : []);
});

it("does not open a cleared download from an old Reader button", async () => {
  const send = vi.spyOn(mini.intents, "send");
  send.mockClear();
  live.noteDownload({ downloadId: "old", state: "completed", path: "/fixture/old.pdf" }, {});
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const control = (label: string) => must([...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label));
  const retained = control("Open in Reader");
  await act(() => { control("Clear").click(); retained.click(); });
  expect(send).not.toHaveBeenCalled();
  expect(live.downloads.value).toHaveLength(0);

  await act(() => { live.noteDownload({ downloadId: "new", state: "completed", path: "/fixture/new.pdf" }, {}); });
  await act(async () => { control("Open in Reader").click(); });
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "open.file", data: { path: "/fixture/new.pdf", mime: "application/pdf" } });
});

it.each(["Clear", "Remove old.pdf from the list"])("does not restore dismissed download history after a slow read (%s)", async (action) => {
  const old = live.noteDownload({ downloadId: "old", state: "completed", suggestedFilename: "old.pdf" }, { wvId: "cr" });
  const active = live.noteDownload({ downloadId: "running", state: "started", suggestedFilename: "ongoing.pdf" }, { wvId: "cr" });
  const privateRow = live.noteDownload({ downloadId: "private", state: "started", suggestedFilename: "private.pdf" }, { wvId: "cr", private: true });
  let finish!: (rows: Download[]) => void;
  const slow = new Promise<Download[]>(resolve => { finish = resolve; });
  const read = vi.spyOn(mini.kv, "get").mockImplementationOnce(() => slow);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(read).toHaveBeenCalledWith("browser.downloads");
  const control = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === action || b.textContent?.trim() === action)!;
  await act(() => { control.click(); });
  expect(live.downloads.value.map(r => r.id)).toEqual([privateRow.id, active.id]);
  await act(async () => { finish([old]); await Promise.resolve(); });
  expect(live.downloads.value.map(r => r.id)).toEqual([privateRow.id, active.id]);
  // The line that offers Undo may name the file; its row is not back.
  expect([...document.body.querySelectorAll(".dl-name")].map((n) => n.textContent)).not.toContain("old.pdf");
  const saved = storage.get("browser.downloads") as { id: string }[];
  expect(saved.map(r => r.id)).toEqual([active.id]);
});

it("waits for a dismissal already saving when Downloads reopens", async () => {
  const completed = live.noteDownload({ downloadId: "old", state: "completed", suggestedFilename: "old.pdf" }, {});
  storage.set("browser.downloads", [completed]);
  let finish!: () => void;
  const delayed = new Promise<void>(resolve => { finish = resolve; });
  vi.spyOn(mini.kv, "set").mockImplementationOnce(async (key, value) => { await delayed; storage.set(key, value); });
  const read = vi.spyOn(mini.kv, "get");
  live.removeDownload(completed.id);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const reads = () => read.mock.calls.filter(([key]) => key === "browser.downloads").length;
  expect(reads()).toBe(1); // the dismissal's own look at what other windows saved
  await act(async () => { finish(); await delayed; });
  await vi.waitFor(() => expect(reads()).toBe(2));
  expect(live.downloads.value).toEqual([]);
  expect(storage.get("browser.downloads")).toEqual([]);
});

it("keeps cleared downloads off disk when an earlier save finishes late", async () => {
  const finished = live.noteDownload({ downloadId: "earlier", state: "started", suggestedFilename: "earlier.pdf" }, { wvId: "cr" });
  const active = live.noteDownload({ downloadId: "keep", state: "started", suggestedFilename: "still-working.pdf" }, { wvId: "cr" });
  const privateRow = live.noteDownload({ downloadId: "private", state: "started", suggestedFilename: "private.pdf" }, { private: true });
  vi.spyOn(wv, "cancelDownload").mockResolvedValue({ ok: true });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const write = vi.spyOn(mini.kv, "set").mockImplementationOnce(async (key, value) => {
    await held;
    storage.set(key, value);
  });
  try {
    await live.cancelDownload(finished.id);
    expect(write).toHaveBeenCalledWith("browser.downloads", expect.arrayContaining([expect.objectContaining({ id: finished.id })]));
    live.clearDownloads();
    expect(live.downloads.value.map(row => row.id)).toEqual([privateRow.id, active.id]);
    release();
    await held;
    await vi.waitFor(() => expect(storage.get("browser.downloads")).toEqual([
      expect.objectContaining({ id: active.id }),
    ]));
    live.downloads.value = [];
    await live.loadDownloads();
    expect(live.downloads.value.map(row => row.id)).toEqual([active.id]);
  } finally { release(); }
});

it("counts a new download after the closed popover's old history read finishes", async () => {
  let finish!: (rows: Download[]) => void;
  const delayed = new Promise<Download[]>(resolve => { finish = resolve; });
  const read = vi.spyOn(mini.kv, "get").mockImplementationOnce(() => delayed);
  live.downloadsUnseen.value = 2;
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(read).toHaveBeenCalledWith("browser.downloads");
  expect(live.downloadsUnseen.value).toBe(0);
  await act(() => render(null, root));
  await act(() => { live.noteDownload({ downloadId: "fresh", state: "completed", suggestedFilename: "new.pdf" }, { private: true }); });
  expect(live.downloadsUnseen.value).toBe(1);
  await act(async () => { finish([]); await delayed; await Promise.resolve(); });
  expect(live.downloadsUnseen.value).toBe(1);
  await act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  expect(live.downloadsUnseen.value).toBe(0);
});

it("toggles tab-strip audio, persists state, and exposes mute through the shared context/sidebar commands", async () => {
  const mute = vi.spyOn(wv, "setMuted").mockImplementation(async (_id, muted) => ({ ok: true, muted }));
  await state.dispatch({ type: "open", id: "tab", url: "https://example.com", now: Date.now() });
  pages.pages.value = { tab: { wvId: "webview", loading: false } }; pages.audible.value = new Set(["tab"]);
  await act(async () => { render(<TabStrip />, root); });
  await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Mute Tab"]')!.click(); });
  await vi.waitFor(() => expect(mute).toHaveBeenCalledWith("webview", true, expect.any(String)));
  expect(pages.audible.value.has("tab")).toBe(false);
  expect(document.body.querySelector('[aria-label="Unmute Tab"]')).not.toBeNull();
  expect((storage.get("browser.tabs") as any).tabs[0].muted).toBe(true);
  await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Unmute Tab"]')!.click(); });
  await vi.waitFor(() => expect(mute).toHaveBeenLastCalledWith("webview", false, expect.any(String)));
  expect(document.body.querySelector('[aria-label="Unmute Tab"]')).toBeNull();
  await act(async () => { await handleSidebarCommand("sidebar.action", { id: "tab", action: "mute" }); });
  expect(state.tabs.value.tabs[0].muted).toBe(true);
  await act(async () => { document.body.querySelector('[role="tab"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  expect(document.body.textContent).toContain("Unmute tab");
});

it("calls the host audio and download operations with their exact contracts", async () => {
  await wv.setMuted("page", true); await wv.setMuted("page", false, "req-1"); await wv.cancelDownload("page", "download");
  expect(cap.mock.calls).toEqual([
    ["host.webview", "setMuted", { id: "page", muted: true }],
    ["host.webview", "setMuted", { id: "page", muted: false, requestId: "req-1" }],
    ["host.webview", "cancelDownload", { id: "page", downloadId: "download" }],
  ]);
});

// Render current source while a pinned package supplies app identity and real profile storage.
it.skipIf(!process.env.MINI_P188_HOST)("keeps dismissed Browser history out of a restarted on-disk profile", async () => {
  const { MINI_P188_HOST: binary, MINI_P188_HOST_SHA256: hostHash, MINI_P188_APP_SHA256: appHash } = process.env;
  if (!binary || !/^[0-9a-f]{64}$/.test(appHash ?? "") ||
    createHash("sha256").update(await readFile(binary)).digest("hex") !== hostHash) {
    throw new Error("Expected a checksum-pinned disposable Host and Browser package.");
  }
  const app = "dev.mini.browser", key = "browser.downloads";
  const fixture = await guardedHostFixture(binary, app, (code, message, status) => Object.assign(new Error(message), { code, status }));
  type Running = Awaited<ReturnType<typeof fixture.open>>;
  const verify = async (host: Running) => {
    expect(await host.shell("GET", `/apps/${app}`)).toMatchObject({ id: app, sha256: appHash, firstParty: true, enabled: true });
    expect(await host.shell("GET", "/models/providers")).toEqual([]);
  };
  const row = (id: string, state: Download["state"], secret = false): Download => ({
    id, name: `${id}.pdf`, url: `https://fixture.invalid/${id}`, state, startedAt: 1, ...(secret ? { private: true } : {}),
  });
  const old = row("remove-me", "completed"), keep = row("keep-until-clear", "completed");
  const running = row("ongoing-public", "started"), hidden = row("ongoing-private", "started", true);
  let releaseRead: () => void = () => {}, releaseWrite: () => void = () => {};
  const mount = () => act(async () => { render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root); });
  const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")]
    .find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label)!;
  const ids = () => live.downloads.value.map(r => r.id);
  try {
    const first = await fixture.open();
    const install = await first.shell("POST", "/apps/install", {
      source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true,
    });
    if (install.status === "review") {
      await first.shell("POST", "/apps/install/confirm", { reviewId: install.review.id, grants: ["storage.kv"] });
    }
    await verify(first);
    const workspace = (await first.shell("GET", "/contexts")).active.workspace as string;
    expect(workspace.startsWith("local:")).toBe(true);
    let host = first, kv = await host.appKv();
    const read = () => kv.get<Download[]>(key, workspace);
    const write = async (value: unknown) => {
      await host.appRequest("POST", "/cap/storage.kv/setGuarded", { key, value, expectedWorkspace: workspace });
    };
    await write([old, keep]);
    const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(k => k === key ? read() : Promise.resolve(undefined));
    const writeSpy = vi.spyOn(mini.kv, "set").mockImplementation((k, value) => k === key ? write(value) : Promise.resolve());
    await act(async () => { await live.loadDownloads(); });
    expect(ids()).toEqual([old.id, keep.id]);
    // Synthetic download rows only: no webview, download request or filesystem path.
    live.downloads.value = [hidden, running, ...live.downloads.value];
    const readGate = new Promise<void>(resolve => { releaseRead = resolve; });
    let snapshot: Download[] | undefined;
    readSpy.mockImplementationOnce(async () => { snapshot = await read(); await readGate; return snapshot; });
    await mount();
    await vi.waitFor(() => expect(snapshot?.map(r => r.id)).toEqual([old.id, keep.id]));
    await act(() => { button("Remove remove-me.pdf from the list").click(); });
    await vi.waitFor(async () => expect((await read())?.map(r => r.id)).toEqual([running.id, keep.id]));
    await act(async () => { releaseRead(); await readGate; });
    expect(ids()).toEqual([hidden.id, running.id, keep.id]);

    const writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
    let heldWrite: Promise<void> | undefined;
    writeSpy.mockImplementationOnce((_key, value) => {
      heldWrite = writeGate.then(() => write(value));
      return heldWrite;
    });
    await act(() => { button("Clear").click(); });
    expect(heldWrite).toBeDefined();
    expect(ids()).toEqual([hidden.id, running.id]);
    await act(() => render(null, root));
    readSpy.mockClear();
    await mount();
    expect(readSpy).not.toHaveBeenCalled();
    await act(async () => { releaseWrite(); await heldWrite; });
    await vi.waitFor(() => expect(readSpy).toHaveBeenCalledWith(key));
    expect(ids()).toEqual([hidden.id, running.id]);
    expect(await read()).toEqual([{ ...running, state: "failed", endedAt: running.startedAt }]);

    await act(() => render(null, root));
    host = await fixture.restart();
    expect(host.pid).not.toBe(first.pid);
    await verify(host);
    kv = await host.appKv();
    live.downloads.value = [];
    await mount();
    await vi.waitFor(() => expect(ids()).toEqual([running.id]));
    expect(await read()).toEqual([{ ...running, state: "failed", endedAt: running.startedAt }]);
    expect(document.body.textContent).not.toContain(hidden.name);
  } finally {
    releaseRead();
    releaseWrite();
    try { await act(() => render(null, root)); } finally { await fixture.close(); }
  }
}, 14000);

it("updates the older WebKit download by its exact destination even when both copies share a URL", async () => {
  const ctx = { wvId: "webkit" };
  const url = "https://files.example/report.pdf";
  const olderPath = "/fixture/older.pdf";
  const newerPath = "/fixture/newer.pdf";
  const older = live.noteDownload({ state: "started", url, path: olderPath }, ctx);
  const newer = live.noteDownload({ state: "started", url, path: newerPath }, ctx);
  await act(() => render(<DownloadsPopover x={0} y={0} onClose={() => {}} />, root));
  await act(() => { live.noteDownload({ state: "completed", url, path: olderPath }, ctx); });
  expect(live.downloads.value.map(d => [d.id, d.path, d.state])).toEqual([
    [newer.id, newerPath, "started"],
    [older.id, olderPath, "completed"],
  ]);
  expect(document.body.textContent).toContain("newer.pdf");
  const reader = buttonWithText("Open in Reader");
  expect(reader.closest(".dl-row")?.textContent).toContain("older.pdf");
  await act(() => { live.noteDownload({ state: "completed", url, path: newerPath }, ctx); });
  expect(live.downloads.value.map(d => [d.id, d.path, d.state])).toEqual([
    [newer.id, newerPath, "completed"],
    [older.id, olderPath, "completed"],
  ]);
});
