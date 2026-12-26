// Under a line of a shared chat's checklist: who does it. A teammate takes it on, starts it in a chat of their own, and says when it
// is done, which reaches the chat's owner as a suggestion. The owner can ask one of them for it, who takes it on or says they can't. docs/design/agent-shared-chats.md
import { ago, Banner, Button, Dialog, EmptyPanel, Icon, LinkButton, Select, Spinner, TextArea } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { shareWords } from "../../core/team/jobs";
import type { Part } from "../../core/team/parts";
import { cutTo, type SharedChat, type StandItem } from "../../core/team/shared";
import type { Mate } from "../../core/team/wants";
import type { TeamHost } from "./useTeamChats";

/** As much as fits in a suggestion beside the line itself. */
const NOTE_CHARS = 1500;

interface PartLineProps { host: TeamHost; chat: SharedChat; item: StandItem; mine: boolean; now: number; onStart: (text: string) => void; /** Asks what came of it, to tell the owner. */ onDone: (part: Part, text: string) => void; onError: (message: string) => void }

export function PartLine({ host, chat, item, mine, now, onStart, onDone, onError }: PartLineProps) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null), moved = useRef(false), sent = useRef(false);
  const part = host.part(chat, item.text), own = !!part && part.by.id === host.me?.id, off = busy || !host.partsLive;
  // What a dialog here was about is over once the line changes hands, and it doesn't come back with the line. What came of a part is
  // asked on the page, where the words stay.
  const has = part?.id;
  useEffect(() => { setAsking(false); }, [has === undefined]);
  // The button that was pressed is gone, so the keyboard goes to what took its place.
  useLayoutEffect(() => {
    if (!moved.current || busy) return;
    moved.current = false;
    if (sent.current || document.activeElement === document.body || !document.activeElement) box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    sent.current = false;
  });
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    onError("");
    try { await work(); moved.current = true; } catch (e) { onError(shareWords(e)); } finally { setBusy(false); }
  };
  if (!part) {
    const want = host.want(chat, item.text), me = host.me?.id, forMe = want?.is === "asked" && want.to.id === me, still = busy || !host.wantsLive;
    if (host.readOnly && !want) return null;
    const said = !want ? null : want.is === "no" ? `${want.by.id === me ? "You" : want.by.name} can't do this`
      : forMe ? `${want.by.name} asks you to do this` : mine ? `You asked ${want.to.name}` : `${want.by.name} asked ${want.to.name}`;
    return <span ref={box} class={want ? "tc-part" : "tc-part tc-open"}>
      {want && <><span class={forMe || (mine && want.is === "no") ? "tc-mark" : undefined}>{(forMe || (mine && want.is === "no")) && <i aria-hidden="true" />}{said}</span><small>{ago(want.at, now)}</small></>}
      {!mine && !host.readOnly && <Button size="sm" disabled={off} label={`I'll do this: ${item.text}`} title="Teammates see that you are on it" onClick={() => void act(() => host.take(chat, item.text))}>I'll do this</Button>}
      {forMe && !host.readOnly && <LinkButton size="sm" disabled={still} label={`I can't do this: ${item.text}`} onClick={() => void act(() => host.cant(want))}>I can't</LinkButton>}
      {mine && !host.readOnly && want?.is !== "asked" && <Button size="sm" kind="ghost" disabled={still} label={`Ask someone to do this: ${item.text}`} onClick={() => setAsking(true)}>{want ? "Ask someone else…" : "Ask someone…"}</Button>}
      {mine && !host.readOnly && want && <LinkButton size="sm" disabled={still} label={`${want.is === "asked" ? "Take back" : "Clear"}: ${item.text}`} onClick={() => void act(() => host.unask(want))}>{want.is === "asked" ? "Take back" : "Clear"}</LinkButton>}
      {asking && <AskDialog host={host} chat={chat} text={item.text} onSent={() => { moved.current = true; sent.current = true; }} onClose={() => setAsking(false)} />}
    </span>;
  }
  const back = own ? part.is === "done" ? "Not done yet" : "Give back" : "Clear", who = own ? "You" : part.by.name, at = ago(part.at, now);
  return <span ref={box} class="tc-part">
    <span class="tc-mark"><i aria-hidden="true" />{part.is === "done" ? `${who} did this` : `${who} ${own ? "are" : "is"} on this`}</span><small>{at}</small>
    {own && part.is === "on" && <>
      <LinkButton size="sm" label={`Start in my own chat: ${item.text}`} onClick={() => onStart(item.text)}>Start in my own chat</LinkButton>
      <LinkButton size="sm" disabled={off || !host.tipsLive} label={`It's done: ${item.text}`} onClick={() => onDone(part, item.text)}>It's done…</LinkButton>
    </>}
    {(own || mine) && !host.readOnly && <LinkButton size="sm" disabled={off} label={`${back}: ${item.text}`} onClick={() => void act(() => host.give(part))}>{back}</LinkButton>}
  </span>;
}

/** Whether a chat something is written for is still shared. Words that can't go any more stay where they are, to be copied. */
export const stillShared = (host: TeamHost, chat: SharedChat): boolean => host.rows.some((r) => r.id === chat.id);
export const NoLonger = () => <p class="tc-note" role="alert"><Icon name="info" size={14} /><span>This chat is no longer shared, so this can't be sent. Copy it if you want to keep it.</span></p>;

/** It stands on the page and not under the line: that can go while someone writes here. */
export function DoneDialog({ host, chat, part, text, onClose }: { host: TeamHost; chat: SharedChat; part: Part; text: string; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const there = stillShared(host, chat), live = there && host.partsLive && host.tipsLive;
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
      <TextArea label="What came of it (optional)" rows={4} value={note} disabled={sending} onInput={(v) => setNote(cutTo(v, NOTE_CHARS))} placeholder="What did you find or decide?" />
      <p class="tc-says" data-tells>{chat.by.name} is told in their inbox, and can put this in their own chat, so their agent knows. Everyone in {host.team} can read it.</p>
      {!there ? <NoLonger /> : !live && !sending && <p class="tc-note" role="status">Connecting to {host.team}…</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}

/** Whom to ask. The list comes from the portal when this opens, so it is the team as it is now. */
function AskDialog({ host, chat, text, onSent, onClose }: { host: TeamHost; chat: SharedChat; text: string; onSent: () => void; onClose: () => void }) {
  const [mates, setMates] = useState<readonly Mate[]>(), [failed, setFailed] = useState(""), [turn, setTurn] = useState(0);
  const [pick, setPick] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => {
    setFailed("");
    host.mates().then((all) => { if (alive.current) setMates(all); }, (e) => { if (alive.current) setFailed(shareWords(e)); });
  }, [turn]);
  const to = mates?.find((m) => m.person.id === pick)?.person;
  const go = async () => {
    if (sending || !to || !host.wantsLive) return;
    setError("");
    setSending(true);
    try { await host.askFor(chat, text, to); if (alive.current) { onSent(); onClose(); } }
    catch (e) { if (alive.current) { setError(shareWords(e)); setSending(false); } }
  };
  return <Dialog title="Ask someone to do this" sub={text} width={520} onClose={onClose}
    footer={<><Button onClick={onClose}>{mates?.length === 0 ? "Close" : "Cancel"}</Button>{mates?.length !== 0 && <Button kind="primary" disabled={sending || !to || !host.wantsLive} onClick={() => void go()}>{sending ? "Asking…" : to ? `Ask ${to.name}` : "Ask"}</Button>}</>}>
    <div class="tc-share">
      {failed ? <EmptyPanel size="compact" kind="error" title="The list of people can't be opened" body={failed} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />
        : !mates ? <div class="tc-wait" role="status"><Spinner /><p>Getting the names…</p></div>
          : !mates.length ? <EmptyPanel size="compact" icon="users" title="Nobody to ask yet" body={`Nobody else in ${host.team} can take this on. People who can only look aren't listed.`} />
            : <>
              <Select label="Who" value={pick} disabled={sending} onChange={setPick} options={[{ value: "", label: "Pick a teammate" }, ...mates.map((m) => ({ value: m.person.id, label: m.label }))]} />
              <p class="tc-says" data-tells>They are told in their inbox, and take it on or say that they can't. Everyone in {host.team} can see whom you asked. Your agent does nothing by it.</p>
            </>}
      {!host.wantsLive && !sending && <p class="tc-note" role="status">Connecting to {host.team}…</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}
