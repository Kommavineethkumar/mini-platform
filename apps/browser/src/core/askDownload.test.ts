import { describe, expect, it } from "vitest";
import { ASK_ANCHOR_FRESH_MS } from "./askAnchor";
import { DOWNLOAD_GLYPH, downloadButtonHolds, downloadButtonRequest, sameControlBox, DOWNLOAD_FROMS_PER_PAGE, DOWNLOAD_PRESS_MS, MAX_DOWNLOAD_FROMS, downloadFromLine, downloadLookFrom, downloadNote, downloadsStartedFrom, endDownloadFroms, noteDownloadIn, MAX_DOWNLOAD_ORIGINS, downloadOriginLine, endDownloadOrigins, noteDownloadOriginIn } from "./askDownload";

const used = (name: string) => ({ kind: "element" as const, name });
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const page = "https://files.example/q3";
const entry = (over: Partial<Parameters<typeof noteDownloadIn>[1]> = {}) => ({ rowId: "d1", tabId: "t1", name: "report.pdf", pageUrl: page, anchor: used("Download"), agent: false, private: false, ...over });

describe("the download note", () => {
  it("names the control the person used and the page", () => {
    expect(downloadNote({ name: "report.pdf", page: "files.example", anchor: used("Download"), agent: false }))
      .toBe("Downloading report.pdf, from “Download” on files.example.");
  });
  it("says when the agent used it", () => {
    expect(downloadNote({ name: "export.csv", page: "shop.example", anchor: used("Export"), agent: true }))
      .toBe("shop.example started downloading export.csv when the agent used “Export”.");
  });
  it("names an unnamed control plainly", () => {
    expect(downloadNote({ name: "a.zip", page: "files.example", anchor: used(""), agent: false })).toBe("Downloading a.zip, from a control on files.example.");
  });
  it("says Mini couldn't tell, without blaming the page, when nothing or only a frame was found", () => {
    expect(downloadNote({ name: "setup.exe", page: "news.example", anchor: null, agent: false })).toBe("Downloading setup.exe. Mini couldn't tell what started it.");
    expect(downloadNote({ name: "setup.exe", page: "news.example", anchor: { kind: "frame", name: "" }, agent: true })).toBe("Downloading setup.exe. Mini couldn't tell what started it.");
  });
});

describe("how far back a press counts", () => {
  it("reaches DOWNLOAD_PRESS_MS before the download, once identifyEarly adds its own window", () => {
    const at = 100_000;
    expect(at - downloadLookFrom(at) + ASK_ANCHOR_FRESH_MS).toBe(DOWNLOAD_PRESS_MS);
  });
});

describe("where a download came from", () => {
  it("keeps the control as a label, with who used it", () => {
    const a = noteDownloadIn([], entry(), 5);
    expect(a).toEqual([{ rowId: "d1", tabId: "t1", name: "report.pdf", pageUrl: page, at: 5, from: { kind: "control", name: "Download" } }]);
    expect(downloadFromLine(must(a[0]))).toBe("report.pdf, started when you used “Download”");
    const b = noteDownloadIn([], entry({ agent: true, anchor: used("Export") }), 6);
    expect(downloadFromLine(must(b[0]))).toBe("report.pdf, started when the agent used “Export”");
  });
  it("says so when nothing was found", () => {
    const a = noteDownloadIn([], entry({ anchor: null }), 5);
    expect(must(a[0]).from).toBeUndefined();
    expect(downloadFromLine(must(a[0]))).toBe("report.pdf. Mini couldn't tell what started it.");
  });
  it("keeps nothing for a private tab, without a row, or for a page that is not on the web", () => {
    const none: never[] = [];
    expect(noteDownloadIn(none, entry({ private: true }), 5)).toBe(none);
    expect(noteDownloadIn(none, entry({ rowId: "" }), 5)).toBe(none);
    expect(noteDownloadIn(none, entry({ pageUrl: "mini://newtab" }), 5)).toBe(none);
    expect(noteDownloadIn(none, entry({ pageUrl: "" }), 5)).toBe(none);
  });
  it("replaces the entry for the same row, and keeps at most a few per page and the newest overall", () => {
    let a = noteDownloadIn([], entry({ anchor: null }), 1);
    a = noteDownloadIn(a, entry(), 2);
    expect(a).toHaveLength(1);
    expect(must(a[0]).from).toEqual({ kind: "control", name: "Download" });
    for (let i = 0; i < DOWNLOAD_FROMS_PER_PAGE + 3; i++) a = noteDownloadIn(a, entry({ rowId: `p${i}` }), 10 + i);
    expect(downloadsStartedFrom(a, { id: "t1", url: page })).toHaveLength(DOWNLOAD_FROMS_PER_PAGE);
    expect(a.at(-1)?.rowId).toBe(`p${DOWNLOAD_FROMS_PER_PAGE + 2}`);
    for (let i = 0; i < MAX_DOWNLOAD_FROMS + 5; i++) a = noteDownloadIn(a, entry({ rowId: `n${i}`, tabId: `t${i + 2}` }), 100 + i);
    expect(a).toHaveLength(MAX_DOWNLOAD_FROMS);
  });
  it("is listed only for the tab and page it started on, never on a private tab", () => {
    const a = noteDownloadIn([], entry(), 1);
    expect(downloadsStartedFrom(a, { id: "t1", url: page })).toHaveLength(1);
    expect(downloadsStartedFrom(a, { id: "t1", url: "https://files.example/q4" })).toEqual([]);
    expect(downloadsStartedFrom(a, { id: "t2", url: page })).toEqual([]);
    expect(downloadsStartedFrom(a, { id: "t1", url: page, private: true })).toEqual([]);
  });
  it("goes when its tab closes or leaves the page, and stays the same array otherwise", () => {
    const a = noteDownloadIn([], entry(), 1);
    expect(endDownloadFroms(a, [{ id: "t1", url: page }])).toBe(a);
    expect(endDownloadFroms(a, [{ id: "t1", url: "https://files.example/other" }])).toEqual([]);
    expect(endDownloadFroms(a, [])).toEqual([]);
    expect(endDownloadFroms([], [])).toEqual([]);
  });
});

describe("round sixty: the from line in the Downloads list", () => {
  const o = (over: Partial<Parameters<typeof noteDownloadOriginIn>[1]> = {}) => ({ rowId: "d1", pageUrl: "https://www.files.example/q3?k=1", anchor: used("Download"), agent: false, private: false, ...over });

  it("keeps the page's host and what was used, by the list's row", () => {
    expect(noteDownloadOriginIn([], o(), 5)).toEqual([{ rowId: "d1", page: "files.example", at: 5, from: { kind: "control", name: "Download" } }]);
    expect(noteDownloadOriginIn([], o({ anchor: null }), 5)).toEqual([{ rowId: "d1", page: "files.example", at: 5 }]);
    expect(noteDownloadOriginIn([], o({ agent: true, anchor: used("Export") }), 5)[0]?.from).toEqual({ kind: "control", name: "Export", agent: true });
  });

  it("keeps nothing for a private tab, without a row or without a web page", () => {
    const none: ReturnType<typeof noteDownloadOriginIn> = [];
    expect(noteDownloadOriginIn(none, o({ private: true }), 1)).toBe(none);
    expect(noteDownloadOriginIn(none, o({ rowId: "" }), 1)).toBe(none);
    expect(noteDownloadOriginIn(none, o({ pageUrl: "mini://newtab" }), 1)).toBe(none);
    expect(noteDownloadOriginIn(none, o({ pageUrl: "file:///tmp/a.html" }), 1)).toBe(none);
  });

  it("replaces an entry for the same row and keeps at most the list's length", () => {
    const a = noteDownloadOriginIn(noteDownloadOriginIn([], o(), 1), o({ anchor: null }), 2);
    expect(a).toHaveLength(1);
    expect(a[0]?.from).toBeUndefined();
    let many: ReturnType<typeof noteDownloadOriginIn> = [];
    for (let i = 0; i < MAX_DOWNLOAD_ORIGINS + 5; i++) many = noteDownloadOriginIn(many, o({ rowId: `d${i}` }), i);
    expect(many).toHaveLength(MAX_DOWNLOAD_ORIGINS);
    expect(many[0]?.rowId).toBe("d5");
  });

  it("forgets rows that left the list and keeps the same array when none did", () => {
    const a = noteDownloadOriginIn(noteDownloadOriginIn([], o(), 1), o({ rowId: "d2" }), 2);
    expect(endDownloadOrigins(a, ["d1", "d2", "d3"])).toBe(a);
    expect(endDownloadOrigins(a, ["d2"]).map((x) => x.rowId)).toEqual(["d2"]);
    expect(endDownloadOrigins(a, [])).toEqual([]);
  });

  it("words the line for the person, the agent, and when Mini couldn't tell", () => {
    expect(downloadOriginLine({ page: "files.example", from: { kind: "control", name: "Download" } })).toBe("From “Download” on files.example");
    expect(downloadOriginLine({ page: "files.example", from: { kind: "control", name: "Export", agent: true } })).toBe("From files.example, when the agent used “Export”");
    expect(downloadOriginLine({ page: "files.example" })).toBe("From files.example. Mini couldn't tell what started it.");
    expect(downloadOriginLine({ page: "files.example", from: { kind: "control", name: "" } })).toBe("From a control on files.example");
  });
});

describe("the mark on the control that started a download (round sixty-two)", () => {
  const entry = { rowId: "d1", tabId: "t1", name: "report.pdf", pageUrl: "https://files.example/q3", at: 1 };

  it("keeps the chip only while site information lists the download on that tab and page", () => {
    expect(downloadButtonHolds([entry], { rowId: "d1", tabId: "t1", pageUrl: "https://files.example/q3" })).toBe(true);
    expect(downloadButtonHolds([entry], { rowId: "d1", tabId: "t1", pageUrl: "https://files.example/q4" })).toBe(false);
    expect(downloadButtonHolds([entry], { rowId: "d1", tabId: "t2", pageUrl: "https://files.example/q3" })).toBe(false);
    expect(downloadButtonHolds([entry], { rowId: "d2", tabId: "t1", pageUrl: "https://files.example/q3" })).toBe(false);
    expect(downloadButtonHolds([], { rowId: "d1", tabId: "t1", pageUrl: "https://files.example/q3" })).toBe(false);
  });

  it("names the chip by the row, and draws Mini's download glyph", () => {
    expect(downloadButtonRequest("d1")).toBe("download:d1");
    expect(DOWNLOAD_GLYPH).toBe("M8 2.4v8M4.6 7.4L8 10.8l3.4-3.4M2.8 13.4h10.4");
  });

  it("counts two boxes as one control only when they sit within a few pixels", () => {
    const b = { x: 10, y: 10, w: 80, h: 24 };
    expect(sameControlBox(b, { x: 12, y: 9, w: 81, h: 24 })).toBe(true);
    expect(sameControlBox(b, { x: 10, y: 50, w: 80, h: 24 })).toBe(false);
    expect(sameControlBox(b, undefined)).toBe(false);
  });
});
