// Changes since your last commit (Labs, `labsGitChanges`): a part of a unified patch as rows of the Diff view. The patch itself is
// read by the kit's `gitPatch`, which Files uses too.
import { type FilePatch, noCr } from "@mini/kit/src/gitPatch";
import type { DiffRow } from "../diff";

export { type FilePatch, type PatchHunk, type PatchLine, type PathPatch, breaksChanged, firstLine, patchOf, readPatch, takeOut, textBefore } from "@mini/kit/src/gitPatch";

/** The part as rows of the Diff view, with the stretches in between that did not change counted. `total`: lines the file has now. */
export function rowsOf(f: FilePatch, total?: number): DiffRow[] {
  const rows: DiffRow[] = [];
  let next = 1;
  for (const h of f.hunks) {
    let a = h.an ? h.a : h.a + 1, b = h.bn ? h.b : h.b + 1;
    if (b > next) rows.push({ kind: "gap", count: b - next });
    for (const l of h.lines) {
      const text = noCr(l.text);
      if (l.kind === "ctx") rows.push({ kind: "ctx", a: a++, b: b++, text });
      else if (l.kind === "del") rows.push({ kind: "del", a: a++, text });
      else rows.push({ kind: "add", b: b++, text });
    }
    next = b;
  }
  if (rows.length && !f.cut && !f.deleted && total !== undefined && total >= next) rows.push({ kind: "gap", count: total - next + 1 });
  return rows;
}
