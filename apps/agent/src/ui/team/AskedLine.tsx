// While a new chat's first message is typed: a teammate already shared a chat about the same thing. One quiet line in the message box,
// with a way to look at it and one to take it along. What is typed stays on this device. docs/design/agent-shared-chats.md
import { Avatar, Button, IconButton } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { askedBefore } from "../../core/team/asked";
import { shareWords } from "../../core/team/jobs";
import type { Controller } from "../controller";
import { messageBox } from "../keyFocus";
import { useTeamChats } from "./useTeamChats";
import "./team.css";

/** Typing goes on for a moment before the line comes or changes, so it doesn't flicker. */
const WAIT_MS = 500;
/** Chats the person put this line away for. It stays away for them until Mini closes. */
const put = new Set<string>();

export function AskedLine({ c, scope, text, held, onSee }: { c: Controller; scope: CollabScope; text: string; /** Shared chats that already go along. */ held: readonly string[]; onSee: (id: string) => void }) {
  const host = useTeamChats(c, scope, false, false);
  const [calm, setCalm] = useState(text), [, again] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setCalm(text), WAIT_MS); return () => clearTimeout(t); }, [text]);
  const ends = useRef<AbortController>();
  useEffect(() => () => ends.current?.abort(), []);
  // An emptied box has nothing to say it about, at once.
  const chat = host?.state === "live" && text.trim() ? askedBefore(calm, host.rows.filter((r) => !put.has(r.id) && !held.includes(r.id)), scope.self?.id) : undefined;
  if (!host || !chat) return null;
  const back = () => messageBox()?.focus({ preventScroll: true });
  const add = async () => {
    const stop = new AbortController();
    ends.current = stop;
    setBusy(true);
    try {
      const [copy, checks] = await Promise.all([host.read(chat, stop.signal), host.checked(chat, stop.signal)]);
      if (stop.signal.aborted) return;
      await c.continueShared(chat, copy, undefined, checks);
      back();
    } catch (e) {
      if (!stop.signal.aborted) try { c.mini.ui.toast(shareWords(e)); } catch { /* outside the shell */ }
    } finally { if (!stop.signal.aborted) setBusy(false); }
  };
  return <section class="ag-strip tc-tipline tc-inbox" aria-label="A chat your team shared">
    <Avatar name={chat.by.name} size={20} />
    <button type="button" class="tc-tipline-text" title="Read it in Shared chats. What you typed stays here." onClick={() => onSee(chat.id)}><span role="status"><strong>{chat.by.name}</strong> shared “{chat.title}”</span></button>
    <Button size="sm" kind="ghost" disabled={busy} title="Your agent reads it with your message. Nothing is sent until you send it." onClick={() => void add()}>{busy ? "Adding…" : "Add to this chat"}</Button>
    <IconButton icon="x" label="Don't show this chat here" onClick={() => { put.add(chat.id); again((n) => n + 1); back(); }} />
  </section>;
}
