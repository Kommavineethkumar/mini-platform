// On the card of a question the agent asked, or of a plan it shows: the form that puts it to the team, and what teammates answered. An answer only fills in
// the card; the person sends it. docs/design/agent-shared-chats.md
import { Avatar, Banner, Button, Dialog, LinkButton, Radio, TextArea } from "@mini/kit";
import { NO_SHARED_INFO, type SharedInfo } from "@mini/types/sharedItem";
import { createPortal } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { numbersMasked } from "../../core/stain-number";
import { type Ask, ASK_CHARS, type Reply, replyWords } from "../../core/team/asks";
import type { Asked } from "../../core/team/device";
import { namesOf } from "../../core/team/checks";
import { shareWords } from "../../core/team/jobs";
import { cleanText, cutTo, type Person } from "../../core/team/shared";
import type { Controller } from "../controller";
import { type AskDesk, askTitle, useTeamAsks } from "./askDesk";
import { useRoom } from "../motion";
import type { AskPart } from "./askHere";
import type { Door } from "./door";
import { TellSome } from "./Tell";
import { whenHere } from "./told";
import "./team.css";

export interface AskTeamProps { c: Controller; door: Door; from: { chat: string; step: string }; parts: readonly AskPart[]; /** Those not asked yet. */ left: readonly AskPart[]; asked: readonly (readonly [string, Asked])[]; asking: boolean; /** What is asked about is a plan. */ plan: boolean; /** The one just asked. */ fresh?: string; onAsked: (id?: string) => void; onUse: (part: AskPart, reply: Reply) => void }

export function AskTeam({ c, door, from, parts, left, asked, asking, plan, fresh, onAsked, onUse }: AskTeamProps) {
  const desk = useTeamAsks(c, door.scope), { team } = door;
  const shown = asked.flatMap(([id, a]) => { const ask = desk.asks.find((x) => x.id === id && x.closed === undefined), part = parts.find((p) => p.id === a.part) ?? (plan ? parts[0] : undefined); return ask && part ? [{ ask, part, told: a.told ?? [], old: part.id !== a.part }] : []; });
  // One that was closed or taken down can be asked again.
  const gone = desk.state === "live" ? asked.filter(([id]) => !shown.some((x) => x.ask.id === id)).map(([id]) => id).join(" ") : "";
  useEffect(() => { if (gone) void desk.forget(gone.split(" ")).then(door.noted, () => {}); }, [gone]);
  const said = shown.map(({ ask }) => ask.replies.length).join();
  useEffect(() => shown.some(({ ask }) => ask.replies.length) ? whenHere(() => { for (const { ask } of shown) desk.seen(ask); }) : undefined, [said]);
  // The question is what is shared here, so Mini's own "Hand to a teammate" and discussion are about it.
  const last = shown.at(-1)?.ask, shared = c.mini.shared, title = last && askTitle(last);
  useEffect(() => {
    if (!last || title === undefined) return;
    shared?.show?.({ key: last.id, title });
    return () => shared?.show?.(null);
  }, [shared, last?.id, title]);
  const [talk, setTalk] = useState<SharedInfo>(NO_SHARED_INFO);
  useEffect(() => shared?.onInfo?.(setTalk), [shared]);
  // The question just put to the team comes in under the card.
  const room = useRoom(fresh && shown.some((x) => x.ask.id === fresh) ? fresh : "", ":scope > :last-child");
  // What was just asked appears under the card, which may be below the edge of the chat.
  const end = useRef<HTMLElement>(null);
  useEffect(() => { if (last && last.id === fresh) end.current?.scrollIntoView?.({ block: "nearest" }); }, [last?.id, fresh]);
  return <>
    <div ref={room} class="ag-room">{shown.map(({ ask, part, told, old }) => <section key={ask.id} ref={ask === last ? end : undefined} class="tc-asked" aria-label={`Answers from ${team}`}>
      <p class="tc-note" role="status"><span>{parts.length > 1 && <>“{askTitle(ask)}” </>}{old && "You changed the plan after you asked. "}{ask.replies.length ? `Answered in ${team}. You decide ${plan ? "whether to start" : "what to send"}.` : `Everyone in ${team} can answer this${told.length ? `, and you told ${namesOf(told)}` : ""}. No one has yet.`}</span></p>
      {ask.replies.length > 0 && <ul class="tc-tips">{ask.replies.map((r) => {
        // A choice alone is one press away on this card. Words, and one of several questions, are filled in.
        const fills = plan ? part.text && !!r.text : part.id !== undefined ? (!!r.picks || part.text) : part.text && !!r.text;
        return <li key={r.id} class="tc-tip">
          <Avatar name={r.by.name} size={20} />
          <div><p class="tc-who"><strong>{r.by.name}</strong></p><p class="tc-plain">{replyWords(ask, r)}</p></div>
          {fills && <Button size="sm" label={`Use the answer from ${r.by.name}`} title={plan ? "Puts their words in “What should change?”. You send it." : "Fills in this card. You send it."} onClick={() => { onUse(part, r); desk.using(ask, r.id); }}>Use</Button>}
        </li>;
      })}</ul>}
      <div class="tc-acts">
        {talk.available && ask === last && <LinkButton size="sm" onClick={() => shared?.handOver?.()}>Ask one person…</LinkButton>}
        <LinkButton size="sm" onClick={() => door.see(ask.id)}>Open in Shared chats</LinkButton>
      </div>
    </section>)}</div>
    {asking && left.length > 0 && <AskForm desk={desk} team={team} parts={left} from={from} plan={plan} onClose={() => onAsked()} onDone={(ask) => {
      onAsked(ask.id);
      // The plan reads differently now, so the question about how it read before is over.
      if (plan) for (const { ask: before } of shown) void desk.close(before, true).catch(() => {});
      door.noted();
    }} />}
  </>;
}

const wordsOf = (part: AskPart) => cutTo(cleanText(numbersMasked(part.prompt)), ASK_CHARS);

function AskForm({ desk, team, parts, from, plan, onDone, onClose }: { desk: AskDesk; team: string; plan: boolean; parts: readonly AskPart[]; from: { chat: string; step: string }; onDone: (ask: Ask) => void; onClose: () => void }) {
  // The card may lose a part while the form is open; the form keeps what it was opened with.
  const [all] = useState(parts);
  const [part, setPart] = useState(all[0]);
  const [text, setText] = useState(() => wordsOf(all[0]));
  const [tell, setTell] = useState<readonly Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const choices = part.choices.map((x) => numbersMasked(x.label)), live = desk.state === "live";
  const go = async () => {
    if (busy || !live || !text.trim()) return;
    setError("");
    setBusy(true);
    try {
      const ask = await desk.ask({ text, choices, many: part.many }, { ...from, ...(part.id === undefined ? {} : { part: part.id }) }, tell);
      if (alive.current) onDone(ask);
    } catch (e) { if (alive.current) { setError(shareWords(e)); setBusy(false); } }
  };
  // The card sits in the chat's scrolling part, which would hold the dialog inside itself.
  return createPortal(<Dialog title={`Ask ${team}`} width={520} onClose={onClose}
    footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !live || !text.trim()} onClick={() => void go()}>{busy ? "Asking…" : "Ask"}</Button></>}>
    <div class="tc-share">
      {all.length > 1 && <fieldset class="tc-options" disabled={busy}><legend>Which question</legend>{all.map((p) => <Radio key={p.id} name="ask-part" checked={p === part} label={numbersMasked(p.prompt)} onChange={() => { setPart(p); setText(wordsOf(p)); }} />)}</fieldset>}
      <TextArea label="Question" rows={plan ? 9 : 4} value={text} disabled={busy} onInput={(v) => setText(cutTo(v, ASK_CHARS))} />
      {choices.length > 0 && <div class="tc-offer"><p class="tc-says">They can pick from</p><ul>{choices.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      <p class="tc-says" data-tells>Everyone in {team} can read this and answer it, and nothing else from this chat goes with it. {plan ? "Only you can start the plan." : "Your agent gets no answer until you send one."}</p>
      <TellSome team={team} mates={desk.mates} chosen={tell} onChange={setTell} disabled={busy} says="They find it under Shared chats. Nobody hears of it by itself." />
      {!live && !busy && <p class="tc-note" role="status">{desk.state === "loading" ? `Connecting to ${team}…` : "You are offline. You can ask when you are back online."}</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>, document.body);
}
