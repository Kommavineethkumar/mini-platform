// "Cut out a figure" (Labs, the Reader's own `labsCutOut` setting): the small part every Reader loads. The switch, and what the App is
// given by the rest (CutOut.tsx), which is fetched only with the switch on and a PDF open.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { DrawnPage } from "../view/PageView";

export interface CutApi {
  /** Its row in More, on the drawn pages only. */
  row: { label: string; run(): void } | null;
  /** Over a drawn page, while the tool is on or a piece has just been lifted off. */
  over: ((drawn: DrawnPage) => ComponentChildren) | null;
}

const cutOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsCutOut === true;
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

/** The switch, followed live (an older SDK, or a test without a host, reads as off). */
export function useCutOutLab(): boolean {
  const [on, setOn] = useState(() => cutOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(cutOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}

type Over = ((drawn: DrawnPage) => ComponentChildren) | undefined;
/** What other tools lay over a page, with the cut line on top of it. */
export const withCut = (rest: Over, cut: CutApi | null): Over => {
  const over = cut?.over;
  return over ? (d) => [rest?.(d), over(d)] : rest;
};
