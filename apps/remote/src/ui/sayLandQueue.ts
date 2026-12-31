// Say it, land it (labs.sayland): the phone's queue of captures. It lives with the phone remote (Mobile.tsx), not with the
// Capture tab, so a capture made offline is sent once the link is back whichever tab is showing. It is kept in this
// browser only, per paired session, and sent only to the paired Mac over the existing Remote link (`wireCommand`).
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { LinkSource } from "../client";
import type { RemoteCommandResult } from "../protocol";
import {
  enqueue, mergeResults, newCaptureId, parseQueue, patchItem, toCaptureWire, wireCommand,
  type LandTo, type QueueItem, type SayDigest, type SayWire,
} from "../sayland";

/** A send that failed is tried again after this long while the link stays up. */
export const RETRY_MS = 15_000;

export interface SayStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }

export const queueKey = (sessionId: string) => `mini.remote.${sessionId}.sayland`;

function storage(): SayStorage | null {
  try { return (globalThis as { localStorage?: SayStorage }).localStorage ?? null; } catch { return null; }
}
/** The stored queue, or null when there is none to read. */
function storedQueue(sessionId: string, s: SayStorage | null = storage()): QueueItem[] | null {
  try { const v = s?.getItem(queueKey(sessionId)); return v ? parseQueue(JSON.parse(v)) : null; } catch { return null; }
}
export const readQueue = (sessionId: string, s: SayStorage | null = storage()): QueueItem[] => storedQueue(sessionId, s) ?? [];
/** False when this browser keeps nothing: the queue is then only in memory. */
function writeQueue(sessionId: string, q: readonly QueueItem[], s: SayStorage | null = storage()): boolean {
  try { s?.setItem(queueKey(sessionId), JSON.stringify(q)); return !!s; } catch { return false; }
}

export interface SayLand {
  queue: QueueItem[];
  /** The Mac has the lab on (its digest is in the last snapshot). */
  on: boolean;
  /** The link to the Mac is up now. */
  online: boolean;
  /** False when this phone's browser keeps nothing (its storage is full or blocked): what waits goes when the page is closed. */
  keeps: boolean;
  /** The same, just after `add`. */
  saved(): boolean;
  digest: SayDigest | null;
  add(c: { line: string; room: string | null; roomName: string; to: LandTo }): QueueItem;
  /** Take a capture back: off the phone if it never left, otherwise ask the Mac. */
  undo(id: string): Promise<void>;
  /** Drop a settled row from the list. */
  clear(id: string): void;
}

export interface SayLandDeps {
  sessionId: string;
  digest: SayDigest | null;
  online: boolean;
  send(params: SayWire): Promise<RemoteCommandResult>;
  say?(text: string, kind?: "ok" | "err" | "info"): void;
  now?: () => number;
}

export function useSayLand(d: SayLandDeps): SayLand {
  const now = d.now ?? Date.now;
  const [queue, setQueue] = useState<QueueItem[]>(() => readQueue(d.sessionId));
  const qRef = useRef(queue);
  qRef.current = queue;
  const tried = useRef(new Map<string, number>());
  const sending = useRef(new Set<string>());
  /** Captures undone while their send was still in flight: the Mac is told to take them back when it answers. */
  const recalled = useRef(new Set<string>());
  const written = useRef(true);
  const [keeps, setKeeps] = useState(true);
  /** Captures the Mac was asked for once more, since they were taken back here while it had them after all. */
  const askedBack = useRef(new Set<string>());
  // Another tab of this phone may have caught, sent or cleared one since: what is stored counts, not what this tab remembers.
  const latest = useCallback((): QueueItem[] => {
    const stored = written.current ? storedQueue(d.sessionId) : null;
    return stored && JSON.stringify(stored) !== JSON.stringify(qRef.current) ? stored : qRef.current;
  }, [d.sessionId]);
  const update = useCallback((f: (q: QueueItem[]) => QueueItem[]) => {
    const now = latest(), next = f(now);
    if (next === qRef.current) return;
    qRef.current = next;
    setQueue(next);
    if (next !== now) { written.current = writeQueue(d.sessionId, next); setKeeps(written.current); }
  }, [d.sessionId, latest]);
  useEffect(() => {
    const heard = (e: StorageEvent) => { if (e.key === queueKey(d.sessionId)) update((q) => q); };
    globalThis.addEventListener("storage", heard);
    return () => globalThis.removeEventListener("storage", heard);
  }, [d.sessionId, update]);

  // What the Mac reports: landed, waiting for its Room, held, taken back.
  useEffect(() => {
    if (!d.digest) return;
    const digest = d.digest;
    update((q) => { const next = mergeResults(q, digest, now()); return next.some((x, i) => x !== q[i]) ? next : q; });
    // Taken back here, yet the Mac has it: its answer to an earlier try was lost on the way. It is told, once.
    if (!d.online) return;
    for (const x of qRef.current) {
      const there = digest.results.find((r) => r.id === x.id)?.state;
      if (x.state !== "undone" || (there !== "landed" && there !== "waiting") || askedBack.current.has(x.id) || recalled.current.has(x.id)) continue;
      askedBack.current.add(x.id);
      void d.send({ sayland: 1, kind: "undo", id: x.id }).then((r) => { if (!r.ok) askedBack.current.delete(x.id); }, () => { askedBack.current.delete(x.id); });
    }
  }, [d.digest, d.online, update]);

  // Send what waits while the link is up and the Mac has the lab on.
  useEffect(() => {
    if (!d.online || !d.digest) return;
    update((q) => q);
    for (const x of qRef.current) {
      if (x.state !== "waiting" || sending.current.has(x.id)) continue;
      const last = tried.current.get(x.id);
      if (last !== undefined && now() - last < RETRY_MS) continue;
      sending.current.add(x.id);
      tried.current.set(x.id, now());
      void d.send(toCaptureWire(x)).then((r) => {
        sending.current.delete(x.id);
        // Undone while it was on its way: the Mac has it now, so it is told to take it back, and it stays undone here.
        if (recalled.current.delete(x.id)) {
          if (r.ok) askedBack.current.add(x.id);
          if (r.ok) void d.send({ sayland: 1, kind: "undo", id: x.id }).then((u) => {
            if (!u.ok) d.say?.(u.error?.message ?? "Your computer did not take it back.", "err");
          }, () => { d.say?.("Your computer did not take it back.", "err"); });
          return;
        }
        if (r.ok) update((q) => patchItem(q, x.id, { state: "sent", sentAt: now(), reason: undefined }));
        else update((q) => patchItem(q, x.id, { reason: r.error?.message ?? "Your computer did not take it." }));
      }, () => { sending.current.delete(x.id); recalled.current.delete(x.id); });
    }
  }, [d.online, d.digest, queue, update]);

  const add = useCallback((c: { line: string; room: string | null; roomName: string; to: LandTo }) => {
    const item: QueueItem = { id: newCaptureId(Math.random, now()), ...c, at: now(), state: "waiting" };
    update((q) => enqueue(q, item));
    return item;
  }, [update]);

  const undo = useCallback(async (id: string) => {
    const x = qRef.current.find((y) => y.id === id);
    if (!x) return;
    if (x.state === "waiting") { if (sending.current.has(id)) recalled.current.add(id); tried.current.delete(id); update((q) => patchItem(q, id, { state: "undone", reason: undefined })); return; }
    if (x.state === "undone" || x.state === "held") return;
    if (!d.online) { d.say?.("Reconnect to your computer to take it back.", "info"); return; }
    const r = await d.send({ sayland: 1, kind: "undo", id });
    if (!r.ok) d.say?.(r.error?.message ?? "Your computer did not take it back.", "err");
  }, [d.online, d.send, update]);

  const clear = useCallback((id: string) => update((q) => q.filter((x) => x.id !== id || x.state === "waiting" || x.state === "sent")), [update]);

  return { queue, on: !!d.digest, online: d.online, keeps, saved: () => written.current, digest: d.digest, add, undo, clear };
}

/** The paired session a phone's queue is kept under ("mini" inside Mini, where the Capture tab is not shown). */
export const sessionOf = (source: { via: string }) => (source.via === "mini" ? "mini" : (source as LinkSource).sessionId);

/** The command a capture or undo goes as. */
export const commandFor = (params: SayWire) => wireCommand(params);
