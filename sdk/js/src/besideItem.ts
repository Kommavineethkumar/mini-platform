// The one thing a view has open, as an app tells the shell (`beside.item`) and the shell tells the Agent beside it (CONTRACT § 5).
// It is a source (source.ts) cut to what names the thing: its kind, its ids and its title. Both ends read it with
// `readBesideItem`, so neither trusts the other. Pure.
import * as MINI from "@mini/types/appIds";
import { parseSource, sourceKey, sourceLabel, sourceView, type AppSource, type BoardSource, type DocumentSource, type EventSource, type FileSource, type SessionSource, type TaskSource } from "./source";

/** A thing an app can say it has open. The Browser and Notes tell of a page and a note in their own way, and a chat is not offered to a chat. */
export type BesideItem = TaskSource | EventSource | DocumentSource | FileSource | BoardSource | SessionSource | AppSource;

export const BESIDE_ITEM_TITLE_MAX = 120;

/** `raw` as a thing that is open, with a title of one bounded line, and no more: no quote and no place. Null for anything else. */
export function readBesideItem(raw: unknown): BesideItem | null {
  const s = parseSource(raw);
  if (!s || s.kind === "page" || s.kind === "note" || s.kind === "chat") return null;
  const { quote: _quote, place: _place, title: words, ...ids } = s, title = words?.slice(0, BESIDE_ITEM_TITLE_MAX).trim();
  return { ...ids, ...(title ? { title } : {}) } as BesideItem;
}

/** The app that has such a thing open, and so the only one that can say it: where its source opens, but a file is the Editor's, since Files lists files. */
export const besideItemApp = (item: BesideItem): string => (item.kind === "file" ? MINI.editor : sourceView(item).app);
/** The same thing in two views is one thing: a PDF at any of its pages, a file at any line. */
export const besideItemKey = (item: BesideItem): string => sourceKey(item);
/** What it is called: its title, else its file's name or "A task". */
export const besideItemLabel = (item: BesideItem): string => item.title ?? sourceLabel(item);
