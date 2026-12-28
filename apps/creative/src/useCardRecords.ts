// The records of made apps on this board's cards (cardRecord.ts), as Mini reads them for the person here (@mini/sdk/recordWatch). A card, the
// card on screen, a stop of the show and Card details each hear of the one record they draw.
import { createContext } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type MiniShared } from "@mini/sdk";
import { recordWatch, refKey, type RecordWatch, type Said } from "@mini/sdk/recordWatch";
import type { Looked, RecordCard } from "@mini/types/recordCard";
import { recordOn, recordKey, recordsOn, wordsUntouched, type CardRecord } from "./cardRecord";
import type { Entry, Item } from "./model";

/** Mini's side of it, or null in a Mini without it. */
export function sharedHere(): MiniShared | null {
  try { const s = (mini as Partial<typeof mini>).shared; return typeof s?.look === "function" ? s : null; } catch { return null; }
}

export const Records = createContext<RecordWatch | null>(null);

export function useCardRecords(entries: readonly Entry<Item>[], on: boolean): RecordWatch {
  const watch = useMemo(() => recordWatch(sharedHere), []);
  // Most changes on a board are no change to which records are on it.
  const last = useRef<{ key: string; refs: CardRecord[] }>({ key: "", refs: [] });
  const refs = useMemo(() => {
    const now = on ? recordsOn(entries) : [], key = now.map(recordKey).sort().join("\n");
    if (key !== last.current.key) last.current = { key, refs: now };
    return last.current.refs;
  }, [entries, on]);
  const any = refs.length > 0;
  useEffect(() => { watch.want(refs); }, [watch, refs]);
  useEffect(() => (any ? watch.start() : undefined), [watch, any]);
  return watch;
}

export interface RecordNow { record: CardRecord; now: Looked | undefined; said: Said | undefined; /** What was read of it, now or before the team went out of reach. */ read: RecordCard | undefined }
/** The record of a card and how it is now; null for a card without one. */
export function useRecord(card: { record?: unknown }): RecordNow | null {
  const watch = useContext(Records), raw = card.record, record = useMemo(() => recordOn({ record: raw }), [raw]), key = record ? refKey(record) : "";
  const [, again] = useState(0);
  useEffect(() => {
    if (!watch || !key) return;
    const stop = watch.subscribe(() => again((n) => n + 1), key);
    // What came between the drawing and this.
    again((n) => n + 1);
    return stop;
  }, [watch, key]);
  if (!record) return null;
  const now = watch?.of(key);
  return { record, now, said: watch?.said(key), read: now?.is === "here" || now?.is === "away" ? now.record : undefined };
}

const wordsNow = (text: string, r: { record: CardRecord; read: RecordCard | undefined } | null): string => (r?.read && wordsUntouched(text, r.record) ? r.read.title : text);
/** What a card says here: the record's name for whoever may read it, in place of words nobody changed. */
export const useCardText = (card: { text: string; record?: unknown }): string => wordsNow(card.text, useRecord(card));

/** The names of the records on the cards, for a search on this screen. */
export function useRecordNames(watch: RecordWatch, on: boolean): (card: { record?: unknown } | undefined) => string {
  const [n, again] = useState(0);
  useEffect(() => (on ? watch.subscribe(() => again((x) => x + 1)) : undefined), [watch, on]);
  // `n` is new when a name may be.
  return useMemo(() => (card) => {
    const r = card?.record === undefined ? null : recordOn(card), now = r ? watch.of(refKey(r)) : undefined;
    return (now?.is === "here" || now?.is === "away") && now.record ? now.record.title : "";
  }, [watch, n]);
}
