import { describe, expect, it } from "vitest";
import { runReceipt } from "../src/core/rewind-files";
import { receiptWhat, receiptWords } from "../src/ui/RunReceipt";
import type { FileSnapshot } from "../src/core/types";

const snap = (o: Partial<FileSnapshot>): FileSnapshot => ({ action: "editor.write.v1", app: "dev.mini.editor", path: "a.ts", existed: true, at: 1, ...o });

describe("runReceipt", () => {
  it("counts files and lines, using the first before and the last after for a file written twice", () => {
    const r = runReceipt([
      snap({ beforeContent: "a\nb", afterContent: "a\nc", at: 1 }),
      snap({ beforeContent: "a\nc", afterContent: "a\nc\nd", at: 2 }),
      snap({ path: "new.ts", existed: false, afterContent: "x\ny", at: 3 }),
    ]);
    expect(r).toEqual({ files: 2, lines: { added: 4, removed: 1 } });
  });

  it("gives only the file count when a copy was stored shortened", () => {
    expect(runReceipt([snap({ beforeContent: "a", afterContent: "b", truncated: true })])).toEqual({ files: 1 });
    expect(runReceipt([snap({ beforeContent: "a", afterContent: "b", afterRef: "snap:r:1:after" })])).toEqual({ files: 1 });
  });
});

describe("receiptWhat", () => {
  const note = (id: string) => snap({ action: "notes.create.v1", app: "dev.mini.notes", path: undefined, id, existed: false });
  it("names what the run changed: files, notes, or both, singular and plural", () => {
    expect(receiptWhat([note("n1")])).toBe("1 note");
    expect(receiptWhat([note("n1"), note("n1"), note("n2")])).toBe("2 notes");
    expect(receiptWhat([snap({}), snap({ at: 2 })])).toBe("1 file");
    expect(receiptWhat([snap({}), snap({ path: "b.ts" })])).toBe("2 files");
    expect(receiptWhat([snap({}), note("n1")])).toBe("1 file and 1 note");
  });
});

describe("receiptWords", () => {
  const note = (id: string): FileSnapshot => ({ action: "notes.create.v1", app: "notes", id, existed: false, at: 1 });
  it("names what Undo puts back as the receipt names it, singular or plural", () => {
    expect(receiptWords([note("n1")], 1)).toMatchObject({ these: "this note", since: "Notes" });
    expect(receiptWords([note("n1")], 1).counted(1)).toBe("1 note");
    const two = receiptWords([note("n1"), note("n2")], 2);
    expect([two.these, two.counted(2), two.noun(1), two.since]).toEqual(["these 2 notes", "2 notes", "note", "Notes"]);
    const files = receiptWords([snap({}), snap({ path: "b.ts" })], 2);
    expect([files.these, files.counted(2), files.since]).toEqual(["these 2 files", "2 files", "Files"]);
    const mix = receiptWords([snap({}), note("n1"), note("n2")], 3);
    expect([mix.these, mix.counted(3), mix.noun(2), mix.since]).toEqual(["the 1 file and 2 notes", "3 (1 file and 2 notes)", "changes", "Anything"]);
  });
});
