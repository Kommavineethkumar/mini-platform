// The files and lines selected output names, for the right-click menu: one is opened in the Editor at its line, two or more go to
// it as a list to walk through (`open.places`, CONTRACT § 3.8). The reader loads with the first right-click on a selection.
import type { ErrorPlace } from "./errorTask";
import { resolvePath } from "@mini/kit/src/resolvePath";

/** The most text the hand-off carries. */
export const MAX_SENT = 20_000;
/** A name with an ending, and a line after it: without one in the text there is no need to load the reader. */
const LIKELY = /[\w)\]](?:\.[A-Za-z]\w{0,9}|file)["'`”]?(?:[:(]\d|#L\d|[:,]? ?(?:on |at )?line \d)|^\s*\d+:\d+\s+(?:error|warning)\s/m;
export const mayNamePlaces = (text: string): boolean => LIKELY.test(text.slice(0, MAX_SENT));
/** The menu does not wait longer than this for the reader; it opens without the row then. */
const WAIT = 600;

export interface SelectedPlaces { label: string; sub?: string; send: { intent: "open.places" | "open.file"; data: Record<string, unknown> }; /** The one place there is, with what the text says is wrong there; a frame of a trace ("In total") says nothing is. */ error?: ErrorPlace }

export async function selectedPlaces(selected: string, cwd: string): Promise<SelectedPlaces | null> {
  const text = selected.slice(0, MAX_SENT);
  if (!mayNamePlaces(text)) return null;
  const reading = import("@mini/kit/src/places").then(({ placesInText, placeName }): SelectedPlaces | null => {
    const { places } = placesInText(text), first = places[0], count = new Set(places.map((p) => `${p.path}:${p.line}`)).size;
    if (!first) return null;
    if (count > 1) return { label: "Open the places in this selection", sub: `${count} lines in files, as a list in the Editor`, send: { intent: "open.places", data: { text, ...(cwd ? { cwd } : {}) } } };
    if (!first.full && !cwd) return null;
    const path = first.full ? `${first.drive ?? ""}${first.path}` : resolvePath(first.path.slice(1), cwd);
    return { label: `Open ${placeName(first)}`, send: { intent: "open.file", data: { path, mime: "text/plain", page: { line: first.line, ...(first.column ? { column: first.column } : {}) } } }, ...(first.words && !first.warning && !/^In /.test(first.words) ? { error: { path, line: first.line, ...(first.column ? { column: first.column } : {}), words: first.words } } : {}) };
  });
  return Promise.race([reading, new Promise<null>((r) => setTimeout(r, WAIT, null))]).catch(() => null);
}
