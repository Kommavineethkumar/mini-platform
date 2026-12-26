// One goal: where it is, how it moved with the check-ins behind each change, what is in its way and when it was last talked about.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, IconButton, KindTile, LinkButton, MenuItem, Pill, Popover, useListMotion } from "@mini/kit";
import { dateWords, dayStart, dayString, dayWords, onDay } from "./days";
import { GoalChart } from "./GoalChart";
import { target } from "./goalGlyphs";
import { aimWords, amount, bareAmount, endWords, isOver, isQuiet, leftWords, measureWords, movedWords, periodWords, reachedBy, startOf, sureOf, talkedWords, timeGone, type Goal, type Said } from "./goals";
import { SurePill, Track } from "./GoalSays";
import type { There } from "./otherGoals";
import type { Goals } from "./useGoals";

const MENU_WIDTH = 230, SAID_FIRST = 12;
const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export interface GoalActs { say(): void; edit(): void; finish(): void; reopen(): void; remove(): void; unsay(entry: string): void }
export function GoalPage({ g, goals, there, now, acts, status, onBack, onOpenCheckin, onOpenGoal }: { g: Goal; goals: Goals; /** How it stands on Home or the Dashboard, when it is linked. */ there: There | null; now: number; acts: GoalActs; /** What was just done, with its Undo. */ status: ComponentChildren; onBack(): void; onOpenCheckin(id: string): void; onOpenGoal(id: string): void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [all, setAll] = useState(false), title = useRef<HTMLHeadingElement>(null), more = useRef<HTMLSpanElement>(null), list = useRef<HTMLOListElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.closest("main")?.scrollIntoView?.({ block: "start" }); }, [g.id]);
  const said = [...g.said].reverse(), shown = all ? said : said.slice(0, SAID_FIRST), today = dayString(now), way = goals.inWay(g), m = g.measure, open = !g.end;
  useListMotion(list, shown.map(s => s.entry), { view: g.id });
  const close = () => { setMenu(null); more.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const before = g.was ? goals.goals.find(x => x.id === g.was) : undefined, after = g.end?.to ? goals.goals.find(x => x.id === g.end?.to) : undefined;
  return <div class="goal-page stack">
    <div class="goal-back"><LinkButton icon="left" onClick={onBack}>All goals</LinkButton></div>
    <header class="goal-top">
      <KindTile glyph={target} tone={g.end ? undefined : "teal"} size="lg" />
      <div class="goal-top-words"><h2 ref={title} tabIndex={-1} dir="auto">{g.title}</h2>
        <p class="goal-meta muted">{goals.shared && <><span class="goal-who">{g.who ? <><Avatar name={g.who.name} size={18} />{g.mine ? "You look after it" : `${g.who.name} looks after it`}</> : "Nobody looks after it yet"}</span><span aria-hidden="true">·</span></>}<span>{capital(periodWords(g, now))}</span>{open && <><span aria-hidden="true">·</span><span>{leftWords(g, now)}</span></>}</p></div>
      {goals.canWrite && <span ref={more}><IconButton icon="more" label={`More for “${g.title}”`} haspopup="menu" expanded={!!menu} onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 }); }} /></span>}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for “${g.title}”`} onClose={close}>
        {open && <MenuItem icon="edit" onClick={() => { close(); acts.edit(); }}>Change this goal</MenuItem>}
        {open ? <MenuItem icon="flag" onClick={() => { close(); acts.finish(); }}>Finish or carry on</MenuItem> : <MenuItem icon="undo" onClick={() => { close(); acts.reopen(); }}>Open it again</MenuItem>}
        <MenuItem icon="trash" onClick={() => { close(); acts.remove(); }}>Delete this goal</MenuItem>
      </Popover>}
    </header>
    {status}
    {g.end && <section class="goal-end" aria-label="How it ended"><Pill kind={g.end.how === "reached" ? "ok" : "neutral"} icon={g.end.how === "reached" ? "check" : undefined}>{endWords(g.end)}</Pill>
      <p><span class="muted">{g.end.name ? `${goals.shared ? g.end.name : "You"}, ` : ""}{dateWords(g.end.at, now)}</span>{g.end.note && <span class="goal-end-note" dir="auto">“{g.end.note}”</span>}</p>
      {after && <LinkButton onClick={() => onOpenGoal(after.id)}>{`See it in ${periodWords(after, now)}`}</LinkButton>}</section>}
    <section class="goal-card goal-now" aria-label="Where it is">
      <div class="goal-now-head"><p class="goal-big">{m.type === "done" ? amount(m, g.now) : <><span class="goal-big-n">{bareAmount(m, g.now)}</span> <span class="muted">{aimWords(m)}</span></>}</p>{g.last && open && <SurePill sure={g.last.sure} />}</div>
      {m.type !== "done" && <Track measure={m} value={g.now} gone={open ? timeGone(g, now) : undefined} />}
      {m.type !== "done" && <p class="goal-ends muted lab-small"><span>{bareAmount(m, startOf(m))}</span>{open && g.from <= today && g.to >= today && <span class="goal-key"><i aria-hidden="true" />How much of the time is gone</span>}<span>{amount(m, m.target)}</span></p>}
      {g.done && <p class="goal-done"><span class="muted lab-small">Done looks like</span><span dir="auto">{g.done}</span></p>}
      {there && <p class="goal-there"><Icon name="link" size={14} /><span><span dir="auto">{there.words}</span> <span class="muted">{there.sub}</span></span></p>}
      <GoalChart g={g} now={now} />
      <p class={`lab-small goal-talked${isQuiet(g, now) ? " goal-quiet" : " muted"}`}>{isQuiet(g, now) && <Icon name="clock" size={13} />}{talkedWords(g, now)}</p>
      {goals.canWrite && open && g.from <= today && <div class="actions">{reachedBy(m, g.now) || isOver(g, today) ? <><Button kind="primary" onClick={acts.finish}>Finish or carry on</Button><Button onClick={acts.say}>Say where it is</Button></> : <Button kind="primary" onClick={acts.say}>Say where it is</Button>}</div>}
    </section>
    {open && way.still.length > 0 && <section class="goal-card" aria-labelledby="goal-way"><h3 id="goal-way">In its way</h3>
      <ul class="lab-list">{way.still.map(b => <li key={b.key} class="goal-block"><Icon name="warn" size={14} /><div><p dir="auto">{b.line}</p><p class="muted lab-small">{[goals.shared ? b.mine ? "You" : b.name : "", `said ${onDay(b.at, now)}`, b.helpers.length ? `${b.helpers.join(" and ")} ${b.helpers.length === 1 ? "is" : "are"} helping` : ""].filter(Boolean).join(", ").replace(/^s/, "S")}</p></div></li>)}</ul></section>}
    {open && !way.still.length && way.sorted > 0 && <p class="muted lab-small">Nothing is in its way now. {way.sorted === 1 ? "What was is sorted out." : `${way.sorted} things that were are sorted out.`}</p>}
    <section class="goal-card" aria-labelledby="goal-moved"><h3 id="goal-moved">What was said</h3>
      {!said.length ? <p class="muted">Nothing said yet. {goals.canWrite && open ? "Say where it is here, or with your next check-in." : `It begins at ${amount(m, startOf(m))}.`}</p>
        : <ol ref={list} class="goal-said">{shown.map(s => <SaidRow key={s.entry} s={s} g={g} goals={goals} now={now} onOpen={onOpenCheckin} onUnsay={() => acts.unsay(s.entry)} />)}</ol>}
      {shown.length < said.length && <Button size="sm" kind="ghost" class="lab-fold" onClick={() => setAll(true)}>{`Show ${said.length - shown.length} earlier`}</Button>}
      <p class="muted lab-small">{before ? <>It carries on from <LinkButton onClick={() => onOpenGoal(before.id)}>{periodWords(before, now)}</LinkButton></> : `Added ${onDay(g.born, now)}`}. {measureWords(m)}{g.from > today ? `, from ${dateWords(dayStart(g.from), now)}` : ""}.</p>
    </section>
  </div>;
}

function SaidRow({ s, g, goals, now, onOpen, onUnsay }: { s: Said; g: Goal; goals: Goals; now: number; onOpen(checkin: string): void; onUnsay(): void }) {
  const words = movedWords(g.measure, s.before, s.value), when = capital(dayWords(s.at, now));
  return <li data-flip-key={s.entry} data-said={s.entry}>
    <span class="goal-step" data-way={s.value === s.before ? "same" : ""} aria-hidden="true" />
    <div class="goal-said-in">
      <p class="goal-said-head"><strong>{words}</strong><span class="goal-sure" data-sure={s.sure}>{sureOf(s.sure).label}</span></p>
      <p class="goal-meta muted lab-small">{goals.shared && <><Avatar name={s.name} size={16} /><span>{s.mine ? "You" : s.name}</span><span aria-hidden="true">·</span></>}<time dateTime={new Date(s.at).toISOString()} title={new Date(s.at).toLocaleString()}>{when}</time>{s.waiting && goals.offline && <><span aria-hidden="true">·</span><span>Not sent yet</span></>}
        {s.on && s.listed && <><span aria-hidden="true">·</span><LinkButton label={`Open the check-in of ${when}`} onClick={() => onOpen(s.on ?? "")}>Open the check-in</LinkButton></>}</p>
      {s.note && <p class="goal-note" dir="auto">{s.note}</p>}
      {s.lines.length > 0 && <ul class="goal-lines" aria-label="Finished for it">{s.lines.map(l => <li key={l.words} dir="auto"><Icon name="check" size={12} /><span>{l.line}</span></li>)}</ul>}
      {s.blockers.length > 0 && <ul class="goal-lines goal-lines-way" aria-label="In its way then">{s.blockers.map(l => <li key={l.words} dir="auto"><Icon name="warn" size={12} /><span>{l.line}</span></li>)}</ul>}
    </div>
    {s.mine && goals.canWrite && !g.end && <span class="goal-act"><IconButton icon="undo" size={14} label={`Take back “${words}”`} onClick={onUnsay} /></span>}
  </li>;
}
