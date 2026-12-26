// What people hand over before they are away. For whoever takes a line and for whoever wrote it, a card above the check-in form; for
// everybody else, one quiet line beside the check-in days. See handover.ts and useHandovers.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Icon, LinkButton, useFieldId, useListMotion } from "@mini/kit";
import { backAfter, backWords, callsForMe, isTaker, myRows, needsSomeone, rowWords, standing, titleOf, waitsForMe, WORDS_MAX, type Handover, type HandoverValue, type Row } from "./handover";
import { HandoverEdit } from "./HandoverEdit";
import { useFocusNext } from "./keepFocus";
import { shortText } from "./openBlockers";
import { PeoplePick } from "./PeoplePick";
import { tidyWords } from "./questions";
import type { Person } from "./round";
import type { Handovers, Say } from "./useHandovers";

const FOLD = 5;
/** How long after a press its handover may still go away under it. */
const JUST = 10_000;
/** The second click of a double click is no press of its own: it would land on what took the place of the first. */
const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };
const quote = (s: string): string => `“${shortText(s)}”`;

/**
 * What stands above the form: what somebody hands to this person, their own handover or the writing of it, and the offer to write one.
 * `quiet`: something else is there already, so nothing is offered.
 */
export function HandoverTop({ hands, quiet }: { hands: Handovers; quiet: boolean }) {
  const { draft, offer, place, today } = hands, root = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<HandoverValue | null>(null), [problem, setProblem] = useState<string | null>(null), [shared, setShared] = useState("");
  const { focusOn } = useFocusNext(root);
  const { gone, dismiss } = useGone(hands);
  // Another one was written since: there is nothing to put back.
  useEffect(() => { if (hands.own || draft) setClosed(null); if (draft) setShared(""); }, [!!hands.own, !!draft]);
  const own = draft ? undefined : hands.own, top = hands.top.filter(h => !h.mine);
  const close = async (over: boolean): Promise<string | null> => {
    const went = await hands.close();
    if ("problem" in went) return went.problem;
    setClosed(went.was); setShared(over ? "Your handover is closed for everyone." : `You took your handover back. Nobody in ${place} sees it any more.`);
    focusOn(".hand-undo button", true);
    return null;
  };
  const putBack = async () => {
    if (!closed) return;
    setProblem(null);
    const failed = await hands.putBack(closed);
    if (failed) setProblem(failed);
    else { setClosed(null); setShared(""); focusOn(".hand-own .who-line", true); }
  };
  return <div ref={root} class="hands">
    <span class="sr-only" role="status">{hands.heard}</span>
    {gone && <p class="hand-gone"><span role="status">{gone}</span> <LinkButton label="Dismiss this note" onClick={dismiss}>Dismiss</LinkButton></p>}
    {hands.lost && <p class="hand-gone" role="status">{hands.lost}</p>}
    {top.map(h => <HandoverCard key={h.who} h={h} hands={hands} card />)}
    {draft ? <section class="lab-card" aria-labelledby="hand-title">
      <h2 id="hand-title">{draft.fresh ? "Hand over before you are away" : "Change your handover"}</h2>
      <HandoverEdit hands={hands} draft={draft} onDone={() => focusOn(".hand-own .who-line", true)} />
    </section> : own ? <HandoverCard key="own" h={own} hands={hands} card onClose={close} />
      : offer && !quiet && !top.some(callsForMe) && <section class="lab-card" aria-labelledby="hand-offer">
        <h2 id="hand-offer">Away from {backWords(offer.from, today)}?</h2>
        <p class="muted lab-small">Your schedule has whole days taken, and you would be back {backWords(backAfter(offer), today)}. You can hand what is open to a teammate. Only you see this.</p>
        <div class="way-acts"><Button size="sm" onClick={() => hands.begin(backAfter(offer))}>Hand over</Button><Button size="sm" kind="ghost" onClick={hands.notNow}>Not this time</Button></div>
      </section>}
    {(closed || shared) && !own && !draft && <p class="muted lab-small way-undo hand-undo"><span role="status">{shared}</span>{closed && <> <LinkButton onClick={once(() => void putBack())}>Undo</LinkButton></>}</p>}
    <ErrorNote error={problem} />
  </div>;
}

/** What came while the person was writing in the form, under it; and what is between other people. */
export const HandoverList = ({ hands, list, card }: { hands: Handovers; list: Handover[]; card?: boolean }) =>
  <>{list.map(h => <HandoverCard key={h.who} h={h} hands={hands} card={card} />)}</>;

/** Says what became of a line I had or was just answering when it is no longer mine. Without it, it would only be gone. */
function useGone(hands: Handovers): { gone: string | null; dismiss(): void } {
  const [gone, setGone] = useState<string | null>(null), had = useRef<Handover[] | null>(null);
  useEffect(() => {
    const before = had.current;
    had.current = hands.ready ? hands.list : null;
    if (!before || !hands.ready) return;
    for (const was of before) {
      if (was.mine) continue;
      const now = hands.list.find(h => h.who === was.who), mine = myRows(was).filter(r => r.state === "waits" || r.state === "have");
      const lines = mine.filter(r => !now?.rows.some(x => x.id === r.id && x.to?.mine)), [first] = lines;
      if (!first) continue;
      const written = lines.map(r => hands.words.get(r.id)?.trim()).filter(Boolean), yours = written.length ? ` You were writing: “${written.join("” “")}”.` : "";
      if (!now) {
        // Closed once they are back, it is over for everyone, and there is nothing to say unless something was under way.
        if (!was.over) setGone(`${was.name} took the handover back. You do not have ${mine.length === 1 ? quote(first.text) : `those ${mine.length} things`} any more.${yours}`);
        else if (yours || (hands.pressed?.who === was.who && Date.now() - hands.pressed.at < JUST)) setGone(`${was.name} has closed the handover, so your last answer may not have been seen.${yours}`);
        continue;
      }
      const to = now.rows.find(r => r.id === first.id)?.to;
      setGone(`${lines.length > 1 ? `${was.name} gave ${lines.length} of your lines to somebody else or took them out.` : to ? `${was.name} gave ${quote(first.text)} to ${to.name}.` : `${was.name} took ${quote(first.text)} out of your hands.`}${yours}`);
    }
  }, [hands.ready, hands.list]);
  return { gone, dismiss: () => setGone(null) };
}

function HandoverCard({ h, hands, card, onClose }: { h: Handover; hands: Handovers; card?: boolean; onClose?(over: boolean): Promise<string | null> }) {
  const { canWrite, today, place } = hands, calls = callsForMe(h);
  const [open, setOpen] = useState(calls), [all, setAll] = useState(false), [giving, setGiving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState(""), [closing, setClosing] = useState(false);
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), busy = useRef(false), id = useFieldId("hand");
  const { focus, focusOn } = useFocusNext(root);
  // Something new to answer opens it, unless the person is writing: nothing moves under their hands then, and the line says it.
  useEffect(() => { if (calls && !document.activeElement?.closest("textarea, input")) setOpen(true); }, [calls]);
  const raised = hands.raised?.who === h.who ? hands.raised.n : 0;

  const taker = isTaker(h), mine = myRows(h), first = taker ? mine : h.rows;
  /** Mine to answer now. */
  const asks = (r: Row) => !h.mine && !!r.to?.mine && (r.state === "waits" || (h.over && r.state === "have"));
  useEffect(() => { if (raised) { setOpen(true); if (first.findIndex(asks) >= FOLD) setAll(true); } }, [raised]);
  const rows = all ? [...first, ...h.rows.filter(r => !first.includes(r))] : first.filter((r, i) => i < FOLD || hands.words.has(r.id) || giving === r.id || (h.mine && needsSomeone(h, r)));
  useListMotion(list, rows.map(r => r.id));
  const waiting = waitsForMe(h).length, answered = mine.length - waiting;
  const more = h.mine ? standing(h) : taker && waiting && answered ? `${waiting} still to answer` : "";
  const inRow = (r: Row, what: string) => `[data-row="${r.id}"] ${what}`;

  const say = async (r: Row, what: Say, words?: string) => {
    const typed = words ?? hands.words.get(r.id), text = typed && tidyWords(typed);
    if (text && text.length > WORDS_MAX) { setProblem(`Keep it to ${WORDS_MAX} characters. This has ${text.length}.`); return; }
    setProblem(null); hands.write(r.id, null);
    focusOn(inRow(r, ".hand-more"));
    const failed = await hands.say(h, r, what, text);
    if (!failed) return;
    if (typed) hands.write(r.id, typed);
    setProblem(failed);
    focusOn(inRow(r, "button"));
  };
  const give = async (r: Row, to: Person) => {
    setProblem(null); setGiving(null); setSaid("");
    focusOn(`${inRow(r, ".hand-give")}, .hand-foot button`);
    const failed = await hands.give(r.id, to);
    if (failed) { focus.current = null; setGiving(r.id); setProblem(failed); }
    else setSaid(`${to.name} is asked about ${quote(r.text)}.`);
  };
  const close = async () => {
    if (busy.current || !onClose) return;
    busy.current = true;
    setClosing(true); setProblem(null);
    const failed = await onClose(h.over).finally(() => { busy.current = false; setClosing(false); });
    if (failed) setProblem(failed);
  };

  const line = (r: Row) => {
    const named = quote(r.text), me = !!r.to?.mine && !h.mine, answers = me && canWrite, writing = hands.words.get(r.id), wants = h.mine && canWrite && needsSomeone(h, r);
    const status = rowWords(h, r), now: Say = r.state === "cant" || r.state === "done" || r.state === "left" ? r.state : "have", said = r.state !== "waits" && r.state !== "nobody";
    const press = (label: string, what: Say) => <Button size="sm" label={`${label}: ${named}`} onClick={once(() => void say(r, what))}>{label}</Button>;
    return <li key={r.id} class="way-row" data-row={r.id} data-flip-key={r.id} data-asks={asks(r) ? "" : undefined}>
      <div class="lab-text way-words">
        <span dir="auto">{r.text}</span>
        {(status || r.words) && <span class="lab-small hand-said" data-state={r.state}>{status}{r.words && <>: “<bdi>{r.words}</bdi>”</>}</span>}
        {answers && said && writing === undefined && <span class="hand-links lab-small">
          <LinkButton class="hand-more" tone="muted" label={`${r.words ? "Change your words" : "Add a few words"}: ${named}`} onClick={() => { setProblem(null); focusOn(inRow(r, "input")); hands.write(r.id, r.words ?? ""); }}>{r.words ? "Change your words" : "Add a few words"}</LinkButton>
          {r.state === "have" ? !h.over && <LinkButton tone="muted" label={`I can’t after all: ${named}`} onClick={once(() => void say(r, "cant"))}>I can’t after all</LinkButton>
            : r.state !== "cant" && <LinkButton tone="muted" label={`Take back what you said: ${named}`} onClick={once(() => void say(r, "have"))}>Take it back</LinkButton>}
        </span>}
        {wants && giving !== r.id && <LinkButton class="hand-give" label={`${r.to ? "Give it to someone else" : "Choose who takes it"}: ${named}`} onClick={() => { setProblem(null); setGiving(r.id); focusOn(".pick button, .pick input"); }}>{r.to ? "Give it to someone else" : "Choose who takes it"}</LinkButton>}
      </div>
      {answers && <div class="way-acts">
        {r.state === "waits" && !h.over && <>{press("I have it", "have")}{press("I can’t", "cant")}</>}
        {(r.state === "have" || (r.state === "waits" && h.over)) && <>{press("Done", "done")}{press("Leave it", "left")}</>}
        {r.state === "cant" && !h.over && press("I have it after all", "have")}
      </div>}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Escape from the box and buttons inside, which stay the keyboard path */}
      {answers && said && writing !== undefined && <div class="need-box" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); hands.write(r.id, null); focusOn(inRow(r, ".hand-more")); } }}>
        <Field ariaLabel={`A few words to ${h.name} about ${named}`} placeholder="A few words" value={writing} onInput={text => hands.write(r.id, text)} onEnter={() => void say(r, now, writing)} />
        <span class="way-acts"><Button size="sm" label={`Send your words about ${named}`} disabled={!writing.trim() && !r.words} onClick={() => void say(r, now, writing)}>Send</Button><Button size="sm" kind="ghost" onClick={() => { hands.write(r.id, null); focusOn(inRow(r, ".hand-more")); }}>Cancel</Button></span>
      </div>}
      {/* It stays while somebody chooses, also when the line is answered meanwhile: the words above say so. */}
      {h.mine && canWrite && giving === r.id && <div class="way-choose">
        <PeoplePick label={`Who takes ${named}`} place={place} none={`There is nobody else in ${place} to give it to.`} people={hands.people?.filter(p => p.id !== r.to?.id)} onPick={p => void give(r, p)} />
        <Button size="sm" kind="ghost" onClick={() => { setGiving(null); focusOn(inRow(r, ".hand-give")); }}>Cancel</Button>
      </div>}
    </li>;
  };

  return <div ref={root} class={`${card ? "lab-card" : "who"} hand${h.mine ? " hand-own" : ""}`} data-hand={h.who}>
    <span class="sr-only" role="status">{said}</span>
    <button type="button" class="who-line" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(!open)}>
      <span class="who-chev" aria-hidden="true"><Icon name="right" size={12} /></span>
      <span><span class="hand-title" dir="auto">{titleOf(h, today)}</span>{more && <span class="muted lab-small"> {more}</span>}</span>
    </button>
    <div id={`${id}-body`} class="hand-body" hidden={!open}>
      <ul class="lab-list" ref={list}>{rows.map(line)}</ul>
      {(all ? h.rows.length > Math.min(first.length, FOLD) : h.rows.length > rows.length) && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${h.rows.length}`}</Button>}
      <ErrorNote error={problem} />
      {h.mine && canWrite && <div class="way-acts hand-foot">
        {h.over && <Button size="sm" busy={closing} onClick={once(() => void close())}>Close it</Button>}
        <Button size="sm" kind={h.over ? "ghost" : undefined} disabled={closing} onClick={() => hands.begin()}>Change</Button>
        {!h.over && <Button size="sm" kind="ghost" busy={closing} onClick={once(() => void close())}>Take it back</Button>}
        {h.over && <span class="muted lab-small">It then goes away for everyone in {place}.</span>}
      </div>}
      {h.unsent && <p class="muted lab-small" role="status">Nobody else has this yet. It goes out when you are back online.</p>}
      {taker && <p class="muted lab-small">{!canWrite ? "Your access to this project is view only, so you cannot answer here." : hands.offline ? "You are offline. What you press goes out when you are back online." : `Everyone in ${place} sees your answer.`}</p>}
    </div>
  </div>;
}
