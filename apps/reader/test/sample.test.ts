// The sample document (sample/make.mjs): the committed file is what the script writes, and what it says about itself is true.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FsEntry } from "@mini/sdk";
// @ts-expect-error a plain script, run by hand to write the file
import { LANTERNS, makeSample } from "../sample/make.mjs";
import { loadInfo, loadOutline } from "../src/reading/extract";
import { searchModel } from "../src/reading/queries";
import { sampleBytes } from "../src/sample/sample";
import { asksForSample, folderPdfs, SAMPLE_PATH } from "../src/sample/start";
import { bytesModel } from "./pdf-node";

const committed = new Uint8Array(readFileSync(new URL("../src/sample/reading-in-mini.pdf", import.meta.url)));

describe("the sample document", () => {
  it("is what `node sample/make.mjs` writes, small, and what the build hands the app", () => {
    expect(Buffer.compare(Buffer.from(makeSample()), committed)).toBe(0);
    expect(committed.length).toBeLessThan(40_000);
    expect(Buffer.compare(sampleBytes(), committed)).toBe(0);
  });

  it("has text to select, contents, a table, and counts its own practice word right", async () => {
    const { doc, model } = await bytesModel(committed);
    if (!model) throw new Error("no text");
    expect(doc.numPages).toBe(4);
    expect(await loadInfo(doc)).toMatchObject({ title: "Reading in Mini", author: "Mini" });
    expect((await loadOutline(doc)).map((o) => [o.title, o.page])).toEqual([
      ["Find your way", 1], ["Find a word", 2], ["Make it easy on your eyes", 2], ["Keep what matters", 3], ["Read a long document in three passes", 4],
    ]);
    expect(searchModel(model, "lantern").total).toBe(LANTERNS);
    expect(searchModel(model, `Reader finds ${LANTERNS} and lists`).total).toBe(1);
    expect(model.pages[2]?.blocks.some((b) => b.type === "table")).toBe(true);
    expect(model.pages[0]?.text).toContain("tells you one thing you can do, and you can do it on that very paragraph."); // its lead is one paragraph
    expect(model.pages[0]?.text).toContain("Move the pointer to the top of the page and it comes back.");
  });

  it("opens for startWith and for the name Study and Canvas know it by, and for nothing else", () => {
    expect(asksForSample({ startWith: "sample" })).toBe(true);
    expect(asksForSample({ path: SAMPLE_PATH })).toBe(true);
    for (const p of [undefined, null, {}, { startWith: "note" }, { path: "a.pdf" }]) expect(asksForSample(p)).toBe(false);
  });
});

describe("PDFs in the workspace folder", () => {
  const entry = (name: string, mtime = 1, kind: FsEntry["kind"] = "file"): FsEntry => ({ name, kind, size: 1, mtime: mtime * 60_000 });
  const disk: Record<string, FsEntry[]> = {
    "": [entry("old.pdf", 1), entry("notes.md", 9), entry(".hidden.pdf", 9), entry("papers", 5, "dir"), entry("Documents", 9, "dir"), entry(".ssh", 9, "dir"), entry("empty", 6, "dir")],
    papers: [entry("a.pdf", 2), entry("b.PDF", 3), entry("c.pdf", 1)], empty: [],
  };
  it("lists at most three: the top of the folder first, then one folder down, newest first", async () => {
    const asked: string[] = [];
    expect(await folderPdfs(async (p) => { asked.push(p); return disk[p] ?? []; })).toEqual(["old.pdf", "papers/b.PDF", "papers/a.pdf"]);
    expect(asked).toEqual(["", "empty", "papers"]);
  });
  it("counts numbers as numbers in files that came together", async () => {
    const came = ["paper-10.pdf", "paper-2.pdf", "Paper-1.pdf"].map((name, i) => ({ ...entry(name, 7), mtime: 7 * 60_000 + 3 - i }));
    expect(await folderPdfs(async () => came)).toEqual(["Paper-1.pdf", "paper-2.pdf", "paper-10.pdf"]);
    expect((await folderPdfs(async () => [...came, entry("aaa.pdf", 6), entry("zzz.pdf", 8)]))[0]).toBe("zzz.pdf");
  });
  it("passes over a folder it cannot list, and stops once it is not wanted", async () => {
    expect(await folderPdfs(async (p) => { if (p) throw new Error("no"); return disk[""]; })).toEqual(["old.pdf"]);
    const asked: string[] = [];
    await folderPdfs(async (p) => { asked.push(p); return disk[p] ?? []; }, () => false);
    expect(asked).toEqual([""]);
  });
});
