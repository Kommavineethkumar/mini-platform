// The canvas's feedback panel: comment threads on frames (feedback.ts), kept in the `canvas-feedback` room beside
// the canvas room. With one frame selected it shows that frame's threads and a composer; otherwise every thread,
// those whose frame was removed marked as such. Read-only members see everything and are told why they cannot add.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError, MiniApiError, mini, type Kv } from "@mini/sdk";
import { Avatar, Button, Chip, Dialog, EmptyState, ErrorNote, frameHidden, Icon, IconButton, Pill, Spinner, useListMotion, LinkButton, type CollabRoomState } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import {
  MAX_COMMENT, isThreadId, newReply, newThread, noteId, resolution, roomHas, textProblem,
  type Author, type Note, type Reply, type ReplyId, type Thread, type ThreadId, type ThreadView,
} from "./feedback";
import type { ShapeId } from "./model";
import { ReviewQueue, type ReviewQueueSource } from "./ReviewQueue";
import { feedbackDraftKey, frameDraftPrefix, readRemovedFrameDrafts, useFeedbackDraft, type RemovedFrameDrafts } from "./frameDraft";
import { useFeedbackRoom, type FeedbackRoom } from "./panelHooks";
import { leavingProps } from "./useLeaving";
import { AskLine, AskNote, askIn, insertChoice, WhoList, whoChoices, type Choice } from "./AskPicker";
import { BoardBotsBar } from "./BoardBotsBar";
import "./feedback.css";
import { ChangedMark } from "./ChangedMark";
import { ASKED_BY, QuestionFrom, useQuestionArrival } from "./AskedMark";
import { isBotAuthor, isMyBot, statusLine, type BoardBot, type TagStatus } from "./boardBots";
import type { BoardBotsView } from "./useBoardBots";
import type { Asks } from "./useAsks";
import type { ThreadTasks } from "./MakeTask";
import { TaskStand } from "./TaskMark";
export { useFeedbackRoom, type FeedbackRoom };

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const numberedReceipt = (entry: { id: string; seq: number; pending?: true } | undefined, id: string) =>
  entry?.id === id && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0;

type FrameSend = { id: ThreadId; note: Thread; draft: { text: string }; waiting: boolean };
const matchesFrameSend = (value: Note | undefined, note: Thread) =>
  value?.kind === "thread" && value.frame === note.frame && value.shape === note.shape &&
  value.author?.id === note.author?.id && value.text === note.text && value.created === note.created;
const confirmsFrameSend = (entry: ReturnType<FeedbackRoom["get"]>, ticket: FrameSend) =>
  numberedReceipt(entry, ticket.id) && matchesFrameSend(entry?.value, ticket.note);

type ReplySend = { id: ReplyId; note: Reply; draft: { text: string }; editor: { thread: ThreadId }; waiting: boolean };
const matchesReplySend = (value: Note | undefined, note: Reply) =>
  value?.kind === "reply" && value.thread === note.thread && value.author.id === note.author.id &&
  value.text === note.text && value.created === note.created && !value.reviewRevision;
const confirmsReplySend = (entry: ReturnType<FeedbackRoom["get"]>, ticket: ReplySend) =>
  numberedReceipt(entry, ticket.id) && matchesReplySend(entry?.value, ticket.note);

export interface FeedbackProps {
  room: FeedbackRoom | null;
  state: CollabRoomState<Note, never>;
  error: string | null;
  onRetryOpen?(): void;
  views: readonly ThreadView[];
  /** The one frame selected, if exactly one frame is: the panel shows its threads and offers to add one. */
  focus: ShapeId | null;
  reviewQueue?: ReviewQueueSource;
  draftStorage?: { kv: Kv; workspace: string };
  frameName(id: ShapeId): string;
  frameExists(id: ShapeId): boolean;
  framesReady: boolean;
  me: Author;
  /** Bumped by "Comment on frame": the composer takes the focus. */
  composeRequest: number;
  readRequest?: number;
  focusFromRead?(heading: HTMLHeadingElement): boolean;
  focusFromComment?(field: HTMLTextAreaElement): void;
  onShow(frame: ShapeId | null): void;
  onClose(): void;
  closeRequest?: { current?: (() => void) | undefined };
  /** Closed and on its way out (useLeaving.ts): still shown while it slides away, but out of reach. */
  leaving?: boolean;
  /** Tag a bot on the board (Labs): the board's bots, their status per thread, and adding or removing one. */
  tagBots?: BoardBotsView;
  /** Where the frames of the board stand (FrameState.tsx), above the threads of the whole board. */
  stands?: ComponentChildren;
  /** Asking a teammate to look (useAsks.ts); null where there is nobody to ask. */
  asks?: Asks | null;
  /** Tasks made from comments (MakeTask.tsx); null where a comment cannot become one. */
  tasks?: ThreadTasks | null;
  /** Review round (Labs): names the shape a thread is pinned to, while it is on the canvas. */
  pinnedName?(id: ShapeId): string | null;
}

const when = (t: number) => {
  const d = new Date(t), today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
};
/** Whom this text asks, as an ask to send with it. */
const asked = (asks: Asks | null | undefined, text: string) => { const a = askIn(asks, text); return a && a !== "reading" ? a.who : null; };
const askFor = (asks: Asks | null | undefined, text: string): Pick<Thread, "ask"> => { const who = asked(asks, text); return who && asks ? { ask: asks.start(who) } : {}; };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function FeedbackPanel(p: FeedbackProps) {
  const { room, state, views, focus, me } = p;
  const tags = p.tagBots?.on && p.tagBots.bots.length ? p.tagBots.bots : undefined;
  const readOnly = !room || state.readOnly;
  const roomVisible = !!room && !p.error && (state.status === "live" || state.status === "offline");
  const accessEnded = state.status === "access-removed" || state.status === "closed";
  const liveWritable = useRef(false);
  liveWritable.current = roomVisible && !readOnly;
  const [problem, setProblem] = useState<string | null>(null);
  const liveRoom = useRef(room);
  liveRoom.current = room;
  const liveFocus = useRef(focus);
  liveFocus.current = focus;
  const liveAuthor = useRef(me.id);
  liveAuthor.current = me.id;
  const [replying, paintReply] = useState<{ thread: ThreadId } | null>(null);
  const liveReply = useRef<typeof replying>(null);
  const setReplying = (thread: ThreadId | null) => {
    liveReply.current = thread === null ? null : { thread };
    paintReply(liveReply.current);
  };
  const composer = useRef<HTMLTextAreaElement>(null);
  const roomFull = !roomHas(state.entries.length);
  const draftStorage = room && p.draftStorage && (room.scope.kind === "personal" || room.scope.self?.id === me.id)
    ? p.draftStorage : undefined;
  const draftKey = room && focus && draftStorage ? feedbackDraftKey(room, me.id, focus, "frame") : undefined;
  const prefix = roomVisible && room && draftStorage && p.framesReady ? frameDraftPrefix(room, me.id) : undefined;
  const scope = prefix && draftStorage ? JSON.stringify([prefix, draftStorage.workspace]) : undefined;
  const liveScope = useRef(scope);
  liveScope.current = scope;
  const request = useRef(0);
  const draftAction = useRef(0);
  const reviewedDrafts = draftAction.current;
  const closed = useRef(false);
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const canReadCurrent = () => !closed.current && (room?.status === "live" || room?.status === "offline") &&
    liveRoom.current === room && liveFocus.current === focus && liveAuthor.current === me.id;
  const canSend = () => canReadCurrent() && liveWritable.current && !!room && !room.readOnly;
  const canAddThread = () => canSend() && !!room && roomHas(room.entries().length);
  const [removalDrafts, setRemovalDrafts] = useState<{ scope: string; room: FeedbackRoom; offset: number; page?: RemovedFrameDrafts; failedOffset?: number }>();
  const removal = removalDrafts?.scope === scope && removalDrafts?.room === room ? removalDrafts : undefined;
  useEffect(() => () => { request.current++; }, [scope, room]);
  async function showRemovedDrafts(reviewed: number, offset = 0) {
    if (reviewed !== draftAction.current || closed.current || liveFocus.current || liveScope.current !== scope ||
        liveRoom.current !== room || !prefix || !scope || !room || !draftStorage) return;
    draftAction.current++;
    const id = ++request.current;
    setRemovalDrafts({ scope, room, offset });
    try {
      const page = await readRemovedFrameDrafts(draftStorage.kv, draftStorage.workspace, prefix, p.frameExists, offset);
      if (request.current === id && liveScope.current === scope && liveRoom.current === room) setRemovalDrafts({ scope, room, offset, page });
    } catch {
      if (request.current === id && liveScope.current === scope && liveRoom.current === room) setRemovalDrafts({ scope, room, offset, failedOffset: offset });
    }
  }
  // Frame navigation can unmount a composer or a thread row. Keep fallback drafts and sends in the mounted room.
  const localFeedback = useMemo(() => ({ drafts: new Map<ThreadId, { text: string }>(), sending: new Map<ThreadId, ReplySend>(),
    frameDrafts: new Map<ShapeId, { text: string }>(), sendingFrame: new Map<ShapeId, FrameSend>(),
    composingFrame: undefined as { frame: ShapeId; field: HTMLTextAreaElement } | undefined, epoch: 0 }), [room, me.id, draftStorage?.kv, draftStorage?.workspace]);
  const feedbackEpoch = localFeedback.epoch;
  const readVisit = useMemo(() => ({}), [localFeedback, feedbackEpoch]);
  const [, repaintLocalFeedback] = useState(0);
  const finishFrameSend = (frame: ShapeId, ticket: FrameSend, confirmed: boolean, problem?: string) => {
    if (closed.current || liveRoom.current !== room || liveAuthor.current !== me.id ||
        localFeedback.sendingFrame.get(frame) !== ticket) return;
    localFeedback.sendingFrame.delete(frame);
    if (confirmed && localFeedback.frameDrafts.get(frame) === ticket.draft) localFeedback.frameDrafts.delete(frame);
    if (problem && liveFocus.current === frame) setProblem(problem);
    repaintLocalFeedback(n => n + 1);
  };
  const finishReplySend = (ticket: ReplySend, confirmed: boolean, problem?: string) => {
    const thread = ticket.note.thread;
    if (closed.current || liveRoom.current !== room || liveAuthor.current !== me.id ||
        localFeedback.sending.get(thread) !== ticket) return;
    localFeedback.sending.delete(thread);
    if (confirmed && localFeedback.drafts.get(thread) === ticket.draft) {
      localFeedback.drafts.delete(thread);
      if (liveReply.current === ticket.editor) setReplying(null);
    } else if (problem && liveReply.current?.thread === thread) setProblem(problem);
    repaintLocalFeedback(n => n + 1);
  };
  useLayoutEffect(() => {
    if (!room || draftStorage) return;
    const clear = () => {
      localFeedback.epoch++;
      localFeedback.composingFrame = undefined;
      localFeedback.drafts.clear();
      localFeedback.sending.clear();
      localFeedback.frameDrafts.clear();
      localFeedback.sendingFrame.clear();
      repaintLocalFeedback(n => n + 1);
    };
    const replaced = room.subscribe("replaced", clear);
    const status = room.subscribe("status", () => { if (room.status === "access-removed" || room.status === "closed") clear(); });
    const changed = room.subscribe("change", ({ entries, removed }) => {
      for (const entry of entries) {
        if (entry.value.kind === "thread") {
          const frame = entry.value.frame, ticket = localFeedback.sendingFrame.get(frame);
          if (ticket && confirmsFrameSend(entry, ticket)) finishFrameSend(frame, ticket, true);
        } else if (entry.value.kind === "reply") {
          const ticket = localFeedback.sending.get(entry.value.thread);
          if (ticket && confirmsReplySend(entry, ticket)) finishReplySend(ticket, true);
        }
      }
      let dirty = false;
      for (const id of removed) if (isThreadId(id) && localFeedback.drafts.delete(id)) dirty = true;
      if (dirty) repaintLocalFeedback(n => n + 1);
    });
    const conflict = room.subscribe("conflict", ({ id, mine, theirs }) => {
      if (mine?.kind === "reply") {
        const ticket = localFeedback.sending.get(mine.thread);
        if (!ticket || ticket.id !== id || !matchesReplySend(mine, ticket.note)) return;
        if (confirmsReplySend(theirs, ticket)) finishReplySend(ticket, true);
        else if (!theirs.pending && !room.get(id)?.pending) finishReplySend(ticket, false, "Canvas refused this reply. Your text was kept.");
        return;
      }
      if (mine?.kind !== "thread") return;
      const frame = mine.frame, ticket = localFeedback.sendingFrame.get(frame);
      if (!ticket || ticket.id !== id || !matchesFrameSend(mine, ticket.note)) return;
      if (confirmsFrameSend(theirs, ticket)) finishFrameSend(frame, ticket, true);
      else if (!theirs.pending && !room.get(id)?.pending) finishFrameSend(frame, ticket, false, "Canvas refused this comment. Your text was kept.");
    });
    return () => {
      localFeedback.epoch++;
      localFeedback.composingFrame = undefined;
      localFeedback.drafts.clear(); localFeedback.sending.clear();
      localFeedback.frameDrafts.clear(); localFeedback.sendingFrame.clear();
      replaced(); status(); changed(); conflict();
    };
  }, [room, localFeedback]);
  // Closed in-memory replies belong to the room, so switching frames won't discard them.
  const replyNeedsAttention = () => liveReply.current !== null;
  const currentLocalFeedback = () => !closed.current && !draftStorage && liveRoom.current === room && liveAuthor.current === me.id &&
    localFeedback.epoch === feedbackEpoch;
  const updateLocalReply = (thread: ThreadId, text: string) => {
    if (!currentLocalFeedback()) return;
    if (text) localFeedback.drafts.set(thread, { text }); else localFeedback.drafts.delete(thread);
    repaintLocalFeedback(n => n + 1);
  };
  const frameDraft = focus ? localFeedback.frameDrafts.get(focus) : undefined;
  const frameSend = focus ? localFeedback.sendingFrame.get(focus) : undefined;
  const updateFrameDraft = (text: string) => {
    if (!focus || liveFocus.current !== focus || !currentLocalFeedback()) return;
    if (text) localFeedback.frameDrafts.set(focus, { text }); else localFeedback.frameDrafts.delete(focus);
    repaintLocalFeedback(n => n + 1);
  };
  const frameCompositionCurrent = (field: HTMLTextAreaElement) => !!focus && liveFocus.current === focus &&
    composer.current === field && field.isConnected && currentLocalFeedback() && p.frameExists(focus);
  const frameComposing = () => {
    const composing = localFeedback.composingFrame;
    return !!composing && composing.frame === focus && frameCompositionCurrent(composing.field);
  };
  // If a teammate fills the last slot, finish this already-started composition but don't allow a send.
  const finishAtCapacity = roomFull && canSend() && frameComposing();
  useLayoutEffect(() => { if (!frameComposing()) localFeedback.composingFrame = undefined; });
  const frameComposition = (field: HTMLTextAreaElement, active: boolean) => {
    if (!focus || !frameCompositionCurrent(field)) return;
    if (active) localFeedback.composingFrame = { frame: focus, field };
    else if (frameComposing()) {
      localFeedback.composingFrame = undefined;
      // Some input methods finish without a trailing input event.
      if (field.value !== (localFeedback.frameDrafts.get(focus)?.text ?? "")) updateFrameDraft(field.value);
      else if (finishAtCapacity) repaintLocalFeedback(n => n + 1);
    }
  };
  const copyable = removal?.page?.drafts.filter(({ frame }) => !p.frameExists(frame));
  const localRemoved = !focus && roomVisible && p.framesReady && currentLocalFeedback()
    ? [...localFeedback.frameDrafts].filter(([frame, draft]) =>
      draft.text.trim() && !localFeedback.sendingFrame.has(frame) && !p.frameExists(frame))
    : [];

  const heading = useRef<HTMLHeadingElement>(null);
  const reviewQueue = room && roomVisible && !focus && state.status === "live" && p.reviewQueue?.current()
    ? { source: p.reviewQueue, room, author: me.id } : null;
  const lastReviewQueue = useRef<typeof reviewQueue>(null);
  // A disconnect removes the whole queue, but not this Comments panel. Its own heading is the fallback.
  const previousQueue = lastReviewQueue.current;
  const titleBefore = heading.current;
  const at = titleBefore?.ownerDocument.hasFocus() ? titleBefore.ownerDocument.activeElement : null;
  const queueAtFocus = at?.closest('section[aria-label="Review queue"]');
  const retiredQueueControl = !reviewQueue && roomVisible && !focus && previousQueue &&
    previousQueue.room === room && previousQueue.author === me.id &&
    (previousQueue.source.board.status === "offline" || room.status === "offline") &&
    queueAtFocus?.closest(".feedback")?.querySelector(".chat-title") === titleBefore ? at : null;
  useLayoutEffect(() => {
    lastReviewQueue.current = reviewQueue;
    if (!retiredQueueControl || retiredQueueControl.isConnected || closed.current ||
        !titleBefore?.isConnected || heading.current !== titleBefore) return;
    const doc = titleBefore.ownerDocument;
    if (doc.hasFocus() && doc.activeElement === doc.body) titleBefore.focus({ preventScroll: true });
  });
  const navigation = useRef<{ frame: ShapeId | null; room: FeedbackRoom | null; source: EventTarget | null; composeRequest: number }>();
  const showComments = (frame: ShapeId | null, source: EventTarget | null) => {
    if (closed.current || liveRoom.current !== room || liveFocus.current !== focus || frame === focus) return;
    navigation.current = { frame, room, source: heading.current?.ownerDocument.activeElement === source ? source : null,
      composeRequest: p.composeRequest };
    p.onShow(frame);
  };
  useEffect(() => {
    if (heading.current && p.focusFromRead?.(heading.current)) return;
    const moved = navigation.current;
    navigation.current = undefined;
    if (moved?.frame === focus && moved.room === liveRoom.current && moved.composeRequest === p.composeRequest) {
      const title = heading.current, doc = title?.ownerDocument, active = doc?.activeElement;
      if (moved.source && (!active || active === moved.source || active === doc?.body)) title?.focus({ preventScroll: true });
      return;
    }
    if (p.composeRequest && composer.current) p.focusFromComment?.(composer.current);
  }, [p.composeRequest, p.readRequest, focus, room, roomVisible, readOnly, roomFull]);
  useEffect(() => { setReplying(null); setProblem(null); }, [focus, room]);

  const resolving = useRef(new WeakMap<FeedbackRoom, Set<ThreadId>>());
  const canReply = (thread: ThreadId) => {
    if (!room || !canAddThread() || resolving.current.get(room)?.has(thread)) return false;
    const current = room.get(thread);
    return !!current && !current.pending && Number.isSafeInteger(current.seq) && current.seq > 0 &&
      current.value.kind === "thread" && !current.value.resolved;
  };
  const revisions = new Map(state.entries.map(entry => [entry.id, {
    seq: entry.seq, pending: "pending" in entry && entry.pending === true,
  }]));
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    request.current++;
    p.onClose();
  };
  // The no-KV composers keep text in this mounted panel, including drafts on another frame.
  const unsent = () => [
    ...[...localFeedback.frameDrafts].flatMap(([id, draft]) =>
      draft.text.trim() && !localFeedback.sendingFrame.has(id) ? [draft] : []),
    ...[...localFeedback.drafts].flatMap(([id, draft]) =>
      draft.text.trim() && localFeedback.sending.get(id)?.draft !== draft ? [draft] : []),
  ];
  type CloseReview = { epoch: number; drafts: ReturnType<typeof unsent> };
  const closeIntent = useRef<CloseReview>();
  const [closeReview, setCloseReview] = useState<CloseReview>();
  const cancelClose = () => { closeIntent.current = undefined; setCloseReview(undefined); };
  const reviewedClose = (review: CloseReview) => {
    if (closeIntent.current !== review || review.epoch !== localFeedback.epoch || !canReadCurrent() || !currentLocalFeedback() || frameComposing()) return false;
    const found = unsent();
    return found.length === review.drafts.length && found.every((draft, index) => draft === review.drafts[index]);
  };
  const requestClose = () => {
    if (closed.current || closeIntent.current || frameComposing()) return;
    const drafts = roomVisible && currentLocalFeedback() ? unsent() : [];
    if (!drafts.length) { close(); return; }
    const review = { epoch: localFeedback.epoch, drafts };
    closeIntent.current = review;
    setCloseReview(review);
  };
  useLayoutEffect(() => {
    if (closeReview && !reviewedClose(closeReview)) cancelClose();
    const ref = p.closeRequest;
    if (!ref) return;
    ref.current = requestClose;
    return () => { if (ref.current === requestClose) ref.current = undefined; };
  });
  const [, repaintResolution] = useState(0);
  const setResolved = async (v: ThreadView, seq: number | undefined, done: boolean, source: EventTarget | null) => {
    if (!canSend() || !room || readOnly || room.status !== "live" || typeof seq !== "number" || !Number.isSafeInteger(seq)) return;
    const pending = resolving.current.get(room) ?? new Set<ThreadId>();
    if (pending.has(v.id)) return;
    pending.add(v.id);
    resolving.current.set(room, pending);
    setProblem(null);
    try {
      const current = room.get(v.id);
      if (current?.seq !== seq || current?.pending) {
        setProblem("This thread changed. Review its current state before resolving or reopening it.");
        return;
      }
      // The initiating button is disabled during confirmation; leave focus on its own thread.
      const row = source instanceof HTMLButtonElement ? source.closest<HTMLLIElement>("li.fb-thread") : null;
      const doc = row?.ownerDocument;
      if (row?.isConnected && doc?.hasFocus() && doc.activeElement === source) row.focus({ preventScroll: true });
      // Use exactly the revision rendered with the button, not a merge against a newer copy.
      repaintResolution(n => n + 1);
      await room.update(v.id, { ...v.value, ...resolution(done ? me : null, Date.now()) }, { ifSeq: seq });
    } catch (e) {
      if (liveRoom.current !== room || liveFocus.current !== focus) return;
      setProblem(e instanceof CollabConflictError ? "This thread changed. Review its current state before resolving or reopening it."
        : isCollabPermissionError(e) ? "Your access to this board is view only, so the thread was not updated." : explain(e));
    } finally {
      pending.delete(v.id);
      if (liveRoom.current === room) repaintResolution(n => n + 1);
    }
  };

  // "For you" is there while something waits for me; once chosen it stays, so the last one answered does not change the list under me.
  const [forYou, setForYou] = useState(false);
  const mine = p.asks?.mine, onlyMine = forYou && !focus && !!mine;
  const shown = focus ? views.filter((v) => v.value.frame === focus) : onlyMine ? views.filter((v) => mine.has(v.id)) : views;
  // Open threads first; within each group, oldest first (the order `threads` gives).
  const ordered = [...shown.filter((v) => !v.value.resolved), ...shown.filter((v) => v.value.resolved)];
  // Resolving or reopening a thread moves it between the open and resolved groups, a new one arrives in the room the rest
  // make, and a reply box opens by pushing down what is under it. Another frame's comments are another list.
  const threadList = useRef<HTMLOListElement>(null);
  useListMotion(threadList, ordered.map((v) => v.id), { view: focus ?? (onlyMine ? "mine" : ""), layout: replying?.thread ?? "" });
  const resolutionPending = (v: ThreadView) => revisions.get(v.id)?.pending === true || (!!room && resolving.current.get(room)?.has(v.id) === true);
  const open = shown.filter((v) => !v.pending && !resolutionPending(v) && !v.value.resolved).length;
  const resolved = shown.filter((v) => !v.pending && !resolutionPending(v) && !!v.value.resolved).length;
  const unconfirmed = shown.length - open - resolved;
  // Sent here from the chat or the inbox: the thread takes the keyboard once it is in the list.
  const goTo = p.asks?.shown, gone = useRef(0);
  useEffect(() => {
    if (!goTo || gone.current === goTo.n) return;
    if (!shown.some((v) => v.id === goTo.thread)) { if (onlyMine && views.some((v) => v.id === goTo.thread)) setForYou(false); return; }
    gone.current = goTo.n;
    const row = threadList.current?.querySelector<HTMLElement>(`[data-flip-key="${goTo.thread}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
    if (goTo.reply && canReply(goTo.thread)) setReplying(goTo.thread);
  }, [goTo, shown]);
  const title = focus ? `Comments on ${p.frameName(focus)}` : "Comments";

  return (
    <aside class="chat feedback" aria-label={title} data-mini-region="feedback" data-mini-region-label="Comments" {...leavingProps(!!p.leaving)} onKeyDown={(e) => {
      // Escape closes Comments (on a phone, the sheet) as its close button does, unless a field, menu or dialog used it.
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat || closeReview) return;
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    }}>
      <header class="chat-head">
        <h2 class="chat-title" tabIndex={-1} ref={heading} title={focus ? title : undefined}>{title}</h2>
        <span class="group">
          {focus && <Button size="sm" kind="ghost" class="flush" onClick={e => showComments(null, e.currentTarget)}>All comments</Button>}
          <IconButton icon="x" label="Close comments" onClick={requestClose} />
        </span>
      </header>
      {closeReview && <Dialog alert title="Close without keeping your comment drafts?"
        onClose={() => { if (closeIntent.current === closeReview) cancelClose(); }}
        footer={<>
          <Button onClick={() => { if (closeIntent.current === closeReview) cancelClose(); }}>Keep comments open</Button>
          <Button kind="danger" onClick={() => {
            if (!reviewedClose(closeReview)) return;
            cancelClose();
            close();
          }}>Discard drafts and close</Button>
        </>}>
        <p>Closing drops the unsent text kept only in this Comments panel, including drafts on other frames. Discarding these drafts won’t send them.</p>
      </Dialog>}
      <ErrorNote error={p.error ?? (accessEnded ? "Comments are no longer available here." : problem ?? p.asks?.problem)} />
      {p.onRetryOpen && <Button size="sm" kind="ghost" onClick={(e) => {
        if (closed.current) return;
        // The button goes while the comments are read again: the panel's title keeps the keyboard.
        if (document.activeElement === e.currentTarget) heading.current?.focus({ preventScroll: true });
        p.onRetryOpen?.();
      }}>Retry opening comments</Button>}
      {roomVisible && room && p.tagBots?.on && <BoardBotsBar key={JSON.stringify([room.scope.key, me.id])} view={p.tagBots} readOnly={readOnly} canEdit={canSend} />}
      {!room && !p.error && !accessEnded && <p class="chat-note"><Spinner /> Opening comments</p>}
      {room && state.status === "loading" && <p class="chat-note"><Spinner /> Loading comments</p>}
      {roomVisible && (
        <div class="chat-log">
          {!focus && mine && (mine.size > 0 || forYou) && <div class="fb-filter"><Chip pressed={forYou} count={mine.size || undefined} onClick={() => setForYou(!forYou)}>For you</Chip></div>}
          {state.status === "offline" && <p class="chat-note" role="status">You are offline. Comments may be out of date.</p>}
          {shown.length > 0 && <p class="chat-note" role="status">
            {state.status === "offline"
              ? `Saved on this device: ${open} open, ${resolved} resolved${unconfirmed ? `, ${unconfirmed} awaiting confirmation` : ""}.`
              : unconfirmed ? `${open} open, ${resolved} resolved, ${unconfirmed} awaiting confirmation`
                : open ? `${plural(open, "open thread")}${resolved ? `, ${resolved} resolved` : ""}` : "Every thread is resolved"}
          </p>}
          {onlyMine && !shown.length && <div class="panel-empty"><EmptyState icon="check" title="Nothing is waiting for you" sub="Comments that ask you to look appear here." /></div>}
          {!shown.length && !onlyMine && state.status !== "offline" && <div class="panel-empty"><EmptyState icon="chat" title={focus ? "No comments on this frame yet" : "No comments yet"}
            sub={focus ? "Comments on this frame appear here."
              : readOnly ? "Comments on this board appear here." : "Select a frame on the board to comment on it."} /></div>}
          {!focus && !onlyMine && p.stands}
          {reviewQueue && views.length > 0 && !onlyMine &&
            <ReviewQueue source={reviewQueue.source} comments={reviewQueue.room} resolving={id => resolving.current.get(reviewQueue.room)?.has(id) === true}
              replyNeedsAttention={replyNeedsAttention} onShow={showComments} />}
          <ol aria-label="Threads" ref={threadList}>
            {ordered.map((v) => (
              <ThreadItem key={v.id} view={v} readVisit={readVisit} overview={!focus} frameName={p.frameName} me={me} readOnly={readOnly} roomFull={roomFull} replying={replying?.thread === v.id}
                {...(draftStorage && room ? { localReply: { room, storage: draftStorage } } : {})}
                resolutionPending={resolutionPending(v)}
                {...(p.asks ? { asks: p.asks } : {})} {...(p.tasks ? { tasks: p.tasks } : {})} {...(tags ? { tags } : {})} {...(p.tagBots?.status.get(v.id)?.length ? { tagStatus: p.tagBots.status.get(v.id) } : {})}
                {...(p.pinnedName && v.value.shape ? { pinned: p.pinnedName(v.value.shape) } : {})}
                resolutionReady={state.status === "live" && revisions.get(v.id)?.pending !== true && Number.isSafeInteger(revisions.get(v.id)?.seq)}
                canCheckReply={canReadCurrent}
                localDraft={localFeedback.drafts.get(v.id)} localSend={localFeedback.sending.get(v.id)} onLocalDraft={text => updateLocalReply(v.id, text)}
                canSend={() => canReply(v.id) && replying?.thread === v.id && liveReply.current === replying}
                onReplying={(on) => { if (on ? canReply(v.id) : liveReply.current === replying) setReplying(on ? v.id : null); }}
                onReply={async t => {
                  const submitted = localFeedback.drafts.get(v.id);
                  if (!room || !currentLocalFeedback() || localFeedback.sending.has(v.id) || !submitted ||
                      submitted.text.trim() !== t || replying?.thread !== v.id || liveReply.current !== replying) return;
                  if (!canReply(v.id)) { setProblem("This thread is no longer open for replies."); return; }
                  const who = asked(p.asks, t);
                  const ticket: ReplySend = { id: noteId("r"), note: newReply(v.id, me, t, Date.now()), draft: submitted, editor: replying, waiting: false };
                  localFeedback.sending.set(v.id, ticket);
                  if (who) p.asks?.reply(ticket.id, v.id, who);
                  repaintLocalFeedback(n => n + 1);
                  setProblem(null);
                  try {
                    const saved = await room.update(ticket.id, ticket.note, { ifSeq: 0 });
                    if (confirmsReplySend(saved, ticket) || confirmsReplySend(room.get(ticket.id), ticket)) {
                      finishReplySend(ticket, true);
                    }
                  } catch (e) {
                    if (confirmsReplySend(room.get(ticket.id), ticket)) finishReplySend(ticket, true);
                    else if (e instanceof CollabConflictError || isCollabPermissionError(e) ||
                        (e instanceof MiniApiError && e.status === 400 && e.code === "invalid_input")) {
                      if (!room.get(ticket.id)?.pending) finishReplySend(ticket, false, explain(e));
                    }
                  } finally {
                    // Queued or uncertain delivery cannot clear the draft or release another Send.
                    if (currentLocalFeedback() && localFeedback.sending.get(v.id) === ticket) {
                      ticket.waiting = true;
                      repaintLocalFeedback(n => n + 1);
                    }
                  }
                }}
                onResolve={(done, source) => setResolved(v, revisions.get(v.id)?.seq, done, source)} onShow={source => showComments(v.value.frame, source)} />
            ))}
          </ol>
        </div>
      )}
      {roomVisible && readOnly && <p class="chat-note" role="note">You can read these comments but not add to them: your access to this board is view only. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>}
      {roomVisible && !readOnly && roomFull && <p class="chat-note" role="note">This board holds the most comments it can ({COLLAB_LIMITS.roomEntries}). Older threads stay; nothing new can be added.</p>}
      {roomVisible && room && focus && (
        draftKey && draftStorage
          ? <SavedFeedbackComposer key={JSON.stringify([draftStorage.workspace, draftKey])} storageKey={draftKey} storage={draftStorage} room={room}
              target={{ kind: "frame", id: focus }} me={me} canSend={canAddThread} frameExists={p.frameExists} {...(tags ? { tags } : {})} {...(p.asks ? { asks: p.asks } : {})}
              inputRef={composer} label={`Comment on ${p.frameName(focus)}`}
              copyLabel={readOnly || roomFull ? `Saved draft for ${p.frameName(focus)}` : undefined} />
          : !readOnly && (!roomFull || finishAtCapacity) && <Composer {...(tags && !finishAtCapacity ? { tags } : {})} {...(p.asks && !finishAtCapacity ? { asks: p.asks } : {})} inputRef={composer} label={`Comment on ${p.frameName(focus)}`}
              draft={(finishAtCapacity ? composer.current?.value : frameDraft?.text) ?? ""} setDraft={updateFrameDraft} onComposition={frameComposition} submit="Comment"
              pending={!!frameSend || finishAtCapacity} pendingText={finishAtCapacity ? "Finish typing to keep your unsent comment." : frameSend?.waiting ? "Waiting for Canvas to confirm this comment…" : undefined}
              onSubmit={async t => {
                const draft = localFeedback.frameDrafts.get(focus);
                if (!currentLocalFeedback() || liveFocus.current !== focus || localFeedback.sendingFrame.has(focus) ||
                    !draft || t !== draft.text.trim() || !canAddThread()) return;
                if (!p.frameExists(focus)) { setProblem("This frame was removed. The comment was not submitted."); return; }
                const ticket: FrameSend = { id: noteId("t"), note: { ...newThread(focus, me, t, Date.now()), ...askFor(p.asks, t) }, draft, waiting: false };
                localFeedback.sendingFrame.set(focus, ticket);
                if (ticket.note.ask) p.asks?.thread(ticket.id);
                repaintLocalFeedback(n => n + 1);
                setProblem(null);
                try {
                  const saved = await room.update(ticket.id, ticket.note, { ifSeq: 0 });
                  if (confirmsFrameSend(saved, ticket) || confirmsFrameSend(room.get(ticket.id), ticket)) {
                    finishFrameSend(focus, ticket, true);
                  }
                } catch (e) {
                  if (confirmsFrameSend(room.get(ticket.id), ticket)) finishFrameSend(focus, ticket, true);
                  else if (e instanceof CollabConflictError || isCollabPermissionError(e) ||
                      (e instanceof MiniApiError && e.status === 400 && e.code === "invalid_input")) {
                    if (!room.get(ticket.id)?.pending) finishFrameSend(focus, ticket, false, explain(e));
                  }
                } finally {
                  if (currentLocalFeedback() && localFeedback.sendingFrame.get(focus) === ticket) {
                    // A queued or ambiguous reply isn't proof of delivery or refusal. Do not send another ID.
                    ticket.waiting = true;
                    repaintLocalFeedback(n => n + 1);
                  }
                }
              }} />
      )}
      {roomVisible && !draftStorage && frameSend?.waiting && (frameDraft !== frameSend.draft || readOnly || roomFull) &&
        <label class="chat-input">Comment awaiting confirmation
          <textarea class="inp" aria-label="Comment awaiting confirmation" readOnly value={frameSend.draft.text} />
        </label>}
      {roomVisible && !readOnly && roomFull && !finishAtCapacity && !draftStorage && focus && frameDraft?.text.trim() &&
        !localFeedback.sendingFrame.has(focus) && <div class="chat-compose">
          <label class="chat-input">Unsent comment for {p.frameName(focus)}
            <textarea class="inp" rows={2} value={frameDraft.text} readOnly />
          </label>
        </div>}
      {roomVisible && !readOnly && !focus && views.length > 0 && <p class="chat-note">Select a frame to add a comment.</p>}
      {localRemoved.length > 0 && <details class="chat-note">
        <summary>View drafts for removed frames</summary>
        <p>These copies stay available only while these comments are open.</p>
        {localRemoved.map(([frame, draft]) => <label key={frame} class="chat-input">Private comment draft
          <textarea class="inp" rows={2} aria-label="Private comment draft for a removed frame" readOnly value={draft.text} />
        </label>)}
      </details>}
      {scope && !focus && <section aria-label="Private drafts for removed frames" class="chat-note fb-foot">
        {removal
          ? <Button size="sm" kind="ghost" class="flush" onClick={() => { if (reviewedDrafts === draftAction.current) { draftAction.current++; request.current++; setRemovalDrafts(undefined); } }}>Hide drafts for removed frames</Button>
          : <Button size="sm" kind="ghost" class="flush" onClick={() => void showRemovedDrafts(reviewedDrafts)}>View drafts for removed frames</Button>}
        {removal?.failedOffset !== undefined && <>
          <ErrorNote error="Mini could not read your saved drafts." />
          <Button size="sm" kind="ghost" class="flush" onClick={() => void showRemovedDrafts(reviewedDrafts, removal.failedOffset)}>Retry reading removed-frame drafts</Button>
        </>}
        {removal && !removal.page && removal.failedOffset === undefined && <p role="status">Reading drafts on this device…</p>}
        {copyable && <div>
          {copyable.length === 0 && <p role="status">{removal?.offset || removal?.page?.nextOffset !== undefined ? "No saved drafts on this page." : "No saved drafts for removed frames."}</p>}
          {copyable.map(({ frame, text, pending }) => <label key={frame} class="chat-input">
            {pending ? "Delivery not confirmed" : "Only on this device"}
            <textarea class="inp" rows={2} aria-label="Saved comment for a removed frame" readOnly value={text} />
          </label>)}
          {removal?.page?.nextOffset !== undefined && <Button size="sm" kind="ghost" onClick={() => void showRemovedDrafts(reviewedDrafts, removal.page?.nextOffset)}>More removed-frame drafts</Button>}
        </div>}
      </section>}
    </aside>
  );
}

type DraftTarget = { kind: "frame"; id: ShapeId } | { kind: "reply"; id: ThreadId };

/** Frame comments and thread replies share the same private draft and exact-receipt checks. */
function SavedFeedbackComposer(p: {
  storageKey: string; storage: { kv: Kv; workspace: string }; room: FeedbackRoom; target: DraftTarget; me: Author;
  canSend(): boolean; frameExists?(id: ShapeId): boolean;
  inputRef?: { current: HTMLTextAreaElement | null }; label: string; onCancel?(): void; visible?: boolean; copyLabel?: string | undefined;
  checkingCopy?: boolean;
  tags?: readonly BoardBot[];
  asks?: Asks;
}) {
  const d = useFeedbackDraft(p.storage.kv, p.storage.workspace, p.storageKey);
  const { kind, id: targetId } = p.target;
  // A teammate reopening the thread can remount its editor without a local Reply click.
  const wasCopyOnly = useRef(false);
  const restoringReply = wasCopyOnly.current;
  useLayoutEffect(() => { wasCopyOnly.current = p.visible !== false && !!p.copyLabel; });
  const [waiting, setWaiting] = useState(false);
  const [discardReview, paintDiscardReview] = useState<{ text: string }>();
  const currentDiscardReview = useRef<typeof discardReview>();
  const confirmDiscard = (text?: string) => {
    currentDiscardReview.current = text === undefined ? undefined : { text };
    paintDiscardReview(currentDiscardReview.current);
  };
  // "Discard draft…" turns into its question and back, and discarding takes both away: the keyboard goes to what stands in
  // their place, or to the box above them.
  const line = useRef<HTMLDivElement>(null), pressed = useRef<"asks" | "discards" | null>(null);
  useLayoutEffect(() => {
    const was = pressed.current, at = document.activeElement;
    pressed.current = null;
    if (!was || !document.hasFocus() || (at && at !== document.body)) return;
    (was === "asks" ? line.current?.querySelector<HTMLElement>(".fb-discard button") : line.current?.previousElementSibling?.querySelector("textarea"))?.focus({ preventScroll: true });
  });
  const press = (what: "asks" | "discards", e: MouseEvent) => { pressed.current = document.activeElement === e.currentTarget ? what : null; };
  const discardVisible = d.canDiscard && feedbackDraftKey(p.room, p.room.scope.self?.id ?? p.me.id, targetId, kind) === p.storageKey;
  useEffect(() => { confirmDiscard(undefined); }, [p.visible, p.storageKey, d.text]);
  useEffect(() => {
    const id = d.sending;
    if (!id || d.confirmed) { setWaiting(false); return; }
    const matches = (value: Note | undefined) => value?.author?.id === p.me.id && value.text === d.text.trim()
      && (kind === "frame" ? value.kind === "thread" && value.frame === targetId : value.kind === "reply" && value.thread === targetId);
    const inspect = () => {
      const entry = p.room.get(id);
      const sameTarget = matches(entry?.value);
      setWaiting(!!(sameTarget && entry?.pending && p.room.status === "offline"));
      if (sameTarget && numberedReceipt(entry, id)) d.acknowledge(id);
    };
    // A refusal is evidence only for the exact submission. If the server already has the same note,
    // treat it as acknowledged (a create-only replay can conflict after its first write was stored).
    const unsubscribe = p.room.subscribe("conflict", (event) => {
      if (event.id !== id || !matches(event.mine)) return;
      if (matches(event.theirs.value)) {
        if (numberedReceipt(event.theirs, id)) d.acknowledge(id);
      }
      else if (p.room.scope.self?.id === p.me.id) d.reject(id);
    });
    inspect();
    // The SDK can acknowledge an optimistic write without emitting another change for the same text. Only while the frame is
    // on screen: a hidden one looks once more as soon as it is shown again.
    const stop = mini.activeInterval(inspect, 500, { resume: "always" });
    return () => { unsubscribe(); stop(); };
  }, [d.sending, d.confirmed, d.text, p.room, targetId, kind, p.me.id]);
  // The reply form can close without unsubscribing from delivery for the still-mounted thread.
  if (p.visible === false || (p.copyLabel && !p.checkingCopy && !d.readFailed && (!d.ready || !d.text))) return null;
  return <>
    {d.readFailed ? <>
      <ErrorNote error="This device could not read your saved draft." />
      <Button size="sm" kind="ghost" onClick={d.retryRead}>Retry reading saved draft</Button>
    </> : d.problem && <ErrorNote error={d.problem} />}
    {p.copyLabel
      ? d.ready && !!d.text && <div class="chat-compose">
          <label class="chat-input">{p.copyLabel}<textarea class="inp" rows={2} value={d.text} readOnly /></label>
          {p.onCancel && <Button size="sm" kind="ghost" onClick={p.onCancel}>Close reply</Button>}
        </div>
      : <Composer {...(p.tags ? { tags: p.tags } : {})} {...(p.asks ? { asks: p.asks } : {})} {...(p.inputRef ? { inputRef: p.inputRef } : {})} {...(p.onCancel ? { onCancel: p.onCancel, cancelLabel: "Close reply", autoFocus: true, keepOutsideFocus: restoringReply } : {})}
        label={p.label} draft={d.text} setDraft={text => { confirmDiscard(); d.edit(text); }} submit={kind === "reply" ? "Reply" : "Comment"}
        readOnly={!d.ready || !!d.sending || d.discarding} onSubmit={async (text) => {
          if (!p.canSend()) return;
          const target = p.target;
          const id = noteId(target.kind === "reply" ? "r" : "t");
          const verify = () => {
            if (!p.canSend()) throw new Error("The comment editor closed or changed. Your draft was kept.");
            if (feedbackDraftKey(p.room, p.room.scope.self?.id ?? p.me.id, target.id, target.kind) !== p.storageKey || p.room.readOnly) {
              throw new Error("The comment was not submitted because the board or your access changed.");
            }
            if (target.kind === "frame" && !p.frameExists?.(target.id)) {
              throw new Error("This frame was removed. Your comment was not submitted.");
            }
            if (target.kind === "reply") {
              const thread = p.room.get(target.id)?.value;
              if (thread?.kind !== "thread" || thread.resolved) throw new Error("This thread is no longer open for replies.");
            }
          };
          await d.submit(id, verify, async () => {
            const now = Date.now(), who = asked(p.asks, text);
            const note = target.kind === "reply" ? newReply(target.id, p.me, text, now) : { ...newThread(target.id, p.me, text, now), ...askFor(p.asks, text) };
            if (who && target.kind === "reply") p.asks?.reply(id as ReplyId, target.id, who);
            else if (who) p.asks?.thread(id as ThreadId);
            const entry = await p.room.update(id, note, { ifSeq: 0 });
            const saved = entry?.value;
            if (numberedReceipt(entry, id) && saved?.text === note.text && saved.created === note.created && saved.author?.id === note.author?.id &&
                (note.kind === "thread" ? saved.kind === "thread" && saved.frame === note.frame
                  : saved.kind === "reply" && saved.thread === note.thread)) d.acknowledge(id);
          });
        }} />}
    <div ref={line} class="fb-draft-line">
    {discardVisible && <div class="fb-discard" data-review={discardReview?.text === d.text ? "" : undefined}>
      {discardReview?.text === d.text ? <>
        <p>Discard this unsent draft from this device?</p>
        <Button size="sm" kind="ghost" onClick={(e) => { press("asks", e); confirmDiscard(undefined); }}>Keep draft</Button>
        <Button size="sm" kind="danger" onClick={(e) => {
          if (currentDiscardReview.current !== discardReview || !discardVisible || discardReview?.text !== d.text) return;
          press("discards", e);
          confirmDiscard();
          void d.discard();
        }}>Discard local copy</Button>
      </> : <Button size="sm" kind="ghost" onClick={(e) => { press("asks", e); confirmDiscard(d.text); }}>Discard draft…</Button>}
    </div>}
    {d.cleanupFailed && !p.copyLabel && <Button size="sm" kind="ghost" onClick={d.retryCleanup}>Retry local cleanup</Button>}
    <p class="fb-draft-note" role="status">{d.confirmed ? (kind === "reply" ? "Reply sent." : "Comment sent.") : d.sending
      ? waiting ? "Waiting to send when Canvas reconnects. No need to send it again."
        : "Delivery not confirmed. Mini won't send this comment again from the draft."
      : !d.ready ? (d.readFailed ? "" : "Reading your local draft…") : d.saving ? "Saving on this device…"
        : d.refused ? "This comment was not accepted. Your draft is kept on this device and won't be retried automatically."
          : d.text && !d.problem ? "Draft saved on this device only." : p.checkingCopy && !d.text ? "No saved reply on this device." : ""}</p>
    </div>
  </>;
}

function ThreadItem(p: {
  view: ThreadView; readVisit: object; overview: boolean; frameName(id: ShapeId): string; me: Author; readOnly: boolean; roomFull: boolean; replying: boolean;
  localReply?: { room: FeedbackRoom; storage: { kv: Kv; workspace: string } };
  resolutionPending: boolean; resolutionReady: boolean;
  asks?: Asks; tasks?: ThreadTasks; tags?: readonly BoardBot[]; tagStatus?: readonly TagStatus[]; pinned?: string | null;
  localDraft: { text: string } | undefined;
  localSend: ReplySend | undefined;
  onLocalDraft(text: string): void;
  canCheckReply(): boolean; canSend(): boolean; onReplying(on: boolean): void; onReply(text: string): Promise<void>; onResolve(done: boolean, source: EventTarget | null): Promise<void>; onShow(source: EventTarget | null): void;
}) {
  const { view: v } = p;
  const row = useRef<HTMLLIElement>(null);
  const closingFocus = useRef<Element | null>(null);
  const closeReply = () => {
    const active = row.current?.ownerDocument.activeElement;
    closingFocus.current = active?.closest(".chat-compose") && row.current?.contains(active) ? active : null;
    p.onReplying(false);
  };
  useLayoutEffect(() => {
    const from = closingFocus.current;
    closingFocus.current = null;
    const doc = row.current?.ownerDocument;
    if (!p.replying && from && doc && (!doc.activeElement || doc.activeElement === from || doc.activeElement === doc.body)) {
      row.current?.querySelector<HTMLElement>(".fb-reply-trigger, .fb-check-reply")?.focus({ preventScroll: true });
    }
  }, [p.replying]);
  const draft = p.localDraft?.text ?? "";
  const wasReplying = useRef(false);
  const keepOutsideFocus = wasReplying.current;
  useLayoutEffect(() => { wasReplying.current = p.replying; }, [p.replying]);
  const resolvedOnBoard = !!v.value.resolved && !p.resolutionPending;
  const composingReply = useRef<{ field: HTMLTextAreaElement; keep(text: string): void }>();
  const composition = composingReply.current;
  // If a peer closes this thread while the input method still owns the field, keep only the visible local text.
  const interrupted = !p.localReply && p.replying && !p.readOnly && resolvedOnBoard && !v.pending &&
    composition && row.current?.contains(composition.field) ? composition.field.value : null;
  useLayoutEffect(() => {
    if (!composition || composition.field.isConnected || composingReply.current !== composition) return;
    composingReply.current = undefined;
    if (interrupted?.trim() && interrupted !== draft) composition.keep(interrupted);
  });

  // Confirmed peer resolution removes Reply. Keep keyboard position on the thread, not on another action.
  const previousRow = row.current;
  const previousFocus = previousRow?.ownerDocument.activeElement;
  const retiredReply = resolvedOnBoard && !v.pending && previousFocus?.matches(".fb-reply-trigger") &&
    previousRow?.contains(previousFocus) ? previousFocus : null;
  useLayoutEffect(() => {
    if (!retiredReply || retiredReply.isConnected || !previousRow?.isConnected || row.current !== previousRow) return;
    const doc = previousRow.ownerDocument;
    if (!doc.activeElement || doc.activeElement === doc.body || doc.activeElement === retiredReply) {
      previousRow.focus({ preventScroll: true });
    }
  });

  // A frame can go away without its already-shared thread going away. Keep the keyboard with that thread.
  const frameVisit = useRef({ visit: p.readVisit, frame: v.value.frame });
  const doc = previousRow?.ownerDocument;
  const retiredFrameLink = v.orphan && !v.pending && frameVisit.current.visit === p.readVisit &&
    frameVisit.current.frame === v.value.frame && doc?.hasFocus() &&
    previousFocus?.matches(".fb-frame button") && previousRow?.contains(previousFocus) ? previousFocus : null;
  useLayoutEffect(() => {
    frameVisit.current = { visit: p.readVisit, frame: v.value.frame };
    if (!retiredFrameLink || retiredFrameLink.isConnected || !previousRow?.isConnected || row.current !== previousRow ||
        !doc?.hasFocus() || frameHidden(doc) || previousRow.closest("[inert]")) return;
    if (doc.activeElement === doc.body || doc.activeElement === retiredFrameLink) previousRow.focus({ preventScroll: true });
  });

  const localKey = p.localReply && feedbackDraftKey(p.localReply.room, p.me.id, v.id, "reply");
  const editorKey = localKey && p.localReply && JSON.stringify([p.localReply.storage.workspace, localKey]);
  const [checked, setChecked] = useState<{ room: FeedbackRoom; key: string }>();
  const checkingCopy = !!checked && checked.room === p.localReply?.room && checked.key === editorKey;
  const offerCheck = !!editorKey && (checkingCopy || (!p.replying && (p.readOnly || p.roomFull || !!v.value.resolved)));
  const showReply = !checkingCopy && !p.readOnly && !p.roomFull && p.replying && !p.resolutionPending && !v.value.resolved;
  const showSavedReply = !!editorKey && (checkingCopy || (p.replying && !showReply));
  const [openedKey, setOpenedKey] = useState<string>();
  useEffect(() => { if (showReply && editorKey) setOpenedKey(editorKey); }, [showReply, editorKey]);
  // Ask the board (Trail, Labs; AskedMark.tsx): a question from Builder has no author; its header says so instead of a name.
  const name = (a: Author | undefined) => (!a ? ASKED_BY : a.id === p.me.id ? "You" : a.name || "Someone");
  const asked = useQuestionArrival(v.value.fromApp);
  const task = p.tasks?.of(v.id) ?? null, make = !v.value.resolved && !v.pending && !task ? p.tasks?.make : null;
  // The work the comment asked for is finished, so resolving is what is left to do with it.
  const done = task?.is === "made" && task.standing.is === "known" && task.standing.state.done && !v.value.resolved;
  const who = (a: Author) => <><Avatar name={a.name || "?"} size={22} /><span class="chat-who">{name(a)}{isBotAuthor(a) && <> <Pill kind="neutral">{isMyBot(a, p.me) ? "Your bot" : "Bot"}</Pill></>}</span></>;
  return (
    <li ref={row} tabIndex={-1} data-flip-key={v.id} class="fb-thread" {...asked} data-resolved={v.value.resolved && !p.resolutionPending ? "" : undefined} data-orphan={v.orphan ? "" : undefined}>
      {(p.overview || v.orphan) && (
        <div class="fb-frame">
          {v.orphan ? <Pill kind="warn" icon="warn">Frame removed</Pill> : <Button size="sm" kind="ghost" class="flush" onClick={e => p.onShow(e.currentTarget)}>{p.frameName(v.value.frame)}</Button>}
        </div>
      )}
      <div class="chat-msg">
        <div class="chat-meta fb-by">{v.value.author ? who(v.value.author) : <QuestionFrom />}<time dateTime={new Date(v.value.created).toISOString()}>{when(v.value.created)}</time></div>
        {p.pinned && <p class="fb-on">On {p.pinned}</p>}
        <p class="chat-body">{v.value.text}</p>
      </div>
      {/* Closing the loop (Trail, Labs): dealt with in Builder. Not a resolution. */}
      <ChangedMark mark={v.value.changed} />
      {v.replies.length > 0 && (
        <ol class="fb-replies" aria-label={v.replies.length === 1 ? "1 reply" : `${v.replies.length} replies`}>
          {v.replies.map((r) => (
            <li key={r.id} class="chat-msg">
              <div class="chat-meta fb-by">{who(r.value.author)}<time dateTime={new Date(r.value.created).toISOString()}>{when(r.value.created)}</time></div>
              <p class="chat-body">{r.value.text}</p>
            </li>
          ))}
        </ol>
      )}
      {p.asks && <AskLine asks={p.asks} view={v} readOnly={p.readOnly} />}
      {task && <div class="fb-task">
        <Icon name="kanban" size={13} />
        {task.is === "making" ? <span>{task.name === "You" ? "You are" : `${task.name} is`} making a task from this</span>
          : <><span>{done ? <span class="fb-task-done">Task done</span> : <TaskStand standing={task.standing} was="Task" />}</span><Button size="sm" kind="ghost" label={`Open the task made from ${name(v.value.author) === "You" ? "your" : `${name(v.value.author)}’s`} comment`} onClick={task.open}>Open</Button></>}
      </div>}
      {p.tagStatus?.map((s) => <p key={s.key} class="fb-tagstatus" role="status" data-kind={s.kind}>{statusLine(s)}</p>)}
      {p.resolutionPending ? <p class="fb-resolved" role="status">Waiting for Canvas to confirm this thread.</p>
        : v.value.resolved && <p class="fb-resolved"><Pill kind="ok" icon="check">Resolved by {v.value.resolved.by.id === p.me.id ? "you" : name(v.value.resolved.by)}</Pill></p>}
      {(!p.readOnly || offerCheck) && (
        <div class="fb-actions">
          {!p.readOnly && !v.value.resolved && !p.replying && !checkingCopy && <Button size="sm" kind="ghost" class="flush fb-reply-trigger" disabled={p.resolutionPending || p.roomFull} onClick={() => p.onReplying(true)}>Reply</Button>}
          {!p.readOnly && make && !p.replying && !checkingCopy && <Button size="sm" kind="ghost" class="fb-quiet" onClick={() => make(v)}>Make a task…</Button>}
          {/* Reply is the row's one visible action; Resolve shows on hover or focus. Reopen, on a resolved thread, is always shown. */}
          {!p.readOnly && <Button size="sm" kind="ghost" class={v.value.resolved || done ? "fb-resolve" : "fb-resolve fb-quiet"} disabled={!p.resolutionReady || p.resolutionPending} onClick={event => void p.onResolve(!v.value.resolved, event.currentTarget)}>{v.value.resolved ? "Reopen" : "Resolve"}</Button>}
          {offerCheck && <Button size="sm" kind="ghost" class="flush fb-check-reply" aria-expanded={checkingCopy} onClick={() => {
            if (checkingCopy) setChecked(undefined);
            else if (p.canCheckReply() && editorKey && p.localReply) setChecked({ room: p.localReply.room, key: editorKey });
          }}>{checkingCopy ? "Hide saved reply" : "Check saved reply"}</Button>}
        </div>
      )}
      {!editorKey && resolvedOnBoard && !p.replying && !p.localSend && draft.trim() && (
        <details class="chat-note">
          <summary class="fb-check-reply">View unsent reply</summary>
          <label class="chat-input">Unsent reply to {name(v.value.author)}
            <textarea class="inp" rows={2} value={draft} readOnly />
          </label>
        </details>
      )}
      {editorKey && localKey && p.localReply
        ? (showReply || showSavedReply || openedKey === editorKey) && <SavedFeedbackComposer key={editorKey} storageKey={localKey}
            storage={p.localReply.storage} room={p.localReply.room} target={{ kind: "reply", id: v.id }} me={p.me} canSend={p.canSend} {...(p.tags ? { tags: p.tags } : {})} {...(p.asks ? { asks: p.asks } : {})}
            visible={showReply || showSavedReply} label={`Reply to ${name(v.value.author)}`}
            copyLabel={showSavedReply ? `Saved reply to ${name(v.value.author)}` : undefined} checkingCopy={checkingCopy}
            {...(!checkingCopy ? { onCancel: closeReply } : {})} />
        : showReply ? <Composer {...(p.tags ? { tags: p.tags } : {})} {...(p.asks ? { asks: p.asks } : {})} label={`Reply to ${name(v.value.author)}`} draft={draft}
            setDraft={p.onLocalDraft} onComposition={(field, active) => {
              if (active) composingReply.current = { field, keep: p.onLocalDraft };
              else if (composingReply.current?.field === field) composingReply.current = undefined;
            }} pending={!!p.localSend} pendingText={p.localSend?.waiting ? "Waiting for Canvas to confirm this reply…" : undefined}
            submit="Reply" autoFocus keepOutsideFocus={keepOutsideFocus}
            onCancel={closeReply} onSubmit={p.onReply} /> : p.replying && (p.roomFull || resolvedOnBoard) && draft && <div class="chat-compose">
              <label class="chat-input">{p.localSend ? "Private reply to " : "Unsent reply to "}{name(v.value.author)}<textarea class="inp" rows={2} value={draft} readOnly /></label>
              {resolvedOnBoard && <p class="chat-note" role="status">This thread is resolved. You can copy your text, but it can’t be sent while the thread is closed.</p>}
              <Button size="sm" kind="ghost" onClick={closeReply}>Close reply</Button>
            </div>}
      {!editorKey && p.localSend?.waiting && (!showReply || p.localDraft !== p.localSend.draft) && <div class="chat-compose">
        {!showReply && <p class="chat-note" role="status">Waiting for Canvas to confirm this reply…</p>}
        <label class="chat-input">Reply awaiting confirmation
          <textarea class="inp" aria-label="Reply awaiting confirmation" rows={2} value={p.localSend.draft.text} readOnly />
        </label>
      </div>}
    </li>
  );
}

function Composer(p: {
  label: string; draft: string; setDraft(s: string): void; submit: string; onSubmit(text: string): Promise<void>;
  readOnly?: boolean; pending?: boolean; pendingText?: string | undefined; onCancel?(): void; cancelLabel?: string; autoFocus?: boolean; keepOutsideFocus?: boolean; inputRef?: { current: HTMLTextAreaElement | null };
  onComposition?(field: HTMLTextAreaElement, active: boolean): void;
  /** Bots this board can tag (Labs): typing `@` lists them. */
  tags?: readonly BoardBot[];
  /** People who can be asked to look: the same list, before the bots. */
  asks?: Asks;
}) {
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, renderActive] = useState<{ key: string; draft: string; caret: number } | null>(null);
  const selection = useRef(active);
  const setActive = (next: typeof active) => { selection.current = next; renderActive(next); };
  const pickedFrom = useRef<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const lastDismissed = useRef<string | null>(null);
  const submitting = useRef(false);
  const composing = useRef(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = p.inputRef ?? own;
  useEffect(() => {
    const field = ref.current;
    if (!field || !p.autoFocus) return;
    const { activeElement, body } = field.ownerDocument;
    if (p.keepOutsideFocus && activeElement && activeElement !== body && !field.closest(".fb-thread")?.contains(activeElement)) return;
    field.focus();
  }, []);
  const { asks } = p, ask = askIn(asks, p.draft), hold = ask === "reading" || (!!ask && !asks?.online);
  const names = !!asks && !p.readOnly && p.draft.includes("@");
  useEffect(() => { if (names && asks?.people === null) asks.load(); }, [names, asks?.people]);
  const choices = p.readOnly ? null : whoChoices(p.tags, asks?.people, p.draft, caret);
  const listed = choices && dismissed !== `${choices.at.start}:${p.draft}` ? choices : null;
  const selected = (value: typeof active) => value?.draft === p.draft && value.caret === caret ? value : null;
  const highlight = selected(active);
  const highlightedIndex = highlight ? listed?.list.findIndex(b => b.key === highlight.key) ?? -1 : 0;
  const at = (e: Event) => {
    const position = (e.currentTarget as HTMLTextAreaElement).selectionStart ?? 0;
    if (selection.current && selection.current.caret !== position) setActive(null);
    setCaret(position);
  };
  const pickTag = (b: Choice) => {
    if (composing.current || !listed || lastDismissed.current === `${listed.at.start}:${p.draft}` ||
        pickedFrom.current === p.draft || ref.current?.value !== p.draft) return;
    pickedFrom.current = p.draft;
    const next = insertChoice(p.draft, listed.at, b);
    p.setDraft(next.text);
    setCaret(next.caret);
    setActive(null);
    queueMicrotask(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(next.caret, next.caret); } });
  };
  // "Ask someone" types the "@" for them: the list that opens is the same one.
  const askSomeone = () => {
    const el = ref.current;
    if (!el || composing.current || el.value !== p.draft) return;
    const before = p.draft.slice(0, el.selectionStart ?? p.draft.length), typed = `${before}${!before || /\s$/.test(before) ? "" : " "}@`;
    p.setDraft(typed + p.draft.slice(before.length));
    setCaret(typed.length);
    setDismissed(null);
    asks?.load();
    queueMicrotask(() => { const f = ref.current; if (f) { f.focus(); f.setSelectionRange(typed.length, typed.length); } });
  };
  const go = async () => {
    const text = p.draft.trim();
    if (hold || composing.current || p.readOnly || p.pending || submitting.current || pickedFrom.current === p.draft ||
        ref.current?.value !== p.draft || textProblem(text)) return;
    submitting.current = true;
    setBusy(true);
    try { await p.onSubmit(text); } finally { submitting.current = false; setBusy(false); }
  };
  return (
    <form class="chat-compose" aria-label={p.label} onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <div class="chat-input">
        {listed && <WhoList list={listed.list} active={highlightedIndex} onPick={pickTag} />}
        <textarea ref={ref} class="inp" rows={2} aria-label={p.label} placeholder={p.submit === "Reply" ? "Write a reply" : p.label} value={p.draft} readOnly={p.readOnly} maxLength={MAX_COMMENT}
          onInput={(e) => { pickedFrom.current = null; p.setDraft(e.currentTarget.value); at(e); setActive(null); }}
          onKeyUp={at} onClick={at}
          onCompositionStart={e => { composing.current = true; p.onComposition?.(e.currentTarget, true); }}
          onCompositionEnd={e => { composing.current = false; p.onComposition?.(e.currentTarget, false); }}
          onKeyDown={(e) => {
            if (composing.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
            if (listed) {
              if (e.key === "Tab" && e.shiftKey) {
                setActive(null);
                lastDismissed.current = `${listed.at.start}:${p.draft}`;
                setDismissed(lastDismissed.current);
                return;
              }
              const n = listed.list.length;
              const explicit = selected(selection.current);
              const index = explicit ? listed.list.findIndex(b => b.key === explicit.key) : 0;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next = index < 0 ? (e.key === "ArrowDown" ? 0 : n - 1) : (index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
                const bot = listed.list[next];
                if (bot) setActive({ key: bot.key, draft: p.draft, caret });
                return;
              }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                e.preventDefault();
                const bot = listed.list[index];
                if (bot && !e.repeat) pickTag(bot);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) { setActive(null); lastDismissed.current = `${listed.at.start}:${p.draft}`; setDismissed(lastDismissed.current); }
                return;
              }
            }
            if (!p.readOnly && selected(selection.current)) {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) setActive(null); return; }
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); return; }
            }
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) void go(); }
            else if (e.key === "Escape" && p.onCancel) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) p.onCancel(); }
          }} />
      </div>
      {asks && !p.readOnly && <AskNote asks={asks} ask={ask} text={p.draft} />}
      {asks && !p.readOnly && !p.pending && !ask && !listed && <Button size="sm" kind="ghost" class="flush fb-ask-someone" icon="user" onClick={askSomeone}>Ask someone</Button>}
      {p.onCancel && <Button size="sm" kind="ghost" class="flush" onClick={p.onCancel}>{p.cancelLabel ?? "Cancel"}</Button>}
      {p.pending && <span role="status">{p.pendingText ?? (p.submit === "Comment" ? "Sending comment…" : "Sending reply…")}</span>}
      <Button type="submit" kind="primary" size="sm" class={ask && ask !== "reading" ? "fb-ask-send" : undefined} disabled={p.readOnly || p.pending || busy || hold || !p.draft.trim()}>{ask && ask !== "reading" ? <span class="ell">Ask {ask.who.person.name}</span> : p.submit}</Button>
    </form>
  );
}
