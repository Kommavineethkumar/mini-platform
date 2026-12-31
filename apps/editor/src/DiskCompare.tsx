// Compare versions, for a file that changed on disk under a draft: two short texts stand side by side, and of longer ones only the
// lines that differ are shown, because nobody finds them by scrolling two boxes of thousands of lines.
import { useMemo } from "preact/hooks";
import { collapse, diffLines, diffStats, splitLines } from "./diff";
import { DiffView } from "./DiffView";

/** About what fits side by side without scrolling. */
const SHORT = 14;
const lines = (n: number) => `${n.toLocaleString()} ${n === 1 ? "line" : "lines"}`;

export function DiskCompare({ disk, draft }: { disk: string; draft: string }) {
  const rows = useMemo(() => (Math.max(splitLines(disk).length, splitLines(draft).length) > SHORT ? diffLines(disk, draft) : null), [disk, draft]);
  const said = "These are the two versions as read for this comparison. Nothing has been changed.";
  if (!rows) return <>
    <p>{said}</p>
    <div class="ed-cmp">
      <section aria-label="Disk version"><h3>On disk</h3>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable text block must be focusable so a keyboard user can scroll it */}
        <pre tabIndex={0}>{disk}</pre></section>
      <section aria-label="Your draft"><h3>Your draft</h3>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable text block must be focusable so a keyboard user can scroll it */}
        <pre tabIndex={0}>{draft}</pre></section>
    </div>
  </>;
  const { added, removed } = diffStats(rows);
  return <>
    <p>{said}</p>
    <p class="ed-cmp-sum"><span class="del">− {lines(removed)} only on disk</span><span class="add">+ {lines(added)} only in your draft</span></p>
    <div class="ed ed-cmp-long">{added || removed ? <DiffView rows={collapse(rows, 3, true)} label="What differs between the disk version and your draft" signs={{ add: "Only in your draft", del: "Only on disk" }} /> : <p>Every line is the same.</p>}</div>
  </>;
}
