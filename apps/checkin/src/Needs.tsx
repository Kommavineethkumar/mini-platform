// "Rico needs you: API keys": the blockers a teammate asked this person about, each with one press to answer. They show above the
// check-in form when Check-ins is opened, and at the top of What is in the way when they arrive while the person writes. See
// askHelp.ts and useNeeds.ts.
import { useId, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, LinkButton, useListMotion } from "@mini/kit";
import type { DaysAway } from "./away";
import { notAsked, quoted, TEXT_MAX, waits } from "./askHelp";
import { useFocusNext } from "./keepFocus";
import { whereWords } from "./meet";
import { helpWords, isLong, shortText } from "./openBlockers";
import { PeoplePick } from "./PeoplePick";
import { tidyWords } from "./questions";
import { timeAgo } from "./recent";
import { listNames, type Person } from "./round";
import type { NeedRow } from "./useNeeds";
import type { About, Answer, Way } from "./useOpenBlockers";

const FOLD = 3;
/** The second click of a double click is no press of its own: it would land on the next row. */
const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };

/** `card`: on its own above the form, not inside the list. */
export function Needs({ rows, way, away, card }: { rows: NeedRow[]; way: Way; away: DaysAway; card?: boolean }) {
  const [said, setSaid] = useState<{ b: About; say: Answer } | null>(null), [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null), [all, setAll] = useState(false);
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), id = useId();
  const shown = all ? rows : rows.filter((r, i) => i < FOLD || r.writing);
  useListMotion(list, shown.map(r => r.key));
  const { focus, focusOn } = useFocusNext(root);
  // What was said shows while it holds: not once the ask is over, or it was taken back somewhere else.
  const mine = said && way.asked(said.b).find(a => a.mine), done = said && mine && !waits(mine) && way.canWrite ? said : null;
  if (!rows.length && !done && !problem) return null;

  const act = (key: string) => `[data-row="${key}"] .way-act`;
  const answer = async (b: About, say: Answer) => {
    setProblem(null); setPicking(false); setSaid({ b, say });
    way.write(b, null);
    focusOn(".need-said button");
    const failed = await way.answer(b, say);
    if (!failed) return;
    setSaid(null); setProblem(failed);
    if (say.say === "words") way.write(b, say.text);
    focusOn(act(b.key));
  };
  const send = (b: About, typed: string) => {
    const text = tidyWords(typed);
    if (!text) return;
    if (text.length > TEXT_MAX) { setProblem(`Keep it to ${TEXT_MAX} characters. This has ${text.length}. A reply to the check-in can be longer.`); return; }
    void answer(b, { say: "words", text });
  };
  const suggest = async (p: Person) => {
    if (!done) return;
    const { b } = done, say: Answer = { say: "no", instead: p };
    setProblem(null); setPicking(false); setSaid({ b, say });
    focusOn(".need-said button");
    const failed = await way.answer(b, say);
    if (failed) { setSaid({ b, say: { say: "no" } }); setProblem(failed); }
  };
  const undo = async () => {
    if (!done) return;
    const { b, say } = done;
    setProblem(null); setPicking(false);
    focusOn(act(b.key));
    const failed = await way.answer(b, null);
    if (failed) { focus.current = null; setSaid({ b, say }); setProblem(failed); }
  };
  const close = (b: About) => { setProblem(null); focusOn(`[data-row="${b.key}"] .need-write`); way.write(b, null); };
  const words = (d: { b: About; say: Answer }): string => {
    const what = d.say.say === "on" ? "that you are on it" : d.say.say === "words" ? "your answer" : d.say.instead ? `that you suggest ${d.say.instead.name}` : "that it is not you";
    return way.offline ? `${d.b.name} sees ${what} once you are back online.` : `${d.b.name} sees ${what}.`;
  };

  return <div ref={root} class={card ? "lab-card needs" : "needs"} {...(card ? { role: "region", "aria-label": "Waiting for you" } : {})}>
    {shown.length > 0 && <ul class="lab-list" ref={list}>{shown.map(r => {
      const { b, need, writing, over } = r, name = quoted(b.text), open = !!writing && !over;
      const also = need ? need.others.filter(a => !a.helping).map(a => a.name) : [], helping = need ? helpWords(need.b.helpers) : "", next = need && way.where(need.b).ahead[0];
      const meta = need ? [timeAgo(need.at), also.length ? `also asked ${listNames(also)}` : "", helping, next ? `to talk about in ${whereWords(next, Date.now())}` : ""].filter(Boolean).join(" · ") : "";
      return <li key={r.key} class="way-row need-row" data-row={r.key} data-flip-key={r.key}>
        <div class="lab-text way-words">
          <span id={`${id}-${r.key}`}><strong><bdi>{b.name}</bdi> needs you:</strong> <span dir="auto">{all ? b.text : shortText(b.text)}</span></span>
          {meta && <span class="muted lab-small">{meta}</span>}
          {!need && <span class="lab-small" role="status">{over ? `${b.name} does not need an answer any more. What you wrote was not sent.` : writing?.back ? "What you wrote could not be sent. It is back in the box." : "You have answered this already. What you write here is added."}</span>}
          {need && writing?.back && <span class="lab-small" role="status">What you wrote could not be sent. It is back in the box.</span>}
          {over && writing && <span dir="auto">“{writing.text}”</span>}
        </div>
        {over ? <div class="way-acts"><Button size="sm" class="way-act" label={`Close: ${name}`} onClick={() => way.write(b, null)}>Close</Button></div>
          : way.canWrite && need && !writing && <div class="way-acts">
            <Button size="sm" class="way-act" label={`On it: ${name}`} onClick={once(() => void answer(need.b, { say: "on" }))}>On it</Button>
            <Button size="sm" label={`Not me: ${name}`} onClick={once(() => void answer(need.b, { say: "no" }))}>Not me</Button>
            <LinkButton class="need-write" tone="muted" label={`Answer in a few words: ${name}`} onClick={() => { setProblem(null); focusOn(`[data-row="${r.key}"] input`); way.write(need.b, ""); }}>Answer</LinkButton>
          </div>}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the box and buttons inside, which stay the keyboard path */}
        {open && way.canWrite && <div class="need-box" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(b); } }}>
          <Field ariaLabel={`Your answer to ${b.name}`} placeholder="A few words" value={writing.text} onInput={text => way.write(b, text)} onEnter={() => send(b, writing.text)} describedBy={`${id}-${r.key}`} />
          <span class="way-acts"><Button size="sm" class="way-act" disabled={!writing.text.trim()} onClick={() => send(b, writing.text)}>Send</Button><Button size="sm" kind="ghost" onClick={() => close(b)}>Cancel</Button></span>
        </div>}
      </li>;
    })}</ul>}
    {(rows.length > shown.length || all || rows.some(r => isLong(r.b))) && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : rows.length > shown.length ? `Show all ${rows.length}` : "Show all"}</Button>}
    {done && <div class="need-said">
      <p class="muted lab-small way-undo"><span role="status">{words(done)}</span> <LinkButton onClick={() => void undo()}>Undo</LinkButton>
        {done.say.say === "no" && !done.say.instead && <LinkButton expanded={picking} onClick={() => { setPicking(!picking); if (!picking) focusOn(".pick button, .pick input"); }}>Say who can help</LinkButton>}</p>
      {picking && done.say.say === "no" && <PeoplePick label="Who can help" place={way.place} none={`There is nobody else in ${way.place} to suggest.`} away={away} onPick={p => void suggest(p)}
        people={way.people && notAsked(way.people, [{ id: done.b.who }, ...way.asked(done.b)], way.open.find(b => b.key === done.b.key)?.helpers ?? [])} />}
    </div>}
    <ErrorNote error={problem} />
    {card && rows.length > 0 && <p class="muted lab-small">{!way.canWrite ? "Your access to this project is view only, so you cannot answer here." : way.offline ? "You are offline. What you press goes out when you are back online." : `Everyone in ${way.place} sees your answer.`}</p>}
  </div>;
}
