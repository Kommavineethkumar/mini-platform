// Round two hundred and ninety: Files' comparison of a checkpoint with the file as it is now, as it is shown in the
// Checkpoints sheet and in "Restore this checkpoint?". Spec: docs/design/mini-vision/LABS-BUILT.md, Stain.
//
// Files keeps a "Before write" checkpoint when a file is overwritten through `files.write.v1` (the Agent's writes and other
// apps use it), so the comparison `files.checkpoint.diff.v1` works out is what came into the file since: the lines it adds
// ("+") are what that write brought in, and the lines it takes away ("-") are what the file held before, what a restore would
// bring back. As the Editor's Diff view draws the same comparison (apps/editor/src/diff.ts `checkpointShown`, round two
// hundred and eighty-seven), each added line is shown with the digits of a card or routing number hidden in place but the last
// four (a routing number's last three); the removed lines, the unchanged lines, the two header lines and a note ("Diff too
// large…", "… diff truncated") are as written. Pure; the comparison given is never changed. The bar's dry run of a restore
// (barPreview.ts `restoreRun`, round two hundred and ninety-three) reads the same comparison through it, so the lines a
// restore would take away are masked there too and the lines it would bring back are as written.

import { digitsMasked } from "./stainNumber";

/**
 * The comparison `diff` (`unifiedDiff`'s text: "--- checkpoint", "+++ current", then each line after " ", "+" or "-") with
 * every added line's card or routing numbers masked in place, so each line keeps its length and its place.
 */
export function comparisonShown(diff: string): string {
  const lines = diff.split("\n");
  // Skip only the leading header pair, as the Editor's `parseUnified` does.
  const header = lines[0]?.startsWith("--- ") && lines[1]?.startsWith("+++ ") ? 2 : 0;
  let changed = false;
  for (let i = header; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined || line[0] !== "+") continue;
    const shown = `+${digitsMasked(line.slice(1))}`;
    if (shown !== line) { lines[i] = shown; changed = true; }
  }
  return changed ? lines.join("\n") : diff;
}
