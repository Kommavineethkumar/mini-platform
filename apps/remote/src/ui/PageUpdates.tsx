// "Page updates" on the paired phone: what is new on the pages the person has Mini watch. A row opens the page in this phone's own
// browser, at the words that are new where they are known, and that is having seen it, here and everywhere else in Mini; the check
// mark says so without opening it. Nothing new, nothing shown. The model is ../pageupdates.ts.
//
// Nothing here can reach a lock screen: the phone hears from the computer only while this page is open and in front
// (docs/design/page-updates-phone.md). While it is, a page the person marked "Tell me right away" may say so once, and outside quiet
// hours and Do Not Disturb the phone gives a short buzz for it.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, ago, useListMotion } from "@mini/kit";
import {
  KEEP_MARKS_MS, MARKS_MAX, parseKept, stillNew, unsettled, type KeptMark, type PhoneUpdate, type UpdatesDigest, type UpdatesWire,
} from "../pageupdates";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { useNow } from "./bits";
import { usePress } from "./usePress";

/** A check mark can be taken back for this long; only then is the computer told. */
export const UNDO_MS = 6000;
/** A mark the computer has not answered is sent again after this long. */
export const AGAIN_MS = 15_000;
/** Rows shown before "Show N more" (never for one alone). */
export const ROWS_FIRST = 3;
/** Buzzes are at least this far apart, as the computer's own notices are. */
export const BUZZ_GAP_MS = 10 * 60_000;
const MAY_NOT = "This phone may only read. Connect it again with full access to mark pages as seen here.";

export const keptKey = (sessionId: string) => `mini.remote.${sessionId}.pageupdates`;
const readKept = (sessionId: string): KeptMark[] => { try { const v = globalThis.localStorage?.getItem(keptKey(sessionId)); return v ? parseKept(JSON.parse(v), Date.now()) : []; } catch { return []; } };
const writeKept = (sessionId: string, marks: readonly KeptMark[]) => {
  try { if (marks.length) globalThis.localStorage?.setItem(keptKey(sessionId), JSON.stringify(marks)); else globalThis.localStorage?.removeItem(keptKey(sessionId)); } catch { /* kept until the page closes */ }
};

export interface PageUpdatesDeps {
  sessionId: string;
  digest: UpdatesDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  /** This page is in front on the phone. */
  visible: boolean;
  /** Mini's Do Not Disturb. */
  dnd: boolean;
  send(w: UpdatesWire): Promise<RemoteCommandResult>;
  say(text: string, kind?: "ok" | "err" | "info"): void;
  /** Buzz, where the person has haptics on. */
  buzz?(): void;
}
export interface PageUpdatesApi {
  digest: UpdatesDigest | null;
  /** Still new to the person, newest first. */
  items: PhoneUpdate[];
  /** Not on screen yet (the badge while another tab is open). */
  fresh: number;
  /** This phone may tell the computer something. */
  may: boolean;
  /** Marks that wait for the computer to be reachable again. */
  waiting: boolean;
  undoable: number;
  seen(us: readonly PhoneUpdate[], how: "opened" | "checked"): void;
  undo(): void;
  shown(): void;
}

export function usePageUpdates({ sessionId, digest, online, visible, dnd, send, say, buzz }: PageUpdatesDeps): PageUpdatesApi {
  const [kept, setKept] = useState<readonly KeptMark[]>(() => readKept(sessionId));
  const [may, setMay] = useState(true);
  const [looked, setLooked] = useState<Readonly<Record<string, number>>>({});
  const [undoIds, setUndoIds] = useState<readonly string[]>([]);
  const [turn, setTurn] = useState(0);
  const keep = useCallback((f: (m: readonly KeptMark[]) => readonly KeptMark[]) => setKept((m) => { const n = f(m); if (n !== m) writeKept(sessionId, n); return n; }), [sessionId]);
  const items = useMemo(() => (digest && !digest.locked ? stillNew(digest, kept) : []), [digest, kept]);
  const refused = useCallback((r: RemoteCommandResult) => { if (r.error?.code !== "forbidden") return false; setMay(false); return true; }, []);

  // Somebody looks: ask for a fresh list.
  const live = online && visible, on = !!digest;
  useEffect(() => { if (live && on) void send({ updates: 1, kind: "look" }).then(refused, () => {}); }, [live, on, send, refused]);

  // Marks go once they cannot be taken back, or when the link is back, and again if the computer does not answer. A mark is done when
  // the computer's own list says so.
  useEffect(() => { if (digest) keep((m) => unsettled(digest, m)); }, [digest, keep]);
  const sentAt = useRef(new Map<string, number>());
  useEffect(() => {
    if (!online || !digest || digest.locked || !may) return;
    const now = Date.now(), mine = kept.filter((m) => m.place === digest.place && digest.items.some((u) => u.id === m.id && u.at <= m.upTo));
    const dueAt = (m: KeptMark) => Math.max(m.hold ?? 0, (sentAt.current.get(`${m.id}:${m.upTo}`) ?? -AGAIN_MS) + AGAIN_MS);
    const due = mine.filter((m) => dueAt(m) <= now), next = Math.min(...mine.filter((m) => dueAt(m) > now).map(dueAt));
    if (due.length) {
      for (const m of due) sentAt.current.set(`${m.id}:${m.upTo}`, now);
      void send({ updates: 1, kind: "seen", place: digest.place, marks: due.map(({ id, upTo }) => ({ id, upTo })) }).then((r) => {
        if (r.ok) return;
        // A phone that may only read keeps nothing back from the person: the pages are still new everywhere else.
        if (refused(r)) { keep(() => []); say(MAY_NOT, "err"); }
      }, () => {});
    }
    const wait = Math.min(due.length ? now + AGAIN_MS : Number.POSITIVE_INFINITY, next);
    if (!Number.isFinite(wait)) return;
    const t = setTimeout(() => setTurn((n) => n + 1), Math.max(0, wait - now));
    return () => clearTimeout(t);
  }, [online, digest, kept, may, turn, send, refused, keep, say]);

  useEffect(() => {
    if (!undoIds.length) return;
    const t = setTimeout(() => setUndoIds([]), UNDO_MS);
    return () => clearTimeout(t);
  }, [undoIds]);

  // What comes while the person has this page in front. What was there when they opened it, or came while it was away, is only in the list.
  const had = useRef<ReadonlyMap<string, number> | null>(null), buzzed = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    if (!live) { had.current = null; return; }
    if (!digest || digest.locked) return;
    const before = had.current, now = Date.now();
    // A page that comes back with what it had, as after "Undo" on the computer, has not changed: what was here before is remembered.
    had.current = new Map([...(before ?? []), ...digest.items.map((u) => [u.id, u.at] as const)]);
    if (!before || dnd || (digest.quietUntil ?? 0) > now) return;
    const came = digest.items.filter((u) => u.rightAway && u.at > (before.get(u.id) ?? 0)), [first] = came;
    if (!first) return;
    say(came.length === 1 ? `${first.title} changed` : `${came.length} pages you watch changed`, "info");
    if (now - buzzed.current >= BUZZ_GAP_MS) { buzzed.current = now; buzz?.(); }
  }, [digest, live, dnd, say, buzz]);

  const shown = useCallback(() => setLooked((l) => (items.some((u) => l[u.id] !== u.at) ? Object.fromEntries(items.map((u) => [u.id, u.at])) : l)), [items]);
  return {
    digest, items, may, shown,
    fresh: items.filter((u) => looked[u.id] !== u.at).length,
    waiting: !online && kept.some((m) => m.place === digest?.place),
    undoable: undoIds.length,
    seen(us, how) {
      if (!digest || !may) return;
      const now = Date.now(), ids = us.map((u) => u.id), { place } = digest;
      keep((m) => [...m.filter((x) => now - x.at < KEEP_MARKS_MS && !(x.place === place && ids.includes(x.id))), ...us.map((u) => ({ id: u.id, place, upTo: u.at, at: now, ...(how === "checked" ? { hold: now + UNDO_MS } : {}) }))].slice(-MARKS_MAX));
      setUndoIds(how === "checked" ? ids : []);
    },
    undo() { keep((m) => m.filter((x) => !(x.place === digest?.place && undoIds.includes(x.id)))); setUndoIds([]); },
  };
}

export interface PageUpdatesProps { updates: PageUpdatesApi; online: boolean; send(w: UpdatesWire): Promise<RemoteCommandResult>; haptic?(): void; /** Test hook: a press's id. */ newId?: () => string }

export function PageUpdates({ updates, online, send, haptic, newId = newCmdId }: PageUpdatesProps) {
  const { digest, items, may, waiting, undoable, shown } = updates;
  const [all, setAll] = useState(false), rows = useRef<HTMLUListElement>(null);
  const { busy, said, press } = usePress({ card: "updates", last: digest?.last, online, newId, mayNot: "This phone may only read. Connect it again with full access to open pages on your computer from it." });
  useEffect(() => {
    shown();
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [shown]);
  useNow(items.length > 0, 30_000); // "12 min ago" goes on while nothing new comes
  const first = all || items.length <= ROWS_FIRST + 1 ? items : items.slice(0, ROWS_FIRST);
  useListMotion(rows, first.map((u) => u.id));
  if (digest?.locked) return <section class="deck-sec pu" aria-labelledby="pu-h"><h2 id="pu-h" class="pu-h">Page updates</h2><p class="td-note">Mini is locked on your computer. What is new shows here once it is unlocked.</p></section>;
  if (!digest || (!items.length && !undoable && !waiting)) return null;
  const onComputer = (u: PhoneUpdate) => { haptic?.(); press((cmd) => send({ updates: 1, kind: "open", place: digest.place, id: u.id, cmd })); };
  return (
    <section class="deck-sec pu" aria-labelledby="pu-h">
      <header class="pu-top">
        <h2 id="pu-h" class="pu-h">Page updates</h2>
        {may && items.length > 1 && <button type="button" class="tb-btn sm" onClick={() => { haptic?.(); updates.seen(items, "checked"); }}>Mark all as seen</button>}
      </header>
      {undoable > 0 && (
        <p class="fc-undo" role="status"><span class="fc-undo-text">{undoable === 1 ? "Marked as seen." : `Marked ${undoable} pages as seen.`}</span>
          <button type="button" class="tb-btn sm" onClick={() => { haptic?.(); updates.undo(); }}>Undo</button></p>
      )}
      {items.length > 0 && (
        <ul ref={rows} class="pu-list" aria-label="Pages that changed">
          {first.map((u) => (
            <li key={u.id} class="pu-row" data-flip-key={u.id}>
              {u.link
                ? <a class="pu-open" href={u.link} target="_blank" rel="noopener noreferrer" onClick={() => { haptic?.(); updates.seen([u], "opened"); }}><Words u={u} /></a>
                : <button type="button" class="pu-open" disabled={!online || busy || !may} onClick={() => onComputer(u)}><Words u={u} /></button>}
              {may && <IconButton icon="check" size={16} label={`Mark ${u.title} as seen`} title="Mark as seen" onClick={() => { haptic?.(); updates.seen([u], "checked"); }} />}
            </li>
          ))}
        </ul>
      )}
      {items.length > first.length ? <button type="button" class="tb-btn sm td-more" onClick={() => setAll(true)}>Show {items.length - first.length} more</button>
        : digest.more > 0 && <p class="td-note">And {digest.more} more on your computer</p>}
      {waiting && <p class="td-note">Your computer cannot be reached. It hears what you have seen when it is back.</p>}
      <p class="pp-said" role="status">{said === "Waiting for your computer." ? "" : said}</p>
    </section>
  );
}

function Words({ u }: { u: PhoneUpdate }) {
  return (
    <>
      <span class="pu-words">
        <strong class="pu-title" dir="auto">{u.title}</strong>
        <span class="pu-what" dir="auto">{u.what}</span>
        <span class="pu-when">{[u.site !== u.title && u.site, ago(u.at), !u.link && "opens on your computer"].filter(Boolean).join(" · ")}</span>
      </span>
      <Icon name={u.link ? "popout" : "laptop"} size={14} />
    </>
  );
}
