// Ask the team: the questions that are open in a team workspace, above the widgets and under the notices (App.tsx), also on a
// dashboard the organization fixed. One press answers, and everyone sees at once how many chose what, and who. A question that has
// closed says how it ended for a few days and then goes by itself. Without a question there is nothing here at all. Words and
// what counts are in core/questions.ts, the room in questionsState.ts, asking one in QuestionDialog.tsx.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Button, Icon, MenuItem, useKeepFocus, useListMotion } from "@mini/kit";
import { endWords, nameOf } from "../core/notices";
import { asker, closedWords, picksOf, questionsNow, topOf, type Person, type Question } from "../core/questions";
import { questions, type Questions } from "../questionsState";
import type { Store } from "../store";
import { modal, toBar } from "./ctx";
import { useWanted } from "./goto";
import { MoreMenu } from "./MoreMenu";
import { audience, showsAll } from "./Redacted";
import { Waits, atPage, useRows, useWaiting, type Act } from "./topList";

/** Names beside an answer before "and 3 more". */
const NAMES = 3;

export function QuestionsTop({ store }: { store: Store }) {
  const team = useMemo(() => questions(store), [store]);
  useEffect(() => { team.atPage = atPage; return team.hold(); }, [team]);
  void audience.value; // subscribe: `showsAll` reads the current audience
  const now = store.minute.value, rows = team.rows.value, waiting = team.waiting.value;
  useEffect(() => team.tick(), [team, rows, now, team.failed.value]);
  const box = useRef<HTMLElement>(null);

  const shows = !!team.scope.value && !team.shut.value && team.hidden.value !== null && showsAll("private");
  const all = shows ? questionsNow(rows ?? [], now) : [];
  const folded = all.filter((q) => team.folded(q)), late = all.filter((q) => waiting.has(q.id) && !team.folded(q));
  const open = all.filter((q) => !folded.includes(q) && !late.includes(q));
  useWaiting(team, late.length > 0);
  const { act, goTo } = useRows(store, box, open.map((q) => q.id));
  useWanted("questions", () => team.letIn());
  if (!all.length) return null;
  const last = late[0];
  return (
    <>
      {last && <Waits words={late.length > 1 ? `${late.length} questions for you` : last.closed ? "A question has closed" : `New question from ${nameOf(last)}`} onShow={() => { team.letIn(); goTo(last.id); }} />}
      {open.length + folded.length > 0 && <List store={store} team={team} box={box} open={open} folded={folded} now={now} act={act} />}
    </>
  );
}

function List({ store, team, box, open, folded, now, act }: { store: Store; team: Questions; box: RefObject<HTMLElement>; open: Question[]; folded: Question[]; now: number; act: Act }) {
  const list = useRef<HTMLUListElement>(null);
  const [unfolded, setUnfolded] = useState(false);
  useListMotion(list, open.map((q) => q.id));
  useEffect(() => { if (!folded.length) setUnfolded(false); }, [folded.length]);
  useWanted("questions", (id) => { if (folded.some((q) => q.id === id)) setUnfolded(true); });
  // The control under the keyboard can go: the question closed, or somebody took it down. The nearest one takes over, and after the last one the bar.
  useKeepFocus(box);
  useLayoutEffect(() => {
    const card = box.current;
    return () => { if (card?.contains(document.activeElement)) setTimeout(() => { const on = document.activeElement; if (!on || on === document.body) toBar(); }, 0); };
  }, []);
  const row = (q: Question) => <Row key={q.id} team={team} q={q} now={now} act={act} said={(words) => { store.announce.value = words; }} />;
  const offline = team.offline.value;
  return (
    <section ref={box} class="nt" aria-labelledby="qs-title" data-testid="questions" data-mini-region="questions" data-mini-region-label="Questions for the team">
      <h2 id="qs-title" class="sr">Questions for the team</h2>
      {open.length > 0 && <ul ref={list} class="nt-card" aria-label="Questions for the team">{open.map(row)}</ul>}
      {folded.length > 0 && (
        <>
          <span class="nt-fold"><Button size="sm" kind="ghost" icon={unfolded ? "down" : "right"} expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>{folded.length === 1 ? "1 question folded away" : `${folded.length} questions folded away`}</Button></span>
          {unfolded && <ul class="nt-card" aria-label="Questions folded away">{folded.map(row)}</ul>}
        </>
      )}
      {(open.length > 0 || unfolded) && (offline || team.failed.value) && (
        <p class="nt-note" role="status">{!offline ? "This is as you last saw it." : `Offline. This is as you last saw it.${team.canWrite.value ? " You can answer when Mini is back online." : ""}`}</p>
      )}
    </section>
  );
}

function Row({ team, q, now, act, said }: { team: Questions; q: Question; now: number; act: Act; said: (words: string) => void }) {
  const me = team.me(), mine = q.by === me, folded = team.folded(q), writes = team.canWrite.value, offline = team.offline.value;
  const id = `qs-${q.key}-${q.by}`, answers = !q.closed && writes, chosen = team.picks(q);
  const [every, setEvery] = useState(false);
  // This button goes with the answer: the keyboard goes to the answers.
  const back = (e: MouseEvent) => {
    (e.currentTarget as HTMLElement).closest("li")?.querySelector<HTMLElement>('.qs-a:not([tabindex="-1"])')?.focus();
    void team.takeBack(q);
  };
  const why = team.refused.value[q.id] ?? team.lost(q);
  return (
    <li class="nt-row line-in" data-top={q.id} data-flip-key={q.id} tabIndex={-1} aria-labelledby={`${id}-t ${id}-m`}>
      <div class="nt-main">
        <p id={`${id}-t`} class="nt-text" dir="auto">{q.ask}</p>
        {q.closed && <p class="qs-out"><Outcome q={q} /></p>}
        <p id={`${id}-m`} class="nt-meta">
          {q.closed ? <>{q.early ? <><bdi class="nt-who">{asker(q, me)}</bdi> closed this</> : "This closed"} {closedWords(q, now)}.</>
            : mine && q.pending && offline ? "This goes up when Mini is back online."
            : <><bdi class="nt-who">{asker(q, me)}</bdi> {mine ? "asked this" : "asks"}. Open until {endWords(q.until, now)}.{q.many && answers && " Choose as many as you like."} {writes ? "Everyone sees who chose what." : "Only members can answer."}</>}
        </p>
      </div>
      <div class="nt-acts">
        {answers && chosen.length > 0 && !offline && <Button size="sm" kind="ghost" describedBy={`${id}-t`} onClick={back}>Take back my answer</Button>}
        {mine ? <More team={team} q={q} folded={folded} act={act} />
          : !folded && <Button size="sm" kind="ghost" describedBy={`${id}-t`} onClick={(e) => void act(q.id, () => { said("Folded away. Nobody is told."); return team.hide(q); }, e)}>Hide</Button>}
      </div>
      {!q.closed ? <Answers team={team} q={q} id={id} chosen={chosen} choose={answers} />
        : q.people > 0 && (
          <>
            <span class="qs-every"><Button size="sm" kind="ghost" expanded={every} describedBy={`${id}-t`} onClick={() => setEvery(!every)}>{every ? "Show the outcome only" : "Show who chose what"}</Button></span>
            {every && <Answers team={team} q={q} id={id} chosen={picksOf(q, me)} choose={false} />}
          </>
        )}
      {why && <p class="nt-tell qs-why" role="alert">{why}</p>}
    </li>
  );
}

/** "Thai, 4 of 6", each answer in its own direction. */
function Outcome({ q }: { q: Question }) {
  const { texts, n } = topOf(q);
  if (!texts.length) return <>Nobody answered</>;
  return (
    <>
      {texts.length > 1 && "A tie between "}
      {texts.map((t, i) => <span key={t}>{i > 0 && (i === texts.length - 1 ? " and " : ", ")}<bdi>{t}</bdi></span>)}
      , <span class="num">{n} of {q.people}</span>{texts.length > 1 && " each"}
    </>
  );
}

/**
 * The answers with how many chose each. For whoever may answer they are a radio group, or checkboxes. In the radio group the arrow
 * keys only move, and Space or Enter chooses: what one chooses is on everyone's page at once, so passing over an answer is not one.
 */
function Answers({ team, q, id, chosen, choose }: { team: Questions; q: Question; id: string; chosen: readonly number[]; choose: boolean }) {
  const me = team.me(), offline = team.offline.value, top = q.closed ? topOf(q).n : 0;
  const box = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const before = picksOf(q, me), stop = at ?? chosen[0] ?? 0;
  // One's own press shows at once, also in the counts, while it is on its way.
  const people = q.people + (chosen.length ? 1 : 0) - (before.length ? 1 : 0);
  const rows = q.answers.map((a, i) => {
    const mine = chosen.includes(i), others = a.who.filter((w) => w.by !== me), own = a.who.find((w) => w.by === me);
    const who: Person[] = !mine ? others : own ? a.who : [...others, { by: me ?? "", name: "", at: 0, pending: true }];
    return { text: a.text, mine, who };
  });
  const move = (e: KeyboardEvent) => {
    if (q.many || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const all = [...box.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []], i = all.indexOf(e.target as HTMLElement), n = all.length;
    const ahead = box.current && getComputedStyle(box.current).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
    const to = i < 0 ? -1 : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : e.key === "ArrowDown" || e.key === ahead ? (i + 1) % n : e.key.startsWith("Arrow") ? (i + n - 1) % n : -1;
    if (to < 0) return;
    e.preventDefault(); setAt(to); all[to]?.focus();
  };
  const inside = (r: (typeof rows)[number], i: number) => (
    <>
      <span class="qs-bar" aria-hidden="true" style={{ inlineSize: `${people ? Math.round((r.who.length / people) * 100) : 0}%` }} />
      <span class="qs-words">
        <span id={`${id}-a${i}`} class="qs-t" dir="auto">{r.text}</span>
        {r.who.length > 0 && <span id={`${id}-w${i}`} class="qs-who"><Names who={r.who} me={me} all={all} /></span>}
      </span>
      {people > 0 && <span id={`${id}-n${i}`} class="qs-n num">{r.who.length} of {people}<span class="sr"> {people === 1 ? "person" : "people"}</span></span>}
    </>
  );
  const many = rows.some((r) => r.who.length > NAMES + 1);
  return (
    <div class="qs-all">
      {choose ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: it has a role, one of the two groups, and only listens for the arrow keys
        <div ref={box} class="qs-answers" role={q.many ? "group" : "radiogroup"} aria-labelledby={`${id}-t`} aria-describedby={`${id}-m`} onKeyDown={move} onFocusOut={() => setAt(null)}>
          {rows.map((r, i) => (
            // biome-ignore lint/a11y/useAriaPropsSupportedByRole: a radio or a checkbox, which both have aria-checked
            <button key={i} type="button" class="qs-a" role={q.many ? "checkbox" : "radio"} aria-checked={r.mine} aria-disabled={offline || undefined}
              tabIndex={q.many || i === stop ? undefined : -1} aria-labelledby={`${id}-a${i}`} aria-describedby={[people > 0 && `${id}-n${i}`, r.who.length > 0 && `${id}-w${i}`].filter(Boolean).join(" ") || undefined}
              onFocus={() => setAt(i)} onClick={() => { if (!offline) void team.press(q, i); }}>
              <span class={q.many ? "mini-check qs-tick" : "mini-radio qs-tick"} aria-hidden="true"><span class="box" data-checked={r.mine ? "" : undefined}>{q.many && r.mine && <Icon name="check" size={11} />}</span></span>
              {inside(r, i)}
            </button>
          ))}
        </div>
      ) : (
        <ul class="qs-answers" aria-label="Answers">
          {rows.map((r, i) => <li key={i} class="qs-a" data-most={top > 0 && r.who.length === top ? "" : undefined}>{inside(r, i)}</li>)}
        </ul>
      )}
      {many && <span class="qs-every"><Button size="sm" kind="ghost" expanded={all} describedBy={`${id}-t`} onClick={() => setAll(!all)}>{all ? "Show fewer names" : "Show all names"}</Button></span>}
    </div>
  );
}

function Names({ who, me, all }: { who: readonly Person[]; me: string | undefined; all: boolean }) {
  // One's own is always among the ones that show.
  const own = who.filter((w) => w.by === me), list = [...own, ...who.filter((w) => w.by !== me)], shown = all || list.length <= NAMES + 1 ? list : list.slice(0, NAMES);
  return <>{shown.map((w, i) => <span key={w.by}>{i > 0 && ", "}<bdi>{w.by === me ? "You" : nameOf(w)}</bdi></span>)}{shown.length < list.length && ` and ${list.length - shown.length} more`}</>;
}

function More({ team, q, folded, act }: { team: Questions; q: Question; folded: boolean; act: Act }) {
  const writes = team.canWrite.value;
  if (!writes && folded) return null;
  return (
    <MoreMenu label="More for your question" width={220}>{(pick) => (
      <>
        {writes && !q.closed && <MenuItem icon="edit" onClick={pick(() => { modal.value = { t: "question", id: q.id }; })}>Change…</MenuItem>}
        {writes && !q.closed && <MenuItem icon="check" onClick={pick(() => void act(q.id, () => team.closeNow(q), undefined, true))}>Close it now</MenuItem>}
        {!folded && <MenuItem icon="eyeoff" onClick={pick(() => void act(q.id, () => team.hide(q)))}>Hide for me</MenuItem>}
        {writes && <MenuItem icon="trash" danger onClick={pick(() => void act(q.id, () => team.takeDown(q)))}>Take down for everyone</MenuItem>}
      </>
    )}</MoreMenu>
  );
}
