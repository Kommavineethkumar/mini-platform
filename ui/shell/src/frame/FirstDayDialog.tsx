// Get a teammate started (docs/design/project-starters.md, "Someone joined"): a first task nobody has, a time to say hello, and a few
// words. Nothing is chosen for the person, and nothing is written until they press; the button says what it will do. All of it
// can be taken back from the notice.
import * as MINI from "@mini/types/appIds";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Radio, Select, Skeleton, TextArea } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { WORDS_MAX, cleanWords, doneWord, freeTasks, helloSaid, mayTake, pressWord, tasksOf } from "../state/firstDay";
import { aboutOf, lookAbout } from "../state/aboutStore";
import { countDone, doneWords } from "../state/firstSteps";
import { readSteps, type Steps } from "../state/firstStepsStore";
import { closeHelp, giveFirstDay, helpSheet, joined, readFirstDay, settled, undoFirstDay, type FirstDay } from "../state/firstDayStore";
import { helloEvent, helloTimes } from "../state/firstDayTimes";
import { openComing } from "../state/comingStore";
import { STARTER_APPS } from "../state/starterApps";
import { placeName, placeWord, starterAppHere } from "../state/starters";
import { dayFromKey } from "../state/starterSets";
import { appById, toast } from "../state/store";
import { since } from "./KickOffCard";
import { WRITE, WriteTask, taskName } from "./WriteTask";
import "./firstDay.css";

/** Where a meeting can be held in Mini itself. */
const MEETS_IN = MINI.creative;

export function FirstDayDialog() {
  const it = helpSheet.value;
  return it ? <Help key={it.scope.key} scope={it.scope} to={it.to ?? ""} next={it.next === true} /> : null;
}

const dueLine = (due: string | null): string => { const at = due ? dayFromKey(due) : null; return at ? `Due ${new Date(at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}` : "No due date"; };

function Help({ scope, to, next }: { scope: CollabScope; to: string; next: boolean }) {
  const place = placeName(scope), word = placeWord(scope), me = scope.self?.id ?? "", board = starterAppHere(STARTER_APPS.task.id), meets = starterAppHere(STARTER_APPS.event.id);
  const [read, setRead] = useState<{ day: FirstDay; steps: Steps; now: number } | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [who, setWho] = useState(to), [taskId, setTask] = useState<string | null>(null), [start, setStart] = useState<number | null>(null), [words, setWords] = useState(""), [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    // The usual hours people wrote are read with it, so the times do not change under the pointer.
    Promise.all([readFirstDay(scope), readSteps(scope), lookAbout()]).then(([day, steps]) => { if (live.current) setRead({ day, steps, now: Date.now() }); }, () => { if (live.current) setFailed(true); });
  }, [turn]);

  // While it was reading, Cancel was the only thing to stand on: the keyboard goes on to the first question.
  useEffect(() => {
    const at = document.activeElement, box = read && document.querySelector(".first-day-help");
    if (box && (at === document.body || at?.closest(".df"))) box.querySelector<HTMLElement>(".db select, .db button, .db input, .db textarea")?.focus();
  }, [!!read]);

  const others = useMemo(() => (read?.day.members ?? []).filter((m) => m.userId !== me && m.name.trim()).sort((a, b) => a.name.localeCompare(b.name)), [read]);
  const them = others.find((m) => m.userId === who) ?? (others.length === 1 ? others[0] : null);
  const news = joined.value?.scope.key === scope.key ? joined.value.who.length : 0;
  const tasks = useMemo(() => (read ? freeTasks(read.day.board) : { shown: [], more: 0 }), [read]);
  const myHours = aboutOf(me)?.hours, theirHours = them ? aboutOf(them.userId)?.hours : undefined;
  const times = useMemo(() => (read && them && meets ? helloTimes({ events: read.day.events, busy: read.day.busy, missing: read.day.missing, me: { id: me, name: scope.self?.name || "A teammate", hours: myHours }, them: { id: them.userId, name: them.name, hours: theirHours }, now: read.now }) : null), [read, them?.userId, meets, myHours, theirHours]);
  const has = read && them ? tasksOf(read.day.board, them.userId) : [], taking = !!them && board && mayTake(them);
  const said = read && them ? read.day.hellos.filter((h) => h.to === them.userId).sort((a, b) => b.at - a.at).slice(0, 3) : [];
  const list = read?.steps.list?.steps ?? [], begun = read?.steps.progress.find((p) => p.who.id === them?.userId), n = countDone(list, begun?.done ?? []);
  const task = taking ? tasks.shown.find((t) => t.id === taskId) : undefined, slot = times?.slots.find((s) => s.start === start), left = cleanWords(words);
  // With none to choose from, the field for a new one is there at once.
  const writes = taking && (taskId === WRITE || !tasks.shown.length), written = writes ? taskName(title) : "";
  const chosen = { task: !!task || !!written, time: !!slot, words: !!left }, any = chosen.task || chosen.time || chosen.words;
  const choose = (id: string) => { setWho(id); setStart(null); setError(undefined); };

  const give = async () => {
    if (busy || !them || !any) return;
    setBusy(true); setError(undefined);
    try {
      const mine = { id: me, name: scope.self?.name || "A teammate" };
      const event = slot && helloEvent({ me: mine, them: { id: them.userId, name: them.name }, slot: { start: slot.start, end: slot.end }, words: left, ...(next ? { title: `${them.name.slice(0, 50)} and ${mine.name.slice(0, 50)}` } : {}), live: appById.peek().get(MEETS_IN)?.enabled === true });
      const given = await giveFirstDay(scope, them, { ...(task ? { task } : written ? { write: written } : {}), ...(event ? { event } : {}), words: left });
      const newsAgain = settled(scope, [them.userId]);
      if (live.current) closeHelp();
      toast(doneWord(chosen, them.name, next), { action: "Undo", undo: true, onAction: () => { void undoFirstDay(scope, given).then((back) => { if (back) newsAgain(); }); } });
    } catch (e) {
      const why = (e as Error).message;
      // Somebody else may have changed the board or the times: what is offered next is what is there now.
      if (live.current) { setError(why); setBusy(false); if (!written) setTask(null); setTurn(turn + 1); } else toast(why, { icon: "warn" });
    }
  };

  const field = <WriteTask value={title} onInput={setTitle} none={!tasks.shown.length} goes={`This one goes on ${tasks.shown.length ? "the board" : "it"} with their name.`} busy={busy} />;

  return (
    <Dialog class="first-day-help" title={next && them ? `What comes next for ${them.name} in ${place}` : them ? `Get ${them.name} started in ${place}` : `Get a teammate started in ${place}`} sub={`They see it on Home in this ${word}. Nothing is sent until you say so.`} width={560} onClose={busy ? undefined : closeHelp} footer={<>
      <Button onClick={closeHelp} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void give()} disabled={busy || !them || !any}>{busy ? "Saving…" : pressWord(chosen, next)}</Button>
    </>}>
      {failed && !read ? (
        <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <div class="first-day-pick" role="status" aria-label={`Reading what is in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : !others.length ? (
        <Empty icon="users" title={`Nobody else is in ${place} yet`} sub="Add someone first. When they join, Home tells you. You can have their first day ready before that." action={<Button onClick={() => { closeHelp(); openComing(undefined, scope); }}>Get ready for someone…</Button>} />
      ) : <>
        {(!to || news > 1) && others.length > 1 && <Select label="Teammate" value={them?.userId ?? ""} disabled={busy} onChange={choose} options={[...(them ? [] : [{ value: "", label: "Choose a teammate" }]), ...others.map((m) => ({ value: m.userId, label: m.name }))]} />}
        {them && <>
          {(!!said.length || (n > 0 && !!begun)) && <ul class="first-day-said" aria-label="Done already">
            {said.map((h) => <li key={h.id}>{helloSaid(h, them.name, me)} {since(h.at)}.</li>)}
            {n > 0 && begun && <li>First steps: {doneWords(n, list.length).toLowerCase()}, the last one {since(begun.at)}.</li>}
          </ul>}
          {board && (
            <fieldset class="first-day-pick" disabled={busy}>
              <legend class="lbl">{next ? "Another task" : "A first task"}</legend>
              {!taking ? <p>{them.name} can look at this {word} but not change it, so a task is of no use to them.</p> : <>
                {!!has.length && <p>{them.name} has {has.length === 1 ? `“${has[0].title}”` : `${has.length} tasks`} already.</p>}
                {tasks.shown.length ? <>
                  {tasks.shown.map((t) => <Radio key={t.id} name="first-day-task" checked={t.id === task?.id} onChange={() => setTask(t.id)} label={t.title} sub={[dueLine(t.due), read.day.kept.has(t.id) ? `kept for ${read.day.kept.get(t.id)}` : ""].filter(Boolean).join(", ")} disabled={busy} />)}
                  <Radio name="first-day-task" checked={writes} onChange={() => setTask(WRITE)} label="A new task" disabled={busy} />
                  {writes && field}
                  <Radio name="first-day-task" checked={!task && !writes} onChange={() => setTask(null)} label="No task" disabled={busy} />
                  {tasks.more > 0 && <p>{tasks.more} more on the board {tasks.more === 1 ? "has" : "have"} nobody on {tasks.more === 1 ? "it" : "them"}.</p>}
                </> : field}
              </>}
            </fieldset>
          )}
          {times && (
            <fieldset class="first-day-pick" disabled={busy}>
              <legend class="lbl">{next ? "30 minutes with you" : "A hello, 30 minutes with you"}</legend>
              {times.slots.length ? <>
                <div class="first-day-times">
                  {times.slots.map((s) => <Radio key={s.start} name="first-day-time" checked={s.start === slot?.start} onChange={() => setStart(s.start)} label={s.label} sub={s.theirs} disabled={busy} />)}
                  <Radio name="first-day-time" checked={!slot} onChange={() => setStart(null)} label="No meeting" disabled={busy} />
                </div>
                <p>{times.goes}</p>
              </> : <p>No open half hour was found in the next days. Set one in Schedule instead.</p>}
            </fieldset>
          )}
          <TextArea label="A few words" rows={2} value={words} maxLength={WORDS_MAX} disabled={busy} onInput={setWords} placeholder={next ? "What went well, or what to look at next" : "Where to find things, or who to ask"} hint={`Everyone in this ${word} can read them.`} />
        </>}
      </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
