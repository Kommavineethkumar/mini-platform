// Where your notes quote this PDF (Labs: the Reader's `labsEchoes`): the small part every Reader loads. The switch, what the App
// is given by the rest (Echoes.tsx), which is fetched only with the switch on, and the one check that keeps a note's words out
// of what the Reader calls its selection.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { DrawnPage } from "../view/PageView";

export interface EchoesApi {
  /** Over a drawn page: its pencil brackets. */
  over(drawn: DrawnPage): ComponentChildren;
  /** In the reading view, right before a page; the same function while nothing changed. */
  reading(page: number): ComponentChildren;
  /** The row in More, only with a note that quotes this PDF. */
  row: { label: string; run(): void } | null;
}

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };
/** Anything but `true` is off. */
export const echoesOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsEchoes === true;

/** The switch, followed live (an older SDK, or a test without a host, reads as off). */
export function useEchoesLab(): boolean {
  const [on, setOn] = useState(() => echoesOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(echoesOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}

/** What is laid over a drawn page, with the brackets after it. */
export const withEchoes = (api: EchoesApi | null, over: ((d: DrawnPage) => ComponentChildren) | undefined) =>
  api ? (d: DrawnPage) => [over?.(d), api.over(d)] : over;

/** Whether the selection takes in words of an open slip. They are from a note, not from the PDF: the Agent's
 *  `reader.selection.v1` and the hand-offs must not pass them on as the PDF's words. */
export function slipSelected(): boolean {
  const slip = document.querySelector(".echo-slip"), sel = slip && document.getSelection();
  return !!slip && !!sel && sel.rangeCount > 0 && !sel.isCollapsed && sel.getRangeAt(0).intersectsNode(slip);
}
