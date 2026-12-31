import { expect, it } from "vitest";
import { applyDownload, MAX_DOWNLOADS, canOpenInReader, cleanName, downloadOpenData, nameWarning, sourceLine, statusLine, storable, type Download } from "./downloads";

it("updates one Chromium download through progress and completion with its PDF filename", () => {
  let list: Download[] = [];
  const ctx = { now: 1, id: () => "row", wvId: "cr-page" };
  const base = { downloadId: "download-uuid", url: "https://files.example/uuid", suggestedFilename: "report.pdf" };
  list = applyDownload(list, { ...base, state: "started" }, ctx);
  list = applyDownload(list, { downloadId: base.downloadId, state: "progress", receivedBytes: 1_200_000, totalBytes: 4_000_000 }, ctx);
  expect(statusLine(list[0], 2)).toBe("1.2 MB / 4.0 MB");
  list = applyDownload(list, { ...base, state: "progress", receivedBytes: 3_000_000, totalBytes: 4_000_000 }, ctx);
  list = applyDownload(list, { downloadId: base.downloadId, state: "completed", path: "/Downloads/raw-uuid", receivedBytes: 4_000_000 }, ctx);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ downloadId: "download-uuid", wvId: "cr-page", name: "report.pdf", state: "completed", receivedBytes: 4_000_000, totalBytes: 4_000_000 });
  expect(canOpenInReader(list[0])).toBe(true);
});

it("keeps concurrent downloads of one URL separate by downloadId", () => {
  const ctx = { now: 1, id: () => Math.random().toString() };
  let rows = applyDownload([], { downloadId: "one", state: "started", url: "same" }, ctx);
  rows = applyDownload(rows, { downloadId: "two", state: "started", url: "same" }, ctx);
  rows = applyDownload(rows, { downloadId: "one", state: "failed" }, ctx);
  expect(rows).toHaveLength(2); expect(rows.find((d) => d.downloadId === "one")?.state).toBe("failed");
  expect(rows.find((d) => d.downloadId === "two")?.state).toBe("started");
});

it("uses a final path basename when a WebKit download has no suggested filename", () => {
  const ctx = { now: 1, id: () => "row", wvId: "webkit" };
  let rows = applyDownload([], { state: "started", url: "https://x/uuid" }, ctx);
  rows = applyDownload(rows, { state: "completed", url: "https://x/uuid", path: "/Downloads/report.pdf" }, ctx);
  expect(rows).toHaveLength(1); expect(canOpenInReader(rows[0])).toBe(true);
});

it("offers Reader for a finished PDF, never for a private tab's: Reader keeps a copy", () => {
  const d: Download = { id: "d", name: "a.pdf", url: "https://a.example/a.pdf", path: "/d/a.pdf", state: "completed", startedAt: 1 };
  expect(canOpenInReader(d)).toBe(true);
  expect(canOpenInReader({ ...d, private: true })).toBe(false);
});

it("names the tab a PDF was downloaded in when opening it in Reader (Kin), never a private tab", () => {
  const d: Download = { id: "d1", name: "paper.pdf", url: "https://example.org/paper.pdf", path: "/w/paper.pdf", state: "completed", startedAt: 1, tabId: "t7" };
  expect(downloadOpenData(d)).toEqual({ path: "/w/paper.pdf", mime: "application/pdf", kinFrom: "t7", source: { kind: "page", url: "https://example.org/paper.pdf" } });
  expect(downloadOpenData({ ...d, private: true, pageUrl: "https://example.org/" })).toEqual({ path: "/w/paper.pdf", mime: "application/pdf" });
  expect(downloadOpenData({ ...d, tabId: undefined })).toEqual({ path: "/w/paper.pdf", mime: "application/pdf", source: { kind: "page", url: "https://example.org/paper.pdf" } });
});

it("names where a PDF is from by its own address without session fields, else by the page it was on, else not at all", () => {
  const from = (url: string, pageUrl?: string) => downloadOpenData({ id: "d", name: "a.pdf", url, path: "/w/a.pdf", state: "completed", startedAt: 1, ...(pageUrl ? { pageUrl } : {}) }).source;
  expect(from("https://me:pw@files.example/a.pdf?v=2&X-Amz-Signature=s&token=t#page=3")).toEqual({ kind: "page", url: "https://files.example/a.pdf?v=2" });
  expect(from("blob:https://app.example/1", "https://app.example/report?utm_source=x")).toEqual({ kind: "page", url: "https://app.example/report" });
  expect(from(`https://files.example/${"a".repeat(1978)}`, "https://app.example/")).toEqual({ kind: "page", url: "https://app.example/" });
  expect(from("data:application/pdf;base64,AA")).toBeUndefined();
});

it("does not associate a WebKit completion at a different known path with a pending copy of the same URL", () => {
  let id = 0;
  const ctx = { now: 1, id: () => `fixture-${++id}`, wvId: "webkit" };
  const url = "https://files.example/report.pdf";
  const running = applyDownload([], { state: "started", url, path: "/Downloads/report.pdf" }, ctx);
  const rows = applyDownload(running, { state: "completed", url, path: "/Downloads/report-copy.pdf" }, ctx);
  expect(rows.map(d => [d.id, d.path, d.state])).toEqual([
    ["fixture-2", "/Downloads/report-copy.pdf", "completed"],
    ["fixture-1", "/Downloads/report.pdf", "started"],
  ]);
});

it("keeps an older active download visible and controllable when newer downloads fill the list", () => {
  const active = { downloadId: "still-running", suggestedFilename: "large.bin" };
  const ctx = { now: 1, id: () => "active-row", wvId: "fixture-page" };
  let list = applyDownload([], { ...active, state: "started" }, ctx);
  for (let i = 0; i < MAX_DOWNLOADS; i++) {
    const downloadId = `finished-${i}`;
    list = applyDownload(list, { downloadId, state: "completed" }, { ...ctx, id: () => downloadId });
  }
  expect(list).toHaveLength(MAX_DOWNLOADS);
  expect(list.at(-1)).toMatchObject({ id: "active-row", state: "started" });
  expect(list.some(row => row.id === "finished-0")).toBe(false);
  list = applyDownload(list, { ...active, state: "progress", receivedBytes: 500 }, ctx);
  expect(list.filter(row => row.downloadId === active.downloadId)).toEqual([
    expect.objectContaining({ id: "active-row", state: "started", receivedBytes: 500 }),
  ]);
});

it("keeps a newly reported completion and every running transfer while bounding saved history", () => {
  const list: Download[] = Array.from({ length: MAX_DOWNLOADS }, (_, i) => ({
    id: `active-${i}`, name: `active-${i}`, url: "", startedAt: 1, state: "started",
  }));
  const next = applyDownload(list, { downloadId: "new-completion", state: "completed" }, { now: 2, id: () => "new-row" });
  expect(next).toHaveLength(MAX_DOWNLOADS + 1);
  expect(next[0]).toMatchObject({ id: "new-row", state: "completed" });
  expect(next.filter(row => row.state === "started")).toEqual(list);
  const saved = storable(next);
  expect(saved).toHaveLength(MAX_DOWNLOADS);
  expect(saved[0]).toMatchObject({ id: "new-row", state: "completed" });
  expect(saved.some(row => row.state === "started")).toBe(false);
});

it("matches a WebKit completion to its page when two pages chose the same destination", () => {
  const first = { now: 1, id: () => "first", wvId: "older-page", tabId: "older-tab" };
  const second = { now: 2, id: () => "second", wvId: "newer-page", tabId: "newer-tab" };
  const path = "/Downloads/report.pdf";
  const start = { state: "started" as const, path };
  let rows = applyDownload([], { ...start, url: "https://files.example/older.pdf" }, first);
  rows = applyDownload(rows, { ...start, url: "https://files.example/newer.pdf" }, second);
  rows = applyDownload(rows, { state: "completed", path }, { ...first, now: 3 });
  expect(rows.map(d => [d.id, d.state, d.wvId, d.tabId])).toEqual([
    ["second", "started", "newer-page", "newer-tab"],
    ["first", "completed", "older-page", "older-tab"],
  ]);
});

it("keeps exact-path correlation when a shared WebKit store reports the completion on another page", () => {
  const first = { now: 1, id: () => "first", wvId: "page-at-start" };
  const path = "/Downloads/report.pdf";
  const rows = applyDownload([], { state: "started", path }, first);
  const next = applyDownload(rows, { state: "completed", path }, { ...first, now: 2, wvId: "page-at-finish" });
  expect(next).toHaveLength(1);
  expect(next[0]).toMatchObject({ id: "first", state: "completed" });
});

it("a size just under a megabyte is never shown as 1000.0 KB", () => {
  const row = (receivedBytes: number): Download => ({ id: "d1", name: "a.zip", url: "https://example.com/a.zip", state: "started", startedAt: 0, receivedBytes });
  expect(statusLine(row(999_949), 0)).toBe("999.9 KB");
  expect(statusLine(row(999_950), 0)).toBe("1.0 MB");
  expect(statusLine(row(999_999), 0)).toBe("1.0 MB");
  expect(statusLine(row(1_000_000), 0)).toBe("1.0 MB");
  expect(statusLine(row(999_900_000), 0)).toBe("999.9 MB");
  expect(statusLine(row(999_950_000), 0)).toBe("1.0 GB");
  expect(statusLine(row(4_700_000_000), 0)).toBe("4.7 GB");
});

const RLO = "\u202e";

it("shows the name a download is saved under: hidden and right-to-left characters are taken out", () => {
  const ctx = { now: 1, id: () => "row", wvId: "cr-page" };
  const rows = applyDownload([], { downloadId: "d", state: "started", url: "https://files.example/x", suggestedFilename: `photo${RLO}gpj.exe` }, ctx);
  expect(rows[0]?.name).toBe("photogpj.exe");
  expect(cleanName("in\u200bvoice\ufeff.pdf")).toBe("invoice.pdf");
  expect(cleanName("a\u2066b\u2069c\u0007")).toBe("abc");
  // joiners stay (emoji need them); other scripts are untouched
  expect(cleanName("👨\u200d👩 résumé.pdf")).toBe("👨\u200d👩 résumé.pdf");
  // a name that is only hidden characters falls back to the path, then the address, then a plain word
  expect(applyDownload([], { state: "started", url: "https://x.example/files/tax%20form.pdf", suggestedFilename: `${RLO}\u200b` }, ctx)[0]?.name).toBe("tax form.pdf");
  expect(applyDownload([], { state: "started", suggestedFilename: RLO }, ctx)[0]?.name).toBe("Download");
});

it("says so when a name hid characters, and when a program is dressed as a document", () => {
  const row = (name: string, suggestedFilename?: string) => ({ name, ...(suggestedFilename ? { suggestedFilename } : {}) });
  expect(nameWarning(row("report.pdf"))).toBe("");
  expect(nameWarning(row("archive.tar.gz"))).toBe("");
  expect(nameWarning(row("setup.exe"))).toBe("");
  expect(nameWarning(row("invoice.pdf.exe"))).toBe("Looks like a .pdf file, but it is a .exe program.");
  expect(nameWarning(row("Holiday.JPG.SCR"))).toBe("Looks like a .jpg file, but it is a .scr program.");
  expect(nameWarning(row("invoice.pdf  .exe"))).toContain(".exe program");
  expect(nameWarning(row("invoice.pdf (1).exe"))).toContain(".exe program");
  expect(nameWarning(row("notes.exe.pdf"))).toBe("");
  expect(nameWarning(row("photogpj.exe", `photo${RLO}gpj.exe`))).toBe("Hidden characters were taken out of the name.");
  expect(nameWarning(row("doc.pdf.exe", `doc.pdf${RLO}.exe`))).toBe("Hidden characters were taken out of the name. Looks like a .pdf file, but it is a .exe program.");
});

it("keeps the desktop's word that it took hidden characters out of a name, to the finished row", () => {
  const ctx = { now: 1, id: () => "row", wvId: "webkit" };
  const path = "/Users/me/Downloads/photogpj.exe";
  // The system engine sends only the clean name, so the flag is what tells the row characters were taken out.
  let rows = applyDownload([], { state: "started", url: "https://files.example/x", path, filename: "photogpj.exe", nameCleaned: true }, ctx);
  rows = applyDownload(rows, { state: "completed", url: "https://files.example/x", path }, ctx);
  expect(rows[0]).toMatchObject({ name: "photogpj.exe", state: "completed" });
  expect(nameWarning({ ...rows[0], name: rows[0]?.name ?? "" })).toBe("Hidden characters were taken out of the name.");
  const plain = applyDownload([], { state: "started", url: "https://files.example/y", path: "/Users/me/Downloads/y.jpg", filename: "y.jpg" }, ctx);
  expect(nameWarning({ ...plain[0], name: plain[0]?.name ?? "" })).toBe("");
});

it("says which host a download came from, never for a private one", () => {
  expect(sourceLine({ url: "https://files.example/a.pdf", pageUrl: "https://files.example/list" })).toBe("From files.example");
  expect(sourceLine({ url: "https://www.files.example:8443/a.pdf" })).toBe("From files.example:8443");
  expect(sourceLine({ url: "https://cdn.example/a.zip", pageUrl: "https://news.example/story" })).toBe("From cdn.example, found on news.example");
  // a blob or data link has no host of its own: the page it was made on, or the blob's own origin
  expect(sourceLine({ url: "blob:https://app.example/1234", pageUrl: "https://app.example/export" })).toBe("From app.example");
  expect(sourceLine({ url: "blob:https://app.example/1234" })).toBe("From app.example");
  expect(sourceLine({ url: "data:text/plain,hi", pageUrl: "https://notes.example/p" })).toBe("From notes.example");
  expect(sourceLine({ url: "data:text/plain,hi" })).toBe("");
  expect(sourceLine({ url: "" })).toBe("");
  expect(sourceLine({ url: "https://files.example/a.pdf", private: true })).toBe("");
});

it("a file another window was downloading is no longer said to run there once this one is told how it ended", () => {
  const there: Download = { id: "d", downloadId: "n", name: "a.zip", url: "https://a.example/a.zip", state: "failed", startedAt: 1, runningAt: 2 };
  expect(applyDownload([there], { downloadId: "n", state: "completed" }, { now: 5, id: () => "x" })[0]).not.toHaveProperty("runningAt");
});
