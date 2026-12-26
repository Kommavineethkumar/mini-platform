// The messages teammates suggest for a shared chat: the dialog that writes one, and the list under the chat's name where its owner
// uses or dismisses them. docs/design/agent-shared-chats.md
import { ago, Avatar, Banner, Button, Dialog, LinkButton, TextArea, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Checks } from "../../core/team/checks";
import { shareWords } from "../../core/team/jobs";
import type { SharedChat } from "../../core/team/shared";
import { type Tip, TIP_CHARS } from "../../core/team/tips";
import { useRoom } from "../motion";
import { NoLonger, stillShared } from "./Parts";
import type { TeamHost } from "./useTeamChats";

/** Past this a suggestion is cut until it is asked for in full. */
const LONG = 320;

export function SuggestDialog({ host, chat, onDone, onClose }: { host: TeamHost; chat: SharedChat; onDone: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const there = stillShared(host, chat), live = there && host.tipsLive;
  const go = async () => {
    if (sending || !text.trim() || !live) return;
    setError("");
    setSending(true);
    try { await host.suggest(chat, text); if (alive.current) onDone(); }
    catch (e) { if (alive.current) { setError(shareWords(e)); setSending(false); } }
  };
  return <Dialog title="Suggest a message" sub={chat.title} width={520} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={sending || !text.trim() || !live} onClick={() => void go()}>{sending ? "Suggesting…" : "Suggest"}</Button></>}>
    <div class="tc-share">
      <TextArea label="Message" rows={5} value={text} disabled={sending} onInput={(v) => setText(v.slice(0, TIP_CHARS))} placeholder="What should the agent do or answer next?" />
      <p class="tc-says" data-tells>{chat.by.name} is told in their inbox, and decides whether to send it to their agent. Everyone in {host.team} can read it.</p>
      {!there ? <NoLonger /> : !live && !sending && <p class="tc-note" role="status">Connecting to {host.team}…</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}

export function TipList({ host, chat, now, mine, checks, canUse, onUse, onError }: { host: TeamHost; chat: SharedChat; now: number; mine: boolean; checks: Checks; /** The owner's own chat is on this device. */ canUse: boolean; onUse: (tip: Tip) => Promise<void>; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<string>();
  const { waiting, used } = host.tips(chat);
  // What isn't right about an answer stands under it already, for everyone but the one who can use the suggestion.
  const shown = mine || !checks.size ? waiting : waiting.filter((t) => ![...checks.values()].some((said) => said.some((k) => k.tip === t.id)));
  // A teammate sees what became of their own. The rest of the used ones are the owner's past, not news.
  const told = used.filter((t) => t.by.id === host.me?.id).slice(0, 3);
  const rows = [...shown, ...told];
  // One that is used, dismissed or taken back goes and the rest close up; the last one takes the part with it.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, rows.map((t) => t.id));
  const room = useRoom(rows.length ? "tips" : "");
  const act = async (tip: Tip, work: (tip: Tip) => Promise<void>) => {
    setBusy(tip.id);
    onError("");
    try { await work(tip); } catch (e) { onError(shareWords(e)); } finally { setBusy(undefined); }
  };
  const row = (tip: Tip, state?: string) => {
    const own = tip.by.id === host.me?.id, name = own ? "You" : tip.by.name;
    return <li key={tip.id} data-flip-key={tip.id} class="tc-tip">
      <Avatar name={tip.by.name} size={24} />
      <div>
        <p class="tc-who"><strong>{name}</strong><small>{state ?? ago(tip.at, now)}</small></p>
        <TipText text={tip.text} />
        {!state && (mine || own) && <div class="tc-acts">
          {mine && canUse && <Button size="sm" disabled={!host.tipsLive || busy !== undefined} title="Puts it in your message box. You send it." onClick={() => void act(tip, onUse)}>Use in my chat</Button>}
          <Button size="sm" kind={own ? undefined : "ghost"} disabled={!host.tipsLive || busy !== undefined} onClick={() => void act(tip, host.drop)}>{own ? "Take back" : "Dismiss"}</Button>
        </div>}
      </div>
    </li>;
  };
  return <div ref={room} class="ag-room">{rows.length > 0 && <section class="tc-stood" aria-label="Suggested messages">
    <h3>{rows.length === 1 ? "Suggested message" : "Suggested messages"}</h3>
    <ul ref={list} class="tc-tips">{shown.map((t) => row(t))}{told.map((t) => row(t, `${chat.by.name} used this ${ago(t.usedAt, now).replace(/^Just/, "just")}`))}</ul>
  </section>}</div>;
}

function TipText({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  const long = text.length > LONG || text.split("\n").length > 5;
  return <>
    <p class={long && !full ? "tc-plain cut" : "tc-plain"}>{text}</p>
    {long && <LinkButton size="sm" onClick={() => setFull((v) => !v)}>{full ? "Show less" : "Show all of it"}</LinkButton>}
  </>;
}
