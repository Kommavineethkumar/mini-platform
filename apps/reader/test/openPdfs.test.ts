// Open PDFs as sidebar rows, the rules (src/openPdfs.ts): what a view tells of itself, and which row a pinned PDF has.
import { describe, expect, it } from "vitest";
import { openItemId } from "@mini/sdk/openItems";
import type { SidebarEntry } from "@mini/types";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { movedPins, NO_ROW, OPEN_PREFIX, openRow, pinRows } from "../src/openPdfs";
import type { Status } from "../src/session";

const doc = (status: Status, path = "papers/a.pdf", title = "Attention") => ({ status, path, name: "a.pdf", title });
const row = (id: string, over: Partial<SidebarEntry> = {}): SidebarEntry => ({ id, kind: "item", title: id, lastActiveAt: 1, ...over });
const held = (by: string) => ({ state: { active: true }, ownerInstance: by });

describe("what a view shows", () => {
  it("is a row for a workspace PDF, by its title and folder", () => {
    expect(openRow(doc("ready"), true, false, null)).toEqual({ key: "papers/a.pdf", title: "Attention", subtitle: "papers" });
    expect(openRow(doc("password", "a.pdf", " "), true, false, null)).toEqual({ key: "a.pdf", title: "a.pdf", subtitle: "Workspace folder" });
  });
  it("is nothing with no PDF open, or one that would not open", () => {
    expect(openRow(doc("idle", ""), false, undefined, null)).toBeNull();
    expect(openRow(doc("error"), true, false, null)).toBeNull();
  });
  it("is taken, with no row, by a file from the computer, another workspace's, a pinned one and one still opening", () => {
    expect(openItemId(OPEN_PREFIX, NO_ROW.key)).toBeNull();
    expect(openRow(doc("ready", ""), false, undefined, null)).toBe(NO_ROW);
    expect(openRow(doc("ready"), false, false, null)).toBe(NO_ROW);
    expect(openRow(doc("ready"), true, true, null)).toBe(NO_ROW);
    expect(openRow(doc("loading"), true, false, "b.pdf")).toBe(NO_ROW);
    expect(openRow(doc("ready"), true, undefined, null)).toBe(NO_ROW);
  });
  it("keeps its row while the same PDF loads again or its pin is checked", () => {
    expect(openRow(doc("loading"), true, false, "papers/a.pdf")?.key).toBe("papers/a.pdf");
    expect(openRow(doc("ready"), true, undefined, "papers/a.pdf")?.key).toBe("papers/a.pdf");
  });
});

describe("a pinned PDF's row", () => {
  it("says which view shows it, and is the PDF's only row", () => {
    const { entries, drop } = pinRows([row("a.pdf"), row("b.pdf"), row("c.pdf"), row("d.pdf")],
      [row("open:a.pdf", held("v1")), row("b.pdf", held("v2")), row("c.pdf", held("v1")), row("open:d.pdf", held("v3")), row("open:e.pdf")], "a.pdf", "v1");
    expect(entries.map((e) => [e.id, e.state, e.ownerInstance])).toEqual([
      ["a.pdf", { active: true }, "v1"], ["b.pdf", { active: true }, "v2"], ["c.pdf", {}, ""], ["d.pdf", { active: true }, "v3"],
    ]);
    expect(drop).toEqual(["open:a.pdf", "open:d.pdf"]);
  });
  it("leaves an open row to another view that shows a PDF whose pin was given up", () => {
    const { open } = pinRows([], [row("papers/a.pdf", { title: "A", actions: [{ id: "unpin", label: "Unpin" }], ...held("v2") }), row("b.pdf"), row("c.pdf", held("v1"))], "c.pdf", "v1");
    expect(open).toEqual([{ id: "open:papers/a.pdf", kind: "item", title: "A", subtitle: "papers", lastActiveAt: 1, ...held("v2") }]);
  });
  it("is said again only when this view shows another PDF than it says", () => {
    const rows = [row("a.pdf", held("v1")), row("b.pdf"), row("c.pdf", held("v2")), row("open:x.pdf", held("v1"))];
    expect(movedPins(rows, "b.pdf", "v1").map((e) => [e.id, e.state, e.ownerInstance])).toEqual([["a.pdf", {}, ""], ["b.pdf", { active: true }, "v1"]]);
    expect(movedPins(rows, "a.pdf", "v1")).toEqual([]);
  });
});

it("asks for the sidebar privately, with the plus that opens a PDF", () => {
  const { capabilities } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../manifest.json"), "utf8")) as { capabilities: { id: string }[] };
  expect(capabilities.find((c) => c.id === "shell.sidebar")).toMatchObject({ privacy: "private", create: "Open a PDF", reason: expect.stringContaining("have open") });
});
