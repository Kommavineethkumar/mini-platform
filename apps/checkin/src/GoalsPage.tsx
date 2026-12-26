// "Goals": the few things to reach in this month, quarter or year, and one page for each. The same on one's own and in a project. See
// goals.ts for what stands on them.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Disclosure, Empty, ErrorNote, Icon, KindTile, LinkButton, Pill, useListMotion } from "@mini/kit";
import type { Context, Update } from "./core";
import { dayString } from "./days";
import { GoalEdit, GoalFinish, GoalSay } from "./GoalDialogs";
import { target } from "./goalGlyphs";
import { GoalPage } from "./GoalPage";
import { GoalSpark } from "./GoalChart";
import { aimWords, amount, bareAmount, endWords, goalsHeadline, isOpen, isOver, isQuiet, isUnderWay, leftWords, longWords, daysQuiet, nowWords, periodWords, talkedWords, timeGone, type Goal } from "./goals";
import { SurePill, Track } from "./GoalSays";
import { pickable, standsFor, thereOf, useOtherGoals, type Other } from "./otherGoals";
import type { Client } from "./service";
import type { Goals, Outcome, TakeBack } from "./useGoals";
import { usePeople } from "./usePeople";
import "./goals.css";

type Doing = { what: "add"; /** The goal that was handed over on Home. */ from?: Other } | { what: "edit" | "say" | "finish"; id: string };
const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** `opened`: the goal whose page shows, null for the list. `latest`: this person's newest check-in. `onOpenCheckin`: goes to it in the list. */
export function GoalsPage({ goals, ctx, client, feed, opened, latest, start, handed, onHanded, onOpened, onOpenCheckin }: { goals: Goals; ctx: Context; client: Client; feed: Update[] | null; opened: string | null; latest: Update | null; /** Opened to say where the goal is. */ start?: "say"; /** A goal somebody wants to use here, from Home; `onHanded` once it is taken up. */ handed?: Other | null; onHanded?(): void; onOpened(id: string | null): void; onOpenCheckin(id: string): void }) {
  const [now] = useState(() => Date.now()), [doing, setDoing] = useState<Doing | null>(() => start && opened ? { what: start, id: opened } : null);
  const [said, setSaid] = useState(""), [undo, setUndo] = useState<{ back: TakeBack; to: string | null } | null>(null), [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null), list = useRef<HTMLDivElement>(null), from = useRef<string | null>(null);
  const people = usePeople(ctx, client, feed, goals.shared && !!doing), { shared } = goals, today = dayString(now), g = goals.goals.find(x => x.id === opened), others = useOtherGoals(shared, ctx, client, goals.place);
  const calm = () => { setSaid(""); setProblem(null); setUndo(null); };
  const toUndo = () => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".goal-status button")?.focus({ preventScroll: true }));
  const open = (id: string | null) => { calm(); from.current = id ? null : opened; onOpened(id); };
  // Back on the list the keyboard is on the goal it came from.
  useEffect(() => { if (opened || !from.current) return; root.current?.querySelector<HTMLElement>(`[data-goal="${from.current}"] button`)?.focus(); from.current = null; }, [opened]);
  const did = (words: string, out: Extract<Outcome, { undo: unknown }>, to: string | null) => { setDoing(null); setProblem(null); setSaid(words); setUndo({ back: out.undo, to: opened }); if (to !== opened) onOpened(to); toUndo(); };
  const run = async (go: Promise<Outcome>, words: string, to: string | null) => { calm(); const out = await go; if ("why" in out) setProblem(out.why); else did(words, out, to); };
  const putBack = async () => {
    const what = undo;
    if (!what) return;
    calm();
    const why = await goals.takeBack(what.back);
    if (why) { setProblem(why); setUndo(what); return; }
    setSaid("It is as it was."); if (what.to !== opened) onOpened(what.to);
  };
  // Used here already, it opens; else the form opens with it, and nothing is kept before Add goal.
  useEffect(() => {
    if (!handed || !goals.ready) return;
    const there = standsFor(goals.goals, handed);
    if (there) open(there.id); else if (goals.canWrite) { calm(); setDoing({ what: "add", from: handed }); }
    onHanded?.();
  }, [handed, goals.ready]);
  const status = <div class="goal-status-box"><p class="goal-status muted lab-small"><span role="status">{said}</span>{undo && <LinkButton onClick={() => void putBack()}>Undo</LinkButton>}</p><ErrorNote error={problem} />{goals.lost && <p class="muted" role="alert">{goals.lost}</p>}</div>;

  const way = goals.goals.filter(x => isUnderWay(x, today)), ahead = goals.goals.filter(x => isOpen(x) && !isUnderWay(x, today)), ended = goals.goals.filter(x => !isOpen(x)).sort((a, b) => (b.end?.at ?? 0) - (a.end?.at ?? 0));
  const groups = [...new Map(way.map(x => [`${x.from} ${x.to}`, x])).values()].map(p => ({ p, items: way.filter(x => x.from === p.from && x.to === p.to) }));
  useListMotion(list, goals.goals.map(x => x.id), { selector: "[data-goal]" });
  const at = doing && doing.what !== "add" ? goals.goals.find(x => x.id === doing.id) : undefined;
  const dialog = doing?.what === "add" || (doing?.what === "edit" && at) ? <GoalEdit goals={goals} goal={at ?? null} others={pickable(others, goals.goals)} handed={doing.what === "add" ? doing.from : undefined} people={people} now={now} onClose={() => setDoing(null)} onDone={out => did(at ? "The goal is changed." : "The goal is added.", out, at ? opened : out.id)} />
    : doing?.what === "say" && at ? <GoalSay goals={goals} goal={at} there={thereOf(at.link, others)} latest={latest} now={now} onClose={() => setDoing(null)} onDone={out => did("Saved.", out, opened)} />
    : doing?.what === "finish" && at ? <GoalFinish goals={goals} goal={at} now={now} onClose={() => setDoing(null)} onDone={out => did(out.id === at.id ? "The goal is finished." : "It goes on here.", out, out.id)} /> : null;

  const state = <>
    {goals.problem && <div class="actions"><ErrorNote error={goals.problem} /><Button onClick={goals.retry}>Try again</Button></div>}
    {!goals.problem && !goals.ready && <p class="muted" role="status">Opening goals…</p>}
    {goals.offline && <p class="muted lab-small" role="status">You are offline. This is what was here last. What you change goes out when you are back online.</p>}
  </>;
  if (g) return <section ref={root} class="goals-page" aria-label="Goals">{state}
    <GoalPage g={g} goals={goals} there={thereOf(g.link, others)} now={now} status={status} onBack={() => open(null)} onOpenCheckin={onOpenCheckin} onOpenGoal={open} acts={{
      say: () => { calm(); setDoing({ what: "say", id: g.id }); }, edit: () => { calm(); setDoing({ what: "edit", id: g.id }); }, finish: () => { calm(); setDoing({ what: "finish", id: g.id }); },
      reopen: () => void run(goals.reopen(g), "The goal is open again.", g.id), remove: () => void run(goals.remove(g), `“${g.title}” is deleted.`, null), unsay: entry => void run(goals.unsay(g, entry), "Taken back.", g.id),
    }} />{dialog}</section>;

  const any = goals.goals.length > 0;
  return <section ref={root} class="stack goals-page" aria-label="Goals">
    {any && <header class="goal-top">
      <KindTile glyph={target} tone="teal" size="lg" />
      <div class="goal-top-words"><h2>{goalsHeadline(goals.goals, now)}</h2><p class="muted">{shared ? `What everyone in ${goals.place} wants to reach.` : "What you want to reach. Only you see it."}</p></div>
      {goals.canWrite && <Button kind="primary" icon="plus" onClick={() => { calm(); setDoing({ what: "add" }); }}>Add a goal</Button>}
    </header>}
    {state}{status}
    {opened && goals.ready && !g && <p class="muted" role="status">That goal is not here any more.</p>}
    {goals.ready && !any && <Empty icon="flag" title="No goals yet" sub={goals.canWrite ? `${shared ? "Pick one or two things your team wants to reach" : "Pick one or two things you want to reach"} this quarter. With each check-in you can say how they moved.` : "The goals your team sets show up here, with how they moved."}
      action={goals.canWrite ? <Button kind="primary" onClick={() => { calm(); setDoing({ what: "add" }); }}>Add a goal</Button> : undefined} />}
    <div ref={list} class="goal-groups">
      {groups.map(({ p, items }) => <section key={`${p.from} ${p.to}`} class="goal-group" aria-label={periodWords(p, now)}>
        <div class="goal-when"><h3>{capital(periodWords(p, now))}</h3><span class={isOver(p, today) ? "goal-quiet lab-small" : "muted lab-small"}>{leftWords(p, now)}</span>{!isOver(p as Goal, today) && items.some(x => x.measure.type !== "done") && <span class="goal-key muted lab-small"><i aria-hidden="true" />How much of the time is gone</span>}</div>
        <ul class="goal-cards">{items.map(x => <GoalCard key={x.id} g={x} goals={goals} now={now} onOpen={() => open(x.id)} />)}</ul>
      </section>)}
      {ahead.length > 0 && <section class="goal-group" aria-label="Coming up"><div class="goal-when"><h3>Coming up</h3></div><ul class="goal-cards">{ahead.map(x => <GoalCard key={x.id} g={x} goals={goals} now={now} onOpen={() => open(x.id)} />)}</ul></section>}
      {ended.length > 0 && <Disclosure title="Finished goals" sub={`${ended.length} to look back on`} open={!way.length && !ahead.length ? true : undefined}><ul class="goal-ended">{ended.map(x => <li key={x.id} data-goal={x.id}><button type="button" class="goal-ended-row" onClick={() => open(x.id)}>
        <span class="goal-ended-title" dir="auto">{x.title}</span><span class="muted lab-small">{[capital(periodWords(x, now)), nowWords(x)].join(" · ")}</span>{x.end && <Pill kind={x.end.how === "reached" ? "ok" : "neutral"} icon={x.end.how === "reached" ? "check" : undefined}>{endWords(x.end)}</Pill>}</button></li>)}</ul></Disclosure>}
    </div>{dialog}
  </section>;
}

function GoalCard({ g, goals, now, onOpen }: { g: Goal; goals: Goals; now: number; onOpen(): void }) {
  const m = g.measure, quiet = isQuiet(g, now), way = goals.inWay(g).still.length;
  return <li class="goal-card goal-tile" data-goal={g.id} data-flip-key={g.id}>
    <div class="goal-tile-head"><button type="button" class="goal-tile-title" dir="auto" onClick={onOpen}>{g.title}</button>{g.last && <SurePill sure={g.last.sure} />}</div>
    <div class="goal-tile-now"><p class="goal-big">{m.type === "done" ? amount(m, g.now) : <><span class="goal-big-n">{bareAmount(m, g.now)}</span> <span class="muted">{aimWords(m)}</span></>}</p><GoalSpark g={g} /></div>
    {m.type !== "done" && <Track measure={m} value={g.now} gone={timeGone(g, now)} />}
    <p class="goal-meta muted lab-small">{goals.shared && <><span class="goal-who">{g.who ? <><Avatar name={g.who.name} size={18} />{g.mine ? "You" : g.who.name}</> : "Nobody looks after it"}</span><span aria-hidden="true">·</span></>}
      {way > 0 && <><span class="goal-who"><Icon name="warn" size={12} />{`${way} in its way`}</span><span aria-hidden="true">·</span></>}
      {quiet ? <span class="goal-who goal-quiet"><Icon name="clock" size={12} />{`Nobody has talked about it for ${longWords(daysQuiet(g, now))}`}</span> : <span>{g.from > dayString(now) ? leftWords(g, now) : talkedWords(g, now)}</span>}{g.waiting && goals.offline && <><span aria-hidden="true">·</span><span>Not sent yet</span></>}</p>
  </li>;
}
