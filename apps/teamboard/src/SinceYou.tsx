// Since you last looked (Labs): when the picture of the board is taken and compared with, and its small pieces of screen.
//
// A visit starts when the board opens or comes back into sight, and ends when it goes out of sight or closes. The board as it
// is counts as looked at once it has been in sight for a while, or its notice was answered; until then the older picture is
// kept, so a glance of two seconds loses nothing.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Column, Task } from "./core";
import type { KvStore } from "./personal";
import { RESAVE_MS, SEEN_CAP, SIGHT_MS, comparable, newsIds, newsOf, ownChange, ownRemoval, parseSeen, takeSeen, whenWords } from "./since";
import type { Seen } from "./since";

interface Visit {
  inSight: boolean;
  /** Only a board read after this moment is what the person came back to. */
  from: number;
  /** Still to be compared with the stored picture. */
  pending: boolean;
  /** What is on the board now counts as looked at. */
  settled: boolean;
  timer: number;
  /** The stored picture: undefined until it was read; `unreadable` leaves it alone for good. */
  kept: Seen | null | undefined;
  unreadable: boolean;
  /** The person changed something before the board counted as looked at. */
  patched: boolean;
  savedAt: number;
  /** Turned on while the board was open: they have been looking at it, so an older picture says nothing true. */
  restart: boolean;
}

export interface SinceState {
  on: boolean;
  /** The notice waits to be read. */
  asking: boolean;
  line: string;
  /** When the board was last looked at here. */
  when: string;
  cut: boolean;
  cards: ReadonlyMap<string, string>;
  /** The same while only those cards are shown, else null. */
  only: ReadonlyMap<string, string> | null;
  show: () => void;
  toggle: () => void;
  clear: () => void;
  dismiss: () => void;
  /** The person made (no `before`) or changed a task here. */
  own: (before: Task | undefined, after: Task) => void;
  ownGone: (id: string) => void;
}

const NONE: ReadonlyMap<string, string> = new Map();

export function useSinceYou(p: { on: boolean; store: KvStore; storeKey: string; boardId: string | undefined; tasks: Task[]; columns: Column[]; doneColumn: string | undefined; meId: string;
  /** When the board was last read. */
  readAt: number | null }): SinceState {
  const { on, store, storeKey, readAt } = p;
  const [found, setFound] = useState<{ base: Seen; changed: ReadonlySet<string>; gone: ReadonlySet<string>; when: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [picked, setPicked] = useState(false);
  const [readTick, setReadTick] = useState(0);
  const visit = useRef<Visit | null>(null);
  const mounted = useRef(false);
  const now = useRef(p);
  now.current = p;

  const save = (v: Visit) => {
    const { boardId, tasks, doneColumn } = now.current;
    if (!boardId || v.unreadable) return;
    v.kept = takeSeen(boardId, tasks, doneColumn, Date.now());
    v.patched = false;
    v.savedAt = v.kept.at;
    void store.set(storeKey, v.kept).catch(() => { /* next time there is less to compare with */ });
  };
  const settle = () => { const v = visit.current; if (v && !v.pending) { v.settled = true; save(v); } };

  useEffect(() => {
    const restart = mounted.current;
    mounted.current = true;
    if (!on) { setFound(null); setAsking(false); setPicked(false); return; }
    const v: Visit = { inSight: false, from: 0, pending: true, settled: false, timer: 0, kept: undefined, unreadable: false, patched: false, savedAt: 0, restart };
    visit.current = v;
    store.get(storeKey).then((raw) => { v.kept = parseSeen(raw); }, () => { v.kept = null; v.unreadable = true; }).then(() => { if (visit.current === v) setReadTick((n) => n + 1); });
    const leave = () => {
      if (!v.inSight) return;
      v.inSight = false;
      window.clearTimeout(v.timer);
      if (v.settled) save(v);
      else if (v.patched && v.kept && !v.unreadable) { v.patched = false; void store.set(storeKey, v.kept).catch(() => {}); }
    };
    let first = true;
    const offActive = mini.onActive((active) => {
      if (!active) leave();
      else if (!v.inSight) {
        v.inSight = true;
        if (!first) { v.from = Date.now(); v.pending = true; v.settled = false; }
        setReadTick((n) => n + 1);
      }
      first = false;
    });
    window.addEventListener("pagehide", leave);
    return () => {
      offActive();
      window.removeEventListener("pagehide", leave);
      leave();
      visit.current = null;
    };
  }, [on, store, storeKey]);

  useEffect(() => {
    const v = visit.current, { boardId, tasks, columns } = now.current;
    if (!v || !v.inSight || v.kept === undefined || !boardId || readAt === null || readAt < v.from) return;
    if (!v.pending) { if (v.settled && Date.now() - v.savedAt >= RESAVE_MS) save(v); return; }
    v.pending = false;
    if (!v.kept || v.restart || v.kept.board !== boardId) { v.restart = false; settle(); return; }
    if (comparable(v.kept, boardId, Date.now())) {
      const ids = newsIds(v.kept, tasks, columns);
      const any = ids.changed.size + ids.gone.size > 0;
      setFound(any ? { base: v.kept, ...ids, when: whenWords(v.kept.at, Date.now()) } : null);
      setAsking(any);
      setPicked(false);
    }
    window.clearTimeout(v.timer);
    v.timer = window.setTimeout(settle, SIGHT_MS);
  }, [on, readAt, readTick, p.boardId]);

  const news = useMemo(() => (on && found ? newsOf(found.base, { tasks: p.tasks, columns: p.columns, doneColumn: p.doneColumn, meId: p.meId, changed: found.changed, gone: found.gone }) : null),
    [on, found, p.tasks, p.columns, p.doneColumn, p.meId]);
  const only = news && picked && news.cards.size > 0 ? news.cards : null;

  // The pressed button goes with its notice: focus moves to the first of the cards it showed.
  const toCards = useRef(false);
  useEffect(() => {
    if (!only || !toCards.current) return;
    toCards.current = false;
    document.querySelector<HTMLElement>("[data-task]")?.focus();
  }, [only]);

  const patch = (change: (seen: Seen) => Seen) => {
    const v = visit.current;
    if (!v) return;
    if (v.kept && !v.settled) { v.kept = change(v.kept); v.patched = true; }
    setFound((f) => (f ? { ...f, base: change(f.base) } : f));
  };
  return {
    on, asking: asking && !!news?.line, line: news?.line ?? "", when: found?.when ?? "", cut: !!found?.base.cut, cards: news?.cards ?? NONE, only,
    show: () => { toCards.current = true; setAsking(false); setPicked(true); settle(); },
    toggle: () => setPicked((x) => !x),
    clear: () => setPicked(false),
    dismiss: () => { setAsking(false); setPicked(false); setFound(null); settle(); },
    own: (before, after) => patch((s) => ownChange(s, before, after)),
    ownGone: (id) => patch((s) => ownRemoval(s, id)),
  };
}

/** The one line on coming back. "Show them" hands over to the chip under Filters. */
export function SinceNotice({ since, onShow }: { since: SinceState; onShow: () => void }) {
  return (
    <div class="tb-since">
      <Banner icon="history" title="Since you last looked" onDismiss={since.dismiss} dismissLabel="Dismiss what changed"
        action={since.cards.size > 0 ? <Button size="sm" onClick={onShow}>Show them</Button> : undefined}>
        {since.line}. <span class="muted" title="It goes by new and removed tasks, and by column, person and due date. What you changed here is not counted.">This device last had the board open {since.when}.{since.cut ? ` On a board this big it compares ${SEEN_CAP} tasks.` : ""}</span>
      </Banner>
    </div>
  );
}

/** The chip among the quick filters, once "Show them" was pressed: it stays for this visit. */
export function SinceChip({ since, tasks, pending }: { since: SinceState; tasks: Task[]; pending: boolean }) {
  if (!since.on || since.asking || !since.cards.size) return null;
  const count = tasks.reduce((n, t) => n + (since.cards.has(t.id) ? 1 : 0), 0);
  return <Chip pressed={!!since.only} title={`Tasks that changed since this device last had the board open, ${since.when}`} count={pending || !count ? undefined : count} onClick={since.toggle}>Since you last looked</Chip>;
}

export function SinceLine({ words }: { words: string | undefined }) {
  return words ? <span class="t-since"><Icon name="history" size={11} /> <span>{words}</span></span> : null;
}
