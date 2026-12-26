// The Reader's own Labs switches for its reading tools (src/labs/): each a boolean in the app's settings, off until the
// person turns it on, and read live so a change applies at once in an open Reader.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

/** The tools that open in the panel beside the page, one at a time. */
export type LabKind = "compare" | "facts" | "terms" | "beside" | "tables" | "blanks";
/** Those, and the ones that have no panel: what a reference points to, time left in a chapter, review notes on the page (reviewMarks/),
 *  reading aloud (aloud/), filling in a form (fill/), presenting from the paired phone (stage/), the tag that adds a bill or a
 *  receipt to another app (paper/), learning a PDF's words (learn/), which brings Terms explained with it, and figures and the Tables app for
 *  the tables that are found (tablemath/), and how the tasks made from a review stand (reviewwork/), the dates a person keeps from the list of dates (dates/), and covering details (cover/). */
export type LabSwitch = LabKind | "references" | "reviewMarks" | "chapterTime" | "aloud" | "fillSign" | "phonePresent" | "paper" | "learn" | "tableMath" | "reviewWork" | "dates" | "coverPdf";
export type LabSwitches = Record<LabSwitch, boolean>;

const KEYS: Record<LabSwitch, string> = { compare: "labsCompare", facts: "labsKeyFacts", terms: "labsTerms", beside: "labsPageBeside", tables: "labsCopyTable", blanks: "labsFormBlanks", references: "labsReferences", reviewMarks: "labsReviewMarks", chapterTime: "labsChapterTime", aloud: "labsReadAloud", fillSign: "labsFillSign", phonePresent: "labsPhonePresent", paper: "labsPaperTag", learn: "labsLearnWords", tableMath: "labsTableMath", reviewWork: "labsReviewWork", dates: "labsKeepDates", coverPdf: "labsCoverPdf" };
const KINDS = Object.keys(KEYS) as LabSwitch[];

/** Anything but `true` is off. */
export const labSwitches = (settings: unknown): LabSwitches => {
  const s = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const on = Object.fromEntries(KINDS.map((k) => [k, s[KEYS[k]] === true])) as LabSwitches;
  // Working with a table needs the tables found, so either switch brings the list and the cells; learning words needs the terms; and
  // dates are kept from the list of them.
  return { ...on, terms: on.terms || on.learn, tables: on.tables || on.tableMath, facts: on.facts || on.dates };
};

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

/** The switches, followed live (an older SDK, or a test without a host, reads as off). */
export function useLabSwitches(): LabSwitches {
  const [on, setOn] = useState(() => labSwitches(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(labSwitches(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  // The same object while nothing changed, so a settings event about something else redraws nothing.
  const which = KINDS.filter((k) => on[k]).join();
  return useMemo(() => on, [which]);
}
