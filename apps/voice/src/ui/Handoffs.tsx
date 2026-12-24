// Handoffs the team shared in this workspace (session/handoffTeam.ts): the list under the debrief card, and one handoff opened, where
// questions are answered together and tasks are taken. Everything a teammate wrote is drawn as text and nothing else.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Banner, Button, Dialog, Disclosure, LinkButton, ListRow, Pill, SETTLE_SM, Skeleton, Waiting, ago, personActed, settle, useListMotion } from "@mini/kit";
import { ANSWER_MOST, type HandoffQuestion, type HandoffTask, type TeamHandoff } from "../core/teamHandoff";
import type { HandoffTeam } from "../session/handoffTeam";
import { Group, GrowField } from "./DebriefParts";
import { useKeepFocus } from "./keepFocus";
import type { HandoffsView } from "./useHandoffs";

const FEW = 5;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const problem = (e: unknown) => (e as Error).message || "That did not go through. Try again.";

/** Offline is said in one place; each thing that waits says so too. */
function StatusLine({ v }: { v: HandoffsView }) {
  if (v.status === "offline") return <p class="sub ho-status" role="status">You are offline. This is what was here last, and what you add goes when you are connected again.</p>;
  if (v.phase === "open" && !v.canWrite && v.status !== "access-removed") return <p class="sub ho-status">You can read these handoffs. To add to them, ask someone who manages the {v.team?.noun}.</p>;
  return null;
}

// ------------------------------------------------------------------ the list

export function HandoffList({ v, isNew, said, focusKey, onOpen }: { v: HandoffsView; /** It was not here at the last look, and has not been opened since. */ isNew: (h: TeamHandoff) => boolean; /** What just happened to one of them. */ said: string; /** The one the person came back from: its row gets the keyboard. */ focusKey: string | null; onOpen: (key: string) => void }) {
  const [all, setAll] = useState(false);
  const root = useRef<HTMLElement>(null), listEl = useRef<HTMLUListElement>(null);
  const rows = all ? v.list : v.list.slice(0, FEW);
  useListMotion(listEl, rows.map((h) => h.key));
  useLayoutEffect(() => {
    if (focusKey === null) return;
    const row = [...(root.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((el) => el.dataset.flipKey === focusKey);
    (row?.querySelector<HTMLElement>("button") ?? root.current?.querySelector<HTMLElement>("h2"))?.focus();
  }, []);
  const name = v.team?.name;
  return (
    <section ref={root} class="ho-home" aria-labelledby="ho-home-title">
      <div class="hist-head"><h2 class="cap" id="ho-home-title" tabIndex={-1}>{name ? `Handoffs in ${name}` : "Handoffs"}</h2></div>
      <p class="hist-status faint" role="status">{said}</p>
      {v.phase === "opening" && <Waiting class="vcard ho-list ho-wait" aria-label="Loading handoffs" role="status"><Skeleton width="62%" height={12} /><Skeleton width="38%" /><Skeleton width="54%" height={12} /><Skeleton width="30%" /></Waiting>}
      {v.phase === "failed" && <Banner tone="warn" action={<Button size="sm" onClick={v.retry}>Try again</Button>}>Your team's handoffs could not be opened. You can still make a draft.</Banner>}
      {v.phase === "open" && v.status === "access-removed" && <p class="sub">You no longer have access to the handoffs in {name}.</p>}
      <StatusLine v={v} />
      {v.phase === "open" && v.status !== "access-removed" && rows.length === 0 && <p class="sub">No handoffs yet. When someone shares one with {name}, it shows here.</p>}
      {rows.length > 0 && (
        <ul ref={listEl} class="vcard ho-list">
          {rows.map((h) => (
            <li key={h.key} data-flip-key={h.key}>
              <ListRow size="lg" wrap lead={<Avatar name={h.by} size={28} />} onClick={() => onOpen(h.key)}
                title={<span class="ho-title">{h.title}</span>}
                sub={<>{h.by}, <span class="num">{h.waiting ? "waiting for a connection" : ago(h.at)}</span>{h.open > 0 && <> · <span class="num">{count(h.open, "open question")}</span></>}</>}
                trail={isNew(h) ? <span class="ho-new" role="img" aria-label="New" /> : undefined} />
            </li>
          ))}
        </ul>
      )}
      {v.list.length > FEW && <Button size="sm" kind="ghost" class="msg-all" icon={all ? "up" : "down"} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${count(v.list.length - FEW, "more handoff")}`}</Button>}
    </section>
  );
}

// ------------------------------------------------------------------ one handoff

type Act = (row: string, run: () => Promise<unknown>, done?: string) => Promise<boolean>;

export function HandoffPage({ v, handoff: h, onBack }: { v: HandoffsView; /** Undefined once its author stopped sharing it. */ handoff: TeamHandoff | undefined; onBack: (said?: string) => void }) {
  const root = useRef<HTMLDivElement>(null), card = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  /** What went wrong, or who was first, under the line it is about. */
  const [note, setNote] = useState<{ row: string; text: string } | null>(null);
  const [said, setSaid] = useState("");
  const back = () => root.current?.querySelector<HTMLElement>(".ho-back");
  useLayoutEffect(() => { if (card.current && personActed()) settle(card.current, SETTLE_SM); back()?.focus(); }, []);
  // A press takes its own button away (Answer opens a box, a teammate was first): the keyboard goes to what is left of that line.
  useKeepFocus(root, ({ row }) => row?.querySelector<HTMLElement>("textarea, button") ?? back(), { rows: ".ho-item" });
  useListMotion(card, [...(h?.questions.map((q) => q.id) ?? []), "tasks", "words", "foot"], { layout: `${editing}|${note?.row}|${h?.questions.map((q) => q.answers.length).join()}` });
  const team = v.team, key = h?.key;
  useEffect(() => team?.onBeaten((b) => { if (b.handoff === key) setNote({ row: b.task, text: `${b.by} took this first.` }); }), [team, key]);
  const act: Act = async (row, run, done = "") => {
    setNote(null); setSaid("");
    try { await run(); setSaid(done); return true; } catch (e) { setNote({ row, text: problem(e) }); return false; }
  };
  const top = <div><Button class="ho-back" kind="ghost" size="sm" icon="left" onClick={() => onBack()}>All handoffs</Button></div>;
  if (!h || !team) {
    return <div ref={root} class="ho-page">{top}<Banner role="status">{v.status === "access-removed" ? "You no longer have access to this handoff." : "This handoff is no longer shared."}</Banner></div>;
  }
  const row = { h, team, canWrite: v.canWrite, act, note };
  return (
    <div ref={root} class="ho-page">
      {top}
      <div class="sr-only" role="status">{said}</div>
      <StatusLine v={v} />
      <article ref={card} class="vcard ho-card" aria-labelledby="ho-name">
        <header>
          <h2 class="title" id="ho-name">{h.title}</h2>
          <p class="sub">{h.mine ? "Shared by you" : `From ${h.by}`}, {h.waiting ? "waiting for a connection" : <span class="num" title={new Date(h.at).toLocaleString()}>{ago(h.at)}</span>}</p>
        </header>
        {h.summary.length > 0 && <Group title="Summary"><ul class="ho-lines">{h.summary.map((t, i) => <li key={i}>{t}</li>)}</ul></Group>}
        {h.questions.length > 0 && (
          <Group title="Questions">
            <ul class="ho-items">{h.questions.map((q) => <Question key={q.id} {...row} q={q} editing={editing === q.id} onEdit={(on) => setEditing(on ? q.id : null)} />)}</ul>
          </Group>
        )}
        {h.tasks.length > 0 && <Group title="Tasks" flip="tasks"><ul class="ho-items">{h.tasks.map((t) => <Task key={t.id} {...row} t={t} />)}</ul></Group>}
        {h.transcript && <div data-flip-key="words"><Disclosure class="deb-fold" title="Transcript"><p class="ho-words">{h.transcript}</p></Disclosure></div>}
        {h.mine && v.canWrite && <div class="ho-foot" data-flip-key="foot"><Button kind="ghost" onClick={() => setStopping(true)}>Stop sharing</Button></div>}
      </article>
      {stopping && <StopSharing name={team.name} title={h.title} onClose={() => setStopping(false)} stop={() => team.stop(h.key)} onDone={() => onBack(`You stopped sharing “${h.title}”.`)} />}
    </div>
  );
}

interface RowProps { h: TeamHandoff; team: HandoffTeam; canWrite: boolean; act: Act; note: { row: string; text: string } | null }

function Question({ h, team, canWrite, act, note, q, editing, onEdit }: RowProps & { q: HandoffQuestion; editing: boolean; onEdit: (on: boolean) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const mine = q.answers.find((a) => a.mine);
  useLayoutEffect(() => { if (editing) box.current?.focus(); }, [editing]);
  const open = () => { setText(mine?.text ?? ""); onEdit(true); };
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await act(q.id, () => team.answer(h.key, q.id, text), "Your answer is shared.")) onEdit(false);
    setBusy(false);
  };
  return (
    <li class="ho-item" data-flip-key={q.id}>
      <div class="ho-line"><span class="ho-text">{q.text}</span><Pill kind={q.open ? "progress" : "ok"}>{q.open ? "Open" : q.answers.length ? "Answered" : "Settled"}</Pill></div>
      {q.answers.length > 0 && (
        <ul class="ho-answers" aria-label="Answers">
          {q.answers.filter((a) => !(editing && a.mine)).map((a) => (
            <li key={a.key}>
              <p><strong>{a.by}</strong> <span class="ho-when num">{a.waiting ? "waiting for a connection" : ago(a.at)}</span></p>
              <p class="ho-text">{a.text}</p>
              {a.mine && canWrite && <div class="ho-acts">
                <LinkButton tone="muted" label={`Change your answer to “${q.text}”`} onClick={open}>Change</LinkButton>
                <LinkButton tone="muted" label={`Remove your answer to “${q.text}”`} onClick={() => void act(q.id, () => team.removeAnswer(a.key), "Your answer is removed.")}>Remove</LinkButton>
              </div>}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <div class="ho-form">
          <GrowField fieldRef={box} label={`Your answer to “${q.text}”`} describedBy={`${q.id}-who`} value={text} max={ANSWER_MOST} onInput={setText} onEnter={() => void save()} onEscape={() => onEdit(false)} />
          <p class="sub" id={`${q.id}-who`}>Everyone in {team.name} can read it.</p>
          <div class="btns"><Button size="sm" kind="primary" disabled={!text.trim() || busy} busy={busy} onClick={() => void save()}>Share answer</Button><Button size="sm" kind="ghost" onClick={() => onEdit(false)}>Cancel</Button></div>
        </div>
      ) : canWrite && (!mine || h.mine) && (
        <div class="ho-acts">
          {!mine && <Button size="sm" label={`Answer “${q.text}”`} onClick={open}>Answer</Button>}
          {h.mine && <Button size="sm" kind="ghost" label={`${q.open ? "Mark as settled" : "Open again"}: “${q.text}”`} onClick={() => void act(q.id, () => team.settle(h.key, q.id, q.open), q.open ? "Marked as settled." : "Open again.")}>{q.open ? "Mark as settled" : "Open again"}</Button>}
        </div>
      )}
      {note?.row === q.id && <p class="sub ho-note" role="alert">{note.text}</p>}
    </li>
  );
}

function Task({ h, team, canWrite, act, note, t }: RowProps & { t: HandoffTask }) {
  const { taken } = t;
  const who = taken ? (taken.mine ? "You took this" : `${taken.by} took this`) : t.for ? `For ${t.for}` : "";
  return (
    <li class="ho-item">
      <div class="ho-line">
        <div class="ho-text"><p>{t.text}</p>{who && <p class="sub">{who}{taken?.waiting ? ", waiting for a connection" : ""}</p>}</div>
        {canWrite && (!taken || taken.mine) && (
          <Button size="sm" kind={taken ? "ghost" : ""} label={`${taken ? "Let go of" : "Take"} “${t.text}”`}
            onClick={() => void act(t.id, () => (taken ? team.letGo(h.key, t.id) : team.take(h.key, t.id)))}>{taken ? "Let go" : "Take this"}</Button>
        )}
      </div>
      {note?.row === t.id && <p class="sub ho-note" role="alert">{note.text}</p>}
    </li>
  );
}

function StopSharing({ name, title, stop, onDone, onClose }: { name: string; title: string; stop: () => Promise<void>; onDone: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await stop(); } catch (e) { setErr(problem(e)); setBusy(false); return; }
    onDone();
  };
  return (
    <Dialog alert width={420} title={`Stop sharing “${title}”?`} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep sharing</Button><Button kind="danger" disabled={busy} busy={busy} onClick={() => void go()}>Stop sharing</Button></>}>
      <p style={{ margin: 0 }}>It goes away for everyone in {name}, with its answers and who took which task. This cannot be undone, and people may already have read it.</p>
      {err && <Banner tone="danger">{err}</Banner>}
    </Dialog>
  );
}
