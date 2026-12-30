// Voice messages in Voice's Live view: what the person left for their bots with the answers, and what bots left for them. A dot
// marks what has not been heard; Play says it through the same path as any reply (`say`), and hearing it takes the dot away. So does
// saying so, for one that was read here and not played.
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, LinkButton, MenuItem, Popover, Spinner, ago, useListMotion } from "@mini/kit";
import type { VoiceCall } from "@mini/sdk/voice-session";
import { changeMessage, hearable, markMessages, messageLine, MESSAGES_KEY, readMessages, shownFirst, spokenOf, unheard, unheardCount, updateMessages, type VoiceMessage } from "../core/messages";
import { COPY_FAILED, copyWords, replayMessage, wordsToSend } from "../core/liveBits";
import { useNews } from "./motion";
import { sendTo } from "./sendTo";

/** The kept messages, read again whenever they change. */
export function useMessages(): VoiceMessage[] {
  const [list, setList] = useState<VoiceMessage[]>([]);
  useEffect(() => {
    let live = true;
    const read = () => void mini.kv.get(MESSAGES_KEY).then((raw) => { if (live) setList(readMessages(raw)); }, () => { /* keep what is shown */ });
    read();
    const off = mini.on("storage.changed", (e) => { if (e.key === MESSAGES_KEY) read(); });
    return () => { live = false; off(); };
  }, []);
  return list;
}

/** "Send to…" for a message: its words with the answer, and the way back to it here, which works until it is deleted. */
function sendMessage(m: VoiceMessage) {
  const w = wordsToSend(m.text, m.reply ?? "", m.who);
  if (w) void sendTo(w.title, w.text, { view: "main", params: { message: m.id } });
}

export function MessageList({ list: kept, call, busy, saying = "", show = null }: { /** A message to bring into view (somebody pressed the way back to it). */ show?: { id: string } | null; list: readonly VoiceMessage[]; call: (name: VoiceCall, args?: unknown) => Promise<unknown>; /** A session is on, so nothing can be played over it. */ busy: boolean; /** The words being read aloud now, so the message they came from offers Stop. */ saying?: string }) {
  const [msg, setMsg] = useState("");
  /** The message just deleted, for Undo. */
  const [gone, setGone] = useState<VoiceMessage | null>(null);
  /** The messages just marked as heard or as new, for Undo. */
  const [marked, setMarked] = useState<{ ids: readonly string[]; heard: boolean } | null>(null);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const list = gone ? kept.filter((m) => m.id !== gone.id) : kept;
  const undo = useRef<HTMLLIElement>(null);
  // Deleting takes the row's button away with the keyboard on it: Undo is what comes next.
  useEffect(() => { if (gone && (!document.activeElement || document.activeElement === document.body)) undo.current?.querySelector("button")?.focus(); }, [gone]);
  // One that was just marked as heard stays where it is, under the hand that marked it, however old it is.
  const first = new Set(shownFirst(list).map((m) => m.id));
  const rows = all ? list : list.filter((m) => first.has(m.id) || marked?.ids.includes(m.id));
  // The line with Undo stands where the message was, so it is next to the pointer.
  const wasAt = gone ? rows.filter((m) => m.at >= gone.at).length : -1;
  // A message that is deleted leaves, and the ones under it close up. One that arrives by itself does not move anything.
  const listEl = useRef<HTMLUListElement>(null);
  const keys = rows.map((m) => m.id);
  if (gone) keys.splice(wasAt, 0, "deleted");
  useListMotion(listEl, keys);
  // An answer, or that a message went out, comes by itself: it fades in under the message, and the page stays where it is.
  useNews(listEl, rows.map((m) => ({ key: m.id, at: m.at, says: `${m.state} ${m.reply ? "answered" : ""} ${unheard(m) ? "new" : ""}` })), ".msg-reply, .msg-state, .msg-dot");
  // Asked for by its id: all of them show, and that one comes into view with the keyboard on it. Once per ask.
  const shown = useRef<object | null>(null);
  useEffect(() => {
    if (!show || shown.current === show || !list.some((m) => m.id === show.id)) return;
    const li = [...(listEl.current?.children ?? [])].find((x) => x.getAttribute("data-flip-key") === show.id);
    if (!li) { setAll(true); return; }
    shown.current = show;
    li.scrollIntoView?.({ block: "center" });
    li.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  });
  if (list.length === 0 && !gone) return null;
  const deleted = gone && <li key="deleted" data-flip-key="deleted" ref={undo} class="msg-gone"><span role="status">Message deleted.</span> <LinkButton size="inline" onClick={() => void putBack(gone)}>Undo</LinkButton></li>;
  const hidden = list.length - rows.length;
  const n = unheardCount(list);
  const change = (id: string, fn: (m: VoiceMessage) => VoiceMessage | null) => changeMessage(mini.kv, id, () => true, fn).catch(() => { setMsg("That did not work. Try again."); return false; });
  const mark = async (ids: readonly string[], heard: boolean) => {
    setMsg(""); setMarked(null); setGone(null);
    try { const was = await markMessages(mini.kv, ids, heard); if (was.length) setMarked({ ids: was, heard }); } catch { setMsg("That did not work. Try again."); }
  };
  const unmark = async (was: { ids: readonly string[]; heard: boolean }) => {
    setMarked(null);
    await markMessages(mini.kv, was.ids, !was.heard).catch(() => setMsg("That could not be undone. Try again."));
  };
  const remove = async (m: VoiceMessage) => { setMsg(""); setMarked(null); if (await change(m.id, () => null)) setGone(m); };
  const putBack = async (m: VoiceMessage) => {
    setGone(null);
    await updateMessages(mini.kv, (now) => (now.some((x) => x.id === m.id) ? null : [...now, m])).catch(() => setMsg("The message could not be put back."));
  };
  const play = async (m: VoiceMessage) => {
    setMsg(""); setGone(null); setMarked(null);
    const r = (await call("say", { text: spokenOf(m) })) as { spoken?: boolean; reason?: string } | undefined;
    // Without speech the words are on screen instead, which is hearing them too.
    if (r?.spoken || r?.reason === "replies_off" || r?.reason === "unsupported") void change(m.id, (x) => ({ ...x, heard: true }));
    if (!r?.spoken) setMsg(replayMessage(r));
  };
  const again = (m: VoiceMessage) => void change(m.id, ({ why: _w, tries: _t, next: _n, ...x }) => ({ ...x, at: Date.now(), state: "waiting" }));
  return (
    <>
      <div class="hist-head"><h2 class="cap">Messages{n > 0 && <span class="faint num"> · {n} new</span>}</h2>{n > 1 && <LinkButton onClick={() => void mark(list.filter(unheard).map((m) => m.id), true)}>Mark all as heard</LinkButton>}</div>
      <ul ref={listEl} class="history messages" aria-label="Voice messages">
        {rows.map((m, i) => {
          const fresh = unheard(m);
          return (
            <Fragment key={m.id}>
            {i === wasAt && deleted}
            <li data-flip-key={m.id} data-state={m.state}>
              <div class="msg-who">{fresh && <span class="msg-dot" role="img" aria-label="New" />}<span class="ell" title={m.who}>{m.state === "left" ? "From" : "To"} {m.who}</span><span class="sr-only">: </span></div>
              <div class="msg-text">{m.text}</div>
              {m.reply && (
                // biome-ignore lint/a11y/noNoninteractiveTabindex: a long answer scrolls, so the keyboard has to reach it
                <section class="msg-reply" tabIndex={0} aria-label={`Answer from ${m.who}`}>{m.reply}</section>
              )}
              <div class="meta">
                {m.state !== "left" && <span class="msg-state">{m.state === "sending" ? <Spinner size={12} /> : m.state === "failed" ? <Icon name="warn" size={14} /> : m.state === "waiting" ? <Icon name="clock" size={14} /> : null}<span>{messageLine(m)}</span></span>}<span class="faint num" title={new Date(m.at).toLocaleString()}>{ago(m.at)}</span>
                <span class="msg-acts">{spokenOf(m) && (saying !== "" && spokenOf(m).startsWith(saying) ? <Button size="sm" icon="stop" label={`Stop playing the message ${m.state === "left" ? "from" : "answer from"} ${m.who}`} onClick={() => void call("end")}>Stop</Button> : <Button size="sm" kind={fresh ? "" : "ghost"} icon="play" label={`Play message ${m.state === "left" ? "from" : "answer from"} ${m.who}`} disabled={busy} onClick={() => void play(m)}>Play</Button>)}
                {m.state === "failed" && <Button size="sm" kind="ghost" icon="refresh" onClick={() => again(m)}>Send again</Button>}
                <IconButton icon="more" label={`More for the message “${m.text.slice(0, 60)}”`} haspopup="menu" expanded={menu?.id === m.id} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.id === m.id ? null : { id: m.id, x: r.right - 200, y: r.bottom + 4 }); }} />
                <IconButton icon="trash" label={`Delete message “${m.text.slice(0, 60)}”`} onClick={() => void remove(m)} /></span>
              </div>
              {menu?.id === m.id && (
                <Popover x={menu.x} y={menu.y} width={200} label={`More for the message “${m.text.slice(0, 60)}”`} onClose={() => setMenu(null)}>
                  {hearable(m) && <MenuItem icon={fresh ? "check" : "chat"} onClick={() => { setMenu(null); void mark([m.id], fresh); }}>{fresh ? "Mark as heard" : "Mark as new"}</MenuItem>}
                  <MenuItem icon="copy" onClick={() => { setMenu(null); void copyWords(wordsToSend(m.text, m.reply ?? "", m.who)?.text ?? "").then((ok) => setMsg(ok ? "Copied the message." : COPY_FAILED)); }}>Copy</MenuItem>
                  <MenuItem icon="send" onClick={() => { setMenu(null); sendMessage(m); }}>Send to…</MenuItem>
                </Popover>
              )}
            </li>
            </Fragment>
          );
        })}
        {wasAt === rows.length && deleted}
      </ul>
      {(hidden > 0 || all) && <Button size="sm" kind="ghost" class="msg-all" icon={all ? "up" : "down"} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${hidden} more messages`}</Button>}
      <p class="hist-status faint" role="status" aria-live="polite">{msg || (marked && <>{marked.ids.length > 1 ? `${marked.ids.length} messages marked` : "Marked"} as {marked.heard ? "heard" : "new"}. <LinkButton size="inline" onClick={() => void unmark(marked)}>Undo</LinkButton></>)}</p>
    </>
  );
}
