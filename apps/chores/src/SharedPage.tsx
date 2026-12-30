// One shared chore: whose turn it is and who takes turns, and who did it when, with a quiet way to say thank you.
import { AsideTime, Avatar, Button, Checkbox, IconButton, ListRow, MenuItem, Popover, useKeepFocus, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useRef, useState } from "preact/hooks";
import { moveRows } from "./ChoreList";
import { menuAt, type MenuAt } from "./ChoreMenu";
import { capital, dateBeside, dateText, fullDate } from "./days";
import { useSettled } from "./motion";
import { useRowStops } from "@mini/kit/src/rowStops";
import { doneWhen, helping, mayThank, namesText, onItFor, pausedText, turnText, type SharedChore, type SharedDone } from "./shared";
import type { Back, Shared } from "./useShared";

const SHOWN = 12;

export function SharedPage({ c, shared, today, onDone, onDoneOn, onAskHand, onNote, onOnIt, onMenu, onEntry, onResume, onTell, onTick }: {
  c: SharedChore; shared: Shared; today: string; onDone: () => void; onDoneOn: () => void; onAskHand: () => void; onNote: () => void; onOnIt: (what: "on-it" | "not-on-it") => void; onMenu: (at: MenuAt) => void; onEntry: (e: SharedDone) => void; onResume: () => void;
  /** Makes a change and says it with a way back. */
  onTell: (text: string, work: () => Promise<Back>) => void;
  onTick: (part: string, yes: boolean) => void;
}) {
  const [all, setAll] = useState(false);
  const [passing, setPassing] = useState<{ x: number; y: number } | null>(null), [taking, setTaking] = useState<{ x: number; y: number } | null>(null);
  const under = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  const { row, line, turn, passedBy, asks, helps, on } = c, { me, mayWrite } = shared, name = row.name;
  const inLine = line.some((p) => p.id === me.id), mine = turn?.id === me.id, others = line.filter((p) => p.id !== me.id && !c.back.has(p.id));
  const doneByMe = c.history.some((h) => h.mine && h.day === today);
  const lastBy = (id: string) => c.history.find((h) => h.by?.id === id || h.with?.some((p) => p.id === id))?.day;
  const facts = [
    ["How often", capital(row.rhythm) + (row.season ? `, only ${row.season}` : "")],
    ["Really done", row.usually ? `Usually ${row.usually}` : ""],
    ["Place", row.place ?? ""],
  ].filter(([, v]) => v);
  const paused = row.status === "paused", when = paused ? pausedText(c, me.id, today) : capital(row.when), date = paused ? "" : dateBeside(row.due, today, when);
  const iAsk = asks?.by.id === me.id, iHelp = !!helps && mine, word = asks?.note ?? helps?.note;
  const whose = on || asks || helps ? turnText(c, me.id) : !turn || line.length < 2 ? "" : mine ? (passedBy ? `Your turn, passed on by ${passedBy.name}` : "Your turn") : `${turn.name}'s turn${passedBy ? `, passed on by ${passedBy.id === me.id ? "you" : passedBy.name}` : ""}`;
  // For one that is not due for long the menu has it, so the ways to look back stay on the page.
  const onIt = row.status === "later" && !on ? undefined : onItFor(c, me.id);
  const state = useRef<HTMLParagraphElement>(null), takers = useRef<HTMLOListElement>(null), times = useRef<HTMLElement>(null);
  const shown = all ? c.history : c.history.slice(0, SHOWN), keyOf = (h: SharedDone) => `${h.day}:${h.by?.id ?? ""}`;
  useSettled(state, `${when} ${whose}`);
  useListMotion(takers, line.map((p) => p.id));
  useRowStops(times);
  useListMotion(times, shown.map(keyOf));
  return (
    <div ref={page} class="ch-page">
      <p ref={state} class="ch-state">{when}{date && <span class="muted"> · {date}</span>}{whose && <span class="muted"> · {whose}</span>}</p>
      {mayWrite && <div class="ch-acts">
        {paused ? <Button onClick={onResume}>Turn on again</Button> : <Button icon={doneByMe ? "check" : undefined} disabled={doneByMe} onClick={onDone}>{doneByMe ? "Done today" : row.doneToday ? "I did it too" : "Done"}</Button>}
        {/* Whoever just did it is the one who knows what the next person should. */}
        {doneByMe ? <Button haspopup="dialog" onClick={onNote}>{c.notes.some((n) => n.by.id === me.id) ? "Edit note" : "Leave a note"}</Button> : onIt ? <Button onClick={() => onOnIt(onIt)}>{onIt === "on-it" ? "I’m on it" : "I’m not on it"}</Button> : <Button haspopup="dialog" onClick={onDoneOn}>Done on another day</Button>}
        {!paused && <Button haspopup="menu" onClick={(e) => onMenu(menuAt(e, row, "not-now"))}>Not now</Button>}
        <IconButton icon="more" label={`More for ${name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} />
      </div>}
      {row.due && (on ?? turn)?.id === me.id && <AsideTime host={mini} date={{ id: `team:${row.id}`, title: row.name, day: row.due < today ? today : row.due, open: { view: "main", params: { shared: row.id } } }} />}
      {(word || (mayWrite && (asks || iHelp))) && <div class="ch-hand">
        {word && <p>{word}</p>}
        {mayWrite && (iAsk ? <Button size="sm" onClick={() => onTell(`You no longer ask for a hand: ${name}`, () => shared.askForHand(c, null))}>Never mind</Button>
          : asks ? <Button size="sm" label={`I’ll do it, for ${asks.by.name}`} onClick={() => onTell(helping(c), () => shared.help(c, true))}>I’ll do it</Button>
          : iHelp && <Button size="sm" onClick={() => onTell(`You do not do it after all: ${name}`, () => shared.help(c, false))}>I can’t after all</Button>)}
      </div>}
      {c.notes.length > 0 && <section>
        <h3 class="ch-group mini-home-label">For next time</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="ch-line" role="list">{c.notes.map((n) => (
          <li key={n.by.id} class="ch-taker"><Avatar name={n.by.name} size={24} /><span class="ch-who">{n.note}<span class="muted">{`${n.by.id === me.id ? "You" : n.by.name}, ${doneWhen(n.day, today)}`}</span></span>
            {mayWrite && !doneByMe && n.by.id === me.id && <Button size="sm" kind="ghost" label="Change your note for next time" haspopup="dialog" onClick={onNote}>Change</Button>}</li>
        ))}</ul>
      </section>}
      {c.parts.length > 0 && <section>
        <h3 class="ch-group mini-home-label">Parts</h3>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul class="ch-parts" role="list">{c.parts.map((p) => { const mineToo = p.by.some((x) => x.id === me.id); return (
          // Done today, all of it is: the boxes stay ticked until the next time begins. What someone else did is theirs to untick.
          <li key={p.name}><Checkbox checked={row.doneToday || p.by.length > 0} disabled={!mayWrite || paused || row.doneToday || (p.by.length > 0 && !mineToo)} label={p.name} sub={p.by.length && !row.doneToday ? capital(namesText(p.by, me.id)) : undefined} onChange={(yes) => onTick(p.name, yes)} /></li>
        ); })}</ul>
      </section>}
      <section>
        <h3 class="ch-group mini-home-label">Taking turns</h3>
        {line.length === 0 ? <p class="muted ch-none">Nobody takes turns on this yet. Whoever joins and did it longest ago is next.</p>
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          : <ol ref={takers} class="ch-line" role="list">{line.map((p) => { const last = lastBy(p.id), back = c.back.get(p.id); return (
              <li key={p.id} data-flip-key={p.id} class="ch-taker"><Avatar name={p.name} size={24} /><span class="ch-who">{p.id === me.id ? "You" : p.name}<span class="muted">{back ? `away, back on ${dateText(back, today)}` : last ? `last did it ${doneWhen(last, today)}` : "not done it yet"}</span></span>{p.id === turn?.id && line.length > 1 && <span class="ch-turn" data-yours={mine ? "" : undefined}>{helps ? "This time" : "Next"}</span>}</li>
            ); })}</ol>}
        {line.length > 1 && !turn && !paused && <p class="muted ch-none">Everyone who takes turns is away just now.</p>}
        {mayWrite && <div class="ch-acts ch-turn-acts">
          {!inLine && <Button size="sm" onClick={() => onTell(`You take turns now: ${name}`, () => shared.join(c))}>Take turns</Button>}
          {mine && !helps && !asks && <Button size="sm" haspopup="dialog" onClick={onAskHand}>Ask for a hand</Button>}
          {mine && !helps && others.length > 0 && <Button size="sm" haspopup="menu" onClick={(e) => setPassing(under(e))}>Pass it on</Button>}
          {inLine && <Button size="sm" kind="ghost" onClick={() => onTell(`You no longer take turns: ${name}`, () => shared.leave(c))}>Leave the turns</Button>}
          {/* Whoever left the household cannot press it themselves, and their turn would stand for good. */}
          {line.some((p) => p.id !== me.id) && <Button size="sm" kind="ghost" haspopup="menu" onClick={(e) => setTaking(under(e))}>Take someone out</Button>}
        </div>}
      </section>
      <dl class="ch-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {row.notes && <section><h3 class="ch-group mini-home-label">Notes</h3><p class="ch-notes">{row.notes}</p></section>}
      <section ref={times}>
        <h3 class="ch-group mini-home-label">History</h3>
        {c.history.length === 0 ? <p class="muted ch-none">No dates yet.</p>
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          : <ul class="ch-history" role="list" onKeyDown={moveRows}>{shown.map((h) => <Entry key={keyOf(h)} id={keyOf(h)} h={h} mayChange={mayWrite} me={me.id} onEntry={onEntry}
              onThank={mayWrite && mayThank(h, c, me.id, today) ? () => onTell(`You thanked ${h.by?.name}`, () => shared.thank(c, h.day)) : undefined} />)}</ul>}
        {c.history.length > SHOWN && !all && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show all ${c.history.length}`}</Button>}
      </section>
      {passing && <Popover x={passing.x} y={passing.y} width={230} label="Pass this turn to" onClose={() => setPassing(null)}>
        {others.map((p) => <MenuItem key={p.id} icon="user" onClick={() => { setPassing(null); onTell(`${p.name} has this turn: ${name}`, () => shared.pass(c, p)); }}>{p.name}</MenuItem>)}
      </Popover>}
      {taking && <Popover x={taking.x} y={taking.y} width={230} label="Take out of the turns" onClose={() => setTaking(null)}>
        {line.filter((p) => p.id !== me.id).map((p) => <MenuItem key={p.id} icon="user" onClick={() => { setTaking(null); onTell(`${p.name} no longer takes turns: ${name}`, () => shared.takeOut(c, p)); }}>{p.name}</MenuItem>)}
      </Popover>}
    </div>
  );
}

function Entry({ id, h, me, mayChange, onEntry, onThank }: { id: string; h: SharedDone; me: string; mayChange: boolean; onEntry: (e: SharedDone) => void; onThank?: () => void }) {
  const who = !h.by ? "Before it was shared" : `${h.mine ? "You" : h.by.name}${h.with ? `, with ${namesText(h.with, me)}` : ""}`;
  const sub = [who, h.note, h.thanks.length > 0 && `Thanks from ${namesText(h.thanks, me)}`].filter(Boolean).join(" · ");
  if (h.mine && mayChange) return <li data-flip-key={id}><ListRow wrap data-col="open" title={fullDate(h.day)} sub={sub} meta="Change" aria-label={`Change ${fullDate(h.day)}, ${sub.replaceAll(" · ", ", ")}`} onClick={() => onEntry(h)} /></li>;
  return <li data-flip-key={id}><ListRow wrap title={fullDate(h.day)} sub={sub} actions={onThank && <span data-col="act"><Button size="sm" label={`Say thanks to ${h.by?.name}`} onClick={onThank}>Say thanks</Button></span>} /></li>;
}
