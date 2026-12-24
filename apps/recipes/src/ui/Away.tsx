// "Since you last looked", on top of Routines (../away.ts for every word): what ran by itself while nobody watched, a line per
// routine with Open, Undo… or the one step that puts it right. Seen once it was on screen: it is gone the next time the tab
// opens, or when it is dismissed. Nothing at all when nothing ran.
import { Button, Icon, IconButton, ago } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { type Away as AwayNews, type AwayRow, FIRST_LOOK_MS, awayOpen, awaySince, awayTimes, awayTitle, awayWords } from "../away";
import { type RunRecord, deviceTzOffset, formatWhen, midLine } from "../core";
import { type Listing, canUndo, didOf } from "../runDid";
import type { RoutineRow } from "./api";
import { RunDid, RunDidFold } from "./RunDid";

/** Recipes' own storage: until when the person has seen what ran by itself (unix ms). */
export const LOOKED_KEY = "routines-looked";
/** On screen this long, it was seen. */
const SEEN_AFTER_MS = 1_500;
/** What shows before "Show N more". Everything that needs a look always shows. */
const SHOWN = 4;

export interface AwayApi { news: AwayNews<RoutineRow> | null; first: boolean; dismiss: () => void; /** Shown from a time of its own (the daily summary's), and the way to ask for one. */ from?: number; showSince: (at: number) => void }

/** `showing`: the Routines tab is on screen. What was seen stays until the person leaves the tab or Mini. */
export function useAway(rows: RoutineRow[] | null, showing: boolean, /** From when, if a link asks (../dailySummary.ts). */ asked?: number): AwayApi {
  const [since, setSince] = useState<{ at: number; first: boolean; from?: true } | null>(asked === undefined ? null : { at: asked, first: false, from: true });
  const seen = useRef(0);
  const [onScreen, setOnScreen] = useState(() => mini.visible !== false);
  useEffect(() => {
    let live = true;
    const start = (at: unknown) => { if (live) setSince((now) => now ?? (typeof at === "number" && Number.isFinite(at) ? { at, first: false } : { at: Date.now() - FIRST_LOOK_MS, first: true })); };
    let kept: Promise<unknown>;
    try { kept = Promise.resolve(mini.kv.get<unknown>(LOOKED_KEY)); } catch { return; }
    // Not readable: better nothing than telling old runs as new.
    kept.then(start, () => undefined);
    return () => { live = false; };
  }, []);
  const news = useMemo(() => (since && rows ? awaySince(rows, since.at) : null), [rows, since]);
  const keep = (at: number) => { seen.current = at; try { void Promise.resolve(mini.kv.set(LOOKED_KEY, at)).catch(() => undefined); } catch { /* told once more the next time */ } };
  const upTo = news?.upTo;
  const quietFirst = !!since?.first && !!rows && !news;
  useEffect(() => {
    if (!showing || !onScreen || (upTo === undefined && !quietFirst)) return;
    const t = setTimeout(() => keep(upTo ?? Date.now() - 60_000), SEEN_AFTER_MS);
    return () => clearTimeout(t);
  }, [showing, onScreen, upTo, quietFirst]);
  const leave = () => { const at = seen.current; if (at) setSince((s) => (s && at > s.at ? { at, first: false } : s)); };
  useEffect(() => { if (!showing || !onScreen) leave(); }, [showing, onScreen]);
  useEffect(() => mini.onActive(setOnScreen), []);
  return { news, first: !!since?.first, ...(since?.from ? { from: since.at } : {}), showSince: (at) => setSince({ at, first: false, from: true }), dismiss: () => { if (upTo !== undefined) { keep(upTo); leave(); } } };
}

interface Props {
  away: AwayApi;
  actions: readonly Listing[];
  refresh: () => unknown;
  /** The button of a routine that needs a look; null when there is none to press. */
  button: (r: RoutineRow) => { label: string; icon: string; busy?: boolean; press: () => void } | null;
}

export function Away({ away, actions, refresh, button }: Props) {
  const title = useId();
  const [all, setAll] = useState(false);
  const { news } = away;
  if (!news) return null;
  const shown = all ? news.rows : news.rows.slice(0, Math.max(SHOWN, news.look));
  const more = news.rows.length - shown.length;
  return (
    <section class="rc-away mini-settle-sm" aria-labelledby={title} data-testid="away">
      <div class="aw-head">
        <h2 class="aw-title" id={title}>{awayTitle(news, away.first, away.from === undefined ? undefined : midLine(formatWhen(away.from, deviceTzOffset(), Date.now())))}</h2>
        <IconButton icon="x" size={14} label="Dismiss" onClick={() => { away.dismiss(); }} />
      </div>
      <ul class="aw-rows">{shown.map((row) => <Line key={row.routine.id} row={row} actions={actions} refresh={refresh} button={button} />)}</ul>
      {more > 0 && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${more} more`}</Button>}
    </section>
  );
}

function Line({ row, actions, refresh, button }: { row: AwayRow<RoutineRow> } & Omit<Props, "away">) {
  const [open, setOpen] = useState(false);
  const now = Date.now();
  const name = row.routine.label;
  const did = new Map(row.runs.map((r) => [r.id, didOf(r, actions, now)]));
  const changed = row.runs.flatMap((r) => did.get(r.id)?.changed ?? []);
  const runs = row.runs.filter((r) => did.get(r.id)?.changed.length);
  const undo = [...did.values()].some((d) => d && canUndo(d).length);
  const one = awayOpen(changed);
  const fix = row.failed ? button(row.routine) : null;
  const last = row.runs[0] as RunRecord;
  return (
    <li class={row.failed ? "aw-row look" : "aw-row"}>
      <span class="aw-icon"><Icon name={row.failed ? "warn" : "check"} size={14} /></span>
      <div class="aw-what">
        <div><b>{name}</b> <span class="rc-sub" title={new Date(last.at).toLocaleString()}>{awayTimes(row, ago(last.at, Math.max(now, last.at)))}</span></div>
        <div class="aw-words">{awayWords(row, (r) => did.get(r.id) ?? null)}</div>
      </div>
      <div class="aw-acts">
        {fix && <Button size="sm" icon={fix.icon} label={`${fix.label}, for ${name}`} busy={fix.busy} disabled={fix.busy} onClick={fix.press}>{fix.label}</Button>}
        {!row.failed && one && !open && <Button size="sm" kind="ghost" label={`Open ${one.name}`} onClick={() => mini.ui.openView({ app: one.app, view: "main", params: one.params })}>Open</Button>}
        {runs.length > 0 && (undo || changed.length > 1 || open) && <Button size="sm" kind="ghost" label={`${open ? "Close" : undo ? "Undo…" : "What it did"}: ${name}`} expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : undo ? "Undo…" : "What it did"}</Button>}
      </div>
      {open && (
        <div class="aw-did rc-hist">
          {runs.length === 1 && runs[0] ? <RunDid run={runs[0]} actions={actions} onUndone={refresh} /> : runs.map((r, i) => (
            <RunDidFold key={r.id} run={r} actions={actions} onUndone={refresh} start={i === 0}><span class="when">{formatWhen(r.at, deviceTzOffset(), now)}</span></RunDidFold>
          ))}
        </div>
      )}
    </li>
  );
}
