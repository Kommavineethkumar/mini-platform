// Shared chats: the questions the team is asked, as rows over the chats, and the one that is open, with the form that answers it.
// docs/design/agent-shared-chats.md
import { ago, Avatar, Banner, Button, Checkbox, Dialog, IconButton, Radio, TextArea, useListMotion } from "@mini/kit";
import { NO_SHARED_INFO, type SharedInfo } from "@mini/types/sharedItem";
import { useEffect, useRef, useState } from "preact/hooks";
import { ANSWER_CHARS, endWords, replyWords, type TeamAsk } from "../../core/team/asks";
import { shareWords } from "../../core/team/jobs";
import { aboutPlan } from "../../core/team/planAsk";
import type { Controller } from "../controller";
import { useRoom } from "../motion";
import { type AskDesk, answers, askTitle } from "./askDesk";
import type { Door } from "./door";
import { EndDialog } from "./Ended";
import { whenHere } from "./told";

const own = (desk: AskDesk, ask: TeamAsk) => ask.replies.find((r) => r.by.id === desk.me?.id);

/** What this person can do about it now, in the words of its row. */
export const askNeeds = (desk: AskDesk, ask: TeamAsk): string | undefined => ask.closed !== undefined ? undefined
  : ask.by.id === desk.me?.id ? ask.replies.length ? answers(ask.replies.length) : undefined : !desk.readOnly && !own(desk, ask) ? "Needs an answer" : undefined;

export function AskRow({ desk, ask, now, picked, onPick }: { desk: AskDesk; ask: TeamAsk; now: number; picked: boolean; onPick: () => void }) {
  const mine = ask.by.id === desk.me?.id, open = ask.closed === undefined;
  const needs = askNeeds(desk, ask);
  const else_ = !open ? !mine && ask.end?.used?.some((id) => id === own(desk, ask)?.id) ? "Went with your answer" : !mine && ask.end ? "Ended" : "Closed" : !mine && own(desk, ask) ? "You answered" : undefined;
  return <li data-flip-key={ask.id}><button type="button" class={`tc-row${picked ? " picked" : ""}`} aria-current={picked ? "true" : undefined} onClick={onPick}>
    <Avatar name={ask.by.name} size={28} />
    <span class="tc-row-text">
      <strong>{askTitle(ask)}</strong>
      <small>{mine ? "You" : ask.by.name} · {ago(ask.at, now)}{needs ? <> · <span class="tc-mark"><i aria-hidden="true" />{needs}</span></> : else_ && ` · ${else_}`}</small>
    </span>
  </button></li>;
}

export const Unsent = ({ text }: { text: string }) => <div class="tc-share"><p class="tc-note" role="status">This wasn't sent. Copy it if you want to keep it.</p><p class="tc-plain">{text}</p></div>;

export function AskPane({ c, door, desk, ask, when, back, onOpenChat, onTyped }: { c: Controller; door: Door; desk: AskDesk; ask: TeamAsk; when: (at: number) => string; back?: (() => void) | undefined; onOpenChat: (id?: string) => void; /** What is written here and not sent. */ onTyped: (text: string) => void }) {
  const mine = ask.by.id === desk.me?.id, open = ask.closed === undefined, said = own(desk, ask), live = desk.state === "live";
  const [picks, setPicks] = useState<readonly number[]>(said?.picks ?? []);
  const [text, setText] = useState(said?.text ?? "");
  // An answer sent from this person's other device fills the form too, unless they are writing one here.
  const shown = useRef(said);
  useEffect(() => {
    const last = shown.current;
    shown.current = said;
    if (text !== (last?.text ?? "") || picks.join() !== (last?.picks ?? []).join()) return;
    setPicks(said?.picks ?? []);
    setText(said?.text ?? "");
  }, [said?.id, said?.at]);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false), [ending, setEnding] = useState(false);
  const [error, setError] = useState("");
  const [talk, setTalk] = useState<SharedInfo>(NO_SHARED_INFO);
  useEffect(() => c.mini.shared?.onInfo?.(setTalk), [c]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // The answer this person sent joins the others. One that a teammate sends is simply there.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, ask.replies.map((r) => r.id));
  const room = useRoom(ask.replies.length ? "answers" : "");
  const seen = mine ? ask.replies.length : ask.end?.at ?? 0;
  useEffect(() => seen ? whenHere(() => desk.seen(ask)) : undefined, [seen]);
  const act = async (work: () => Promise<void>, done: string) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try { await work(); try { c.mini.ui.toast(done); } catch { /* outside the shell */ } }
    catch (e) { if (alive.current) setError(shareWords(e)); }
    finally { if (alive.current) setBusy(false); }
  };
  const same = !!said && text.trim() === (said.text ?? "") && [...picks].sort().join() === [...(said.picks ?? [])].sort().join();
  const pick = (i: number) => setPicks((now) => !ask.many ? [i] : now.includes(i) ? now.filter((x) => x !== i) : [...now, i].sort((a, b) => a - b));
  // The question can be closed or taken down while someone answers it. Their words stay then, to be copied.
  const unsent = mine || text.trim() === (said?.text ?? "") ? "" : text.trim();
  useEffect(() => onTyped(unsent), [unsent]);
  const answers = !mine && open && !desk.readOnly, chat = mine ? door.asks[ask.id]?.chat : undefined;
  return <>
    <header class="tc-title">
      {back && <IconButton icon="left" label="Back to the list" onClick={back} />}
      <div>
        <h2>{mine ? "Your question" : `Question from ${ask.by.name}`}</h2>
        <p>{aboutPlan(ask) ? mine ? "Your agent’s plan. You put it to" : "Their agent’s plan. Shared with" : mine ? "Your agent asked you this. You put it to" : "Their agent asked this. Shared with"} {door.team} {when(ask.at)}{ask.closed !== undefined ? ` · closed ${when(ask.closed)}` : ""}</p>
      </div>
    </header>
    <p class="tc-why tc-plain">{ask.text}</p>
    {ask.end && <section class="tc-ended" aria-label="How it ended"><h3>How it ended</h3>
      <p class="tc-who">{endWords(ask, desk.me?.id) && <strong>{endWords(ask, desk.me?.id)}</strong>}<small>{when(ask.end.at)}</small></p>
      {ask.end.text && <p class="tc-plain">{ask.end.text}</p>}</section>}
    {ask.choices && !answers && <div class="tc-offer"><p class="tc-says">Choices</p><ul>{ask.choices.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
    <div class="tc-acts">
      {chat !== undefined && <Button size="sm" kind={open && ask.replies.length ? "primary" : undefined} onClick={() => onOpenChat(chat)}>Open my chat</Button>}
      {mine && open && talk.available && <Button size="sm" kind={ask.replies.length ? undefined : "primary"} haspopup="dialog" disabled={!live} onClick={() => c.mini.shared?.handOver?.()}>Ask one person…</Button>}
      {talk.available && <Button size="sm" icon="chat" onClick={() => c.mini.shared?.discuss?.()}>{talk.comments ? `Discuss (${talk.comments.toLocaleString("en-US")})` : "Discuss"}</Button>}
      {mine && open && !desk.readOnly && <Button size="sm" disabled={busy || !live} title="No one can answer it after that." onClick={() => void act(async () => { await desk.close(ask); door.noted(); }, "Closed your question")}>Close question</Button>}
      {mine && !open && ask.replies.length > 0 && !desk.readOnly && <Button size="sm" kind={ask.end ? undefined : "primary"} haspopup="dialog" disabled={busy || !live} onClick={() => setEnding(true)}>{ask.end ? "Change how it ended…" : "Say how it ended…"}</Button>}
      {!desk.readOnly && desk.mayRemove(ask) && <Button size="sm" haspopup="dialog" disabled={busy || !live} onClick={() => setRemoving(true)}>Remove…</Button>}
    </div>
    {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
    {answers && <form class="tc-share" onSubmit={(e) => { e.preventDefault(); void act(() => desk.answer(ask, { picks, text }), `${ask.by.name} can see your answer`); }}>
      {ask.choices && <fieldset class="tc-options" disabled={busy}><legend>{ask.many ? "Pick any that fit" : "Pick one"}</legend>{ask.choices.map((x, i) => ask.many
        ? <Checkbox key={i} checked={picks.includes(i)} label={x} onChange={() => pick(i)} /> : <Radio key={i} name={`ask-${ask.id}`} checked={picks.includes(i)} label={x} onChange={() => pick(i)} />)}</fieldset>}
      <TextArea label={ask.choices ? "Anything to add" : "Your answer"} rows={3} value={text} disabled={busy} onInput={(v) => setText(v.slice(0, ANSWER_CHARS))} />
      <div class="tc-send"><Button type="submit" kind="primary" disabled={busy || !live || same || (!text.trim() && !picks.length)}>{busy ? "Sending…" : said ? "Change answer" : "Send answer"}</Button>
        <p class="tc-says" data-tells>{ask.by.name} {said ? "" : "is told in their inbox, and "}decides what to tell their agent. Everyone in {door.team} can read your answer.</p></div>
    </form>}
    {!answers && unsent && <Unsent text={unsent} />}
    <div ref={room} class="ag-room">{ask.replies.length > 0 ? <section class="tc-stood" aria-label="Answers"><h3>{ask.replies.length === 1 ? "Answer" : "Answers"}</h3>
      <ul ref={list} class="tc-tips">{ask.replies.map((r) => <li key={r.id} data-flip-key={r.id} class="tc-tip">
        <Avatar name={r.by.name} size={24} />
        <div><p class="tc-who"><strong>{r.by.id === desk.me?.id ? "You" : r.by.name}</strong><small>{when(r.at)}</small>{ask.replies.length > 1 && ask.end?.used?.includes(r.id) && <span class="tc-mark"><i aria-hidden="true" />{mine ? "You" : ask.by.name} went with this</span>}</p><p class="tc-plain">{replyWords(ask, r)}</p></div>
      </li>)}</ul></section>
      : mine && open && <p class="tc-says">No one has answered yet. Answers show here and on the question in your chat.</p>}</div>
    {ending && <EndDialog door={door} desk={desk} ask={ask} onClose={() => setEnding(false)} />}
    {removing && <Dialog title="Remove this question?" width={440} onClose={() => setRemoving(false)}
      footer={<><Button onClick={() => setRemoving(false)}>Cancel</Button><Button kind="danger" disabled={busy || !live} onClick={() => { setRemoving(false); void act(async () => { await desk.remove(ask); door.noted(); }, "Removed the question"); }}>Remove</Button></>}>
      <p class="tc-says">It goes for everyone in {door.team}, with {ask.replies.length ? "every answer to it" : "nothing kept of it"}.</p>
    </Dialog>}
  </>;
}
