// Review round's next version, wired to the engine: the board's versions room, the one draft this device is waiting on,
// and placing a draft. Placing is the only step that writes, and it writes three things in order: the new frame and its
// shapes (one undoable canvas change), the round's record in the versions room, then a receipt in each answered thread.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import type { CanvasRoom } from "./collab";
import type { EditConfirmation } from "./edits";
import { newReply, noteId, type Author, type Note, type ReviewRevision, type ThreadId } from "./feedback";
import { isBox, type Doc, type DocOp, type ShapeId, type Tree } from "./model";
import {
  AGENT_ASK, VERSIONS_ROOM, frameLabel, miniAuthor, newVersion, parseProposal, receiptText, roomFits, validVersion,
  versionId, versionLabel, versionOps, type Brief, type Proposal, type Version, type VersionId,
} from "./nextVersion";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export type VersionsRoom = CollabRoom<Version, never>;

/** The board's versions room: same scope and members as the board, opened only while the lab is on. */
export function useVersionsRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null, on: boolean): {
  room: VersionsRoom | null; error: string | null; retry?: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const source = useMemo(() => on && collab && canvas ? { collab, canvas, retrying: false } : null, [collab, canvas, on, attempt]);
  const active = useRef(source);
  active.current = source;
  const [result, setResult] = useState<{ source: NonNullable<typeof source>; room: VersionsRoom | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!source) return;
    let live = true, opened: VersionsRoom | null = null;
    const current = () => live && active.current === source;
    source.collab.room<Version, never>(VERSIONS_ROOM, { validate: validVersion, presenceMs: 0, notifySetConfirmation: true }).then(
      (r) => { if (current()) { opened = r; setResult({ source, room: r, error: null }); } else r.close(); },
      (e) => { if (current()) setResult({ source, room: null, error: `Versions could not be opened: ${explain(e)}` }); },
    );
    return () => {
      live = false;
      if (active.current === source) active.current = null;
      opened?.close();
    };
  }, [source]);
  // No render of another board or attempt may return the old room or its error.
  const shown = result?.source === source ? result : null;
  const retry = source && shown?.error ? () => {
    if (active.current !== source || source.retrying || source.canvas.status === "closed" || source.canvas.status === "access-removed") return;
    source.retrying = true;
    setAttempt(n => n + 1);
  } : undefined;
  return { room: shown?.room ?? null, error: shown?.error ?? null, ...(retry ? { retry } : {}) };
}

export type Draft =
  | { frame: ShapeId; status: "drafting" }
  | { frame: ShapeId; status: "ready"; proposal: Proposal }
  | { frame: ShapeId; status: "problem"; problem: string };

/** What `agent.ask.v1` sends back, read defensively. */
export function readAnswer(raw: unknown): { text: string; status?: string } {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return { text: typeof r.text === "string" ? r.text : "", ...(typeof r.status === "string" ? { status: r.status } : {}) };
}

/**
 * Ask the agent for the next version: read mode and plan mode, so the run changes nothing whatever the comments say, and
 * one step, since it needs no tools. Its answer is checked against the doc as it is when the answer arrives.
 */
export async function askForVersion(call: (action: string, input: unknown) => Promise<unknown>, brief: Brief, read: () => Doc): Promise<Draft> {
  try {
    const out = readAnswer(await call(AGENT_ASK, { prompt: brief.prompt, mode: "read", interactionMode: "plan", maxSteps: 1 }));
    if (!out.text.trim()) {
      const why = out.status && out.status !== "completed" ? ` (the run ended as ${out.status.replace(/_/g, " ")})` : "";
      return { frame: brief.frame, status: "problem", problem: `Mini's agent gave no answer${why}. Try again.` };
    }
    const r = parseProposal(out.text, brief, read());
    return "problem" in r ? { frame: brief.frame, status: "problem", problem: r.problem } : { frame: brief.frame, status: "ready", proposal: r.proposal };
  } catch (e) {
    return { frame: brief.frame, status: "problem", problem: `Mini's agent could not be asked: ${explain(e)}` };
  }
}

/** Local draft and placement state belong to one opening of a board, not to a frame ID. */
export function useNextVersion(call: (action: string, input: unknown) => Promise<unknown>, board?: object | null) {
  const session = useMemo(() => ({ draft: null as Draft | null, ask: null as object | null, placing: false, generation: 0 }), [board]);
  const active = useRef<typeof session | null>(session);
  active.current = session;
  useLayoutEffect(() => () => {
    if (active.current === session) active.current = null;
  }, [session]);
  const [, redraw] = useState(0);
  const paint = () => redraw(n => n + 1);
  const reviewedGeneration = session.generation;
  const current = () => active.current === session && session.generation === reviewedGeneration;
  const start = (brief: Brief, read: () => Doc) => {
    if (!current() || session.ask || session.placing) return;
    const request = {};
    session.ask = request;
    session.draft = { frame: brief.frame, status: "drafting" };
    paint();
    void askForVersion(call, brief, read).then((d) => {
      if (!current() || session.ask !== request) return;
      session.ask = null;
      session.draft = d;
      paint();
    });
  };
  const clear = () => {
    session.ask = null;
    session.draft = null;
    paint();
  };
  const discard = () => { if (current()) clear(); };
  const discardReviewed = (review: Draft) => {
    if (current() && review.status === "ready" && session.draft === review && !session.placing) clear();
  };
  const retire = () => {
    if (active.current !== session) return;
    // The SDK can replace this board while keeping the same room handle and shape IDs.
    session.generation++;
    clear();
  };
  const place = async (review: Draft, run: () => ReturnType<typeof placeVersion>) => {
    if (!current() || review.status !== "ready" || session.draft !== review || session.placing) return;
    session.placing = true;
    paint();
    try {
      const result = await run();
      if (!current() || session.draft !== review) return;
      if ("frame" in result) discard();
      else if (result.unconfirmed) session.draft = { frame: review.frame, status: "problem", problem: result.problem };
      return result;
    } finally {
      session.placing = false;
      if (active.current === session) paint();
    }
  };
  return { draft: session.draft, start, discard, discardReviewed, retire, place, placing: session.placing };
}

export interface PlaceDeps {
  doc: Doc; tree: Tree; proposal: Proposal; me: Author; now: number;
  /** The round the frame being answered is (1 for a frame no round made). */
  round: number;
  nextId(): ShapeId;
  /** Writes canvas ops as one undoable change and waits for all its confirmations. */
  commit(ops: DocOp[]): Promise<EditConfirmation>;
  /** How many shapes the board holds now. */
  count: number;
  versions: Pick<VersionsRoom, "update" | "readOnly"> | null;
  /** The board placement may confirm after the reviewed version room was replaced. */
  lineageCurrent?(): boolean;
  /** Recheck whether the current live board has lost the newly placed frame. */
  destinationUnavailable?(destination: ShapeId): boolean;
  feedback: Pick<CollabRoom<Note, never>, "update" | "readOnly"> | null;
  /** Check the current original thread and the placed destination immediately before an automatic receipt. */
  receiptBlocked?(thread: ThreadId, destination: ShapeId): "original" | "destination" | "resolved" | undefined;
  /** Recheck the exact live board, version record and thread just before adding link metadata. */
  canLinkReply?(revision: ReviewRevision, seq: number, thread: ThreadId): boolean;
  rand?: () => VersionId;
  replyId?: () => `r:${string}`;
}

/** Place a draft: the frame beside the original, its record, then the receipts. Returns the new frame or why it could not. */
export async function placeVersion(d: PlaceDeps): Promise<{ frame: ShapeId; receipts: number; problem?: string } | { problem: string; unconfirmed?: true }> {
  const old = d.doc.get(d.proposal.frame);
  if (!isBox(old) || old.kind !== "frame") return { problem: "The frame this version answers was removed." };
  if (!roomFits(d.count, d.proposal.shapes.length + 1)) return { problem: "This canvas is too full to hold another version. Delete some shapes first." };
  const label = versionLabel(frameLabel(old), d.round + 1);
  const made = versionOps(d.doc, d.tree, d.proposal, label, d.nextId);
  const placement = made && await d.commit(made.ops);
  if (!made || placement === "not-started") return { problem: "The next version could not be placed: your access to this canvas may be view only." };
  if (placement !== "confirmed") return { unconfirmed: true,
    problem: "Mini could not confirm the whole next version, so its history record and comment receipts were not shared. Check the board before placing another version." };
  const late: string[] = [];
  const pending: string[] = [];
  const history = "its place in version history";
  let historyUnconfirmed = false;
  const lineageRetired = !!d.versions && d.lineageCurrent?.() === false;
  let confirmed: { revision: ReviewRevision; seq: number; answered: readonly ThreadId[] } | undefined;
  if (!lineageRetired && d.versions && !d.versions.readOnly) {
    try {
      const id = (d.rand ?? versionId)();
      const record = newVersion(made.frame, d.proposal.frame, d.me, d.now, d.proposal, made.from);
      const saved = await d.versions.update(id, record, { ifSeq: 0 });
      if (saved.pending) pending.push(history);
      else if (saved.id === id && Number.isSafeInteger(saved.seq) && saved.seq > 0 && saved.by === d.me.id &&
          validVersion(id, saved.value) === null && saved.value.of === record.of && saved.value.frame === record.frame &&
          saved.value.by.id === record.by.id && saved.value.at === record.at) {
        confirmed = { revision: { version: id, source: record.of, target: record.frame }, seq: saved.seq, answered: saved.value.answered };
      } else historyUnconfirmed = true;
    } catch { late.push(history); }
  } else if (!lineageRetired) late.push(history);
  let receipts = 0, pendingReceipts = 0, unconfirmedReceipts = 0, retiredReceipts = 0, resolvedReceipts = 0, unavailableDestination = 0;
  if (d.feedback && !d.feedback.readOnly) {
    const author = miniAuthor(d.me);
    for (const a of d.proposal.answers) {
      try {
        const thread = a.thread as ThreadId;
        const blocked = d.receiptBlocked?.(thread, made.frame);
        if (blocked === "original") { retiredReceipts++; continue; }
        if (blocked === "destination") { unavailableDestination++; continue; }
        if (blocked === "resolved") { resolvedReceipts++; continue; }
        const note = newReply(thread, author, receiptText(a, label), d.now);
        if (confirmed?.answered.includes(thread) && d.canLinkReply?.(confirmed.revision, confirmed.seq, thread)) {
          note.reviewRevision = confirmed.revision;
        }
        const id = (d.replyId ?? (() => noteId("r")))();
        const saved = await d.feedback.update(id, note);
        const reply = saved?.value;
        if (saved?.pending) pendingReceipts++;
        else if (saved?.id === id && Number.isSafeInteger(saved.seq) && saved.seq > 0 && saved.by === d.me.id &&
            reply?.kind === "reply" && reply.thread === note.thread && reply.author.id === author.id &&
            reply.text === note.text && reply.created === note.created &&
            reply.reviewRevision?.version === note.reviewRevision?.version &&
            reply.reviewRevision?.source === note.reviewRevision?.source &&
            reply.reviewRevision?.target === note.reviewRevision?.target) receipts++;
        else unconfirmedReceipts++;
      } catch { /* counted below */ }
    }
  }
  const failedReceipts = d.proposal.answers.length - receipts - pendingReceipts - unconfirmedReceipts - retiredReceipts - resolvedReceipts - unavailableDestination;
  const receiptCount = (count: number) => `${count} comment receipt${count === 1 ? "" : "s"}`;
  if (pendingReceipts) pending.push(receiptCount(pendingReceipts));
  if (failedReceipts) late.push(receiptCount(failedReceipts));
  const notes = [
    ...(historyUnconfirmed ? [`Could not confirm ${history}.`] : []),
    ...(unconfirmedReceipts ? [`Could not confirm ${receiptCount(unconfirmedReceipts)}.`] : []),
    ...(retiredReceipts ? [`Skipped ${receiptCount(retiredReceipts)} because the original feedback was no longer available.`] : []),
    ...(resolvedReceipts ? [`Skipped ${receiptCount(resolvedReceipts)} because the original ${resolvedReceipts === 1 ? "thread was" : "threads were"} already resolved.`] : []),
    ...(unavailableDestination ? [`Skipped ${receiptCount(unavailableDestination)} because the new version frame could not be confirmed.`] : []),
    ...(pending.length ? [`Waiting for confirmation: ${pending.join(" and ")}.`] : []),
    ...(late.length ? [`Could not save ${late.join(" and ")}.`] : []),
  ];
  const destinationGone = unavailableDestination > 0 || d.destinationUnavailable?.(made.frame) === true;
  const place = destinationGone ? "The new version frame is no longer available." : "The version is on this board.";
  const summary = !lineageRetired ? place : destinationGone
    ? `${place} Its version record was not saved because version history changed.`
    : "Canvas confirmed the new frame placement, but did not save its version record because version history changed.";
  return { frame: made.frame, receipts, ...(notes.length || lineageRetired || destinationGone ? { problem: [summary, ...notes].join(" ") } : {}) };
}
