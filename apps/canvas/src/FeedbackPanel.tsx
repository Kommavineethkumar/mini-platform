// The canvas's feedback panel: comment threads on frames (feedback.ts), kept in the `canvas-feedback` room beside
// the canvas room. With one frame selected it shows that frame's threads and a composer; otherwise every thread,
// those whose frame was removed marked as such. Read-only members see everything and are told why they cannot add.
import { useEffect, useRef, useState } from "preact/hooks";
import { isCollabPermissionError, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, ErrorNote, IconButton, Pill, Spinner, type CollabRoomState } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import type { CanvasRoom } from "./collab";
import {
  FEEDBACK_ROOM, MAX_COMMENT, newReply, newThread, noteId, resolution, roomHas, textProblem, validNote,
  type Author, type Note, type ThreadId, type ThreadView,
} from "./feedback";
import type { ShapeId } from "./model";

export type FeedbackRoom = CollabRoom<Note, never>;

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The feedback room of whichever canvas room is open: opened with it, closed when it goes. */
export function useFeedbackRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): { room: FeedbackRoom | null; error: string | null } {
  const [room, setRoom] = useState<FeedbackRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRoom(null); setError(null);
    if (!collab || !canvas) return;
    let live = true, opened: FeedbackRoom | null = null;
    // Presence is the canvas room's: a second heartbeat would only count everyone twice.
    collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 }).then(
      (r) => { if (live) { opened = r; setRoom(r); } else r.close(); },
      (e) => { if (live) setError(`Comments could not be opened: ${explain(e)}`); },
    );
    return () => { live = false; opened?.close(); };
  }, [collab, canvas]);
  return { room, error };
}

export interface FeedbackProps {
  room: FeedbackRoom | null;
  state: CollabRoomState<Note, never>;
  error: string | null;
  views: readonly ThreadView[];
  /** The one frame selected, if exactly one frame is: the panel shows its threads and offers to add one. */
  focus: ShapeId | null;
  frameName(id: ShapeId): string;
  me: Author;
  /** Bumped by "Comment on frame": the composer takes the focus. */
  composeRequest: number;
  onShow(frame: ShapeId | null): void;
  onClose(): void;
}

const when = (t: number) => {
  const d = new Date(t), today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function FeedbackPanel(p: FeedbackProps) {
  const { room, state, views, focus, me } = p;
  const readOnly = !room || state.readOnly;
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [replying, setReplying] = useState<ThreadId | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const roomFull = !roomHas(state.entries.length);

  useEffect(() => { if (p.composeRequest && composer.current) composer.current.focus(); }, [p.composeRequest, focus]);
  useEffect(() => { setReplying(null); setProblem(null); }, [focus]);

  /** One write. A refusal is said, never swallowed: a view-only member hears why. */
  const write = async (go: (r: FeedbackRoom) => Promise<unknown>): Promise<boolean> => {
    if (!room) return false;
    setProblem(null);
    try { await go(room); return true; } catch (e) {
      setProblem(isCollabPermissionError(e) ? "Your access to this canvas is view only, so the comment was not saved." : explain(e));
      return false;
    }
  };
  const addThread = async (text: string) => {
    if (!focus) return false;
    return write((r) => r.update(noteId("t"), newThread(focus, me, text, Date.now())));
  };
  const addReply = (thread: ThreadId, text: string) => write((r) => r.update(noteId("r"), newReply(thread, me, text, Date.now())));
  const setResolved = (v: ThreadView, done: boolean) => write((r) => r.patch(v.id, resolution(done ? me : null, Date.now()), v.value));

  const shown = focus ? views.filter((v) => v.value.frame === focus) : views;
  // Open threads first; within each group, oldest first (the order `threads` gives).
  const ordered = [...shown.filter((v) => !v.value.resolved), ...shown.filter((v) => v.value.resolved)];
  const open = shown.length - shown.filter((v) => v.value.resolved).length;
  const title = focus ? `Comments on ${p.frameName(focus)}` : "Comments";

  return (
    <aside class="chat feedback" aria-label={title} data-mini-region="feedback" data-mini-region-label="Comments">
      <header class="chat-head">
        <span class="chat-title">{title}</span>
        <span class="group">
          {focus && <Button size="sm" kind="ghost" onClick={() => p.onShow(null)}>All comments</Button>}
          <IconButton icon="x" label="Close comments" onClick={p.onClose} />
        </span>
      </header>
      <ErrorNote error={p.error ?? problem} />
      {!room && !p.error && <p class="chat-note"><Spinner /> Opening comments</p>}
      {room && state.status === "loading" && <p class="chat-note"><Spinner /> Loading comments</p>}
      {room && state.status !== "loading" && (
        <div class="chat-log">
          {shown.length > 0 && <p class="chat-note" role="status">{open ? plural(open, "open thread") : "Every thread is resolved"}{shown.length > open ? `, ${shown.length - open} resolved` : ""}</p>}
          {!shown.length && <p class="chat-note">{focus ? "No comments on this frame yet." : "No comments yet. Select a frame to comment on it."}</p>}
          <ol aria-label="Threads">
            {ordered.map((v) => (
              <ThreadItem key={v.id} view={v} overview={!focus} frameName={p.frameName} me={me} readOnly={readOnly} replying={replying === v.id}
                onReplying={(on) => setReplying(on ? v.id : null)} onReply={(t) => addReply(v.id, t)} onResolve={(done) => setResolved(v, done)} onShow={() => p.onShow(v.value.frame)} />
            ))}
          </ol>
        </div>
      )}
      {room && readOnly && <p class="chat-note" role="note">You can read these comments but not add to them: your access to this canvas is view only.</p>}
      {room && !readOnly && focus && roomFull && <p class="chat-note" role="note">This canvas holds the most comments it can ({COLLAB_LIMITS.roomEntries}). Older threads stay; nothing new can be added.</p>}
      {room && !readOnly && focus && !roomFull && (
        <Composer inputRef={composer} label={`Comment on ${p.frameName(focus)}`} draft={draft} setDraft={setDraft} submit="Comment"
          onSubmit={async (t) => { if (await addThread(t)) setDraft(""); }} />
      )}
      {room && !readOnly && !focus && views.length > 0 && <p class="chat-note">Select a frame to add a comment.</p>}
    </aside>
  );
}

function ThreadItem(p: {
  view: ThreadView; overview: boolean; frameName(id: ShapeId): string; me: Author; readOnly: boolean; replying: boolean;
  onReplying(on: boolean): void; onReply(text: string): Promise<boolean>; onResolve(done: boolean): Promise<boolean>; onShow(): void;
}) {
  const { view: v } = p;
  const [draft, setDraft] = useState("");
  const name = (a: Author) => (a.id === p.me.id ? "You" : a.name || "Someone");
  return (
    <li class="fb-thread" data-resolved={v.value.resolved ? "" : undefined} data-orphan={v.orphan ? "" : undefined}>
      {(p.overview || v.orphan) && (
        <div class="fb-frame">
          {v.orphan ? <Pill kind="warn" icon="warn">Frame removed</Pill> : <Button size="sm" kind="ghost" onClick={p.onShow}>{p.frameName(v.value.frame)}</Button>}
        </div>
      )}
      <div class="chat-msg">
        <div class="chat-meta"><span class="chat-who">{name(v.value.author)}</span><time dateTime={new Date(v.value.created).toISOString()}>{when(v.value.created)}</time></div>
        <p class="chat-body">{v.value.text}</p>
      </div>
      {v.replies.length > 0 && (
        <ol class="fb-replies" aria-label={v.replies.length === 1 ? "1 reply" : `${v.replies.length} replies`}>
          {v.replies.map((r) => (
            <li key={r.id} class="chat-msg">
              <div class="chat-meta"><span class="chat-who">{name(r.value.author)}</span><time dateTime={new Date(r.value.created).toISOString()}>{when(r.value.created)}</time></div>
              <p class="chat-body">{r.value.text}</p>
            </li>
          ))}
        </ol>
      )}
      {v.value.resolved && <p class="fb-resolved"><Pill kind="ok" icon="check">Resolved by {name(v.value.resolved.by)}</Pill></p>}
      {!p.readOnly && (
        <div class="fb-actions">
          {!v.value.resolved && !p.replying && <Button size="sm" kind="ghost" onClick={() => p.onReplying(true)}>Reply</Button>}
          <Button size="sm" kind="ghost" onClick={() => void p.onResolve(!v.value.resolved)}>{v.value.resolved ? "Reopen" : "Resolve"}</Button>
        </div>
      )}
      {!p.readOnly && p.replying && (
        <Composer label={`Reply to ${name(v.value.author)}`} draft={draft} setDraft={setDraft} submit="Reply" autoFocus
          onCancel={() => p.onReplying(false)} onSubmit={async (t) => { if (await p.onReply(t)) { setDraft(""); p.onReplying(false); } }} />
      )}
    </li>
  );
}

function Composer(p: {
  label: string; draft: string; setDraft(s: string): void; submit: string; onSubmit(text: string): Promise<void>;
  onCancel?(): void; autoFocus?: boolean; inputRef?: { current: HTMLTextAreaElement | null };
}) {
  const [busy, setBusy] = useState(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = p.inputRef ?? own;
  useEffect(() => { if (p.autoFocus) ref.current?.focus(); }, []);
  const go = async () => {
    const text = p.draft.trim();
    if (busy || textProblem(text)) return;
    setBusy(true);
    try { await p.onSubmit(text); } finally { setBusy(false); }
  };
  return (
    <form class="chat-compose" aria-label={p.label} onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <div class="chat-input">
        <textarea ref={ref} rows={2} aria-label={p.label} placeholder={p.label} value={p.draft} maxLength={MAX_COMMENT}
          onInput={(e) => p.setDraft((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void go(); }
            else if (e.key === "Escape" && p.onCancel) { e.preventDefault(); e.stopPropagation(); p.onCancel(); }
          }} />
      </div>
      {p.onCancel && <Button size="sm" kind="ghost" onClick={p.onCancel}>Cancel</Button>}
      <Button type="submit" kind="primary" size="sm" disabled={busy || !p.draft.trim()}>{p.submit}</Button>
    </form>
  );
}
