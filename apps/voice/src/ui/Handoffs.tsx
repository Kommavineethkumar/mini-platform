// Handoffs the team shared in this workspace (session/handoffTeam.ts): under the debrief card what is still open in them and the list,
// and one handoff opened, where questions are answered together and tasks are taken and finished. Everything a teammate wrote is drawn as text and nothing else.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Banner, Button, Dialog, Disclosure, Icon, LinkButton, ListRow, Pill, SETTLE_SM, Skeleton, Waiting, ago, personActed, settle, useListMotion } from "@mini/kit";
import { ANSWER_MOST, forBoard, isDone, pointOf, stillOpen, type Answer, type HandoffQuestion, type HandoffTask, type OnBoard, type OpenPoint, type TeamHandoff } from "../core/teamHandoff";
import { questionPlace, type HandoffTeam } from "../session/handoffTeam";
import { openOnBoard } from "../session/handoffBoard";
import { Group } from "./DebriefParts";
import { useKeepFocus } from "@mini/kit/src/keepFocus";
import { ListenButton, ListenNotes, Read } from "./Listening";
import { SpeakBox } from "./SpeakBox";
import { tell, tookBack } from "./tell";
import { ToBoard } from "./ToBoard";
import type { Speech } from "./useDictation";
import type { HandoffsView } from "./useHandoffs";
import type { Listen } from "./useListen";
import type { People } from "./useSaid";
import { HandOver, useHandOver } from "./WhoFor";

export const FEW = 5;
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const problem = (e: unknown) => (e as Error).message || "That did not go through. Try again.";

export const WAITING = "Waiting to send";
/** Said of any press made without a connection. */
export const LATER = "Kept on this device. It goes out when you are back online.";
const byWhom = (h: TeamHandoff) => <>Shared by {h.mine ? "you" : <bdi>{h.by}</bdi>}</>;

/** Offline is said in one place; each thing that waits says so too. */
export function StatusLine({ v, what = "handoffs" }: { v: Pick<HandoffsView, "status" | "canWrite" | "phase"> & { team: { noun: string } | null }; what?: string }) {
  if (v.status === "offline") return <p class="sub" role="status">You are offline. This is what was here last.{v.canWrite && " What you add goes out when you are back online."}</p>;
  if (v.phase === "open" && !v.canWrite && v.status !== "access-removed") return <p class="sub">You can read these {what}. To add to them, ask someone who manages the {v.team?.noun}.</p>;
  return null;
}

// ------------------------------------------------------------------ what is still open

const WHY = { mine: "You took this", forMe: "For you", free: "Free to take", question: "No answer yet" } as const;
const MARK = { mine: "user", forMe: "user", free: "hand", question: "chat" } as const;
const pointKey = (p: Pick<OpenPoint, "handoff" | "point">) => `${p.handoff}~${p.point}`;

/** What this person can do in all the handoffs, what is theirs first, each line leading to its place in its handoff. Only there while there is something (`hasOpen`). */
export function StillOpen({ v, back, onOpen }: { v: HandoffsView; /** Where the person came back from: that line gets the keyboard. */ back: { key: string; point?: string } | null; onOpen: (key: string, point: string) => void }) {
  const [all, setAll] = useState(false);
  const root = useRef<HTMLElement>(null), listEl = useRef<HTMLUListElement>(null);
  const points = useMemo(() => stillOpen(v.list), [v.list]);
  const mine = points.filter((p) => p.why === "mine" || p.why === "forMe").length;
  // What is this person's own is never behind "Show more".
  const few = Math.max(FEW, mine), rows = all ? points : points.slice(0, few);
  useListMotion(listEl, rows.map(pointKey));
  const lines = () => [...(root.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])];
  useLayoutEffect(() => { if (back?.point) lines().find((el) => el.dataset.flipKey === `${back.key}~${back.point}`)?.querySelector<HTMLElement>("button")?.focus(); }, []);
  // A line goes when a teammate takes or finishes it: the keyboard goes to the one in its place.
  useKeepFocus(root, ({ at }) => lines()[at]?.querySelector<HTMLElement>("button") ?? document.querySelector<HTMLElement>("#ho-open-title, #ho-home-title"), { rows: ".ho-list li" });
  return (
    <section ref={root} class="ho-home" aria-labelledby="ho-open-title">
      <div class="hist-head"><h2 class="cap" id="ho-open-title" tabIndex={-1}>Still open</h2></div>
      {mine > 0 && <p class="sub">{count(mine, "task")} for you</p>}
      <ul ref={listEl} class="vcard ho-list">
        {rows.map((p) => (
          <li key={pointKey(p)} data-flip-key={pointKey(p)}>
            <ListRow wrap lead={<Icon name={MARK[p.why]} />} onClick={() => onOpen(p.handoff, p.point)}
              title={<span class="ho-title" dir="auto">{p.text}</span>}
              sub={<span class="ho-from">{WHY[p.why]}{p.waiting && ` · ${WAITING}`} · <bdi>{p.from}</bdi></span>} />
          </li>
        ))}
      </ul>
      {points.length > few && <Button size="sm" kind="ghost" class="msg-all" icon={all ? "up" : "down"} label={all ? "Show fewer that are still open" : `Show ${points.length - few} more that are still open`} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${points.length - few} more`}</Button>}
    </section>
  );
}
/** Whether there is anything left that this person may do. */
export const hasOpen = (v: HandoffsView) => v.phase === "open" && v.status !== "access-removed" && v.canWrite && stillOpen(v.list).length > 0;

// ------------------------------------------------------------------ the list

export function HandoffList({ v, quiet, reading, said, back, onOpen }: { v: HandoffsView; /** That there is no connection is said above it already. */ quiet?: boolean; /** The key of the one that is read aloud. */ reading?: string; /** What just happened to one of them. */ said: string; /** Where the person came back from: that row gets the keyboard. */ back: { key: string; point?: string } | null; onOpen: (key: string) => void }) {
  const [all, setAll] = useState(false);
  const root = useRef<HTMLDivElement>(null), listEl = useRef<HTMLUListElement>(null);
  const rows = all ? v.list : v.list.slice(0, FEW);
  useListMotion(listEl, rows.map((h) => h.key));
  useLayoutEffect(() => {
    if (!back) return;
    const row = (key: string) => [...(root.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((el) => el.dataset.flipKey === key)?.querySelector<HTMLElement>("button");
    // The line they came from under "Still open" has it already; when that is done by now, the handoff it was in gets it.
    if (back.point && document.activeElement?.closest('[aria-labelledby="ho-open-title"]')) return;
    (row(back.key) || root.current?.querySelector<HTMLElement>("#ho-home-title"))?.focus();
  }, []);
  // A handoff goes when its author stops sharing it: the keyboard goes to the one in its place.
  useKeepFocus(root, ({ at }) => root.current?.querySelectorAll<HTMLElement>(".ho-list li button")[at] ?? root.current?.querySelector<HTMLElement>("#ho-home-title"), { rows: ".ho-list li" });
  const name = v.team?.name;
  return (
    <div ref={root} class="ho-team">
      <section class="ho-home" aria-labelledby="ho-home-title">
        <div class="hist-head"><h2 class="cap" id="ho-home-title" tabIndex={-1}>{name ? `Handoffs in ${name}` : "Handoffs"}</h2></div>
        <p class="hist-status faint" role="status">{said}</p>
        {v.phase === "opening" && <Waiting class="vcard ho-list ho-wait" aria-label="Loading handoffs" role="status"><Skeleton width="62%" height={12} /><Skeleton width="38%" /><Skeleton width="54%" height={12} /><Skeleton width="30%" /></Waiting>}
        {v.phase === "failed" && <Banner tone="warn" action={<Button size="sm" onClick={v.retry}>Try again</Button>}>Your team's handoffs could not be opened. You can still make a draft.</Banner>}
        {v.phase === "open" && v.status === "access-removed" && <p class="sub">You no longer have access to the handoffs in {name}.</p>}
        {!(quiet && v.status === "offline") && <StatusLine v={v} />}
        {v.phase === "open" && v.status !== "access-removed" && rows.length === 0 && <p class="sub">No handoffs yet. When someone shares one with {name}, it shows here.</p>}
        {rows.length > 0 && (
          <ul ref={listEl} class="vcard ho-list">
            {rows.map((h) => (
              <li key={h.key} data-flip-key={h.key} data-reading={reading === h.key ? "" : undefined}>
                <ListRow size="lg" wrap lead={<Avatar name={h.mine && v.team ? v.team.me : h.by} size={28} />} onClick={() => onOpen(h.key)}
                  title={<span class="ho-title" data-finished={h.finished ? "" : undefined} dir="auto">{h.title}</span>}
                  sub={<>{byWhom(h)} · <span class="num">{h.waiting ? WAITING : ago(h.at)}</span>{h.open > 0 && <> · <span class="num">{count(h.open, "open question")}</span></>}{h.left > 0 && <> · <span class="num">{count(h.left, "open task")}</span></>}{h.finished && " · Finished"}</>}
                  trail={v.isNew(h) ? <span class="ho-new"><span class="sr-only">, </span>New</span> : undefined} />
              </li>
            ))}
          </ul>
        )}
        {v.list.length > FEW && <Button size="sm" kind="ghost" class="msg-all" icon={all ? "up" : "down"} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${count(v.list.length - FEW, "more handoff")}`}</Button>}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ one handoff

type Act = (row: string, run: () => Promise<unknown>, done?: string) => Promise<boolean>;

export function HandoffPage({ v, people, listen, speech, at, handoff: h, point, answer, overDraft, onBack }: { v: HandoffsView; people: People; listen?: Listen; speech: Speech; /** Its key. */ at: string; /** Undefined once its author stopped sharing it. */ handoff: TeamHandoff | undefined; /** The question or task it was opened at. */ point?: string; /** A question to answer by speaking, asked for where it was read aloud; a new object for each press. */ answer?: { question: string }; /** A draft waits under it: that is where Back goes. */ overDraft?: boolean; onBack: (said?: string) => void }) {
  const root = useRef<HTMLDivElement>(null), card = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<string | null>(answer?.question ?? null), bySpeech = useRef(!!answer);
  useEffect(() => {
    if (!answer) return;
    bySpeech.current = true;
    // Its box may be open already.
    if (editing === answer.question) root.current?.querySelector<HTMLElement>(".ho-form .say-box button")?.focus(); else setEditing(answer.question);
  }, [answer]);
  const [stopping, setStopping] = useState(false), [toBoard, setToBoard] = useState(false);
  /** What went wrong, or who was first, under the line it is about. */
  const [note, setNote] = useState<{ row: string; text: string } | null>(null);
  const [said, setSaid] = useState("");
  const back = () => root.current?.querySelector<HTMLElement>(".ho-back");
  useLayoutEffect(() => {
    if (card.current && personActed()) settle(card.current, SETTLE_SM);
    // The line itself, not its button: a key still held down from the press that led here must not take or finish anything.
    const line = point ? root.current?.querySelector<HTMLElement>(".ho-item[tabindex]") : null;
    line?.scrollIntoView?.({ block: "center" });
    // The box to answer in has the keyboard already.
    if (!answer) (line ?? back())?.focus({ preventScroll: !!line });
  }, []);
  // A press takes its own button away (Answer opens a box, a teammate was first): the keyboard goes to what is left of that line.
  useKeepFocus(root, ({ row }) => row?.querySelector<HTMLElement>("textarea, button") ?? back(), { rows: ".ho-item" });
  useListMotion(card, [...(h?.questions.map((q) => q.id) ?? []), "tasks", "board", "words", "foot"], { layout: `${editing}|${note?.row}|${h?.questions.map((q) => q.answers.length).join()}|${h?.tasks.map((t) => (t.taken?.mine ? 1 : 0) + (isDone(t) ? 2 : 0) + (t.taken?.onBoard ? 4 : 0)).join()}` });
  const team = v.team, key = h?.key, names = h?.mine && !h.waiting ? h.tasks.flatMap((t) => (t.for && !t.forMe && !t.taken ? [t.for] : [])) : [];
  const handOver = useHandOver(names.length > 0 && v.canWrite);
  // Read here is heard: it is not offered again under "Listen to what is new".
  useEffect(() => { if (h && !h.mine && !h.waiting) v.heard(h.key); }, [key, h?.waiting, !!team]);
  useEffect(() => team?.onBeaten((b) => {
    if (b.handoff !== key) return;
    // The line itself says that it is on the Board: it is only said aloud here.
    if (b.onBoard) setSaid(`${b.by} put this on the Board first.`); else setNote({ row: b.task, text: `${b.by} took this first.` });
  }), [team, key]);
  const act: Act = async (row, run, done = "") => {
    setNote(null); setSaid("");
    try { await run(); setSaid(done && team?.status() === "offline" ? LATER : done); return true; } catch (e) { setNote({ row, text: problem(e) }); return false; }
  };
  const top = <div><Button class="ho-back" kind="ghost" size="sm" icon="left" onClick={() => onBack()}>{overDraft ? "Back to your draft" : "All handoffs"}</Button></div>;
  if (!h || !team) {
    return <div ref={root} class="ho-page">{top}<Banner role="status">{v.status === "access-removed" ? "You no longer have access to this handoff." : v.status === "offline" ? "You are offline, and this handoff is not on this device yet. It shows here when you are back online." : "This handoff is no longer shared."}</Banner><Written list={[...v.answers].filter(([place]) => place.startsWith(questionPlace(at, ""))).map(([, a]) => a)} /></div>;
  }
  const reads = listen?.at === h.key ? listen.part : "";
  const free = v.canWrite && v.board && !h.waiting && v.status === "live" ? forBoard(h) : [];
  const row = { h, team, canWrite: v.canWrite, canOpen: !!v.board, noBoard: v.noBoard, answers: v.answers, addLate: v.addLateAnswer, act, note, point, reads, speech, onSpeak: () => listen?.pause() };
  return (
    <div ref={root} class="ho-page">
      {top}
      <div class="sr-only" role="status">{said}</div>
      <StatusLine v={v} />
      <article ref={card} class="vcard ho-card" aria-labelledby="ho-name">
        <header>
          <h2 class="title" id="ho-name" dir="auto"><Read on={reads === "title"}>{h.title}</Read></h2>
          <p class="sub">{byWhom(h)} · {h.waiting ? WAITING : <span class="num" title={new Date(h.at).toLocaleString()}>{ago(h.at)}</span>}{h.finished && " · Finished"}</p>
        </header>
        {listen?.can && !h.waiting && <div class="ho-acts"><ListenButton listen={listen} id={h.key} name={`“${h.title}”`} /></div>}
        {listen && <ListenNotes listen={listen} />}
        {h.summary.length > 0 && <Group title="Summary"><ul class="ho-lines">{h.summary.map((t, i) => <li key={i} dir="auto"><Read on={reads === `summary~${i}`}>{t}</Read></li>)}</ul></Group>}
        {h.questions.length > 0 && (
          <Group title="Questions">
            <ul class="ho-items">{h.questions.map((q) => <Question key={q.id} {...row} q={q} editing={editing === q.id} bySpeech={bySpeech.current} onEdit={(on) => { bySpeech.current = false; setEditing(on ? q.id : null); }} />)}</ul>
          </Group>
        )}
        {h.tasks.length > 0 && <Group title="Tasks" flip="tasks"><ul class="ho-items">{h.tasks.map((t) => <Task key={t.id} {...row} t={t} />)}</ul></Group>}
        {free.length > 0 && <div class="ho-acts" data-flip-key="board"><Button size="sm" icon="send" onClick={() => setToBoard(true)}>Put on the Board…</Button></div>}
        {handOver && <div class="ho-acts" data-flip-key="hand"><HandOver names={names} onClick={handOver} /></div>}
        {h.transcript && <div data-flip-key="words"><Disclosure class="deb-fold" title="Transcript"><p class="ho-words" dir="auto">{h.transcript}</p></Disclosure></div>}
        {h.mine && v.canWrite && <div class="ho-foot" data-flip-key="foot"><Button kind="ghost" onClick={() => setStopping(true)}>Stop sharing</Button></div>}
      </article>
      {toBoard && <ToBoard h={h} team={team} board={v.board} people={people} onClose={(done = "") => { setToBoard(false); setSaid(done); }} />}
      {stopping && <TakeAway title={`Stop sharing “${h.title}”?`} keep="Keep sharing" go="Stop sharing" onClose={() => setStopping(false)} run={async () => { await team.stop(h.key); tookBack(h.key); }} onDone={() => onBack(team.status() === "offline" ? `“${h.title}” stops being shared when you are back online.` : `You stopped sharing “${h.title}”.`)}>It goes away for everyone in {team.name}, with its answers and who took which task.{h.tasks.some((t) => t.taken?.onBoard?.id && !t.taken.onBoard.gone) && " Tasks on the Board stay there."}</TakeAway>}
    </div>
  );
}

/** What people answered to `to`, a question or a message; the person's own answer can be changed and taken away. */
export function Answers({ list, to, canWrite, onChange, onRemove }: { list: readonly Answer[]; to: string; canWrite: boolean; onChange: () => void; onRemove: (a: Answer) => void }) {
  if (!list.length) return null;
  return (
    <ul class="ho-answers" aria-label="Answers">
      {list.map((a) => (
        <li key={a.key}>
          <p><strong><bdi>{a.by}</bdi></strong> <span class="ho-when num">{a.waiting ? WAITING : ago(a.at)}</span></p>
          <p class="ho-text" dir="auto">{a.text}</p>
          {a.mine && canWrite && <div class="ho-acts">
            <LinkButton tone="muted" label={`Change your answer to “${to}”`} onClick={onChange}>Change</LinkButton>
            <LinkButton tone="muted" label={`Remove your answer to “${to}”`} onClick={() => onRemove(a)}>Remove</LinkButton>
          </div>}
        </li>
      ))}
    </ul>
  );
}

/** An answer of this person's that was just taken away, and the way back. */
export const Removed = ({ onUndo }: { onUndo: () => void }) => <p class="sub ho-undo">Your answer is removed. <LinkButton size="inline" label="Undo removing your answer" onClick={onUndo}>Undo</LinkButton></p>;

interface RowProps { h: TeamHandoff; team: HandoffTeam; canWrite: boolean; /** Board is here, or it is known not to be. */ canOpen: boolean; noBoard: boolean; answers: HandoffsView["answers"]; addLate: HandoffsView["addLateAnswer"]; act: Act; note: { row: string; text: string } | null; point?: string; /** The line that is read aloud. */ reads: string; speech: Speech; /** The microphone is about to open. */ onSpeak: () => void }

function Question({ h, team, canWrite, answers, addLate, act, note, point, reads, speech, onSpeak, q, editing, bySpeech, onEdit }: RowProps & { q: HandoffQuestion; editing: boolean; /** The keyboard goes to Speak, not to the words. */ bySpeech: boolean; onEdit: (on: boolean) => void }) {
  // What is typed is kept until it is shared or cancelled, also when the person goes to another question, or away and back.
  const place = questionPlace(h.key, q.id), kept = answers.get(place);
  const [, draw] = useState(0);
  const [busy, setBusy] = useState(false), [speaking, setSpeaking] = useState(false);
  const [removed, setRemoved] = useState("");
  /** Cancel lets go of what is still being said; every other way out keeps it. */
  const letGo = useRef(false);
  const mine = q.answers.find((a) => a.mine);
  const text = kept?.text ?? mine?.text ?? "";
  const write = (t: string) => { answers.set(place, { text: t }); draw((n) => n + 1); };
  const close = () => { if (!text.trim() || text === mine?.text) answers.delete(place); onEdit(false); };
  const started = !!kept?.text.trim();
  const save = async () => {
    if (!text.trim() || busy || speaking) return;
    setBusy(true);
    if (await act(q.id, () => team.answer(h.key, q.id, text), "Your answer is shared.")) {
      if (!mine) tell(team, "answered a question", h);
      if (answers.get(place)?.text === text) answers.delete(place);
      setRemoved(""); onEdit(false);
    }
    setBusy(false);
  };
  useEffect(() => { if (editing) letGo.current = false; }, [editing]);
  const remove = async (a: Answer) => { setRemoved(a.text); if (!(await act(q.id, () => team.removeAnswer(a.key), "Your answer is removed."))) setRemoved(""); };
  const keys = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || !(e.target instanceof HTMLTextAreaElement)) return;
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) void save(); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  };
  return (
    <li class="ho-item" data-flip-key={q.id} tabIndex={point === pointOf("question", q.id) ? -1 : undefined}>
      <div class="ho-line"><span class="ho-text" dir="auto"><Read on={reads === pointOf("question", q.id)}>{q.text}</Read></span><Pill kind={q.open ? "progress" : "ok"}>{q.open ? "Open" : q.answers.length ? "Answered" : "Settled"}</Pill></div>
      <Answers list={q.answers.filter((a) => !(editing && a.mine))} to={q.text} canWrite={canWrite} onChange={() => onEdit(true)} onRemove={remove} />
      {removed && !mine && !editing && canWrite && <Removed onUndo={() => void act(q.id, () => team.answer(h.key, q.id, removed), "Your answer is back.").then((ok) => { if (ok) setRemoved(""); })} />}
      {editing ? (
        <form class="ho-form" onSubmit={(e) => e.preventDefault()} onKeyDown={keys}>
          <SpeakBox label={`Your answer to “${q.text}”`} focus={bySpeech ? "speak" : true} value={text} max={ANSWER_MOST} speech={speech} disabled={busy} onStart={onSpeak} onBusy={setSpeaking} onLeft={() => (letGo.current ? null : addLate(place, mine?.text ?? ""))} onText={write} />
          <p class="sub">Everyone in {team.name} can read it. They get only the words, never a recording.</p>
          <div class="btns"><Button size="sm" kind={text.trim() ? "primary" : ""} disabled={!text.trim() || busy || speaking} busy={busy} onClick={() => void save()}>Share answer</Button><Button size="sm" kind="ghost" onClick={() => { letGo.current = true; answers.delete(place); onEdit(false); }}>Cancel</Button></div>
        </form>
      ) : canWrite && (!mine || h.mine) && (
        <div class="ho-acts">
          {!mine && <Button size="sm" label={`${started ? "Finish your answer to" : "Answer"} “${q.text}”`} onClick={() => onEdit(true)}>{started ? "Finish your answer" : "Answer"}</Button>}
          {h.mine && <Button size="sm" kind="ghost" label={`${q.open ? "Mark as settled" : "Open again"}: “${q.text}”`} onClick={() => void act(q.id, () => team.settle(h.key, q.id, q.open), q.open ? "Marked as settled." : "Open again.")}>{q.open ? "Mark as settled" : "Open again"}</Button>}
        </div>
      )}
      {kept?.refused && !editing && <p class="sub ho-note" role="status">Your answer could not be shared, so its words are kept here.</p>}
      {note?.row === q.id && <p class="sub ho-note" role="alert">{note.text}</p>}
    </li>
  );
}

function Task({ h, team, canWrite, canOpen, noBoard, act, note, point, reads, t }: RowProps & { t: HandoffTask }) {
  const { taken } = t, done = taken?.doneAt, on = taken?.onBoard;
  const who = taken && on ? <OnBoardLine by={taken.by} mine={taken.mine} on={on} can={canWrite && canOpen} noBoard={noBoard} /> : taken ? <><bdi>{taken.by}</bdi> {done === undefined ? "took" : "finished"} this</> : t.forMe ? "For you" : t.for ? <>For <bdi>{t.for}</bdi></> : null;
  return (
    <li class="ho-item" tabIndex={point === pointOf("task", t.id) ? -1 : undefined}>
      <div class="ho-line">
        <div class="ho-text"><p dir="auto"><Read on={reads === pointOf("task", t.id)}>{t.text}</Read></p>{who && <p class="sub">{who}{taken?.waiting ? ` · ${WAITING}` : done !== undefined && <> · <span class="num" title={new Date(done).toLocaleString()}>{ago(done)}</span></>}</p>}</div>
        {isDone(t) && <Pill kind="ok">Done</Pill>}
        {canWrite && !taken && <Button size="sm" label={`Take “${t.text}”`} onClick={() => void act(t.id, async () => { if (await team.take(h.key, t.id)) tell(team, "took a task", h); })}>Take this</Button>}
      </div>
      {on?.id && (on.gone ? canWrite : canOpen) && (
        <div class="ho-acts">
          {on.gone ? <Button size="sm" label={`Open again here: “${t.text}”`} onClick={() => void act(t.id, () => team.offBoard(h.key, t.id), "Open again.")}>Open again here</Button>
            : <Button size="sm" label={`Open “${t.text}” on the Board`} onClick={() => void act(t.id, async () => { if (!openOnBoard(mini, on.id)) throw new Error("The Board could not be opened from here."); })}>Open on the Board</Button>}
        </div>
      )}
      {canWrite && taken?.mine && !on && (
        <div class="ho-acts">
          {done === undefined ? <>
            <Button key="done" size="sm" label={`Done: “${t.text}”`} onClick={() => void act(t.id, async () => { await team.finish(h.key, t.id, true); tell(team, "finished a task", h); }, "Marked as done. Everyone here can see it.")}>Done</Button>
            <Button key="let-go" size="sm" kind="ghost" label={`Let go of “${t.text}”`} onClick={() => void act(t.id, () => team.letGo(h.key, t.id))}>Let go</Button>
          </> : <LinkButton key="undo" tone="muted" label={`Not done yet: “${t.text}”`} onClick={() => void act(t.id, () => team.finish(h.key, t.id, false), "Open again.")}>Not done yet</LinkButton>}
        </div>
      )}
      {note?.row === t.id && <p class="sub ho-note" role="alert">{note.text}</p>}
    </li>
  );
}

/** What is known of a task that went to the Board, and no more than that. */
const OnBoardLine = ({ by, mine, on, can, noBoard }: { by: string; mine: boolean; on: OnBoard; /** This person can put it there. */ can: boolean; noBoard: boolean }) => (
  on.stuck ? <>Putting it on the Board did not finish.{can && " Put it there again below."}</>
  : !on.id ? <><bdi>{by}</bdi> {mine ? "are" : "is"} putting this on the Board</>
  : on.gone ? <>It is not on the Board any more.</>
  : on.done ? <>Done on the Board</>
  : <><bdi>{by}</bdi> put this on the Board{noBoard && ". To open it, add Board from the Library."}</>
);

/** What this person had written under something that is gone: nobody can be sent it there any more, but it can still be copied. */
export function Written({ list }: { list: readonly ({ text: string } | undefined)[] }) {
  const words = list.flatMap((a) => (a?.text.trim() ? [a.text] : []));
  return words.length > 0 && <section class="vcard"><h2 class="deb-h">What you had written</h2>{words.map((t, i) => <p key={i} dir="auto">{t}</p>)}</section>;
}

/** The question before something of this person's goes away for everyone. `children` says what goes with it. */
export function TakeAway({ title, keep, go, run, onDone, onClose, children }: { title: string; keep: string; go: string; run: () => Promise<void>; onDone: () => void; onClose: () => void; children: ComponentChildren }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const press = async () => {
    setBusy(true); setErr("");
    try { await run(); } catch (e) { setErr(problem(e)); setBusy(false); return; }
    onDone();
  };
  return (
    <Dialog alert width={420} title={title} onClose={onClose}
      footer={<><Button onClick={onClose}>{keep}</Button><Button kind="danger" disabled={busy} busy={busy} onClick={() => void press()}>{go}</Button></>}>
      <p style={{ margin: 0 }}>{children} This cannot be undone, and people may already have read it.</p>
      {err && <Banner tone="danger">{err}</Banner>}
    </Dialog>
  );
}
