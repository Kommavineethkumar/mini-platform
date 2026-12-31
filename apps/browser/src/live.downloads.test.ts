// Downloads that belong to a page that went away must not stay "started" for the rest of the session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) } } }));
vi.mock("./webview", () => ({ wv: { cancelDownload: vi.fn(async () => ({})) } }));

import { mini } from "./mini";
import { DOWNLOAD_QUIET_MS, RUNNING_EVERY_MS, RUNNING_FOR_MS, clearDownloads, downloads, downloadsUnseen, failDownloadsFor, followSavedDownloads, letDownloadsGo, loadDownloads, noteDownload, removeDownload } from "./live";
import { canOpenLink, statusLine, storable, type Download } from "./core/downloads";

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

describe("the list in two windows", () => {
  it("lets go of a row removed in the other one, so that the next download does not bring it back", async () => {
    vi.useFakeTimers();
    let saved: unknown = [row("a", "", "completed"), row("b", "", "completed")];
    vi.mocked(mini.kv.get).mockImplementation(async () => saved);
    vi.mocked(mini.kv.set).mockImplementation(async (_k, v) => { saved = v; });
    downloads.value = [];
    await loadDownloads();
    downloads.value = [...downloads.value, { ...row("p", "", "completed"), private: true }, row("run", "wv1", "started")];
    saved = [row("b", "", "completed")];
    await followSavedDownloads();
    expect(downloads.value.map((d) => d.id)).toEqual(["b", "p", "run"]);
    noteDownload({ downloadId: "n", state: "completed", filename: "n.bin", url: "https://a.example/n" }, { wvId: "wv1" });
    await vi.advanceTimersByTimeAsync(2000);
    expect((saved as Download[]).some((d) => d.id === "a")).toBe(false);
    // A list that can't be read says nothing about what was removed.
    vi.mocked(mini.kv.get).mockRejectedValueOnce(new Error("busy"));
    const before = downloads.value;
    await followSavedDownloads();
    expect(downloads.value).toBe(before);
    vi.mocked(mini.kv.get).mockImplementation(async () => null); vi.mocked(mini.kv.set).mockImplementation(async () => undefined);
    vi.useRealTimers();
  });
});

describe("two windows that download", () => {
  let saved: unknown;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(mini.kv.get).mockImplementation(async () => saved);
    vi.mocked(mini.kv.set).mockImplementation(async (_k, v) => { saved = v; });
    downloads.value = [];
  });
  afterEach(() => {
    vi.mocked(mini.kv.get).mockImplementation(async () => null); vi.mocked(mini.kv.set).mockImplementation(async () => undefined);
    vi.useRealTimers();
  });
  const ids = () => (saved as Download[]).map((d) => d.id);

  it("removing or clearing rows in one keeps what the other has downloaded since", async () => {
    saved = [row("x1", "", "completed"), row("x2", "", "completed")];
    await loadDownloads();
    saved = [{ ...row("theirs", "", "completed"), startedAt: 9 }, ...(saved as Download[])];
    removeDownload("x1");
    await vi.advanceTimersByTimeAsync(0);
    expect(ids()).toEqual(["theirs", "x2"]);
    clearDownloads(downloads.value);
    await vi.advanceTimersByTimeAsync(0);
    expect(ids()).toEqual(["theirs"]);
  });

  it("a download first seen while the other was still at it ends here as it ended there", async () => {
    saved = [row("big", "", "failed")];
    await loadDownloads();
    expect(downloads.value[0]?.state).toBe("failed");
    saved = [{ ...row("big", "", "completed"), path: "/dl/big.bin" }];
    // This window's own next download does not write the old state back.
    noteDownload({ downloadId: "own", state: "completed", filename: "own.bin", url: "https://a.example/own" }, { wvId: "wv1", now: 5 });
    await vi.advanceTimersByTimeAsync(2000);
    expect((saved as Download[]).find((d) => d.id === "big")?.state).toBe("completed");
    await followSavedDownloads();
    expect(downloads.value.find((d) => d.id === "big")).toMatchObject({ state: "completed", path: "/dl/big.bin" });
  });
});

describe("a download running in another window", () => {
  let saved: unknown;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(mini.kv.get).mockImplementation(async () => saved);
    vi.mocked(mini.kv.set).mockImplementation(async (_k, v) => { saved = v; });
    downloads.value = [];
  });
  afterEach(() => {
    downloads.value = [];
    vi.mocked(mini.kv.get).mockImplementation(async () => null); vi.mocked(mini.kv.set).mockImplementation(async () => undefined);
    vi.useRealTimers();
  });
  const theirs = (at: number) => storable([{ ...row("big", "wv9", "started"), startedAt: at }]);

  it("reads as downloading there, is not offered again or cleared, and fails only once that window is gone", async () => {
    saved = theirs(Date.now());
    await loadDownloads();
    const now = () => downloads.value[0] as Download;
    expect(statusLine(now(), Date.now())).toBe("Downloading in another window");
    expect(canOpenLink(now())).toBe(false);
    clearDownloads(downloads.value);
    expect(downloads.value).toHaveLength(1);
    // It is heard of again, and goes on past the first time.
    await vi.advanceTimersByTimeAsync(RUNNING_FOR_MS - 5000);
    saved = theirs(1);
    await followSavedDownloads();
    await vi.advanceTimersByTimeAsync(RUNNING_FOR_MS - 5000);
    expect(canOpenLink(now())).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(statusLine(now(), Date.now())).toBe("Failed. Try the link again");
    expect(canOpenLink(now())).toBe(true);
  });

  it("is said to fail at once when that window says so", async () => {
    saved = theirs(1);
    await loadDownloads();
    saved = [{ ...row("big", "wv9", "failed"), endedAt: 5 }];
    await followSavedDownloads();
    expect(canOpenLink(downloads.value[0] as Download)).toBe(true);
  });

  it("the window that runs it keeps saying so, also when nothing arrives, until it ends", async () => {
    saved = [];
    noteDownload({ downloadId: "slow", state: "started", url: "https://a.example/slow" }, { wvId: "wv1" });
    await vi.advanceTimersByTimeAsync(RUNNING_FOR_MS * 2);
    expect(Date.now() - ((saved as Download[])[0]?.runningAt ?? 0)).toBeLessThanOrEqual(RUNNING_EVERY_MS);
    noteDownload({ downloadId: "slow", state: "completed", url: "https://a.example/slow" }, { wvId: "wv1" });
    await vi.advanceTimersByTimeAsync(RUNNING_EVERY_MS * 2);
    expect((saved as Download[])[0]).toMatchObject({ state: "completed" });
    expect((saved as Download[])[0]).not.toHaveProperty("runningAt");
  });
});

describe("letDownloadsGo", () => {
  const chromium = (id: string): Download => ({ ...row(id, "wv1", "started"), downloadId: id });
  beforeEach(() => { downloads.value = []; vi.useFakeTimers(); });
  afterEach(async () => { await vi.advanceTimersByTimeAsync(60_000); vi.useRealTimers(); });

  it("fails at once what no engine will tell of again, and lets the rest run on", () => {
    downloads.value = [row("a", "wv1", "started"), chromium("b"), row("c", "wv2", "started")];
    letDownloadsGo("wv1");
    expect(downloads.value.map((d) => d.state)).toEqual(["failed", "started", "started"]);
  });

  it("a download the engine stops telling of fails, and is running again when more of it arrives", () => {
    downloads.value = [chromium("b")];
    letDownloadsGo("wv1");
    vi.advanceTimersByTime(DOWNLOAD_QUIET_MS - 1);
    noteDownload({ downloadId: "b", state: "progress", receivedBytes: 3 }, { wvId: "wv1" });
    vi.advanceTimersByTime(DOWNLOAD_QUIET_MS - 1);
    expect(downloads.value[0]?.state).toBe("started");
    vi.advanceTimersByTime(1);
    expect(downloads.value[0]).toMatchObject({ state: "failed", endedAt: expect.any(Number) });
    noteDownload({ downloadId: "b", state: "progress", receivedBytes: 4 }, { wvId: "wv1" });
    expect(downloads.value[0]).toMatchObject({ state: "started", receivedBytes: 4 });
    expect(downloads.value[0]?.endedAt).toBeUndefined();
  });

  it("a file that arrives after its page was closed is told on the row it had, also through another page", () => {
    downloads.value = [{ ...row("a", "wv1", "started"), path: "/dl/a.bin" }];
    letDownloadsGo("wv1");
    noteDownload({ state: "completed", url: "https://a.example/a", path: "/dl/a.bin" }, { wvId: "wv2" });
    expect(downloads.value).toMatchObject([{ id: "a", state: "completed" }]);
    expect(downloads.value).toHaveLength(1);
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
