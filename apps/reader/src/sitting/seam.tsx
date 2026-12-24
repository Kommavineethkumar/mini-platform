// "Read to here" (Labs, the Reader's own `labsReadTo` setting): the small part every Reader loads. The switch, what the App is given
// by the rest (Sitting.tsx, fetched only with the switch on and a PDF open), and Schedule's way back to a planned sitting.
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { PageBox } from "../view/layout";

export interface SittingApi {
  /** Its row in More; null when there is nowhere to hang a ribbon. */
  row: { label: string; run(): void } | null;
  /** The line across the page to stop at; null with no ribbon. */
  stop: { page: number; line: JSX.Element } | null;
  /** The usual reading pace over the person's own: the time left in the whole PDF goes by it too, so that the two agree. */
  slower: number;
}

const readToOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsReadTo === true;
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

/** The switch, followed live (an older SDK, or a test without a host, reads as off). */
export function useReadToLab(): boolean {
  const [on, setOn] = useState(() => readToOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(readToOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}

type Over = ((box: PageBox) => ComponentChildren) | undefined;
/** What the page view lays over its pages, with the line to stop at in the gap under its page. */
export const withStop = (over: Over, stop: SittingApi["stop"] | undefined): Over => (!stop ? over : (b) => (
  <Fragment key={b.page}>
    {over?.(b)}
    {b.page === stop.page && <div class="sit-under" style={{ left: `${b.x}px`, top: `${b.y + b.h}px`, width: `${b.w}px` }}>{stop.line}</div>}
  </Fragment>
));

const SIT = /^sit:([a-z0-9]{12})$/;
/** Schedule's event for a sitting opens the Reader with `{ task: "sit:<id>" }`: its PDF, where the person is in it. False for other params. */
export function openSitting(params: unknown, open: (path: string) => unknown): boolean {
  const task = (params as { task?: unknown } | null | undefined)?.task, id = typeof task === "string" ? SIT.exec(task)?.[1] : undefined;
  if (!id) return false;
  const tell = (text: string) => { mini.ui.toast?.(text); };
  if (!readToOn(settingsNow())) { tell("“Read to here” is off. Turn it on in Settings › Labs to open this."); return true; }
  void import("./store").then((m) => m.pathOfSitting(id)).then((path) => { if (path) open(path); else tell("The PDF for this time is not kept on this device any more. Open it from your files."); })
    .catch(() => tell("Couldn't open the PDF for this time. Try again."));
  return true;
}
