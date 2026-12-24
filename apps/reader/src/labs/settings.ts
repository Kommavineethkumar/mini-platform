// The Reader's own Labs switches for its reading tools (src/labs/): each a boolean in the app's settings, off until the
// person turns it on, and read live so a change applies at once in an open Reader.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

/** The tools that open in the panel beside the page, one at a time. */
export type LabKind = "compare" | "facts" | "terms" | "beside" | "tables";
/** Those, and the ones that have no panel: what a reference points to, review notes on the page (reviewMarks/), and figures and
 *  the Tables app for the tables that are found (tablemath/). */
export type LabSwitch = LabKind | "references" | "reviewMarks" | "tableMath";
export type LabSwitches = Record<LabSwitch, boolean>;

const KEYS: Record<LabSwitch, string> = { compare: "labsCompare", facts: "labsKeyFacts", terms: "labsTerms", beside: "labsPageBeside", tables: "labsCopyTable", references: "labsReferences", reviewMarks: "labsReviewMarks", tableMath: "labsTableMath" };
const KINDS = Object.keys(KEYS) as LabSwitch[];

/** Anything but `true` is off. */
export const labSwitches = (settings: unknown): LabSwitches => {
  const s = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const on = Object.fromEntries(KINDS.map((k) => [k, s[KEYS[k]] === true])) as LabSwitches;
  // Working with a table needs the tables found, so either switch brings the list and the cells.
  return { ...on, tables: on.tables || on.tableMath };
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
