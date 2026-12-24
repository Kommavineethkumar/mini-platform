// The Reader's own Labs switches for its reading tools (src/labs/): each a boolean in the app's settings, off until the
// person turns it on, and read live so a change applies at once in an open Reader.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

/** The tools that open in the panel beside the page, one at a time. */
export type LabKind = "compare" | "facts" | "terms";
export type LabSwitches = Record<LabKind, boolean>;

const KEYS: Record<LabKind, string> = { compare: "labsCompare", facts: "labsKeyFacts", terms: "labsTerms" };

/** Anything but `true` is off. */
export const labSwitches = (settings: unknown): LabSwitches => {
  const s = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  return { compare: s[KEYS.compare] === true, facts: s[KEYS.facts] === true, terms: s[KEYS.terms] === true };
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
  const { compare, facts, terms } = on;
  return useMemo(() => ({ compare, facts, terms }), [compare, facts, terms]);
}
