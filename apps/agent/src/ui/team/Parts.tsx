// Under a line of a shared chat's checklist: who does it. A teammate takes it on, starts it in a chat of their own, and says when it
// is done, which reaches the chat's owner as a suggestion. docs/design/agent-shared-chats.md
import { ago, Banner, Button, Dialog, LinkButton, TextArea } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { shareWords } from "../../core/team/jobs";
import type { Part } from "../../core/team/parts";
import type { SharedChat, StandItem } from "../../core/team/shared";
import type { TeamHost } from "./useTeamChats";

/** As much as fits in a suggestion beside the line itself. */
const NOTE_CHARS = 1500;

interface PartLineProps { host: TeamHost; chat: SharedChat; item: StandItem; mine: boolean; now: number; onStart: (text: string) => void; onError: (message: string) => void }

export function PartLine({ host, chat, item, mine, now, onStart, onError }: PartLineProps) {
  const [busy, setBusy] = useState(false);
  const [telling, setTelling] = useState(false);
  const box = useRef<HTMLSpanElement>(null), moved = useRef(false);
  const part = host.part(chat, item.text), own = !!part && part.by.id === host.me?.id, off = busy || !host.partsLive;
  // The button that was pressed is gone, so the keyboard goes to what took its place.
  useLayoutEffect(() => {
    if (!moved.current || busy) return;
    moved.current = false;
    if (document.activeElement === document.body || !document.activeElement) box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  });
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    onError("");
    try { await work(); moved.current = true; } catch (e) { onError(shareWords(e)); } finally { setBusy(false); }
  };
  if (!part) return mine || host.readOnly ? null : <span ref={box} class="tc-part tc-open">
    <Button size="sm" disabled={off} label={`I'll do this: ${item.text}`} title="Teammates see that you are on it" onClick={() => void act(() => host.take(chat, item.text))}>I'll do this</Button>
  </span>;
  const who = own ? "You" : part.by.name, at = ago(part.at, now);
  return <span ref={box} class="tc-part">
    <span class="tc-mark"><i aria-hidden="true" />{part.is === "done" ? `${who} did this` : `${who} ${own ? "are" : "is"} on this`}</span><small>{at}</small>
    {own && part.is === "on" && <>
      <LinkButton size="sm" onClick={() => onStart(item.text)}>Start in my own chat</LinkButton>
      <LinkButton size="sm" disabled={off || !host.tipsLive} onClick={() => setTelling(true)}>It's done…</LinkButton>
    </>}
    {(own || mine) && !host.readOnly && <LinkButton size="sm" disabled={off} onClick={() => void act(() => host.give(part))}>{own ? part.is === "done" ? "Not done yet" : "Give back" : "Clear"}</LinkButton>}
    {telling && <DoneDialog host={host} chat={chat} part={part} text={item.text} onClose={() => setTelling(false)} />}
  </span>;
}

function DoneDialog({ host, chat, part, text, onClose }: { host: TeamHost; chat: SharedChat; part: Part; text: string; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const live = host.partsLive && host.tipsLive;
  const go = async () => {
    if (sending || !live) return;
    setError("");
    setSending(true);
    try { await host.finish(part, text, note); if (alive.current) onClose(); }
    catch (e) { if (alive.current) { setError(shareWords(e)); setSending(false); } }
  };
  return <Dialog title="This part is done" sub={text} width={520} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={sending || !live} onClick={() => void go()}>{sending ? "Telling…" : `Tell ${chat.by.name}`}</Button></>}>
    <div class="tc-share">
      <TextArea label="What came of it (optional)" rows={4} value={note} disabled={sending} onInput={(v) => setNote(v.slice(0, NOTE_CHARS))} placeholder="What did you find or decide?" />
      <p class="tc-says">{chat.by.name} is told in their inbox, and can put this in their own chat, so their agent knows. Everyone in {host.team} can read it.</p>
      {!live && !sending && <p class="tc-note" role="status">Connecting to {host.team}…</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}
