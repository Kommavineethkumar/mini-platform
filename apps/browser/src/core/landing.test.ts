// Downloads land (browse.html#downloads-land), the pure half: which download just landed, what the shelf holds, and what a card
// carries when dragged (the file's location, never the address it came from).
import { describe, expect, it } from "vitest";
import type { Download } from "./downloads";
import { DOWNLOAD_MIME, MAX_HIDDEN, MAX_LANDED, SHELF_MAX, addLanded, cardLine, dragPayload, fileUrl, hideOnShelf, justLanded, kindOf, landable, liveLanded, readHidden, shelfOf } from "./landing";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const dl = (id: string, over: Partial<Download> = {}): Download => ({
  id, name: `${id}.pdf`, url: `https://files.example/${id}.pdf?token=secret`, state: "completed", startedAt: NOW - 5000, endedAt: NOW - 1000, path: `/Users/me/Downloads/${id}.pdf`, ...over,
});

describe("justLanded", () => {
  it("finds the row that became completed", () => {
    const before = [dl("a", { state: "started", endedAt: undefined })];
    const after = [dl("a")];
    expect(justLanded(before, after)?.id).toBe("a");
  });
  it("lands a row that arrives already completed (WebKit may send only the end)", () => {
    expect(justLanded([], [dl("a")])?.id).toBe("a");
  });
  it("never lands twice, nor a failed, cancelled or blocked download", () => {
    expect(justLanded([dl("a")], [dl("a", { endedAt: NOW })])).toBeNull();
    expect(justLanded([], [dl("a", { state: "failed" })])).toBeNull();
    expect(justLanded([], [dl("a", { state: "cancelled" })])).toBeNull();
    expect(justLanded([], [dl("a", { blocked: true })])).toBeNull();
    expect(justLanded([dl("a", { state: "started" })], [dl("a", { state: "started", receivedBytes: 10 })])).toBeNull();
  });
  it("landable is completed and not blocked", () => {
    expect(landable(dl("a"))).toBe(true);
    expect(landable(dl("a", { blocked: true }))).toBe(false);
    expect(landable(undefined)).toBe(false);
  });
});

describe("the landed row", () => {
  it("puts the newest first and keeps at most MAX_LANDED", () => {
    let l: string[] = [];
    for (const id of ["a", "b", "c", "d"]) l = addLanded(l, id);
    expect(l).toEqual(["d", "c", "b"]);
    expect(l).toHaveLength(MAX_LANDED);
    expect(addLanded(["a", "b"], "b")).toEqual(["b", "a"]);
  });
  it("drops cards whose row left the list", () => {
    expect(liveLanded(["a", "b"], [dl("b")])).toEqual(["b"]);
  });
});

describe("the shelf", () => {
  it("is recent finished downloads, newest first, without removed ones", () => {
    const list = [dl("old", { endedAt: NOW - 8 * DAY }), dl("a", { endedAt: NOW - 3000 }), dl("b", { endedAt: NOW - 2000 }), dl("f", { state: "failed" }), dl("x", { blocked: true }), dl("h")];
    expect(shelfOf(list, ["h"], NOW).map((d) => d.id)).toEqual(["b", "a"]);
  });
  it("holds at most SHELF_MAX", () => {
    const list = Array.from({ length: 12 }, (_, i) => dl(`d${i}`, { endedAt: NOW - i * 1000 }));
    expect(shelfOf(list, [], NOW)).toHaveLength(SHELF_MAX);
  });
  it("remembers removals by id only, forgets ids no longer listed, and never remembers a private row", () => {
    const list = [dl("a"), dl("b"), dl("p", { private: true })];
    expect(hideOnShelf(["gone", "a"], "b", list)).toEqual(["b", "a"]);
    expect(hideOnShelf([], "p", list)).toEqual([]);
    const many = Array.from({ length: MAX_HIDDEN + 5 }, (_, i) => dl(`d${i}`));
    let hidden: string[] = [];
    for (const d of many) hidden = hideOnShelf(hidden, d.id, many);
    expect(hidden).toHaveLength(MAX_HIDDEN);
  });
  it("reads a stored removal list defensively", () => {
    expect(readHidden(["a", 3, "", null, "b"])).toEqual(["a", "b"]);
    expect(readHidden("a")).toEqual([]);
    expect(readHidden(undefined)).toEqual([]);
  });
});

describe("dragging a card", () => {
  it("carries the location as a file URL, as text and for Mini apps, never the source address", () => {
    const p = dragPayload(dl("report q3", { name: "report q3.pdf", path: "/Users/me/Downloads/report q3.pdf" }))!;
    expect(p["text/uri-list"]).toBe("file:///Users/me/Downloads/report%20q3.pdf");
    expect(p["text/plain"]).toBe("/Users/me/Downloads/report q3.pdf");
    expect(JSON.parse(p[DOWNLOAD_MIME]!)).toEqual({ name: "report q3.pdf", path: "/Users/me/Downloads/report q3.pdf" });
    expect(Object.values(p).join(" ")).not.toContain("files.example");
    expect(Object.values(p).join(" ")).not.toContain("token");
  });
  it("has nothing to carry without a saved path, or for a blocked or unfinished file", () => {
    expect(dragPayload(dl("a", { path: undefined }))).toBeNull();
    expect(dragPayload(dl("a", { blocked: true }))).toBeNull();
    expect(dragPayload(dl("a", { state: "started" }))).toBeNull();
    expect(dragPayload(dl("a", { path: "relative/a.pdf" }))).toBeNull();
  });
  it("writes Windows and POSIX paths as file URLs and refuses odd ones", () => {
    expect(fileUrl("C:\\Users\\me\\Downloads\\a#1.pdf")).toBe("file:///C:/Users/me/Downloads/a%231.pdf");
    expect(fileUrl("/tmp/a.zip")).toBe("file:///tmp/a.zip");
    expect(fileUrl("a.zip")).toBeNull();
    expect(fileUrl("/tmp/a\nb")).toBeNull();
    expect(fileUrl("")).toBeNull();
  });
});

describe("what a card says", () => {
  it("names the size, the site and a private download", () => {
    expect(cardLine(dl("a", { totalBytes: 18_200_000 }))).toBe("18.2 MB · from files.example");
    expect(cardLine(dl("a", { url: "https://www.example.org/x", totalBytes: 640_000, private: true }))).toBe("640 KB · from example.org · Private");
    expect(cardLine(dl("a", { url: "" }))).toBe("Downloaded");
    expect(cardLine(dl("a", { totalBytes: 18_200_000 }), 1000, true), "the line below says where it is from").toBe("18.2 MB");
  });
  it("shows the extension as its kind", () => {
    expect(kindOf("crossings-2026.csv")).toBe("CSV");
    expect(kindOf("README")).toBe("FILE");
  });
});
