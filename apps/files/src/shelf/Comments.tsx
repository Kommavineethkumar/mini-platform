// The line of comments under a shared file: plain text, newest last, each person can take back their own. Where Mini has a
// discussion for the file, new words go there: what was written here before stays to read, and nothing is added.
import { Button, IconButton, Spinner, TextArea, useCollabRoom, useListMotion } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { relativeTime } from "../core";
import { focusFell, useFocusBack } from "../focus";
import { shelfWords } from "./jobs";
import type { Gather } from "./gather";
import { useRoom } from "./rooms";
import { checkComment, cleanComment, type Comment, COMMENT_MAX, commentRows, MAX_COMMENTS, newToken, type Person, plural, talkRoom, type SharedFile } from "./shelf";
import { useSaid } from "./said";

export function Comments({ file, scopeKey, me, mayWrite, talk, now, onTyped }: { file: SharedFile; scopeKey: string; me: Person | undefined; /** The list itself can be changed now: not read-only, and online. */ mayWrite: { role: boolean; online: boolean }; /** Whether Mini has a discussion for this file (gather.ts). */ talk: Gather["talk"]; now: number; /** What is typed and not sent, for when the file goes. */ onTyped: (text: string) => void }) {
  const { room, failed, retry } = useRoom(talkRoom(file.id), scopeKey, checkComment);
  const live = useCollabRoom(room);
  const rows = useMemo(() => commentRows(live.entries), [live.entries]);
  const [text, setText] = useState("");
  useLayoutEffect(() => onTyped(text), [text]);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  useFocusBack(busy, () => box.current?.querySelector("textarea")); // Add comment stays off until there are words again
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<Comment>();
  /** What the person's own press did: the row that comes or goes says nothing by itself. */
  const [did, setDid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, rows.map((c) => c.id));
  const said = useSaid(rows.map((c) => ({ id: c.id, words: c.by.id === me?.id ? "" : `${c.by.name} added a comment` })), live.status !== "loading");
  const online = mayWrite.online && live.status === "live";
  const clean = cleanComment(text), full = rows.length >= MAX_COMMENTS;

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    setError("");
    setDid("");
    try { await work(); return true; }
    catch (e) { setError(shelfWords(e)); return false; }
    finally { setBusy(false); }
  };
  const add = async () => {
    if (talk !== "no" || !room || !me || !clean || !online || full) return;
    const id = newToken(), value: Comment = { v: 1, id, text: clean, by: { id: me.id, name: me.name }, at: Date.now() };
    if (await run(() => room.update(id, value))) { setText(""); setUndo(undefined); setDid("Comment added"); }
  };
  const remove = (comment: Comment) => run(async () => {
    await room?.remove(comment.id);
    const { v, id, text: words, by, at } = comment;
    setUndo({ v, id, text: words, by, at });
    setDid("Comment deleted. You can undo it.");
  });
  const putBack = () => run(async () => { if (undo) await room?.update(undo.id, undo); setUndo(undefined); setDid("Comment is back"); });
  // Deleting takes the pressed button away: the keyboard goes on from the list.
  useLayoutEffect(() => { if (focusFell()) list.current?.focus({ preventScroll: true }); }, [rows.length]);

  // With a discussion, this place is only for what is already in it, and for words typed here before Mini answered.
  const old = talk === "yes";
  if ((old && !rows.length && !undo && !text.trim()) || (talk === "asking" && !rows.length)) return null;
  return <section class="shelf-talk" aria-label={old ? "Earlier comments" : "Comments"}>
    <h4>{old ? "Earlier comments" : rows.length ? plural(rows.length, "comment") : "Comments"}</h4>
    <div class="sr-only" role="status">{said}</div>
    <div class="sr-only" role="status">{did}</div>
    {failed ? <p class="shelf-quiet">The comments can't be opened right now. <button type="button" class="shelf-link" onClick={retry}>Try again</button></p>
      : live.status === "loading" ? <p class="shelf-quiet" role="status"><Spinner />Reading the comments…</p>
        : <ul ref={list} tabIndex={-1} class="shelf-comments">{rows.map((c) => <li key={c.id} data-flip-key={c.id}>
          <p class="shelf-who"><strong>{c.by.name}</strong><span>{c.sending ? "Sending…" : relativeTime(c.at, now)}</span>
            {mayWrite.role && online && c.by.id === me?.id && <IconButton icon="trash" label={`Delete your comment: ${c.text.slice(0, 40)}`} title="Delete your comment" onClick={() => void remove(c)} />}</p>
          <p class="shelf-words">{c.text}</p>
        </li>)}</ul>}
    {!old && !failed && live.status !== "loading" && !rows.length && <p class="shelf-quiet">{mayWrite.role ? "No comments yet." : "No comments yet. You can read them here when there are some."}</p>}
    {undo && <p class="shelf-quiet">Comment deleted. <button type="button" class="shelf-link" disabled={busy || !online} onClick={() => void putBack()}>Undo</button></p>}
    {error && <p class="error-note" role="alert">{error}</p>}
    {old && text.trim() && <div class="shelf-unsent"><p class="shelf-quiet">You started a comment here. It was not sent. Copy it into the discussion if you still want to say it.</p><p class="shelf-words">{text.trim()}</p></div>}
    {talk === "no" && mayWrite.role && me && !failed && <form ref={box} class="shelf-add" onSubmit={(e) => { e.preventDefault(); void add(); }}
      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void add(); } }}>
      <TextArea ariaLabel="Add a comment" placeholder="Add a comment" rows={2} value={text} maxLength={COMMENT_MAX} onInput={setText} disabled={full}
        hint={full ? "This file has as many comments as it can hold." : clean.length > COMMENT_MAX - 200 ? `${plural(COMMENT_MAX - clean.length, "character")} left` : undefined} />
      <Button type="submit" size="sm" icon="chat" disabled={!clean || !online || busy || full}>Add comment</Button>
    </form>}
  </section>;
}
