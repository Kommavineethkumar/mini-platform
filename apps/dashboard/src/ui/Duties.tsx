// Duties on Team today: one line each for whose turn it is and who comes then, the person's own first. A turn is handed over from the
// line's menu, in one press with Undo. Under them, one quiet line for who says in Schedule that they are away today. Who has which
// turn is in core/duties.ts, the room in dutiesState.ts, writing a duty in DutyDialog.tsx.
import { useRef, useState } from "preact/hooks";
import { Button, MenuItem, useKeepFocus, useListMotion } from "@mini/kit";
import { awayFor, awayWords, changeWords, onlyOne, thenWords, untilWords, type AwayNow, type Duty, type Person, type Turn } from "../core/duties";
import type { Duties } from "../dutiesState";
import { modal } from "./ctx";
import { useWanted } from "./goto";
import { MoreMenu } from "./MoreMenu";

/** Duties before "Show all". */
const SHOWN = 3;

export function DutyLines({ team, list, away, now }: { team: Duties; list: readonly Duty[]; away: readonly AwayNow[]; now: number }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null), lines = useRef<HTMLUListElement>(null);
  const me = team.me(), writes = team.canWrite.value;
  const mine = (d: Duty) => d.on && d.turn.who.id === me;
  const sorted = [...list.filter(mine), ...list.filter((d) => !mine(d))], shown = all ? sorted : sorted.slice(0, SHOWN);
  useListMotion(lines, shown.map((d) => d.key));
  useWanted("duties", (key) => { if (!shown.some((d) => d.key === key)) setAll(true); });
  useKeepFocus(box); // a duty can go under the keyboard: removed here, or by somebody else
  const note = team.offline.value ? "Offline. Duties are as you last saw them." : team.failed.value ? "Duties are as you last saw them." : "";
  return (
    <div ref={box} class="tt-next">
      <h3 class="wu-h" id="du-title">Duties</h3>
      <ul ref={lines} class="tt-lines du-lines" id="du-lines" aria-labelledby="du-title">
        {shown.map((d) => <Line key={d.key} team={team} d={d} away={away} now={now} me={me} writes={writes} mine={mine(d)} />)}
      </ul>
      {list.length > SHOWN && <span class="tt-all"><Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer duties" : `Show all ${list.length} duties`}</Button></span>}
      {note && <p class="cu-note" role="status">{note}</p>}
    </div>
  );
}

function Line({ team, d, away, now, me, writes, mine }: { team: Duties; d: Duty; away: readonly AwayNow[]; now: number; me: string | undefined; writes: boolean; mine: boolean }) {
  const { turn } = d, until = untilWords(d, now), then = thenWords(d, me, now), refused = team.refused.value[d.key];
  const known = [...d.people, turn.who, ...team.list(now).flatMap((x) => x.people)], gone = team.left(turn.who);
  const off = gone ? null : awayFor(turn.who, away, me, team.team.value, known);
  // Who covers for them when that can only be one person, else whoever comes next and is not away too.
  const cover = off?.cover ? onlyOne(off.cover, team.team.value, known) : null;
  const other = off || gone ? [cover, ...d.people.slice(d.people.findIndex((p) => p.id === turn.by.id) + 1), ...d.people].find((p) => p && p.id !== turn.who.id && !team.left(p) && !awayFor(p, away, me, team.team.value, known)) ?? null : null;
  const give = (p: Person) => void team.pressed(d, () => team.hand(d, turn, p));
  const whose = turn.who.id === me ? "You are" : `${turn.who.name} is`;
  return (
    <li class="du-line line-in" data-duty={d.key} data-flip-key={d.key} tabIndex={-1}>
      <span class="du-what">
        <span class="du-say">
          {mine ? <b class="du-name">Your turn: <bdi>{d.title}</bdi></b> : <><b class="du-name"><bdi>{d.title}</bdi>:</b> <bdi>{turn.who.id === me ? "you" : turn.who.name}</bdi></>}
          {turn.handed && <>{mine ? " " : ", "}for <bdi>{turn.by.id === me ? "you" : turn.by.name}</bdi>{until && !mine ? "," : ""}</>}
          {until && ` ${until}`}{then && <span class="du-then">, {then}</span>}
        </span>
        {(off || gone) && (
          <span class="du-note">
            <span>{gone ? `${turn.who.name} is no longer in ${team.place()}.` : `${whose} away ${off?.until ?? ""}.`}</span>
            {writes && other && <Button size="sm" label={other.id === me ? `Take this turn of ${d.title}` : `Hand this turn of ${d.title} to ${other.name}`} onClick={() => give(other)}>{other.id === me ? "Take this turn" : <span class="du-cut">Hand it to <bdi>{other.name}</bdi></span>}</Button>}
          </span>
        )}
        {refused && <span class="du-note du-why" role="alert">{refused}</span>}
      </span>
      {writes && <span class="cu-more"><LineMenu team={team} d={d} me={me} now={now} gone={d.people.filter((p) => team.left(p))} /></span>}
    </li>
  );
}

function LineMenu({ team, d, me, now, gone }: { team: Duties; d: Duty; me: string | undefined; now: number; gone: readonly Person[] }) {
  const { turn, next } = d, press = (run: () => Promise<string | null>) => void team.pressed(d, run);
  // Those who come next stand first; nobody is offered a turn who is not in the team any more.
  const at = d.people.findIndex((p) => p.id === turn.by.id), line = [...d.people.slice(at + 1), ...d.people.slice(0, at + 1)].filter((p) => !team.left(p));
  const others = (t: Turn) => line.filter((p) => p.id !== t.who.id && p.id !== me && !(t.handed && p.id === t.by.id));
  const mineNext = next.who.id === me && turn.who.id !== me, day = changeWords(d.zone, next.start, now);
  return (
    <MoreMenu label={`More for ${d.title}`} width={280}>{(pick) => (
      <>
        {turn.who.id !== me && me && <MenuItem icon="hand" onClick={pick(() => press(() => team.hand(d, turn, { id: me, name: team.scope.peek()?.self?.name ?? "", ...(team.team.peek()?.some((p) => p.id === me) ? { team: true as const } : {}) })))}>{d.on ? "Take this turn" : "Take the next turn"}</MenuItem>}
        {turn.handed && turn.by.id !== me && !team.left(turn.by) && <MenuItem icon="history" onClick={pick(() => press(() => team.giveBack(d, turn)))}>{`Give it back to ${turn.by.name}`}</MenuItem>}
        {next.who.id !== turn.who.id && !team.left(next.who) && <MenuItem icon="refresh" onClick={pick(() => press(() => team.swap(d, turn, next)))}>{turn.who.id === me ? `Swap with ${next.who.name}` : next.who.id === me ? `Swap with ${turn.who.name}` : `Swap ${turn.who.name} and ${next.who.name}`}</MenuItem>}
        {others(turn).map((p) => <MenuItem key={p.id} icon="right" onClick={pick(() => press(() => team.hand(d, turn, p)))}>{`Hand ${d.on ? "this turn" : "it"} to ${p.name}`}</MenuItem>)}
        {mineNext && others(next).map((p) => <MenuItem key={`n${p.id}`} icon="right" onClick={pick(() => press(() => team.hand(d, next, p)))}>{`Hand my turn from ${day} to ${p.name}`}</MenuItem>)}
        {gone.map((p) => <MenuItem key={`g${p.id}`} icon="x" onClick={pick(() => press(() => team.takeOut(d, p)))}>{`Take ${p.name} out of the order`}</MenuItem>)}
        <MenuItem icon="edit" onClick={pick(() => { modal.value = { t: "duty", key: d.key }; })}>Change…</MenuItem>
        <MenuItem icon="trash" onClick={pick(() => press(() => team.remove(d)))}>Remove for everyone</MenuItem>
      </>
    )}</MoreMenu>
  );
}

/** Who says that they are away today. It names nobody else, so it never says that the others are here. */
export function AwayLine({ away }: { away: readonly AwayNow[] }) {
  return <p class="du-away" dir="auto"><span class="du-name">Away:</span> {awayWords(away)}</p>;
}
