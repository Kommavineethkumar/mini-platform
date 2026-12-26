// "Read aloud": one press in an app that shows something to read, and Voice reads it (Voice's own `share.text`, "Read aloud").
// Every app that has such a row uses this, so it sends the same shape: the words, a name for them, and the way back.
//
//   const view = readAloudView("dev.mini.reader", { text, title, back: { view: "main", params: { path, page } } });
//   if (view) mini.ui.openView(view);
//
// The press is the person's Play, so the text starts by itself, or waits under Up next while another one is read. Voice takes
// that only from Mini's own apps (as the shell names the sender) and only for a moment: a pane that starts again later, with
// what it was opened with, waits for Play. A Voice that does not know `play` waits for Play as well.
import * as MINI from "@mini/types/appIds";
import type { OpenViewOptions } from "./ui";
import { type SendBack, sendTextRequest } from "./sendTo";

export const READ_ALOUD_APP = MINI.voice;
/** The apps whose own row counts as the press on Play. */
export const READ_ALOUD_FROM: readonly string[] = [MINI.browser, MINI.reader, MINI.agent];
/** How long after the press a text may still start by itself: Voice's pane may have to load first. */
export const READ_ALOUD_MS = 60_000;

/** What `mini.ui.openView` takes to have `text` read, or null when there are no words. `from`: the app that calls this. */
export function readAloudView(from: string, o: { text: string; title: string; back?: SendBack | null }, now = Date.now()): (OpenViewOptions & { params: Record<string, unknown> }) | null {
  const req = sendTextRequest(o);
  // Beside what the person reads, never in its place.
  return req && { app: READ_ALOUD_APP, view: "main", slot: "pane", arrive: "glow", params: { intent: req.intent, from, data: { ...req.data, play: now } } };
}

/** Whether what arrived was the person's press on such a row, just now. `from` is the sender as the shell names it. */
export function readAloudPressed(i: { from?: unknown; data?: unknown } | null | undefined, now = Date.now()): boolean {
  const at = (i?.data as { play?: unknown } | null | undefined)?.play;
  return typeof i?.from === "string" && READ_ALOUD_FROM.includes(i.from) && typeof at === "number" && Math.abs(now - at) < READ_ALOUD_MS;
}
