import { describe, expect, it } from "vitest";
import { runReceipt } from "../src/core/rewind-files";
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
