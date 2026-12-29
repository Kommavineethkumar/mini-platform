// Downloads that belong to a page that went away must not stay "started" for the rest of the session.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { context } = vi.hoisted(() => ({ context: { account: "a", workspace: "w1" } }));
vi.mock("./mini", () => ({ mini: { context, kv: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) } } }));
vi.mock("./webview", () => ({ wv: { cancelDownload: vi.fn(async () => ({})) } }));

import { mini } from "./mini";
import { downloads, downloadsUnseen, failDownloadsFor, noteDownload, loadDownloads } from "./live";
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

// These history rows and workspace selectors are inert stand-ins; no file is read or opened.
it("does not append older download history after the newest read has already answered", async () => {
  downloads.value = [];
  const get = vi.mocked(mini.kv.get);
  let finish!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
  const old = loadDownloads();
  get.mockResolvedValueOnce([row("current", "new-session", "completed")] as never);
  try {
    expect(await loadDownloads()).toBe(true);
    finish([row("retired", "old-session", "completed")]);
    expect(await old).toBe(true); // an overtaken same-scope caller gets the result of the newer read
    expect(downloads.peek().map(d => d.id)).toEqual(["current"]);
  } finally { finish?.([]); get.mockReset().mockResolvedValue(null); }
});

it("does not append a history receipt from the earlier workspace", async () => {
  downloads.value = [];
  const get = vi.mocked(mini.kv.get);
  let finish!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
  const old = loadDownloads();
  try {
    context.workspace = "w2";
    get.mockResolvedValueOnce([row("current", "new-session", "completed")] as never);
    expect(await loadDownloads()).toBe(true);
    finish([row("retired", "old-session", "completed")]);
    expect(await old).toBe(false);
    expect(downloads.peek().map(d => d.id)).toEqual(["current"]);
  } finally { context.workspace = "w1"; finish?.([]); get.mockReset().mockResolvedValue(null); }
});

it("lets an overtaken failed read report the newer successful history receipt", async () => {
  downloads.value = [];
  const get = vi.mocked(mini.kv.get);
  let fail!: (error: Error) => void;
  get.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }) as never);
  const old = loadDownloads();
  try {
    get.mockResolvedValueOnce([row("current", "new-session", "completed")] as never);
    expect(await loadDownloads()).toBe(true);
    fail(new Error("fictional retired read failed"));
    expect(await old).toBe(true);
    expect(downloads.peek().map(d => d.id)).toEqual(["current"]);
  } finally { get.mockReset().mockResolvedValue(null); }
});
