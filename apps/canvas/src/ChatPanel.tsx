// The canvas's chat panel: the room's channel (chat.ts), a composer with @ suggestions of the people here and in the
// channel, sends that wait offline, and the read mark kept while the panel is open and the window is shown.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ConversationHandle, MiniMessages } from "@mini/sdk";
import { Button, ErrorNote, Icon, IconButton, Spinner } from "@mini/kit";
import { addressParts, noticeText, userAddress, type Address, type ChatMessage, type CollabScope, type Conversation } from "@mini/types";

/** Someone on the canvas now (a room peer). */
type Peer = { id: string; name: string };
import { encodeMentions, mentionQuery, openCanvasChannel, rowKey, segments, suggest, upsert, type Person } from "./chat";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface CanvasChat {
  status: "off" | "loading" | "ready" | "outside" | "error";
  error: string | null;
  conversation: Conversation | null;
  canWrite: boolean;
  items: ChatMessage[];
  /** clientId → why the portal refused that send. */
  failed: Record<string, string>;
  names: Partial<Record<Address, string>>;
  me: Address | null;
  unread: number;
  send(body: string): Promise<void>;
  markRead(): void;
}

/**
 * The room's chat, kept while the panel is closed too, so the Chat button can count what is unread. `online` is the room's
 * own status: a chat that could not open (the portal was away) tries again when the room is live again.
 */
export function useCanvasChat(api: MiniMessages | undefined, scope: CollabScope | undefined, room: string, peers: readonly Peer[], online = true): CanvasChat {
  const [status, setStatus] = useState<CanvasChat["status"]>("off");
  const [error, setError] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [items, setItems] = useState<ChatMessage[]>([]);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [readSeq, setReadSeq] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const handle = useRef<ConversationHandle | null>(null);
  const asked = useRef(new Set<string>());
  const me = scope?.self ? userAddress(scope.self.id) : null;
  const team = !!api && !!scope && scope.kind !== "personal";

  useEffect(() => {
    if (!team || !api || !scope) { setStatus("off"); return; }
    let live = true;
    setStatus("loading"); setError(null); setItems([]); setFailed({}); setConversation(null);
    const offs: (() => void)[] = [];
    void (async () => {
      try {
        const ch = await openCanvasChannel(api, scope, room);
        if (!live) return;
        if (!ch?.conversation) { setStatus("outside"); return; }
        const h = api.open(ch.conversation.id);
        handle.current = h;
        offs.push(() => h.close());
        offs.push(h.subscribe("message", (m) => setItems((l) => upsert(l, m))));
        offs.push(h.subscribe("error", (f) => setFailed((x) => ({ ...x, [f.clientId]: f.error.message }))));
        const history = await h.history();
        if (!live) return;
        setItems((l) => history.reduce(upsert, l));
        setConversation(ch.conversation);
        setCanWrite(ch.canWrite);
        setReadSeq(ch.conversation.mine.find((x) => x.address === me)?.readSeq ?? 0);
        setStatus("ready");
      } catch (e) { if (live) { setError(explain(e)); setStatus("error"); } }
    })();
    return () => { live = false; handle.current = null; offs.forEach((off) => off()); };
  }, [api, team, scope?.key, room, attempt]);
  useEffect(() => { if (online && status === "error") setAttempt((n) => n + 1); }, [online]);

  const names = useMemo(() => {
    const n: Partial<Record<Address, string>> = { ...(conversation?.names ?? {}) };
    for (const p of peers) { const a = userAddress(p.id); if (a) n[a] ??= p.name; }
    if (me && scope?.self) n[me] = scope.self.name;
    return n;
  }, [conversation, peers, me]);
  // Someone wrote who joined after the channel was read: ask the portal what to call them, once.
  useEffect(() => {
    if (!api || !conversation) return;
    const unknown = items.find((m) => m.from && !m.notice && !names[m.from] && !asked.current.has(m.from));
    if (!unknown?.from) return;
    asked.current.add(unknown.from);
    api.get(conversation.id).then((c) => setConversation(c), () => {});
  }, [items, names]);

  const latest = items.reduce((s, m) => (m.pending ? s : Math.max(s, m.seq)), 0);
  const unread = items.filter((m) => !m.pending && m.seq > readSeq && m.from !== me).length;
  return {
    status, error, conversation, canWrite, items, failed, names, me, unread,
    async send(body) {
      const h = handle.current;
      if (!h) return;
      try {
        const m = await h.send({ body });
        setItems((l) => upsert(l, m));
      } catch (e) { setError(explain(e)); }
    },
    markRead() {
      const h = handle.current;
      if (!h || latest <= readSeq) return;
      setReadSeq(latest);
      h.markRead({ seq: latest }).catch(() => { /* the next open marks it again */ });
    },
  };
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Body({ text, names, me }: { text: string; names: CanvasChat["names"]; me: Address | null }) {
  return (
    <p class="chat-body">
      {segments(text).map((s, i) => ("mention" in s
        ? <span key={i} class="mention" data-me={s.mention === me ? "" : undefined}>@{names[s.mention] ?? "someone"}</span>
        : s.text))}
    </p>
  );
}

export function ChatPanel({ chat, peers, onClose }: { chat: CanvasChat; peers: readonly Peer[]; onClose: () => void }) {
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);

  // People to mention: whoever is on the canvas now, and everyone in its chat.
  const people = useMemo(() => {
    const byAddress = new Map<Address, Person>();
    for (const [address, name] of Object.entries(chat.names) as [Address, string][]) if (addressParts(address)?.kind === "user") byAddress.set(address, { address, name });
    for (const p of peers) { const address = userAddress(p.id); if (address) byAddress.set(address, { address, name: p.name }); }
    if (chat.me) byAddress.delete(chat.me);
    return [...byAddress.values()];
  }, [chat.names, peers, chat.me]);
  const options = query ? suggest(people, query.query) : [];

  // Read while it is open and the window is shown.
  useEffect(() => {
    const mark = () => { if (document.visibilityState !== "hidden") chat.markRead(); };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [chat.items, chat.status]);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [chat.items.length]);

  const typed = (el: HTMLTextAreaElement) => {
    setDraft(el.value);
    setQuery(mentionQuery(el.value, el.selectionStart ?? el.value.length));
    setActive(0);
  };
  const pick = (p: Person) => {
    const el = input.current;
    if (!el || !query) return;
    const caret = el.selectionStart ?? draft.length;
    const next = `${draft.slice(0, query.start)}@${p.name} ${draft.slice(caret)}`;
    setDraft(next);
    setPicked((x) => (x.some((y) => y.address === p.address) ? x : [...x, p]));
    setQuery(null);
    const at = query.start + p.name.length + 2;
    setTimeout(() => { el.focus(); el.setSelectionRange(at, at); }, 0);
  };
  const submit = async () => {
    const body = encodeMentions(draft, picked).trim();
    if (!body) return;
    setDraft(""); setPicked([]); setQuery(null);
    await chat.send(body);
  };
  const onKey = (e: KeyboardEvent) => {
    if (options.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(options[active]!); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQuery(null); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); }
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <aside class="chat" aria-label="Chat" data-mini-region="chat" data-mini-region-label="Chat">
      <header class="chat-head" data-mini-region="chat/header" data-mini-region-label="Chat header">
        <span class="chat-title">Chat</span>
        <IconButton icon="x" label="Close chat" onClick={onClose} />
      </header>
      <ErrorNote error={chat.error} />
      {chat.status === "loading" && <p class="chat-note"><Spinner /> Opening the chat</p>}
      {chat.status === "outside" && <p class="chat-note">You can read this chat once someone who edits the canvas adds you or mentions you.</p>}
      {chat.status === "ready" && (
        <div class="chat-log" role="log" aria-label="Messages" data-mini-region="chat/messages" data-mini-region-label="Chat messages">
          {!chat.items.length && <p class="chat-note">No messages yet. Say something to the people on this canvas.</p>}
          <ol ref={list}>
            {chat.items.map((m) => {
              // The portal's own line ("not delivered"): not something anyone here wrote.
              if (m.notice) return <li key={rowKey(m)} class="chat-note" role="note"><Icon name="warn" size={12} /> {noticeText(m.notice)}</li>;
              const mine = m.from === chat.me, failed = m.pending ? chat.failed[m.clientId] : undefined;
              return (
                <li key={rowKey(m)} class="chat-msg" data-pending={m.pending ? "" : undefined} data-mine={mine ? "" : undefined}>
                  <div class="chat-meta">
                    <span class="chat-who">{mine ? "You" : (m.from && chat.names[m.from]) ?? "Someone"}</span>
                    {m.pending
                      ? <span class="chat-state">{failed ? <><Icon name="warn" size={12} /> Not sent: {failed}</> : <><Icon name="clock" size={12} /> Waiting to send</>}</span>
                      : <time class="num">{time(m.at)}</time>}
                  </div>
                  <Body text={m.body} names={chat.names} me={chat.me} />
                </li>
              );
            })}
          </ol>
        </div>
      )}
      {chat.status === "ready" && (chat.canWrite ? (
        <form class="chat-compose" data-mini-region="chat/composer" data-mini-region-label="Chat message box" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div class="chat-input">
            <textarea ref={input} class="inp" rows={2} aria-label="Message" placeholder="Message, @ to mention" value={draft}
              role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls="chat-people"
              aria-activedescendant={options.length ? `chat-person-${active}` : undefined}
              onInput={(e) => typed(e.currentTarget)} onKeyDown={onKey} onBlur={() => setQuery(null)} />
            {options.length > 0 && (
              <ul id="chat-people" class="chat-people" role="listbox" aria-label="People">
                {options.map((p, i) => (
                  <li key={p.address} id={`chat-person-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>{p.name}</li>
                ))}
              </ul>
            )}
          </div>
          <Button type="submit" kind="primary" size="sm" disabled={!draft.trim()}>Send</Button>
        </form>
      ) : <p class="chat-note">You can read this chat but not write in it.</p>)}
    </aside>
  );
}
