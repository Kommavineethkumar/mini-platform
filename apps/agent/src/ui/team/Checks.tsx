// Under an answer in a shared chat: what a reader can do with it, and what teammates say about it. Anyone who can write says that it is
// right, or what isn't; a correction reaches the chat's owner as a suggestion. docs/design/agent-shared-chats.md
import { ago, Banner, Button, Dialog, Icon, IconSwapButton, LinkButton, TextArea } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Check, startOf, WRONG_CHARS } from "../../core/team/checks";
import { shareWords } from "../../core/team/jobs";
import type { SharedChat } from "../../core/team/shared";
import { copyText } from "../copy";
import { NoLonger, stillShared } from "./Parts";
import type { TeamHost } from "./useTeamChats";

/** The same object until something in it changes, since the messages are drawn again only then. */
export interface Checking { me: string | undefined; /** This person may check answers here. */ can: boolean; /** They can do it now. */ live: boolean; right: (answer: string) => Promise<void>; /** Asks what is wrong. */ onWrong: (answer: string) => void; back: (check: Check) => Promise<void>; onError: (message: string) => void }

/** For a part of an answer there is Mini's own menu, which stands by any words that are selected. */
export function AnswerActs({ text, said = [], checking, onAsk }: { text: string; said: readonly Check[] | undefined; checking: Checking; onAsk: ((words: string) => void) | undefined }) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), moved = useRef(false);
  const own = said.some((k) => k.by.id === checking.me), off = busy || !checking.live;
  // The button that was pressed is gone, so the keyboard goes to what took its place.
  useLayoutEffect(() => {
    if (!moved.current || busy) return;
    moved.current = false;
    if (document.activeElement === document.body || !document.activeElement) box.current?.querySelector<HTMLElement>(own ? ".tc-checks button" : ".tc-check button")?.focus({ preventScroll: true });
  });
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    checking.onError("");
    try { await work(); moved.current = true; } catch (e) { checking.onError(shareWords(e)); } finally { setBusy(false); }
  };
  return <div ref={box} class="tc-under">
    <div class="tc-answer">
      <IconSwapButton class="sm" icon="copy" activeIcon="check" label="Copy" activeLabel="Copied" size={14} onClick={() => copyText(text)} />
      {onAsk && <LinkButton size="sm" tone="muted" title="Starts a new chat with this chat and this answer in it. Nothing is sent until you write." onClick={() => onAsk(text)}>Ask about this</LinkButton>}
      {checking.can && !own && <span class="tc-check">
        <LinkButton size="sm" tone="muted" disabled={off} title="Teammates see that you checked this answer" onClick={() => void act(() => checking.right(text))}>It's right</LinkButton>
        <LinkButton size="sm" tone="muted" disabled={off} title="Say what is wrong with this answer" onClick={() => checking.onWrong(text)}>Not right…</LinkButton>
      </span>}
    </div>
    {said.length > 0 && <ul class="tc-checks" aria-label="What teammates say about this answer">{said.map((k) => {
      const mine = k.by.id === checking.me, name = mine ? "You" : k.by.name;
      return <li key={k.id} class={k.is}>
        <Icon name={k.is === "right" ? "check" : "warn"} size={13} />
        <div>
          <p class="tc-who"><span>{k.is === "right" ? <><strong>{name}</strong> checked this, and it's right</> : <><strong>{name}</strong> {mine ? "say" : "says"} this isn't right</>}</span><small>{ago(k.at, Date.now())}</small>
            {mine && checking.can && <LinkButton size="sm" tone="muted" disabled={off} onClick={() => void act(() => checking.back(k))}>Take back</LinkButton>}</p>
          {k.text && <p class="tc-plain">{k.text}</p>}
        </div>
      </li>;
    })}</ul>}
  </div>;
}

export function WrongDialog({ host, chat, answer, mine, onClose, onDone }: { host: TeamHost; chat: SharedChat; answer: string; mine: boolean; onClose: () => void; /** It stands under the answer now. */ onDone: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const there = stillShared(host, chat), ready = !sending && !!text.trim() && there && host.checksLive;
  const go = async () => {
    if (!ready) return;
    setError("");
    setSending(true);
    try { await host.check(chat, answer, text); if (alive.current) onDone(); }
    catch (e) { if (alive.current) { setError(shareWords(e)); setSending(false); } }
  };
  return <Dialog title="What isn't right?" sub={`“${startOf(answer)}”`} width={520} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={() => void go()}>{sending ? "Adding…" : "Add"}</Button></>}>
    <div class="tc-share">
      <TextArea label="What is right instead" rows={4} value={text} disabled={sending} onInput={(v) => setText(v.slice(0, WRONG_CHARS))} placeholder="The hall holds 80 people, not 200." />
      <p class="tc-says" data-tells>It goes under the answer, where everyone in {host.team} can read it. {mine ? "Your agent hears of it only if you tell it in your chat." : `${chat.by.name} is told in their inbox, and can put it in their own chat, so their agent knows.`}</p>
      {!there ? <NoLonger /> : !host.checksLive && !sending && <p class="tc-note" role="status">Connecting to {host.team}…</p>}
      {error && <Banner tone="danger" role="alert">{error}</Banner>}
    </div>
  </Dialog>;
}
