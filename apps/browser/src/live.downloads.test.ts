// Downloads that belong to a page that went away must not stay "started" for the rest of the session.
import { beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ workspace: undefined as string | undefined, project: undefined as string | undefined }));
vi.mock("./mini", () => ({ mini: { context, kv: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) } } }));
vi.mock("./webview", () => ({ wv: { cancelDownload: vi.fn(async () => ({})) } }));

import { mini } from "./mini";
import { downloads, downloadsUnseen, failDownloadsFor, loadDownloads, noteDownload, removeDownload, toasts } from "./live";
import type { Download } from "./core/downloads";

const row = (id: string, wvId: string, state: Download["state"]): Download => ({ id, wvId, state, name: `${id}.bin`, url: `https://a.example/${id}`, startedAt: 1 });

describe("failDownloadsFor", () => {
  beforeEach(() => { downloads.value = []; });

  it("fails only the started rows of that webview and stamps endedAt", () => {
    downloads.value = [row("a", "wv1", "started"), row("b", "wv1", "completed"), row("c", "wv2", "started")];
    failDownloadsFor("wv1");
    const [a, b, c] = downloads.value;
    expect(a).toMatchObject({ state: "failed" });
    expect(typeof a?.endedAt).toBe("number");
    expect(b?.state).toBe("completed");
    expect(c?.state).toBe("started");
  });

  it("leaves the list untouched when nothing matches", () => {
    const before = [row("a", "wv2", "started")];
    downloads.value = before;
    failDownloadsFor("wv1");
    expect(downloads.value).toBe(before);
  });
});

it.each(["older saved history", "unreadable history", "partial history"] as const)(
  "does not lose %s when a download finishes before the list loads", async stored => {
    vi.useFakeTimers();
    downloads.value = [];
    const disk = row("older", "previous-session", "completed");
    const get = vi.spyOn(mini.kv, "get");
    const write = vi.spyOn(mini.kv, "set");
    get.mockReset();
    if (stored === "unreadable history") get.mockRejectedValueOnce(new Error("Fixture storage unavailable"));
    else get.mockResolvedValueOnce(stored === "partial history" ? [disk, null] : [disk]);
    write.mockClear();
    try {
      noteDownload({ state: "completed", downloadId: "new-finish", suggestedFilename: "report.pdf" }, { wvId: "current-page" });
      await vi.advanceTimersByTimeAsync(1500);
      expect(downloads.peek().map(download => download.name)).toEqual(["report.pdf"]);
      if (stored === "older saved history") {
        expect(write).toHaveBeenCalledExactlyOnceWith("browser.downloads", [
          expect.objectContaining({ state: "completed", name: "report.pdf" }), disk,
        ]);
      } else {
        expect(write).not.toHaveBeenCalled();
        get.mockResolvedValueOnce([disk]);
        noteDownload({ state: "completed", downloadId: "later-finish", suggestedFilename: "second-report.pdf" }, { wvId: "current-page" });
        await vi.advanceTimersByTimeAsync(1500);
        expect(write).toHaveBeenCalledExactlyOnceWith("browser.downloads", [
          expect.objectContaining({ name: "second-report.pdf" }), expect.objectContaining({ name: "report.pdf" }), disk,
        ]);
      }
    } finally { get.mockReset().mockResolvedValue(null); vi.useRealTimers(); }
  },
);

it("keeps live bytes current without writing history or flagging new activity on every progress tick", async () => {
  vi.useFakeTimers();
  vi.mocked(mini.kv.set).mockClear();
  downloads.value = [];
  downloadsUnseen.value = 0;
  const ctx = { wvId: "page" };
  const event = { downloadId: "long", suggestedFilename: "movie.mp4", totalBytes: 1200 };
  try {
    noteDownload({ ...event, state: "started" }, ctx);
    await vi.advanceTimersByTimeAsync(1500);
    downloadsUnseen.value = 0;
    for (let i = 1; i <= 1000; i++) {
      noteDownload({ ...event, state: "progress", receivedBytes: i }, ctx);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(downloads.peek()[0]?.receivedBytes).toBe(1000);
    expect(mini.kv.set).toHaveBeenCalledTimes(1);
    expect(downloadsUnseen.peek()).toBe(0);
    noteDownload({ ...event, state: "completed", receivedBytes: 1200 }, ctx);
    await vi.advanceTimersByTimeAsync(1500);
    expect(downloadsUnseen.peek()).toBe(1);
    expect(mini.kv.set).toHaveBeenCalledTimes(2);
    expect(mini.kv.set).toHaveBeenLastCalledWith("browser.downloads", [expect.objectContaining({ state: "completed", receivedBytes: 1200 })]);
  } finally {
    vi.useRealTimers();
  }
});

it.each(["confirmed", "rejected", "partial", "workspace changed"] as const)(
  "preserves unrelated saved history when one completed row is removed (%s)", async mode => {
    vi.useFakeTimers();
    const keep = row("older", "previous-session", "completed");
    const removed = row("visible", "this-session", "completed");
    const running = row("still-running", "this-session", "started");
    const privateRow = { ...row("private-row", "this-session", "completed"), private: true };
    let disk: unknown[] = [keep, removed];
    downloads.value = [removed, running, privateRow];
    toasts.value = [];
    context.workspace = "fixture-workspace";
    let finish!: (contents: unknown[]) => void, fail!: (reason: Error) => void;
    const first = new Promise<unknown[]>((resolve, reject) => { finish = resolve; fail = reject; });
    void first.catch(() => {});
    const get = vi.spyOn(mini.kv, "get").mockReset()
      .mockImplementationOnce(async () => first).mockImplementation(async () => disk);
    const write = vi.spyOn(mini.kv, "set").mockClear().mockImplementation(async (_key, value) => { disk = value as unknown[]; });
    try {
      removeDownload(removed.id);
      expect(downloads.peek()).toEqual([running, privateRow]);
      if (mode === "rejected") fail(new Error("Fixture read unavailable"));
      else if (mode === "partial") finish([keep, null]);
      else {
        if (mode === "workspace changed") context.workspace = "replacement-workspace";
        finish([keep, removed]);
      }
      await vi.advanceTimersByTimeAsync(0);
      if (mode === "confirmed") {
        expect(write).toHaveBeenCalledExactlyOnceWith("browser.downloads", [
          expect.objectContaining({ id: running.id }), keep,
        ], "fixture-workspace");
        expect(disk).not.toContainEqual(removed);
        expect(toasts.peek()).toEqual([]);
      } else {
        expect(write).not.toHaveBeenCalled();
        expect(disk).toEqual([keep, removed]);
        if (mode !== "workspace changed") expect(toasts.peek().map(t => t.text)).toEqual(["Browser couldn’t confirm the Downloads list was saved."]);
        else expect(toasts.peek()).toEqual([]);
      }
      expect(downloads.peek()).toEqual([running, privateRow]);
      expect(get).toHaveBeenCalledExactlyOnceWith("browser.downloads", "fixture-workspace");
    } finally {
      finish([]);
      context.workspace = undefined;
      get.mockReset().mockResolvedValue(null);
      write.mockReset().mockResolvedValue(undefined);
      vi.useRealTimers();
    }
  },
);

it.each(["workspace", "project"] as const)("ignores a saved Downloads read after the %s changes", async key => {
  const original = { ...context };
  context.workspace = "fixture-original";
  context.project = "original-project";
  const live = row("active", "current-pane", "started");
  const old = { ...row("old", "original-pane", "completed"), path: "/fixture/old.bin" };
  const fresh = { ...row("current", "current-pane", "completed"), path: "/fixture/current.bin" };
  downloads.value = [live];
  let finish!: (value: Download[]) => void;
  const held = new Promise<Download[]>(resolve => { finish = resolve; });
  const get = vi.spyOn(mini.kv, "get").mockReset().mockImplementationOnce(async () => held).mockResolvedValueOnce([fresh]);
  const write = vi.spyOn(mini.kv, "set").mockClear();
  try {
    const first = loadDownloads();
    context[key] = "different-context";
    finish([old]);
    const ok = await first;
    expect(downloads.peek()).toEqual([live]);
    expect(ok).toBe(false);
    expect(get).toHaveBeenCalledExactlyOnceWith("browser.downloads", "fixture-original");
    expect(await loadDownloads()).toBe(true);
    expect(get).toHaveBeenNthCalledWith(2, "browser.downloads", context.workspace);
    expect(downloads.peek()).toEqual([live, fresh]);
    expect(write).not.toHaveBeenCalled();
  } finally {
    finish([]);
    Object.assign(context, original);
    get.mockReset().mockResolvedValue(null);
  }
});

it("does not start a saved Downloads read if scope changes while a dismissal settles", async () => {
  const original = { ...context };
  context.workspace = "fixture-original";
  const old = row("visible", "old-pane", "completed");
  const live = row("working", "current-pane", "started");
  downloads.value = [old, live];
  let finish!: (value: Download[]) => void;
  const held = new Promise<Download[]>(resolve => { finish = resolve; });
  const get = vi.spyOn(mini.kv, "get").mockReset().mockImplementationOnce(async () => held).mockResolvedValue(null);
  const write = vi.spyOn(mini.kv, "set").mockClear();
  try {
    removeDownload(old.id);
    expect(get).toHaveBeenCalledExactlyOnceWith("browser.downloads", "fixture-original");
    const read = loadDownloads();
    context.workspace = "replacement-workspace";
    finish([old]);
    expect(await read).toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(downloads.peek()).toEqual([live]);
  } finally {
    finish([]);
    Object.assign(context, original);
    get.mockReset().mockResolvedValue(null);
  }
});

it("keeps the ordinary saved Downloads read when workspace is unspecified", async () => {
  const original = { ...context };
  context.workspace = undefined;
  downloads.value = [];
  const saved = row("saved", "same-pane", "completed");
  const get = vi.spyOn(mini.kv, "get").mockReset().mockResolvedValueOnce([saved]);
  try {
    expect(await loadDownloads()).toBe(true);
    expect(get).toHaveBeenCalledExactlyOnceWith("browser.downloads");
    expect(downloads.peek()).toEqual([saved]);
  } finally {
    Object.assign(context, original);
    get.mockReset().mockResolvedValue(null);
  }
});
