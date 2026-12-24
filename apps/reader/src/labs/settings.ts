// The Reader's own Labs switches for its reading tools (src/labs/): each a boolean in the app's settings, off until the
// person turns it on, and read live so a change applies at once in an open Reader.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

/** The tools that open in the panel beside the page, one at a time. */
export type LabKind = "compare" | "facts" | "terms" | "beside" | "tables";
/** Those, and the ones that have no panel: what a reference points to, review notes on the page (reviewMarks/), and learning a
 *  PDF's words (learn/), which brings Terms explained with it. */
export type LabSwitch = LabKind | "references" | "reviewMarks" | "learn";
export type LabSwitches = Record<LabSwitch, boolean>;

const KEYS: Record<LabSwitch, string> = { compare: "labsCompare", facts: "labsKeyFacts", terms: "labsTerms", beside: "labsPageBeside", tables: "labsCopyTable", references: "labsReferences", reviewMarks: "labsReviewMarks", learn: "labsLearnWords" };
const KINDS = Object.keys(KEYS) as LabSwitch[];

/** Anything but `true` is off. */
export const labSwitches = (settings: unknown): LabSwitches => {
  const s = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const on = Object.fromEntries(KINDS.map((k) => [k, s[KEYS[k]] === true])) as LabSwitches;
  return on.learn ? { ...on, terms: true } : on;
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
