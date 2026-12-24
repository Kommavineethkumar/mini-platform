// Messages to the team (session/sayTeam.ts): above the handoffs in the same view, what people said, each to be read or heard; a dialog
// to say something, by speaking or typing; and one message opened, with its answers. What a teammate wrote is drawn as text and nothing else.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Banner, Button, Dialog, Field, ListRow, SETTLE_SM, Skeleton, Waiting, ago, personActed, settle, useListMotion } from "@mini/kit";
import { ANSWER_MOST } from "../core/teamHandoff";
import { MESSAGE_MOST, MESSAGES_KEEP, shortOf, TO_MOST, type TeamMessage } from "../core/teamSay";
import { Answers, count, FEW, problem, StatusLine, WAITING } from "./Handoffs";
import { Group } from "./DebriefParts";
import { useKeepFocus } from "./keepFocus";
import { SpeakBox } from "./SpeakBox";
import type { SaidView } from "./useSaid";

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const whose = (m: TeamMessage) => <>{m.mine ? "From you" : <>From <bdi>{m.by}</bdi></>}{m.forMe ? " · For you" : m.to && <> · For <bdi>{m.to}</bdi></>}</>;

/** Listen, or Stop while this one is read. The same button, so the keyboard stays on it. */
function ListenButton({ v, m, quiet }: { v: SaidView; m: TeamMessage; quiet?: boolean }) {
  const { listen } = v, on = listen.at === m.key;
  if (!listen.can) return null;
  return (
    <Button size="sm" kind={quiet ? "ghost" : ""} icon={on ? "stop" : "play"} disabled={!on && listen.busy}
      label={`${on ? "Stop reading" : "Listen to"} the message from ${m.mine ? "you" : m.by}: “${shortOf(m.text, 60)}”`} onClick={() => (on ? listen.stop() : listen.play([m.key]))}>{on ? "Stop" : "Listen"}</Button>
  );
}

export function MessagesHere({ v, said, back, onOpen }: { v: SaidView; /** What just happened to one of them. */ said: string; /** The message the person came back from: its row gets the keyboard. */ back: string; onOpen: (key: string) => void }) {
  const [all, setAll] = useState(false), [writing, setWriting] = useState(false), [sent, setSent] = useState("");
  const root = useRef<HTMLElement>(null), listEl = useRef<HTMLUListElement>(null);
  const { team, listen, list } = v, rows = all ? list : list.slice(0, FEW), fresh = list.filter(v.isNew);
  useListMotion(listEl, rows.map((m) => m.key));
  const heading = () => root.current?.querySelector<HTMLElement>("#say-title");
  useLayoutEffect(() => {
    if (back) ([...(listEl.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.flipKey === back)?.querySelector<HTMLElement>("button") ?? heading())?.focus();
  }, []);
  useKeepFocus(root, ({ at }) => root.current?.querySelectorAll<HTMLElement>(".ho-list li")[at]?.querySelector<HTMLElement>("button") ?? heading(), { rows: ".ho-list li" });
  if (v.status === "access-removed") return null;
  // It may still wait here, or be refused after it waited: what is said of it goes by what became of it.
  const last = list.find((m) => m.key === sent), started = !!v.draft.text.trim();
  return (
    <section ref={root} class="ho-home" aria-labelledby="say-title">
      <div class="hist-head"><h2 class="cap" id="say-title" tabIndex={-1}>{team ? `Messages in ${team.name}` : "Messages"}</h2></div>
      <p class="hist-status faint" role="status">{last && team ? (last.waiting ? "You are offline. Your message goes out when you are back online, and waits on this device until then." : `Sent. Everyone in ${team.name} can read it.`) : said}</p>
      {v.phase === "opening" && <Waiting class="vcard ho-list ho-wait" aria-label="Loading messages" role="status"><Skeleton width="62%" height={12} /><Skeleton width="38%" /></Waiting>}
      {v.phase === "failed" && <Banner tone="warn" action={<Button size="sm" onClick={v.retry}>Try again</Button>}>Your team's messages could not be opened.</Banner>}
      {v.status === "offline" && !last?.waiting && <StatusLine v={v} />}
      {v.phase === "open" && list.length === 0 && <p class="sub">No messages yet. {v.canWrite ? "Say something, and everyone here can read it or listen to it." : "When someone says something to the team, it shows here."}</p>}
      {rows.length > 0 && (
        <ul ref={listEl} class="vcard ho-list say-list">
          {rows.map((m) => (
            <li key={m.key} data-flip-key={m.key}>
              <ListRow size="lg" wrap lead={<Avatar name={m.mine && team ? team.me : m.by} size={28} />} onClick={() => onOpen(m.key)}
                title={<span class="ho-title" dir="auto">{shortOf(m.text, 200)}</span>}
                sub={<>{whose(m)} · <span class="num">{m.waiting ? WAITING : ago(m.at)}</span>{m.answers.length > 0 && <> · <span class="num">{count(m.answers.length, "answer")}</span></>}</>}
                trail={v.isNew(m) ? <span class="ho-new"><span class="sr-only">, </span>New</span> : undefined}
                actions={!m.mine && listen.can ? <ListenButton v={v} m={m} quiet /> : undefined} />
            </li>
          ))}
        </ul>
      )}
      {list.length > FEW && <Button size="sm" kind="ghost" class="msg-all" icon={all ? "up" : "down"} onClick={() => setAll(!all)}>{all ? "Show fewer messages" : `Show ${count(list.length - FEW, "more message")}`}</Button>}
      {v.phase === "open" && (
        <div class="btns">
          {v.canWrite && <Button icon="mic" haspopup="dialog" onClick={() => { setSent(""); setWriting(true); }}>{started ? "Finish your message" : "Say something to the team"}</Button>}
          {listen.can && (fresh.length > 1 || listen.all) && <Button icon={listen.all ? "stop" : "play"} disabled={!listen.all && listen.busy} onClick={() => (listen.all ? listen.stop() : listen.play(fresh.map((m) => m.key).reverse()))}>{listen.all ? "Stop listening" : "Listen to all new"}</Button>}
        </div>
      )}
      {v.draft.refused && !writing && <p class="sub ho-note" role="status">Your message could not be sent, so its words are kept here.</p>}
      <ListenNotes v={v} on={list.some((m) => !m.mine)} />
      {writing && team && <SayDialog v={v} onClose={() => setWriting(false)} onSent={(key) => { setWriting(false); setSent(key); }} />}
    </section>
  );
}

/** What went wrong with the voice, and which service reads. */
function ListenNotes({ v, on }: { v: SaidView; on: boolean }) {
  const { listen } = v;
  if (listen.problem) return <p class="sub ho-note" role="alert">{listen.problem}</p>;
  return on && listen.can && listen.sentTo ? <p class="sub">Messages are read by {listen.sentTo}. The text of one you listen to is sent there.</p> : null;
}

// ------------------------------------------------------------------ saying something

function SayDialog({ v, onClose, onSent }: { v: SaidView; onClose: () => void; onSent: (key: string) => void }) {
  const { team, draft } = v;
  const [busy, setBusy] = useState(false), [speaking, setSpeaking] = useState(false), [err, setErr] = useState("");
  /** One name for this message, so pressing again after a slow answer does not send it twice. */
  const [id] = useState(newId);
  if (!team) return null;
  const own = v.list.filter((m) => m.mine), oldest = own.length >= MESSAGES_KEEP ? own[own.length - 1] : undefined;
  const send = async () => {
    if (busy || speaking || !draft.text.trim()) return;
    setBusy(true); setErr("");
    let key = "";
    try { key = await team.send(id, draft); } catch (e) { setErr(problem(e)); setBusy(false); return; }
    v.write({ text: "", to: "" });
    onSent(key);
  };
  const { refused: _, ...words } = draft;
  return (
    <Dialog width={480} title="Say something to the team" onClose={onClose}
      sub={<>Everyone in <bdi>{team.name}</bdi> can read it, with your name, also when it is for one person. Only the words go, never a recording.</>}
      footer={<><Button onClick={onClose}>{draft.text.trim() ? "Keep for later" : "Cancel"}</Button><Button kind={draft.text.trim() ? "primary" : ""} icon="send" disabled={!draft.text.trim() || busy || speaking || !v.canWrite} busy={busy} onClick={() => void send()}>Send to the team</Button></>}>
      <div class="say-form">
        <SpeakBox label="Your message" value={draft.text} max={MESSAGE_MOST} speech={v.speech} disabled={busy} onStart={v.listen.stop} onBusy={setSpeaking} onText={(text) => { setErr(""); v.write({ ...words, text }); }} />
        <Field label="For" placeholder="Everyone, or one person's name" value={draft.to} disabled={busy} onInput={(to) => v.write({ ...words, to: to.slice(0, TO_MOST) })} />
        {v.status === "offline" && <p class="sub">You are offline. It goes out when you are back online, and waits on this device until then.</p>}
        {oldest && <p class="sub">You can have {MESSAGES_KEEP} at a time, so your oldest one, “{shortOf(oldest.text, 60)}”, is taken away when you send this.</p>}
        {err && <Banner tone="danger">{err}</Banner>}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ one message

export function MessagePage({ v, message: m, overDraft, onBack }: { v: SaidView; /** Undefined once it was taken back. */ message: TeamMessage | undefined; overDraft?: boolean; onBack: (said?: string) => void }) {
  const root = useRef<HTMLDivElement>(null), card = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState(false), [taking, setTaking] = useState(false), [busy, setBusy] = useState(false), [speaking, setSpeaking] = useState(false);
  const [note, setNote] = useState(""), [said, setSaid] = useState("");
  const back = () => root.current?.querySelector<HTMLElement>(".ho-back");
  useLayoutEffect(() => { if (card.current && personActed()) settle(card.current, SETTLE_SM); back()?.focus(); }, []);
  useKeepFocus(root, () => root.current?.querySelector<HTMLElement>(".ho-form textarea, .say-answer") ?? back());
  useListMotion(card, ["answers", "foot"], { layout: `${editing}|${note}|${m?.answers.length}` });
  // Read here is heard: it is not offered again under "Listen to all new".
  useEffect(() => { if (m && !m.mine && !m.waiting) v.heard(m.key); }, [m?.key, m?.waiting]);
  const top = <div><Button class="ho-back" kind="ghost" size="sm" icon="left" onClick={() => onBack()}>{overDraft ? "Back to your draft" : "All messages"}</Button></div>;
  const { team } = v;
  if (!m || !team) return <div ref={root} class="ho-page">{top}<Banner role="status">{v.status === "access-removed" ? "You no longer have access to this message." : v.status === "offline" ? "You are offline, and this message is not on this device yet. It shows here when you are back online." : "This message was taken back."}</Banner></div>;
  const kept = v.answers.get(m.key), mine = m.answers.find((a) => a.mine), text = kept?.text ?? mine?.text ?? "", short = shortOf(m.text, 60);
  const act = async (run: () => Promise<unknown>, done: string) => { setNote(""); setSaid(""); try { await run(); setSaid(done); return true; } catch (e) { setNote(problem(e)); return false; } };
  const stopEditing = (drop: boolean) => { if (drop || !text.trim() || text === mine?.text) v.writeAnswer(m.key, null); setNote(""); setEditing(false); };
  const share = async () => {
    if (!text.trim() || busy || speaking) return;
    setBusy(true);
    if (await act(() => team.answer(m.key, text), "Your answer is shared.")) stopEditing(true);
    setBusy(false);
  };
  return (
    <div ref={root} class="ho-page">
      {top}
      <div class="sr-only" role="status">{said}</div>
      <StatusLine v={v} what="messages" />
      <article ref={card} class="vcard ho-card" aria-labelledby="say-from">
        <header>
          <h2 class="title" id="say-from">{m.mine ? "Your message" : <>Message from <bdi>{m.by}</bdi></>}</h2>
          <p class="sub">{m.forMe ? "For you, and everyone here can read it" : m.to ? <>For <bdi>{m.to}</bdi>, and everyone here can read it</> : "For everyone"} · {m.waiting ? WAITING : <span class="num" title={new Date(m.at).toLocaleString()}>{ago(m.at)}</span>}</p>
        </header>
        <p class="ho-text say-words" dir="auto">{m.text}</p>
        {v.listen.can && <div class="ho-acts"><ListenButton v={v} m={m} /></div>}
        <ListenNotes v={v} on />
        {(m.answers.length > 0 || v.canWrite) && (
          <Group title="Answers" flip="answers">
            {m.answers.length > 0 && <Answers list={m.answers.filter((a) => !(editing && a.mine))} to={short} canWrite={v.canWrite} onChange={() => setEditing(true)} onRemove={(a) => void act(() => team.removeAnswer(a), "Your answer is removed.")} />}
            {editing ? (
              <div class="ho-form">
                <SpeakBox label={`Your answer to “${short}”`} focus value={text} max={ANSWER_MOST} speech={v.speech} disabled={busy} onStart={v.listen.stop} onBusy={setSpeaking} onText={(t) => { setNote(""); v.writeAnswer(m.key, t); }} />
                <p class="sub">Everyone in {team.name} can read it. Only the words go, never a recording.</p>
                <div class="btns"><Button size="sm" kind={text.trim() ? "primary" : ""} disabled={!text.trim() || busy || speaking} busy={busy} onClick={() => void share()}>Share answer</Button><Button size="sm" kind="ghost" onClick={() => stopEditing(true)}>Cancel</Button></div>
              </div>
            ) : v.canWrite && !mine && <div class="ho-acts"><Button class="say-answer" size="sm" onClick={() => setEditing(true)}>{kept?.text.trim() ? "Finish your answer" : "Answer"}</Button></div>}
            {kept?.refused && !editing && <p class="sub ho-note" role="status">Your answer could not be shared, so its words are kept here.</p>}
            {note && <p class="sub ho-note" role="alert">{note}</p>}
          </Group>
        )}
        {m.mine && v.canWrite && <div class="ho-foot" data-flip-key="foot"><Button kind="ghost" onClick={() => setTaking(true)}>Take back</Button></div>}
      </article>
      {taking && <TakeBack name={team.name} onClose={() => setTaking(false)} take={() => team.takeBack(m.key)} onDone={() => onBack("You took your message back.")} />}
    </div>
  );
}

function TakeBack({ name, take, onDone, onClose }: { name: string; take: () => Promise<void>; onDone: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try { await take(); } catch (e) { setErr(problem(e)); setBusy(false); return; }
    onDone();
  };
  return (
    <Dialog alert width={420} title="Take your message back?" onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button kind="danger" disabled={busy} busy={busy} onClick={() => void go()}>Take it back</Button></>}>
      <p style={{ margin: 0 }}>It goes away for everyone in {name}, with its answers. This cannot be undone, and people may already have read it.</p>
      {err && <Banner tone="danger">{err}</Banner>}
    </Dialog>
  );
}
