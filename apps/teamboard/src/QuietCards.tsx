// Cards gone quiet (Labs): the state behind the board's "Gone quiet" quick filter, and its small pieces of screen.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Chip, Icon } from "@mini/kit";
import type { Column, Task } from "./core";
import type { KvStore } from "./personal";
import { DEFAULT_QUIET, QUIET_CHOICES, QUIET_HINT, QUIET_KEY, parseQuietAfter, quietCards, quietLine } from "./quiet";
import type { QuietAfter } from "./quiet";

const NONE: ReadonlyMap<string, number> = new Map();

export interface QuietState {
  /** The lab is on. */
  on: boolean;
  /** Days by task id, for the cards. */
  days: ReadonlyMap<string, number>;
  /** The same while the filter is on, else null. */
  only: ReadonlyMap<string, number> | null;
  after: QuietAfter;
  toggle: () => void;
  clear: () => void;
  choose: (after: QuietAfter) => void;
}

export function useQuietCards({ on, store, tasks, columns, doneColumn }: { on: boolean; store: KvStore; tasks: Task[]; columns: Column[]; doneColumn: string | undefined }): QuietState {
  const [after, setAfter] = useState<QuietAfter>(DEFAULT_QUIET);
  const [picked, setPicked] = useState(false);
  const chosen = useRef(false);
  useEffect(() => {
    if (!on) { setPicked(false); return; }
    let live = true;
    store.get(QUIET_KEY).then((raw) => { if (live && !chosen.current) setAfter(parseQuietAfter(raw)); }).catch(() => { /* nothing remembered here: seven days */ });
    return () => { live = false; };
  }, [on, store]);
  // Every refresh brings new task rows, so the days are counted again then; no timer of its own.
  const days = useMemo(() => (on ? quietCards(tasks, { columns, doneColumn, now: Date.now(), after }) : NONE), [on, tasks, columns, doneColumn, after]);
  return {
    on, days, only: on && picked ? days : null, after,
    toggle: () => setPicked((v) => !v),
    clear: () => setPicked(false),
    choose: (next) => {
      chosen.current = true;
      setAfter(next);
      void store.set(QUIET_KEY, { days: next }).catch(() => { /* it still holds while the board is open */ });
    },
  };
}

/** The chip among the quick filters: only while some card is quiet, or while it is the one that is on. */
export function QuietChip({ quiet, tasks, pending }: { quiet: QuietState; tasks: Task[]; pending: boolean }) {
  if (!quiet.on) return null;
  const count = tasks.reduce((n, t) => n + (quiet.days.has(t.id) ? 1 : 0), 0);
  if (!count && !quiet.only) return null;
  return <Chip pressed={!!quiet.only} title={`Started cards with no change for ${quiet.after} days or more. ${QUIET_HINT}`} count={pending || !count ? undefined : count} onClick={quiet.toggle}>Gone quiet</Chip>;
}

/** After how many days a card is quiet, and what that means while the filter is on. */
export function QuietChoice({ quiet }: { quiet: QuietState }) {
  if (!quiet.on) return null;
  return (
    <>
      <span class="tb-ctl">
        <Icon name="clock" size={14} />
        <select class="inp sm" aria-label="A card is quiet after" title={QUIET_HINT} value={String(quiet.after)} onChange={(e) => quiet.choose(parseQuietAfter({ days: Number(e.currentTarget.value) }))}>
          {QUIET_CHOICES.map((d) => <option key={d} value={String(d)}>Quiet after {d} days</option>)}
        </select>
      </span>
      {quiet.only && <span class="tb-quiet-hint muted">Cards past the first column or To do, and not done. {QUIET_HINT}</span>}
    </>
  );
}

export function QuietLine({ days, comments }: { days: number | undefined; comments: number }) {
  return days === undefined ? null : <span class="t-quiet" title={QUIET_HINT}><Icon name="clock" size={12} /> <span>{quietLine(days, comments)}</span></span>;
}
