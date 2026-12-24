// Make an app from this (Labs; core/seed.ts): what each app came from, kept on this device, and the line with the way back.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { keepOrigin, originFor, originLine, readOrigins, senderOf, storedOrigins, withoutMaterial, type Origin } from "../core/seed";
import "./SeedCard.css";

export interface OriginStore { get(): Promise<unknown>; set(value: unknown): Promise<void> }

/** The book of what each app was made from. Read once; an app kept while the read is on its way stays. */
export function useOrigins(store: OriginStore | undefined) {
  const [book, setBook] = useState<readonly Origin[]>([]);
  const now = useRef(book);
  now.current = book;
  const put = (next: readonly Origin[]) => {
    if (next === now.current) return;
    now.current = next;
    setBook(next);
    void store?.set(storedOrigins(next)).catch(() => { /* the line is gone after a reload; the app itself is kept */ });
  };
  const read = useRef<Promise<void>>();
  if (!read.current) {
    read.current = store ? store.get().then((stored) => {
      const kept = readOrigins(stored).filter((o) => !now.current.some((x) => x.project === o.project));
      if (kept.length) { now.current = [...kept, ...now.current]; setBook(now.current); }
    }, () => {}) : Promise.resolve();
  }
  useEffect(() => () => { read.current = undefined; }, []);
  return {
    book,
    /** Waits for the read, so an app that was never built finds what it came from again after a reload. */
    find: async (project: string | null | undefined): Promise<Origin | null> => { await read.current; return originFor(now.current, project); },
    keep: (o: Origin) => put(keepOrigin(now.current, o)),
    built: (project: string) => put(withoutMaterial(now.current, project)),
    /** The app was deleted. What it came from is handed back, for Undo. */
    drop: (project: string): Origin | null => { const o = originFor(now.current, project); if (o) put(now.current.filter((e) => e !== o)); return o; },
  };
}

/** "Made from your table “Suppliers” in Tables", and Open, which shows it there. `rows`: the offer to bring its rows in (BringRows.tsx). */
export function OriginRow({ origin, onOpen, rows }: { origin: Origin; onOpen?: () => void; rows?: ComponentChildren }) {
  return (
    <p class="bd-origin">
      <Icon name={senderOf(origin.app, origin.appName).icon} size={14} />
      <span class="bd-origin-words">{originLine(origin)}</span>
      {onOpen && <Button kind="ghost" size="sm" label={`Open ${origin.title} in ${origin.appName}`} onClick={onOpen}>Open</Button>}
      {rows}
    </p>
  );
}
