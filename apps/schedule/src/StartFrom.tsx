// "Start from…" under what to talk about (pointSets.ts, Labs): an agenda for this kind of event, the person's own sets, and a way to keep
// the points that are here. Choosing one fills the box; the person still adds it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, MenuItem, MenuSep, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { EventKind } from "./model";
import { SETS_KEY, SETS_NOT_READ, isKept, keepSet, linesNew, readSets, startsFor, writeSets, type PointSet } from "./pointSets";
import { cut } from "./talk";

const MENU_WIDTH = 280;
const readStored = async (): Promise<unknown> => (await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: SETS_KEY }))?.value;
const read = async (): Promise<PointSet[]> => readSets(await readStored());
const write = async (sets: readonly PointSet[]) => mini.cap("storage.kv", "set", { key: SETS_KEY, value: writeSets(sets, await readStored()) });

export interface PointSetsProps {
  kind: EventKind;
  /** How many people the event is for, its host included. */
  people: number;
  title: string;
  /** The points on the event, and what is typed already. */
  points: readonly string[]; typed: readonly string[];
  onUse: (lines: string[]) => void;
  onSaid: (said: { text: string; undo?: () => Promise<void> }) => void;
  onProblem: (text: string) => void;
}

export function PointSets({ kind, people, title, points, typed, onUse, onSaid, onProblem }: PointSetsProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [sets, setSets] = useState<PointSet[] | null>(null), [forgetting, setForgetting] = useState(false);
  const live = useRef(true);
  const look = () => read().then((s) => { if (live.current) setSets(s); }, () => { if (live.current) setSets([]); });
  useEffect(() => { live.current = true; void look(); return () => { live.current = false; }; }, []);
  const close = () => { setAt(null); setForgetting(false); };
  const use = (lines: readonly string[]) => {
    close();
    const add = linesNew(lines, [...points, ...typed]);
    if (add.length === 0) onSaid({ text: "Those points are here already." }); else onUse(add);
  };
  /** Reads again first: another window may have kept one since. */
  const change = async (to: (now: PointSet[]) => { sets: PointSet[]; said: string } | null, why: string, taken?: (from: PointSet[]) => PointSet[]) => {
    close();
    try {
      const next = to(await read());
      if (!next) return;
      await write(next.sets);
      if (!live.current) return;
      setSets(next.sets);
      onSaid({ text: next.said, undo: async () => { const back = taken ? taken(await read()) : []; await write(back); if (live.current) setSets(back); } });
    } catch (e) { if (live.current) onProblem(e instanceof Error && e.message === SETS_NOT_READ ? SETS_NOT_READ : why); }
  };
  const keep = () => {
    let made: PointSet | null = null, was: PointSet | null = null, dropped: PointSet[] = [];
    return change((now) => {
      const k = keepSet(now, title, points, Date.now(), crypto.randomUUID());
      if (!k) return null;
      ({ made, was } = k);
      dropped = now.filter((s) => s.id !== k.made.id && !k.sets.some((x) => x.id === s.id));
      return { sets: k.sets, said: was ? `Changed your set “${cut(k.made.name, 60)}”.` : `Kept as “${cut(k.made.name, 60)}”. You can start another meeting from it.` };
    }, "The points were not kept.", (from) => [...from.filter((s) => s.id !== made?.id), ...(was ? [was] : []), ...dropped].sort((a, b) => b.at - a.at));
  };
  const forget = (gone: PointSet) => change((now) => ({ sets: now.filter((s) => s.id !== gone.id), said: `Forgot “${cut(gone.name, 60)}”.` }), "That set was not removed.",
    (from) => [...from.filter((s) => s.id !== gone.id), gone].sort((a, b) => b.at - a.at));

  const mine = sets ?? [], canKeep = sets !== null && points.length > 1 && !isKept(mine, points);
  return (
    <>
      <Button size="sm" kind="ghost" icon="list" haspopup="menu" expanded={!!at} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        void look();
        setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 4 });
      }}>Start from…</Button>
      {at && (
        <Popover key={forgetting ? "forget" : "start"} x={at.x} y={at.y} width={MENU_WIDTH} label={forgetting ? "Sets to forget" : "Points to start from"} onClose={close}>
          {forgetting ? mine.map((s) => <MenuItem key={s.id} icon="trash" onClick={() => void forget(s)}>{`Forget “${cut(s.name, 40)}”`}</MenuItem>) : <>
            {mine.map((s) => <MenuItem key={s.id} icon="bookmark" sub={s.lines.join(" · ")} onClick={() => use(s.lines)}>{s.name}</MenuItem>)}
            {mine.length > 0 && <MenuSep />}
            {startsFor(kind, people).map((s) => <MenuItem key={s.name} icon="list" sub={s.lines.join(" · ")} onClick={() => use(s.lines)}>{s.name}</MenuItem>)}
            {(canKeep || mine.length > 0) && <MenuSep />}
            {canKeep && <MenuItem icon="plus" onClick={() => void keep()}>Keep these points for another meeting</MenuItem>}
            {mine.length > 0 && <MenuItem icon="trash" onClick={() => setForgetting(true)}>Forget a set…</MenuItem>}
          </>}
        </Popover>
      )}
    </>
  );
}
