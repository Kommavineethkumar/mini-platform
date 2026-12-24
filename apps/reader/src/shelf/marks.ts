// What the person marked in a project's PDFs, on the shelf (Labs: Projects and Study): the flags on a book's edge, the words for how many,
// and the project's PDFs with marks in the order they stand. Pure: no DOM, no host. Reading them is useMarks.ts.
import { inProjectLabel } from "@mini/kit";
import type { PdfExcerpts } from "../study/library";
import type { Excerpt, Hue } from "../study/model";

export const MAX_FLAGS = 12;
/** Flags closer than this share of the spine are one: about five pixels, so two never touch. */
export const FLAG_GAP = 0.045;

export interface Flag { /** How far down the spine, 0..1: the middle of its page. */ at: number; /** Passages it stands for. */ n: number; hue: Hue }

/** A flag at the height of each marked page, in the colour of its first passage; close ones are one, and never more than MAX_FLAGS. */
export function flagsOf(marks: readonly Pick<Excerpt, "page" | "hue">[], pages: number): Flag[] {
  if (pages < 1) return []; // no page is saved, so how long the PDF is isn't known
  const flags: Flag[] = [...marks].sort((a, b) => a.page - b.page).map((m) => ({ at: (Math.min(m.page, pages) - 0.5) / pages, n: 1, hue: m.hue }));
  for (;;) {
    let at = -1, gap = flags.length > MAX_FLAGS ? Number.POSITIVE_INFINITY : FLAG_GAP;
    for (let i = 1; i < flags.length; i++) {
      const d = (flags[i]?.at ?? 0) - (flags[i - 1]?.at ?? 0);
      if (d < gap) { gap = d; at = i; }
    }
    const a = flags[at - 1], b = flags[at];
    if (!a || !b) return flags;
    flags.splice(at - 1, 2, { at: (a.at * a.n + b.at * b.n) / (a.n + b.n), n: a.n + b.n, hue: a.hue });
  }
}

export const passages = (n: number): string => `${n} ${n === 1 ? "passage" : "passages"} marked`;
/** The line under the shelf that opens the list, or "" with nothing marked. */
export function marksLine(marked: readonly PdfExcerpts[]): string {
  const n = marked.reduce((sum, d) => sum + d.excerpts.length, 0);
  return n ? `${passages(n)} in ${marked.length} ${marked.length === 1 ? "PDF" : "PDFs"}` : "";
}

/** The PDFs of `list` that `paths` names, in that order. */
export const inOrder = (list: readonly PdfExcerpts[], paths: readonly string[]): PdfExcerpts[] => {
  const by = new Map(list.map((d) => [d.path, d]));
  return paths.flatMap((p) => by.get(p) ?? []);
};

/** The project's choice in Study, "In Trip": short enough to stand beside the other two. */
export function projectChoice(p: Parameters<typeof inProjectLabel>[0]): string {
  const label = inProjectLabel(p);
  return label.length > 22 ? `${label.slice(0, 21).trimEnd()}…` : label;
}
/** The note "Save all to Notes" makes. */
export const marksTitle = (project: string): string => `${project}: what I marked`;
