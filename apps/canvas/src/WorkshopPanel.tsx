// The canvas's workshop panel: one facilitated flow (workshop.ts) in the `canvas-workshop` room beside the canvas,
// laid out as a list so adding an idea and voting need no dragging. Stages: ideas (drafts stay on each device) →
// review and vote (drafts revealed) → decide (results frozen) → published (a Teamboard decision and its follow-ups).
// Whoever starts a workshop facilitates it: only their own writes move it on or publish it (workshop.ts ignores a
// stage change anyone else writes, so hiding the controls here is a courtesy, not the guard). View-only members follow
// along and are told why they cannot add or vote.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isCollabPermissionError, mini, type Kv } from "@mini/sdk";
import { Button, DateInput, Dialog, ErrorNote, frameHidden, IconButton, Pill, Radio, Spinner, useKeepFocus, useListMotion, LinkButton, type CollabRoomState } from "@mini/kit";
import {
  LIMITS, STAGES, STAGE_NAME, advance, ballotId, ballots, decisionProblem, hasPendingVoteEntries, ideaId, ideaProblem, newId, newSession, nextStage, ownSession,
  published, publishing, readSession, sessionId, toggleVote, validEntry, visibleIdeas,
  type Decision, type FollowUp, type Person, type Session, type Stored, type WorkshopEntry,
} from "./workshop";
import { boardBase, changeDrafts, checkPublication, discardCurrentDrafts, discardEarlierDraft, draftKey, loadDrafts, loadEarlierDrafts, publishDecision, requireWorkshopPublication, revealDrafts, type Draft, type PortalRequest, type PublishResult } from "./workshopIo";
import { useSettlePicked } from "./settlePicked";
import { useWorkshopRoom, type WorkshopRoom } from "./panelHooks";
import { readCountedBallot, workshopCloseSnapshot, workshopRoomPath, workshopSeal } from "./workshopClose";
import { EarlierWorkshopOutcomes } from "./EarlierWorkshopOutcomes";
import { openTask, standing, taskPlace, useBoardReads } from "./boardTasks";
import { TaskStand } from "./TaskMark";
import { usePanelLeaves } from "./panelLeaves";
import type { CollabScope } from "@mini/types";
export { useWorkshopRoom, type WorkshopRoom };

/** Everything is an entry (see workshop.ts for why the arrangement is not used). */
export type WorkshopState = CollabRoomState<WorkshopEntry, never>;

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export interface WorkshopProps {
  room: WorkshopRoom | null;
  state: WorkshopState;
  error: string | null;
  onRetryOpen?: (() => void) | undefined;
  me: Person;
  /** Who can own a follow-up: the people on the board now, and everyone who shared an idea. */
  people: readonly Person[];
  /** This device's app storage, for drafts. */
  kv: Kv | undefined;
  storageWorkspace: string | undefined;
  /** `portal.api` as the signed-in person, for publishing. */
  request: PortalRequest | undefined;
  roomRequest?: PortalRequest;
  readScope?: () => CollabScope | undefined;
  /** Route other local panel controls through the same close review as the header. */
  closeRequest?: { current?: ((after: () => void) => void) | undefined };
  onClose(): void;
}

/** Anyone who may write the shared board can start a workshop when none is running. */
export const canStart = (room: WorkshopRoom | null) => !!room && room.capabilities.canWrite && !room.capabilities.isPersonal;
/** Only the person who started this workshop runs it. Others are offered nothing, and their writes would not count. */
export const canFacilitate = (room: WorkshopRoom | null, session: Session | null, me: Person) =>
  canStart(room) && !!session && session.facilitator.id === me.id;
/**
 * Whoever started a workshop may end it before anything is decided, and so may whoever runs this place, for one whose facilitator has
 * left: until it is over nobody can start another. The portal keeps the same rule for the entry, and takes none out once it closed the vote.
 */
export const canEnd = (room: WorkshopRoom | null, session: Session | null, me: Person) =>
  canStart(room) && !!session && session.stage !== "published" && !session.publication && session.voteCloseSeal === undefined &&
  (session.facilitator.id === me.id || ["owner", "admin", "manager"].includes(room?.scope.role ?? ""));

type DecisionFields = { idea: string; title: string; rationale: string; review: string; rows: FollowUpRow[] };
type DecisionCloseDraft = { room: WorkshopRoom; session: string; fields: DecisionFields };

const matchesDecision = (form: DecisionFields, saved: Decision) =>
  form.idea === saved.idea && form.title.trim() === saved.title && form.rationale.trim() === saved.rationale &&
  (form.review || null) === saved.review && form.rows.length === saved.followUps.length &&
  form.rows.every((row, i) => {
    const task = saved.followUps[i];
    return row.title.trim() === task.title && row.assignee === task.assignee.id && (row.due || null) === task.due;
  });

/** Inside a part whose buttons come and go: when the one with the keyboard goes, the nearest one left takes it. */
function KeepsKeys({ of }: { of: RefObject<HTMLElement> }) { useKeepFocus(of); return null; }
/** Whether focus is on nothing a person can use: on the page itself, or on a control that is turned off. */
const keysFree = () => document.hasFocus() && !frameHidden(document) &&
  (!document.activeElement || document.activeElement === document.body || document.activeElement.matches(":disabled"));

export function WorkshopPanel(p: WorkshopProps) {
  return <WorkshopPane key={JSON.stringify([p.room?.scope.key, p.storageWorkspace, p.me.id])} {...p} />;
}

/** The Board receipt and the shared workshop marker are separate: a local overlay cannot open the next round. */
function publicationUnconfirmed(session: Session | null, entries: readonly Stored<unknown>[]): boolean {
  if (session?.stage !== "published") return false;
  const marker = entries.find(row => row.id === sessionId(session.facilitator.id) && ownSession(row)?.id === session.id);
  return !marker || !!marker.pending || !Number.isSafeInteger(marker.seq) || marker.seq <= 0;
}

function WorkshopPane(p: WorkshopProps) {
  const { room, state, me } = p;
  const accessEnded = state.status === "access-removed" || state.status === "closed";
  const workshopVisible = !!room && !p.error && room.capabilities.canRead && (state.status === "live" || state.status === "offline");
  const visibleNow = useRef(false), leaves = usePanelLeaves<HTMLElement>();
  visibleNow.current = workshopVisible;
  const session = readSession(state.entries);
  const localDraftKey = session && room?.scope.self?.id === me.id ? draftKey(session.id, room.scope.key, me.id) : undefined;
  const facilitator = canFacilitate(room, session, me);
  const waitingForPublication = publicationUnconfirmed(session, state.entries);
  const starter = canStart(room) && (!session || (session.stage === "published" && !waitingForPublication));
  const readOnly = !room || state.readOnly;
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [startDraft, setStartDraft] = useState("");
  const starting = useRef(false);
  const [submittingStart, setSubmittingStart] = useState(false);
  const [queuedStart, setQueuedStart] = useState<{ room: WorkshopRoom; id: string; title: string }>();
  // A queued SDK start can outlive the submit promise, or be seen when another pane opens the room.
  const pendingSession = session?.stage === "collect" &&
    state.entries.some(e => e.id === sessionId(session.facilitator.id) && "pending" in e && e.pending);
  const waitingForStart = submittingStart || queuedStart?.room === room || pendingSession;

  const closed = useRef(false);
  const isOpen = () => !closed.current && visibleNow.current && (room?.status === "live" || room?.status === "offline") && room.capabilities.canRead;
  const voting = useRef<HTMLElement>(null);
  const results = useRef<HTMLHeadingElement>(null);
  const previousVote = useRef<{ room: WorkshopRoom; session: string; scope: string; role: CollabScope["role"]; actor: string }>();
  const previous = previousVote.current;
  const doc = voting.current?.ownerDocument;
  const focused = doc?.hasFocus() ? doc.activeElement : null;
  // A facilitator can close voting while a participant is still on a vote control.
  const moveToResults = room && session?.stage === "decide" && previous?.room === room &&
    previous.session === session.id && previous.scope === room.scope.key && previous.role === room.scope.role &&
    previous.actor === me.id && room.scope.self?.id === previous.actor && !!focused && voting.current?.contains(focused);
  useLayoutEffect(() => {
    previousVote.current = room && workshopVisible && state.status === "live" && session?.stage === "vote" && room.scope.self?.id === me.id
      ? { room, session: session.id, scope: room.scope.key, role: room.scope.role, actor: me.id } : undefined;
    const heading = results.current;
    if (!moveToResults || !room || !session || !doc || !focused || focused.isConnected || !heading?.isConnected ||
      !doc.hasFocus() || heading.ownerDocument !== doc || doc.activeElement !== doc.body || !isOpen() || room.status !== "live" ||
      room.scope.self?.id !== previous?.actor || room.scope.role !== previous?.role || room.scope.key !== previous?.scope) return;
    const row = room.get(sessionId(session.facilitator.id));
    const frozen = row && !row.pending && Number.isSafeInteger(row.seq) && row.seq > 0 ? ownSession(row) : undefined;
    if (frozen?.id === session.id && frozen.stage === "decide") heading.focus();
  });
  const unfinishedTitle = useRef<HTMLInputElement>(null);
  const titleCopy = useRef<HTMLTextAreaElement>(null);
  const starterOwner = useRef<{ room: WorkshopRoom; scope: string; actor: string; role: CollabScope["role"] }>();
  const previousStarter = starterOwner.current;
  const titleBefore = unfinishedTitle.current, titleDoc = titleBefore?.ownerDocument;
  const selectedTitle = titleBefore && titleDoc?.hasFocus() && !frameHidden(titleDoc) && titleDoc.activeElement === titleBefore &&
    titleBefore.value === startDraft && startDraft.trim().length > 0 && titleBefore.selectionStart !== null && titleBefore.selectionEnd !== null
    ? { start: titleBefore.selectionStart, end: titleBefore.selectionEnd, direction: titleBefore.selectionDirection ?? undefined } : null;
  useLayoutEffect(() => {
    starterOwner.current = room && workshopVisible && state.status === "live" && starter && !readOnly && room.scope.self?.id === me.id
      ? { room, scope: room.scope.key, role: room.scope.role, actor: me.id } : undefined;
    const copy = titleCopy.current;
    // Another facilitator can take the starter away without taking the local unsent title. Keep its own keyboard selection.
    if (!selectedTitle || !titleDoc || !titleBefore || titleBefore.isConnected || !copy?.isConnected || copy.ownerDocument !== titleDoc ||
        copy.value !== startDraft || !titleDoc.hasFocus() || frameHidden(titleDoc) || titleDoc.activeElement !== titleDoc.body ||
        !room || room !== previousStarter?.room || room.scope.key !== previousStarter.scope || room.scope.role !== previousStarter.role ||
        me.id !== previousStarter.actor || room.scope.self?.id !== previousStarter.actor || !isOpen() || room.status !== "live" ||
        !session || session.stage !== "collect" || session.facilitator.id === me.id || starter || waitingForStart) return;
    const entry = room.get(sessionId(session.facilitator.id));
    const current = entry && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0 ? ownSession(entry) : null;
    if (current?.id !== session.id || current.stage !== "collect") return;
    copy.focus({ preventScroll: true });
    if (titleDoc.activeElement === copy) copy.setSelectionRange(selectedTitle.start, selectedTitle.end, selectedTitle.direction);
  });
  const unfinishedIdea = useRef<HTMLTextAreaElement>(null);
  // This pane alone keeps the form after Decide unmounts, for the exact open workshop and author.
  const unfinishedDecision = useMemo<{ current?: DecisionCloseDraft }>(() => ({}), [room, session?.id, me.id]);
  const closeScope = useRef({ room, session: session?.id });
  closeScope.current = { room, session: session?.id };
  type CloseReview = { room: WorkshopRoom; session: string | undefined; title: string | undefined; after: () => void } &
    ({ kind: "idea"; field: HTMLTextAreaElement; text: string } | { kind: "decision"; draft: DecisionCloseDraft } | { kind: "title" });
  const [closeReview, showCloseReview] = useState<CloseReview>();
  const closeIntent = useRef<CloseReview>();
  const clearCloseReview = () => { closeIntent.current = undefined; showCloseReview(undefined); };
  const closeNow = (after: () => void) => {
    if (closed.current) return;
    closed.current = true;
    after();
  };
  const currentDecisionDraft = () => {
    const draft = unfinishedDecision.current;
    if (!draft || room !== draft.room || session?.id !== draft.session || room.scope.self?.id !== me.id) return undefined;
    const row = room.get(sessionId(me.id)), actual = row && ownSession(row);
    if (actual?.id !== draft.session || (actual.stage !== "decide" && actual.stage !== "published")) return undefined;
    if (!row?.pending && actual.decision && actual.publication && matchesDecision(draft.fields, actual.decision)) return undefined;
    return draft;
  };
  const publishingDraft = session?.publication && currentDecisionDraft();
  const recoverDecision = publishingDraft && session?.decision && !matchesDecision(publishingDraft.fields, session.decision)
    ? publishingDraft : undefined;
  const titleForClose = () => {
    if (starting.current || waitingForStart) return undefined;
    const field = unfinishedTitle.current;
    // A teammate's workshop can replace the starter form without touching this private draft.
    const text = field?.isConnected ? field.value : startDraft;
    return text.trim() ? text : undefined;
  };
  const closeWorkshop = (after = p.onClose) => {
    if (closed.current || closeIntent.current) return;
    if (!room || !isOpen()) { closeNow(after); return; }
    const decision = currentDecisionDraft(), field = unfinishedIdea.current, title = titleForClose();
    const context = { room, session: session?.id, title, after };
    const review: CloseReview | undefined = session && decision ? { ...context, kind: "decision", draft: decision }
      : session && field?.isConnected && field.value.trim() ? { ...context, kind: "idea", field, text: field.value }
      : title ? { ...context, kind: "title" } : undefined;
    if (!review) { closeNow(after); return; }
    closeIntent.current = review;
    showCloseReview(review);
  };
  useLayoutEffect(() => {
    if (!p.closeRequest) return;
    const entry = p.closeRequest;
    entry.current = closeWorkshop;
    return () => { if (entry.current === closeWorkshop) entry.current = undefined; };
  });
  const reviewCurrent = (review: CloseReview) => isOpen() && closeIntent.current === review &&
    closeScope.current.room === review.room && closeScope.current.session === review.session &&
    readSession(review.room.entries())?.id === review.session && titleForClose() === review.title &&
    (review.kind === "decision" ? currentDecisionDraft() === review.draft
      : review.kind === "title" || (unfinishedIdea.current === review.field && review.field.isConnected && review.field.value === review.text));
  useLayoutEffect(() => {
    if (closeReview && !reviewCurrent(closeReview)) clearCloseReview();
  });
  useEffect(() => {
    if (!queuedStart) return;
    if (queuedStart.room !== room) { setQueuedStart(undefined); return; }
    if (!isOpen()) return;
    const receipt = room.get(sessionId(me.id));
    const exact = receipt && ownSession(receipt)?.id === queuedStart.id;
    if (exact && receipt.pending) return;
    setQueuedStart(undefined);
    if (exact) setStartDraft(title => title === queuedStart.title ? "" : title);
    else setProblem("Mini could not confirm the workshop start. Check the workshop before trying again.");
  }, [queuedStart, room, me.id, state.entries, state.status]);

  const savingSession = useRef(false);
  /** Write my own workshop entry: a refusal is said, never swallowed. */
  const save = async (next: Session, what: string) => {
    if (!room || !isOpen() || room.status !== "live" || savingSession.current) return;
    savingSession.current = true;
    setProblem(null); setBusy(true);
    try { return await room.update(sessionId(me.id), next); }
    catch (e) { setProblem(isCollabPermissionError(e) ? `Your role on this board is view-only, so you cannot ${what}.` : `Could not ${what}: ${explain(e)}`); }
    finally { savingSession.current = false; setBusy(false); }
  };
  const start = async (title: string) => {
    if (!isOpen() || closeIntent.current || starting.current || busy || readOnly || !starter || room?.status !== "live" || !title.trim()) return;
    const entries = room.entries(), current = readSession(entries);
    if (current?.id !== session?.id || current?.stage !== session?.stage || publicationUnconfirmed(current, entries)) return;
    const draft = newSession(newId(), title, me, Date.now());
    starting.current = true;
    setSubmittingStart(true);
    try {
      const saved = await save(draft, "start a workshop");
      if (saved?.pending) setQueuedStart({ room, id: draft.id, title });
      else if (saved) setStartDraft(d => d === title ? "" : d);
    } finally { starting.current = false; setSubmittingStart(false); }
  };
  const startForm = {
    allowed: starter && !readOnly, busy, connected: state.status === "live",
    title: startDraft, onTitle: setStartDraft, titleInput: unfinishedTitle,
    onStart: start,
  };

  // The stage the person moves the workshop on to takes the panel; a teammate moving it on changes it in place.
  const body = useRef<HTMLDivElement>(null);
  useSettlePicked(body, session ? `${session.id} ${session.stage}` : "");
  // Starting a workshop, moving it on and opening it again all take away the button that was pressed. The keyboard goes to
  // the workshop's title, over its stages, or to the title still to be typed.
  const movedFrom = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!movedFrom.current || movedFrom.current.isConnected) return;
    const to = body.current?.querySelector<HTMLElement>(".wk-title") ?? (waitingForStart ? null : unfinishedTitle.current);
    if (!keysFree()) movedFrom.current = null;
    else if (to?.isConnected) { movedFrom.current = null; to.focus({ preventScroll: true }); }
  });
  const closeLabel = closeReview?.kind === "decision" ? "decision draft" : closeReview?.kind === "title" ? "title" : "idea";

  return (
    <aside ref={leaves} class="chat workshop" aria-label="Workshop" onFocusIn={(e) => { movedFrom.current = e.target instanceof Element ? e.target.closest(".wk-facilitate button, .wk-form, .wk-retry") && e.target : null; }}
      data-mini-region="inspector" data-mini-region-label="Workshop">
      <header class="chat-head">
        <span class="chat-title">Workshop</span>
        <span class="group">
          {workshopVisible && session && !waitingForStart && waitingForPublication && <Pill kind="progress">Confirming publication</Pill>}
          <IconButton icon="x" label="Close workshop" onClick={() => closeWorkshop()} />
        </span>
      </header>
      {closeReview && (
        <Dialog alert title={`Close without keeping your ${closeLabel}?`} onClose={() => { if (closeIntent.current === closeReview) clearCloseReview(); }}
          footer={<>
            <Button onClick={() => { if (closeIntent.current === closeReview) clearCloseReview(); }}>Keep workshop open</Button>
            <Button kind="danger" onClick={() => { if (reviewCurrent(closeReview)) { clearCloseReview(); closeNow(closeReview.after); } }}>{`Discard ${closeLabel} and close`}</Button>
          </>}>
          <p>{closeReview.kind === "decision" ? "Closing drops your unpublished decision and follow-up edits."
            : closeReview.kind === "title" ? "Closing discards this private title. It won’t start a workshop."
            : "Closing discards this text from the Workshop panel. It won’t submit an idea."}</p>
          {closeReview.kind !== "title" && closeReview.title && <p>Closing also discards your private, unsent workshop title.</p>}
        </Dialog>
      )}
      <ErrorNote error={p.error ?? (accessEnded ? "Workshop is no longer available here." : problem)} />
      {p.error && !accessEnded && p.onRetryOpen && <Button size="sm" kind="ghost" class="wk-retry" onClick={() => {
        if (!closed.current) p.onRetryOpen?.();
      }}>Retry opening workshop</Button>}
      {!room && !p.error && !accessEnded && <p class="chat-note"><Spinner /> Opening the workshop…</p>}
      {room && state.status === "loading" && <p class="chat-note"><Spinner /> Loading the workshop…</p>}
      {workshopVisible && room && (
        // Someone who can only look has no control in here, so the panel itself takes focus for the keyboard to scroll it.
        <div ref={body} class="wk-body" {...(readOnly ? { role: "group" as const, "aria-label": "Workshop so far", tabIndex: 0 } : {})}>
          {waitingForStart && <p class="chat-note" role="status"><Spinner /> Starting the workshop…</p>}
          {!waitingForStart && (!starter || readOnly) && startDraft.trim() && <div class="chat-note">
            <label class="wk-field">Unsent workshop title
              <textarea ref={titleCopy} class="inp" aria-label="Unsent workshop title" rows={2} value={startDraft} readOnly />
            </label>
          </div>}
          {!waitingForStart && !session && <Start {...startForm} />}
          {!waitingForStart && session && (
            <>
              <h2 class="wk-title" tabIndex={-1}>{session.title}</h2>
              <p class="chat-note wk-by">Facilitated by {session.facilitator.id === me.id ? "you" : session.facilitator.name}</p>
              {canEnd(room, session, me) && <EndWorkshop key={session.id} room={room} session={session} mine={session.facilitator.id === me.id} busy={busy} isOpen={isOpen} onProblem={setProblem} />}
              <Steps stage={waitingForPublication ? "decide" : session.stage} />
              {readOnly && session.stage !== "published" && (
                <p class="chat-note" role="note">You can follow this workshop but your role here is view-only, so you cannot add ideas or vote. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>
              )}
              {localDraftKey && p.storageWorkspace &&
                <Drafts key={JSON.stringify([p.storageWorkspace, localDraftKey])} storageKey={localDraftKey} workspace={p.storageWorkspace}
                  room={room} state={state} session={session} me={me} kv={p.kv} readOnly={readOnly} isOpen={isOpen} unfinishedIdea={unfinishedIdea} />}
              {localDraftKey && room.capabilities.canRead && p.kv && p.storageWorkspace &&
                <EarlierDrafts key={JSON.stringify([p.storageWorkspace, localDraftKey])} kv={p.kv} workspace={p.storageWorkspace}
                  scope={room.scope.key} author={me.id} session={session.id} entries={state.entries} isOpen={isOpen} />}
              {session.stage === "vote" && <Vote isOpen={isOpen} room={room} state={state} session={session} me={me} readOnly={readOnly} onProblem={setProblem} section={voting} />}
              {(session.stage === "decide" || session.stage === "published") && <>
                <Results session={session} heading={results} />
                {room.scope.self?.id === me.id && room.capabilities.canRead &&
                  state.status !== "access-removed" && state.status !== "closed" &&
                  <SavedBallot isOpen={isOpen} session={session} state={state} me={me} room={room} request={p.roomRequest} />}
              </>}
              {recoverDecision && <DecisionDraftCopy fields={recoverDecision.fields} session={session} people={p.people} />}
              {session.stage === "decide" && (facilitator
                ? <Decide isOpen={() => isOpen() && !closeIntent.current} unfinishedDecision={unfinishedDecision} key={JSON.stringify([room.scope.key, me.id, session.id])} room={room} session={session} me={me} people={p.people} request={p.request} onProblem={setProblem} />
                : <p class="chat-note" role="status">Waiting for {session.facilitator.name} to publish the decision.</p>)}
              {session.stage === "published" && (waitingForPublication
                ? <p class="chat-note" role="status">Confirming this workshop’s publication…</p>
                : <Published session={session} room={room} />)}
              {facilitator && session.stage !== "published" && <Facilitate
                key={JSON.stringify([room.scope.key, me.id, session.id, session.stage])}
                session={session} busy={busy} entries={state.entries} room={room} me={me}
                request={p.roomRequest} onProblem={setProblem} isOpen={isOpen}
                onAdvance={() => {
                  if (!isOpen() || room.status !== "live") return;
                  const entries = room.entries();
                  const current = readSession(entries);
                  if (!current || current.id !== session.id || current.stage !== session.stage) {
                    setProblem("This workshop changed. Review its current stage before moving on.");
                    return;
                  }
                  try { void save(advance(current, entries, Date.now()), "move the workshop on"); }
                  catch (e) { setProblem(explain(e)); }
                }} />}
              {session.stage === "published" && starter && <Start {...startForm} again />}
              {state.status === "live" && p.readScope &&
                <EarlierWorkshopOutcomes room={room} active={session} me={me.id} isOpen={isOpen} readScope={p.readScope} />}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function Start(p: { allowed: boolean; again?: boolean; busy: boolean; connected: boolean; title: string; titleInput: { current: HTMLInputElement | null }; onTitle(title: string): void; onStart(title: string): Promise<void> }) {
  const composing = useRef(false);
  const { title } = p;
  if (!p.allowed) return <p class="chat-note" role="status">No workshop is running on this board. A teammate who can edit the board can start one.</p>;
  return (
    <form class="wk-form" onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }} onSubmit={(e) => {
        e.preventDefault();
        const current = e.currentTarget.querySelector("input")?.value;
        if (p.connected && !p.busy && !composing.current && current?.trim()) void p.onStart(current);
      }}>
      <label class="wk-field"><span>What should the team decide?</span>
        <input ref={p.titleInput} class="inp" value={title} maxLength={LIMITS.title} placeholder="Which onboarding fix do we ship first?" readOnly={p.busy} onInput={(e) => { if (!p.busy) p.onTitle(e.currentTarget.value); }} />
      </label>
      {!p.connected && <p class="chat-note" role="status">Reconnect before starting the workshop. Your title has not been shared.</p>}
      <Button type="submit" kind="primary" size="sm" disabled={!p.connected || p.busy || !title.trim()}>{p.again ? "Start a new workshop" : "Start workshop"}</Button>
    </form>
  );
}

function Steps({ stage }: { stage: Session["stage"] }) {
  const at = STAGES.indexOf(stage);
  return (
    <ol class="wk-steps" aria-label="Workshop stages">
      {STAGES.map((s, i) => <li key={s} aria-current={i === at ? "step" : undefined} data-done={i < at ? "" : undefined}>{STAGE_NAME[s]}</li>)}
    </ol>
  );
}

/** Ends a workshop that comes to no decision: its entry goes, and the board is ready for the next one, also for an older Canvas. */
function EndWorkshop({ room, session, mine, busy, isOpen, onProblem }: { room: WorkshopRoom; session: Session; mine: boolean; busy: boolean; isOpen(): boolean; onProblem(message: string | null): void }) {
  const [asking, setAsking] = useState(false), [ending, setEnding] = useState(false);
  const end = async () => {
    const id = sessionId(session.facilitator.id), row = room.get(id), now = row && ownSession(row);
    setAsking(false);
    if (!isOpen() || ending) return;
    if (!row || row.pending || now?.id !== session.id || now.stage !== session.stage) { onProblem("This workshop changed. Review its current stage before ending it."); return; }
    setEnding(true); onProblem(null);
    try { await room.remove(id, { ifSeq: row.seq }); }
    catch (e) { onProblem(`Could not end the workshop: ${explain(e)}`); setEnding(false); }
  };
  return (
    <>
      <p class="chat-note"><LinkButton disabled={busy || ending || room.status !== "live"} onClick={() => setAsking(true)}>End this workshop…</LinkButton></p>
      {asking && <Dialog title="End this workshop?" onClose={() => setAsking(false)} footer={<>
        <Button onClick={() => setAsking(false)}>Cancel</Button>
        <Button kind="danger" onClick={() => void end()}>End workshop</Button>
      </>}>
        <p>“{session.title}” ends for everyone without a decision, and its shared ideas and votes are no longer shown. This cannot be undone.{mine ? "" : ` ${session.facilitator.name} started it.`}</p>
      </Dialog>}
    </>
  );
}

function Facilitate(p: { session: Session; busy: boolean; entries: readonly Stored<unknown>[]; onAdvance(): void;
  room: WorkshopRoom; me: Person; request?: PortalRequest; isOpen(): boolean; onProblem(message: string | null): void }) {
  const to = nextStage(p.session);
  const ideas = visibleIdeas(p.entries, p.session);
  const [checking, setChecking] = useState(false);
  const [verifyFirst, setVerifyFirst] = useState(false);
  const running = useRef(false);
  const live = useRef(true);
  const latest = useRef(p);
  latest.current = p;
  useEffect(() => () => { live.current = false; }, []);
  const close = async () => {
    if (!p.isOpen()) return;
    const request = p.request;
    if (!request) { p.onAdvance(); return; }
    if (running.current) return;
    const room = p.room, me = p.me.id, workshop = p.session.id;
    const current = () => live.current && latest.current.isOpen() && latest.current.room === room && latest.current.me.id === me &&
      latest.current.session.id === workshop && canFacilitate(room, latest.current.session, latest.current.me);
    const held = () => hasPendingVoteEntries(p.session, room.entries());
    if (!verifyFirst && held()) { p.onProblem("Wait for Mini to confirm pending ideas or votes before closing."); return; }
    running.current = true; setChecking(true); p.onProblem(null);
    let tried = false;
    try {
      if (room.status !== "live") throw new Error("Reconnect to the workshop before closing voting.");
      const read = () => workshopCloseSnapshot(request, room, me, workshop);
      const reviewed = room.get(sessionId(me));
      const snapshot = await read();
      if (!current()) return;
      if (snapshot.session.stage === "decide" || snapshot.session.stage === "published") {
        setVerifyFirst(true);
        p.onProblem("Voting is closed. Wait for Mini to refresh the frozen results.");
        return;
      }
      if (verifyFirst && snapshot.session.stage === "vote") {
        setVerifyFirst(false);
        p.onProblem("Voting is still open. Review the workshop before closing it again.");
        return;
      }
      if (held()) throw new Error("Wait for Mini to confirm pending ideas or votes before closing.");
      if (snapshot.session.stage !== "vote" || !reviewed || reviewed.pending || snapshot.seq !== reviewed.seq ||
        room.get(sessionId(me))?.seq !== reviewed.seq || room.status !== "live") {
        throw new Error("This workshop changed. Review its current stage before closing voting.");
      }
      if (snapshot.epoch === undefined) { p.onAdvance(); return; }
      const path = workshopRoomPath(room, me, "/workshop-close");
      if (!path) throw new Error("Reconnect to this workshop before closing voting.");
      tried = true; setVerifyFirst(true);
      try {
        await request("POST", path, { workshopId: workshop, expectedEpoch: snapshot.epoch,
          expectedHead: snapshot.head, expectedWorkshopSeq: snapshot.seq });
      } catch { /* A lost response is not proof that voting is still open. */ }
      if (!current()) return;
      const recorded = await read();
      if (!current()) return;
      p.onProblem(recorded.session.stage !== "vote" && workshopSeal(recorded.session.voteCloseSeal)
        ? "Voting closed. Wait for Mini to refresh the frozen results."
        : "Mini could not confirm this voting close. Check before trying again.");
    } catch (e) {
      if (current()) p.onProblem(tried ? "Mini could not confirm this voting close. Check before trying again." : explain(e));
    } finally {
      running.current = false;
      if (live.current) setChecking(false);
    }
  };
  return (
    <div class="wk-facilitate">
      {to === "vote" && <>
        {p.room.status !== "live" && <p class="chat-note" role="status">Reconnect to open voting.</p>}
        <Button kind="primary" size="sm" disabled={p.busy || p.room.status !== "live"} onClick={p.onAdvance}>Open review and vote</Button>
      </>}
      {to === "decide" && <Button kind="primary" size="sm" disabled={p.busy || checking || (!verifyFirst && ideas.length === 0)}
        title={!verifyFirst && !ideas.length ? "No ideas were shared" : undefined}
        onClick={() => void close()}>{verifyFirst ? "Check voting close" : "Close voting"}</Button>}
    </div>
  );
}

/** My private drafts: written here while ideas are open, revealed into the room once the vote opens. */
function Drafts(p: { isOpen(): boolean; storageKey: string; workspace: string; room: WorkshopRoom; state: WorkshopState; session: Session; me: Person; kv: Kv | undefined; readOnly: boolean; unfinishedIdea: { current: HTMLTextAreaElement | null } }) {
  const { session: s, kv, storageKey, workspace } = p;
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  // The collecting editor and the later copy-only field are mutually exclusive views of the same text.
  const ideaField = p.unfinishedIdea;
  const draftList = useRef<HTMLUListElement>(null);
  const retryFocus = useRef<{ from: HTMLButtonElement; room: typeof p.room; kv: typeof kv }>();
  const [text, setText] = useState("");
  const textRevision = useRef(0);
  const editText = (next: string) => { textRevision.current++; setText(next); };
  const storageScope = useRef({ kv, room: p.room });
  if (storageScope.current.kv !== kv || storageScope.current.room !== p.room) storageScope.current = { kv, room: p.room };
  const [problem, setProblem] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  /** A refused reveal waits for a reconnect or a Retry press instead of trying again at once, forever. */
  const [stalled, setStalled] = useState(false);
  const running = useRef(false);
  const checkedVote = useRef(false);
  const composingIdea = useRef(false);
  const editing = useRef(false);
  const live = useRef(true);
  const revealRoom = useRef(p.room);
  revealRoom.current = p.room;
  useLayoutEffect(() => () => { live.current = false; }, []);
  const [saving, setSaving] = useState(false);
  // The box and every Remove are off while an idea is saved, and the browser drops the keyboard then. Afterwards it goes
  // back to the box, or to the Remove that took the place of the one pressed.
  const savedFrom = useRef<"idea" | number | null>(null);
  useLayoutEffect(() => {
    const from = savedFrom.current;
    if (saving || from === null) return;
    savedFrom.current = null;
    const rows = draftList.current?.querySelectorAll<HTMLElement>("li:not([data-exit]) button:not(:disabled)") ?? [];
    const field = ideaField.current?.disabled ? null : ideaField.current, near = rows[Math.min(from === "idea" ? rows.length : from, rows.length - 1)];
    if (keysFree()) (from === "idea" ? field ?? near : near ?? field)?.focus({ preventScroll: true });
  }, [saving]);

  useEffect(() => {
    setDrafts(null);
    setReadProblem(null);
    if (!kv) { setDrafts([]); return; }
    let live = true;
    loadDrafts(kv, storageKey, workspace).then((d) => { if (live) setDrafts(d); }, (e) => { if (live) setReadProblem(`Your drafts could not be read: ${explain(e)}`); });
    return () => { live = false; };
  }, [kv, storageKey, workspace, readAttempt]);
  useLayoutEffect(() => {
    const intent = retryFocus.current;
    if (!intent) return;
    if (s.stage !== "collect" || intent.room !== p.room || intent.kv !== kv || p.readOnly || !p.isOpen()) {
      retryFocus.current = undefined;
      return;
    }
    if (!drafts) return;
    retryFocus.current = undefined;
    const field = ideaField.current;
    if (!field || field.disabled) return;
    const { activeElement, body } = field.ownerDocument;
    if (!activeElement || activeElement === body || activeElement === intent.from) field.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (p.state.status !== "live") { checkedVote.current = false; setStalled(false); }
  }, [p.state.status]);
  const canRevealVote = (entries: readonly Stored<unknown>[]) => {
    const current = readSession(entries.filter(e => !e.pending && e.seq > 0));
    return current?.id === s.id && current.stage === "vote";
  };
  const confirmedVote = s.stage === "vote" && canRevealVote(p.state.entries);
  // Reveal once the confirmed vote is open and reachable: on receipt, on reconnecting, and on a late join.
  useEffect(() => {
    if (!kv || !drafts || (!drafts.length && checkedVote.current) || !confirmedVote || p.readOnly || p.state.status !== "live" || stalled || running.current) return;
    running.current = true; checkedVote.current = true; setRevealing(true); setProblem(null);
    revealDrafts(p.room, kv, storageKey, workspace, s, p.me, () => {
      if (!live.current || !p.isOpen() || revealRoom.current !== p.room || p.room.status !== "live" || p.room.readOnly) return false;
      return canRevealVote(p.room.entries());
    })
      .then((left) => setDrafts(left), (e) => {
        setStalled(true);
        setProblem(`Some drafts could not be shared yet: ${explain(e)}`);
        return loadDrafts(kv, storageKey, workspace).then(setDrafts, () => {});
      })
      .finally(() => { running.current = false; setRevealing(false); });
  }, [kv, drafts, p.room, storageKey, workspace, s.id, confirmedVote, p.readOnly, p.state.status, stalled]);

  const save = async (change: (store: Kv) => Promise<Draft[]>, added?: Draft) => {
    if (!p.isOpen() || !live.current || p.readOnly || !kv || editing.current) return false;
    const at = document.activeElement, row = at?.closest("li") ?? null;
    savedFrom.current = !at?.closest(".wk-section") ? null : row && draftList.current?.contains(row) ? [...draftList.current.children].indexOf(row) : at.closest(".wk-form") ? "idea" : null;
    editing.current = true; setSaving(true); setProblem(null);
    const scope = storageScope.current;
    const current = () => live.current && p.isOpen() && storageScope.current === scope;
    try {
      const next = await change(kv);
      if (added && !current()) return false;
      setDrafts(next);
      return true;
    } catch (e) {
      if (!added) {
        setProblem(`Your drafts could not be saved: ${explain(e)}`);
        await loadDrafts(kv, storageKey, workspace).then(setDrafts, () => {});
        return false;
      }
      const readback = await loadDrafts(kv, storageKey, workspace).then(value => value, () => null);
      if (!current()) return false;
      if (readback) {
        setDrafts(readback);
        if (readback.some(row => row.id === added.id && row.text === added.text && row.at === added.at && !row.waiting)) return true;
      }
      setProblem(`Could not confirm this idea was saved: ${explain(e)}`);
      return false;
    } finally { editing.current = false; setSaving(false); }
  };
  const collectingNow = () => {
    if (!p.isOpen() || p.readOnly || p.room.readOnly) return false;
    // The facilitator can open voting before the collecting form has repainted.
    const currentSession = readSession(p.room.entries());
    return currentSession?.id === s.id && currentSession.stage === "collect";
  };
  const add = async (currentText: string) => {
    if (ideaProblem(currentText) || !collectingNow()) return;
    const draft = { id: newId(), text: currentText.trim(), at: Date.now() };
    const revision = textRevision.current;
    if (await save(store => changeDrafts(store, storageKey, workspace, current => {
      if (current.length >= LIMITS.ideasEach) throw new Error(`You already have ${LIMITS.ideasEach} ideas.`);
      return [...current, draft];
    }), draft) && textRevision.current === revision) setText("");
  };
  const remove = (reviewed: Draft) => {
    if (!reviewed.waiting && collectingNow()) void save(store => discardCurrentDrafts(store, storageKey, workspace, [reviewed]));
  };
  useListMotion(draftList, (drafts ?? []).map((d) => d.id));
  if (readProblem) return <section class="wk-section" aria-label="Your workshop drafts">
    <ErrorNote error={readProblem} />
    <Button size="sm" kind="ghost" disabled={s.stage === "vote" && (p.readOnly || p.state.status !== "live")}
      onClick={event => {
        const from = event.currentTarget as HTMLButtonElement;
        retryFocus.current = s.stage === "collect" && from.ownerDocument.activeElement === from ? { from, room: p.room, kv } : undefined;
        setReadAttempt(v => v + 1);
      }}>{s.stage === "vote" ? "Retry loading and sharing drafts" : "Retry loading drafts"}</Button>
  </section>;
  if (!drafts) return null;
  const mine = s.stage === "decide" || s.stage === "published"
    ? drafts.filter(d => !s.results?.some(r => r.idea === ideaId(s.id, d.id) && r.text === d.text && r.author.id === p.me.id))
    : drafts;
  if (s.stage === "collect") {
    if (p.readOnly) return null;
    const full = mine.length >= LIMITS.ideasEach;
    const textProblem = text ? ideaProblem(text) : null;
    return (
      <section class="wk-section" aria-labelledby="wk-drafts">
        <h3 id="wk-drafts">Your ideas</h3>
        <p class="chat-note">Only you can see these until the facilitator opens the vote. Up to {LIMITS.ideasEach}.</p>
        <ErrorNote error={problem} />
        {!kv && <p class="chat-note" role="note">This Mini cannot keep drafts on the device, so ideas cannot be added here.</p>}
        <ul ref={draftList} class="wk-list" aria-label="Your draft ideas">
          {mine.map((d) => (
            <li key={d.id} data-flip-key={d.id} class="wk-item" data-draft="">
              <span class="chat-body">{d.text}</span>
              {d.waiting && <span class="chat-meta">Sharing not confirmed</span>}
              <IconButton icon="trash" label={`Remove draft: ${d.text}`} disabled={saving || !!d.waiting} onClick={() => remove(d)} />
            </li>
          ))}
        </ul>
        {kv && (
          <form class="wk-form" onCompositionStart={() => { composingIdea.current = true; }}
            onCompositionEnd={(e) => {
              composingIdea.current = false;
              if (e.target instanceof HTMLTextAreaElement) editText(e.target.value);
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (composingIdea.current) return;
              const field = e.currentTarget.elements.namedItem("idea");
              if (!full && field instanceof HTMLTextAreaElement) void add(field.value);
            }}>
            <label class="wk-field"><span>Add an idea</span>
              <textarea ref={ideaField} class="inp" name="idea" rows={2} value={text} maxLength={LIMITS.idea} disabled={full || saving} placeholder={full ? `You have ${LIMITS.ideasEach} ideas` : "One idea, in a sentence"}
                aria-invalid={textProblem ? "true" : undefined} onInput={(e) => editText(e.currentTarget.value)} />
            </label>
            <Button type="submit" size="sm" disabled={full || saving || !!ideaProblem(text)}>Add idea</Button>
          </form>
        )}
      </section>
    );
  }
  // The collection editor is gone, but its unsubmitted text is still on this pane.
  const unfinished = !saving && text.trim() ? (
    <section class="wk-section" aria-label="Your unsaved idea">
      <p class="chat-note" role="note">This text was not saved or shared. Copy it before closing Workshop.</p>
      <textarea ref={ideaField} class="inp" aria-label="Unsaved idea text" value={text} readOnly rows={2} />
    </section>
  ) : null;
  if (!mine.length) return s.stage === "vote" ? unfinished : <>{unfinished}<ErrorNote error={problem} /></>;
  if (s.stage === "vote") {
    return (<>
      {unfinished}
      <div class="chat-note" role="status">
        <span>{revealing ? <><Spinner /> Sharing {plural(mine.length, "draft")}…</> : <>{plural(mine.length, "draft")} waiting to be shared.</>}{problem && <> {problem}</>}</span>
        {stalled && !revealing && <Button size="sm" kind="ghost" onClick={() => { checkedVote.current = false; setStalled(false); }}>Retry</Button>}
      </div>
    </>);
  }
  const hasPending = mine.some(d => d.waiting);
  // Use the frozen results to distinguish an included idea from a private copy after voting.
  return (<>
    {unfinished}
    <section class="wk-section" aria-label={hasPending ? "Your ideas kept on this device" : "Your unshared ideas"}>
      <ErrorNote error={problem} />
      <p class="chat-note" role="note">
        {hasPending ? "Some draft ideas were not included when voting closed. Mini could not confirm whether they reached the workshop."
          : `${plural(mine.length, "draft")} of yours ${mine.length === 1 ? "was" : "were"} not shared before voting closed.`}
        {" "}You can copy the text below from this device.
      </p>
      <ul class="wk-list" aria-label={hasPending ? "Ideas with copies on this device" : "Ideas saved only on this device"}>
        {mine.map((d, i) => <li key={d.id} class="wk-item">
          <label class="wk-field">
            <span>{d.waiting ? `Idea ${i + 1} (sharing unconfirmed)` : `Unshared idea ${i + 1}`}</span>
            <textarea class="inp" rows={2} value={d.text} readOnly />
          </label>
        </li>)}
      </ul>
      <Button size="sm" kind="ghost" disabled={saving} onClick={() => void save(store => discardCurrentDrafts(store, storageKey, workspace, mine))}>Discard</Button>
    </section>
  </>);
}

function EarlierDrafts(p: { isOpen(): boolean; kv: Kv; workspace: string; scope: string; author: string; session: string; entries: readonly Stored<unknown>[] }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState<number | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadEarlierDrafts>> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [review, showReview] = useState<{ session: string; draft: Draft } | null>(null);
  const activeReview = useRef<typeof review>(null);
  useLayoutEffect(() => () => { activeReview.current = null; }, []);
  const setReview = (next: typeof review) => {
    activeReview.current = next;
    showReview(next);
  };
  const [discarding, setDiscarding] = useState(false);
  const discardPending = useRef(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (page === null) return;
    let live = true;
    loadEarlierDrafts(p.kv, p.workspace, p.scope, p.author, p.session, page).then(value => {
      if (live) { setResult(value); setReadFailed(false); }
    }, () => { if (live) { setResult(null); setReadFailed(true); } });
    return () => { live = false; };
  }, [page, p.kv, p.workspace, p.scope, p.author, p.session, refresh]);
  // View and Hide each go as they are pressed, and the other one or the list's heading takes the keyboard.
  const list = useRef<HTMLElement>(null), turned = useRef(false);
  useLayoutEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    if (keysFree()) (heading.current ?? document.querySelector<HTMLElement>(".workshop .wk-earlier"))?.focus({ preventScroll: true });
  }, [page === null]);
  const turn = (next: number | null, e: MouseEvent) => { turned.current = document.activeElement === e.currentTarget; changePage(next); };
  const changePage = (next: number | null) => { setReview(null); setResult(null); setProblem(null); setReadFailed(false); setPage(next); };
  const confirmDiscard = async () => {
    if (!p.isOpen() || !review || activeReview.current !== review || discardPending.current || review.session === p.session) return;
    discardPending.current = true;
    setDiscarding(true);
    setProblem(null);
    try { await discardEarlierDraft(p.kv, p.workspace, p.scope, p.author, review.session, review.draft); }
    catch (e) { setProblem(explain(e)); }
    finally {
      discardPending.current = false;
      setDiscarding(false);
      setReview(null);
      setResult(null);
      setReadFailed(false);
      setRefresh(v => v + 1);
    }
  };
  if (page === null) return <Button size="sm" kind="ghost" class="flush wk-earlier" disabled={discarding} onClick={(e) => turn(0, e)}>View earlier drafts</Button>;
  const titles = p.entries.map(ownSession).filter((s): s is Session => s !== null);
  return <section ref={list} class="wk-section" aria-label="Earlier workshop drafts">
    <KeepsKeys of={list} />
    <h3 ref={heading} tabIndex={-1}>Earlier workshop drafts</h3>
    <p class="chat-note">These are local copies. You can copy the text or discard a local copy. Neither changes the shared workshop.</p>
    <ErrorNote error={problem} />
    {readFailed ? <>
      <ErrorNote error="Mini could not read your earlier drafts on this device." />
      <Button size="sm" kind="ghost" class="flush" disabled={discarding} onClick={event => {
        const title = heading.current;
        if (p.isOpen() && title && title.ownerDocument.activeElement === event.currentTarget) title.focus({ preventScroll: true });
        setReadFailed(false);
        setRefresh(v => v + 1);
      }}>Retry earlier drafts</Button>
    </> : !result && <p class="chat-note" role="status">Reading your earlier drafts…</p>}
    {result && !result.groups.length && <p class="chat-note" role="status">No earlier drafts on this page.</p>}
    {result?.groups.map(({ session, drafts }) => <div key={session}>
      <h4>{titles.find(s => s.id === session)?.title ?? `Earlier workshop · ${new Date(drafts[0].at).toLocaleDateString()}`}</h4>
      {drafts.map((d, i) => <div key={d.id}>
        <label class="wk-field">
          <span>Saved idea {i + 1}</span>
          <textarea class="inp" rows={2} value={d.text} readOnly />
        </label>
        {d.waiting
          ? <p class="chat-note">Mini could not confirm whether this idea was shared. Its local copy is kept.</p>
          : review?.session === session && review.draft === d
            ? <div class="group">
              <p class="chat-note">Permanently remove this saved idea from this device?</p>
              <Button size="sm" disabled={discarding} onClick={() => void confirmDiscard()}>Discard local copy</Button>
              <Button size="sm" kind="ghost" disabled={discarding} onClick={() => setReview(null)}>Cancel discard</Button>
            </div>
            : <Button size="sm" kind="ghost" disabled={discarding} onClick={() => setReview({ session, draft: d })}>Discard saved idea {i + 1}</Button>}
      </div>)}
    </div>)}
    <div class="group">
      {page > 0 && <Button size="sm" kind="ghost" disabled={discarding} onClick={() => changePage(page - 1)}>Previous page</Button>}
      {result?.hasMore && <Button size="sm" kind="ghost" disabled={discarding} onClick={() => changePage(page + 1)}>Next page</Button>}
      <Button size="sm" kind="ghost" disabled={discarding} onClick={(e) => turn(null, e)}>Hide earlier drafts</Button>
    </div>
  </section>;
}

const confirmedVoteIdea = (entry: Stored<WorkshopEntry> | undefined, session: string) =>
  !!entry && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0 &&
  entry.value.kind === "idea" && entry.value.session === session;

function Vote(p: { isOpen(): boolean; room: WorkshopRoom; state: WorkshopState; session: Session; me: Person; readOnly: boolean; onProblem(s: string | null): void; section: { current: HTMLElement | null } }) {
  const { session: s, me } = p;
  const ideas = visibleIdeas(p.state.entries, s);
  const confirmedIdeas = new Set(p.state.entries.filter(entry => confirmedVoteIdea(entry, s.id)).map(entry => entry.id));
  const all = ballots(p.state.entries, s, ideas);
  const mine = all.get(me.id) ?? [];
  const counts = new Map<string, number>();
  for (const picks of all.values()) for (const i of picks) counts.set(i, (counts.get(i) ?? 0) + 1);
  const left = LIMITS.votes - mine.length;
  // The SDK overlays a pending ballot over its last saved version. Don't present that overlay as the shared tally.
  const unsettled = hasPendingVoteEntries(s, p.state.entries);
  const ownPending = p.state.entries.some(entry => entry.id === ballotId(s.id, me.id) && "pending" in entry && entry.pending === true);
  const connected = p.state.status === "live";
  const showTotals = connected && !unsettled;
  const tallyNote = showTotals ? `${plural(all.size, "teammate")} voted so far.`
    : ownPending ? "Saving your ballot…"
    : !connected ? `Reconnect to see the current voting totals.${p.readOnly ? "" : " Voting is unavailable offline."}`
    : "Saving your ideas…";
  const vote = async (idea: string, select: boolean) => {
    if (!p.isOpen() || !connected || p.room.status !== "live" || p.readOnly || p.room.readOnly) return;
    const entries = p.room.entries();
    const session = readSession(entries);
    if (session?.id !== s.id || session.stage !== "vote") return;
    const available = visibleIdeas(entries, session);
    if (!available.some(i => i.id === idea) || !confirmedVoteIdea(entries.find(row => row.id === idea), session.id)) return;
    const current = ballots(entries, session, available).get(me.id) ?? [];
    if (current.includes(idea) === select) return;
    const next = toggleVote(current, idea);
    if (!next) { p.onProblem(`You have used your ${LIMITS.votes} votes. Take one back to vote for this.`); return; }
    p.onProblem(null);
    try { await p.room.update(ballotId(s.id, me.id), { kind: "ballot", session: s.id, ideas: next }); }
    catch (e) {
      // The panel can stay open while the facilitator starts a different workshop.
      if (!p.isOpen() || readSession(p.room.entries())?.id !== s.id) return;
      p.onProblem(isCollabPermissionError(e) ? "Your role here is view-only, so you cannot vote." : `Your vote was not saved: ${explain(e)}`);
    }
  };
  return (
    <section ref={p.section} class="wk-section" aria-labelledby="wk-ideas">
      <h3 id="wk-ideas">Ideas</h3>
      <p class="chat-note" role="status">{p.readOnly ? "" : `${left > 0 ? `${plural(left, "vote")} left` : "All your votes are used"}; `}{tallyNote}</p>
      {showTotals && ideas.length === 0 && <p class="chat-note">No ideas have been shared yet.</p>}
      <ul class="wk-list" aria-label="Ideas to vote on">
        {ideas.map((i) => {
          const on = mine.includes(i.id), n = counts.get(i.id) ?? 0, confirmed = confirmedIdeas.has(i.id);
          return (
            <li key={i.id} class="wk-item">
              <div class="wk-idea">
                <span class="chat-body">{i.text}</span>
                <span class="chat-meta">{i.author.id === me.id ? "You" : i.author.name}{showTotals && <> · {plural(n, "vote")}</>}</span>
              </div>
              {!p.readOnly && <Button size="sm" class="wk-vote" pressed={on} icon={on ? "check" : undefined} disabled={!connected || !confirmed} label={`${on ? "Remove your vote for" : "Vote for"}: ${i.text}`}
                onClick={() => void vote(i.id, !on)}>{on ? "Voted" : "Vote"}</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Results({ session: s, heading }: { session: Session; heading: { current: HTMLHeadingElement | null } }) {
  const r = s.results ?? [];
  return (
    <section class="wk-section" aria-labelledby="wk-results">
      <h3 ref={heading} id="wk-results" tabIndex={-1}>Results</h3>
      <p class="chat-note">{plural(r.length, "idea")}; {plural(s.voters ?? 0, "teammate")} voted. Frozen when voting closed.</p>
      <ol class="wk-list" aria-label="Results">
        {r.map((x) => (
          <li key={x.idea} class="wk-item" data-chosen={s.decision?.idea === x.idea ? "" : undefined}>
            <div class="wk-idea"><span class="chat-body">{x.text}</span><span class="chat-meta">{x.author.name} · {plural(x.votes, "vote")}</span></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The room's latest ballot is not a receipt for the facilitator's earlier tally. */
function SavedBallot({ isOpen, session, state, me, room, request }: { isOpen(): boolean; session: Session; state: WorkshopState; me: Person;
  room: WorkshopRoom; request?: PortalRequest }) {
  const id = ballotId(session.id, me.id);
  const own = state.entries.find(e => e.id === id && e.by === me.id && e.value.kind === "ballot" && validEntry(id, e.value) === null);
  const live = state.status === "live";
  const pending = !!(own && "pending" in own && own.pending === true);
  const available = live && !pending;
  const latest = available ? own?.seq : undefined;
  const seal = workshopSeal(session.voteCloseSeal) ? session.voteCloseSeal : undefined;
  const ballot = own?.value.kind === "ballot" ? own.value : undefined;
  if (!ballot && (!seal || !request)) return null;
  const ideas = ballot?.ideas ?? [];
  const titles = (session.results ?? []).filter(r => ideas.includes(r.idea));
  return (
    <section class="wk-section" aria-label="Your saved ballot">
      <h3>Your saved ballot</h3>
      {!available
        ? <p class="chat-note" role="status">{live ? "Saving your latest ballot…"
          : "Reconnect to check your latest saved ballot."}</p>
        : !ballot ? <p class="chat-note" role="status">No saved ballot is available to show here.</p>
        : <>
          <p class="chat-note" role="status">{seal && request
            ? "The latest saved ballot can differ from the version counted when voting closed."
            : "This is your latest saved ballot, not a receipt from voting close. Mini can’t tell whether this version was counted in the frozen results."}</p>
          {titles.length > 0 && <ul>{titles.map(r => <li key={r.idea}>{r.text}</li>)}</ul>}
          {titles.length < ideas.length && <p class="chat-note">Some saved choices are not listed in these results.</p>}
          {!ideas.length && <p class="chat-note">No choices on the latest saved ballot.</p>}
        </>}
      {live && seal && request && <BallotReceipt key={JSON.stringify([room.scope.key, me.id, session.id, seal, latest])}
        isOpen={isOpen} room={room} me={me.id} workshop={session.id} seal={seal} latest={latest} request={request} />}
    </section>
  );
}

function BallotReceipt(p: { isOpen(): boolean; room: WorkshopRoom; me: string; workshop: string; seal: string; latest?: number; request: PortalRequest }) {
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string>();
  const loading = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => () => { mounted.current = false; }, []);
  const current = () => mounted.current && p.isOpen() && p.room.status === "live";
  const check = async () => {
    if (!current() || loading.current) return;
    loading.current = true; setChecking(true); setNote(undefined);
    try {
      const counted = await readCountedBallot(p.request, p.room, p.me, p.workshop, p.seal);
      if (!current()) return;
      setNote(counted === null ? "No ballot from you was counted in these frozen results."
        : counted === p.latest ? "This saved ballot was counted in the frozen results."
        : p.latest === undefined ? "A ballot from you was counted. That version is not shown here."
        : counted < p.latest ? "An earlier version of your ballot was counted. The latest version shown here did not count."
        : "A newer version than the one shown here was counted. Reconnect to see your latest saved ballot.");
    } catch {
      if (current()) setNote("Mini could not verify your ballot receipt. No vote was sent.");
    } finally {
      loading.current = false;
      if (mounted.current) setChecking(false);
    }
  };
  return <>
    <Button kind="ghost" size="sm" class="flush" disabled={checking} onClick={() => void check()}>Check counted ballot</Button>
    {note && <p class="chat-note" role="status">{note}</p>}
  </>;
}

interface FollowUpRow { title: string; assignee: string; due: string }
const blankRow = (): FollowUpRow => ({ title: "", assignee: "", due: "" });

function DecisionDraftCopy({ fields, session, people }: { fields: DecisionFields; session: Session; people: readonly Person[] }) {
  const idea = session.results?.find(row => row.idea === fields.idea);
  return <section class="wk-section" aria-label="Your unpublished decision draft">
    <h3>Your unpublished decision draft</h3>
    <p class="chat-note">This pane’s draft differs from the shared decision. You can copy it before closing Workshop.</p>
    {idea && <p class="chat-note">Chosen idea: {idea.text}</p>}
    <label class="wk-field">Private decision title
      <textarea class="inp" aria-label="Private decision title" value={fields.title} readOnly rows={2} />
    </label>
    {fields.rationale && <label class="wk-field">Private decision rationale
      <textarea class="inp" aria-label="Private decision rationale" value={fields.rationale} readOnly rows={2} />
    </label>}
    {fields.review && <p class="chat-note">Review date: {fields.review}</p>}
    {fields.rows.map((task, i) => (task.title || task.assignee || task.due) && <div key={i}>
      <label class="wk-field">{`Private follow-up ${i + 1} title`}
        <textarea class="inp" aria-label={`Private follow-up ${i + 1} title`} value={task.title} readOnly rows={2} />
      </label>
      {(task.assignee || task.due) && <p class="chat-note">{[
        task.assignee && `Owner: ${people.find(person => person.id === task.assignee)?.name ?? "Teammate no longer listed"}`,
        task.due && `Due: ${task.due}`,
      ].filter(Boolean).join(" · ")}</p>}
    </div>)}
  </section>;
}

/** The facilitator's last step: pick the decision, name its owners, publish. A started publication can be retried. */
function Decide(p: { isOpen(): boolean; unfinishedDecision: { current?: DecisionCloseDraft }; room: WorkshopRoom; session: Session; me: Person; people: readonly Person[]; request: PortalRequest | undefined; onProblem(s: string | null): void }) {
  const { session: s, me } = p;
  const results = s.results ?? [];
  const saved = s.decision;
  const [fields, setFields] = useState<DecisionFields>(() => ({
    idea: saved?.idea ?? results[0]?.idea ?? "",
    title: saved?.title ?? (results[0]?.text.slice(0, LIMITS.task) ?? ""),
    rationale: saved?.rationale ?? "",
    review: saved?.review ?? "",
    rows: saved ? saved.followUps.map(f => ({ title: f.title, assignee: f.assignee.id, due: f.due ?? "" })) : [blankRow()],
  }));
  const fieldNow = useRef(fields);
  const { idea, title, rationale, review, rows } = fields;
  const [busy, setBusy] = useState(false);
  const [checkingReceipt, setCheckingReceipt] = useState(false);
  const receiptCheck = useRef<{ cancellable: boolean; controller: AbortController }>();
  const publishingPanel = useRef<HTMLElement>(null);
  const followUps = useRef<HTMLFieldSetElement>(null);
  const restoreReceiptFocus = useRef(false);
  useLayoutEffect(() => {
    if (busy || !restoreReceiptFocus.current) return;
    restoreReceiptFocus.current = false;
    if (!document.activeElement || document.activeElement === document.body) {
      publishingPanel.current?.querySelector<HTMLButtonElement>("button.wk-check-receipt")?.focus();
    }
  }, [busy]);
  const stopChecking = (e: MouseEvent) => {
    if (!receiptCheck.current?.cancellable) return;
    restoreReceiptFocus.current = document.activeElement === e.currentTarget;
    receiptCheck.current.controller.abort();
    receiptCheck.current = undefined; sending.current = false;
    setCheckingReceipt(false); setBusy(false);
  };
  const [retryReady, setRetryReady] = useState<number>();
  const [retryReview, setRetryReview] = useState<symbol>();
  const retryToken = useRef<symbol>();
  const clearRetryReview = () => { retryToken.current = undefined; setRetryReview(undefined); };
  const active = useRef<WorkshopRoom | null>(p.room);
  active.current = p.room;
  useLayoutEffect(() => () => {
    active.current = null;
    if (receiptCheck.current?.cancellable) receiptCheck.current.controller.abort();
    receiptCheck.current = undefined;
  }, []);
  const people = p.people;
  const scopeKey = p.room.scope.key;
  const base = boardBase(p.room.scope);

  const decision = (): Decision => ({
    idea, title: title.trim(), rationale: rationale.trim(), review: review || null,
    followUps: rows.map((r): FollowUp => ({ title: r.title.trim(), assignee: people.find((x) => x.id === r.assignee) ?? { id: "", name: "" }, due: r.due || null })),
  });
  const pending = s.publication?.state === "publishing" ? s.publication : null;
  const d = pending && saved ? saved : decision();
  const problem = decisionProblem(d, results);

  const sending = useRef(false);
  const draftRevision = useRef(0);
  const markDraft = (next = fieldNow.current) => {
    draftRevision.current++;
    p.unfinishedDecision.current = { room: p.room, session: s.id, fields: next };
  };
  const composingDraft = useRef(false);
  const freezing = useRef(false);
  const [freezingDraft, setFreezingDraft] = useState(false);
  const editDraft = (change: (form: DecisionFields) => Partial<DecisionFields>) => {
    if (freezing.current) return;
    const next = { ...fieldNow.current, ...change(fieldNow.current) };
    fieldNow.current = next;
    markDraft(next);
    setFields(next);
  };
  const reviewKey = (value: Decision) => JSON.stringify([
    value.idea, value.title, value.rationale, value.review, value.followUps.map(f => [f.title, f.assignee.id, f.assignee.name, f.due]),
  ]);
  const live = () => p.isOpen() && active.current === p.room && p.room.status === "live" && !p.room.readOnly &&
    p.room.scope.key === scopeKey && p.room.scope.self?.id === me.id;
  const mine = sessionId(me.id);
  const current = () => {
    const entry = p.room.get(mine);
    const session = entry && !entry.pending ? ownSession(entry) : null;
    return entry && session?.id === s.id && readSession(p.room.entries())?.id === s.id ? { entry, session } : null;
  };
  const reconcile = async (seq: number, out: PublishResult) => {
    const latest = current();
    const acceptedAlready = latest?.session.publication?.state === "published" &&
      latest.session.publication.decisionTask?.id === out.decisionTask.id;
    if (acceptedAlready) return;
    if (!live() || !latest || latest.entry.seq !== seq) {
      throw new Error("The decision is on the Board. Reopen the workshop to check its current status.");
    }
    await p.room.update(mine, published(latest.session, me, Date.now(), out.decisionTask, out.tasks), { ifSeq: seq });
  };
  const check = async () => {
    if (!p.isOpen() || sending.current || !base || !p.request || !pending || !saved) return;
    const ticket = { cancellable: true, controller: new AbortController() };
    receiptCheck.current = ticket; setCheckingReceipt(true);
    p.onProblem(null); sending.current = true; setBusy(true); setRetryReady(undefined); clearRetryReview();
    try {
      const start = current();
      if (!live() || !start || start.session.publication?.state !== "publishing" ||
          !start.session.decision || reviewKey(start.session.decision) !== reviewKey(saved)) {
        throw new Error("Reconnect to the exact workshop before checking publication.");
      }
      const out = await checkPublication(p.request, base, start.session, start.session.decision, ticket.controller.signal);
      if (receiptCheck.current !== ticket) return;
      ticket.cancellable = false; setCheckingReceipt(false);
      if (out) await reconcile(start.entry.seq, out);
      else if (live() && current()?.entry.seq === start.entry.seq) setRetryReady(start.entry.seq);
    } catch (e) {
      if (receiptCheck.current === ticket && live()) p.onProblem(`Publication not confirmed: ${explain(e)}`);
    } finally {
      if (receiptCheck.current === ticket) {
        receiptCheck.current = undefined; sending.current = false;
        setCheckingReceipt(false); setBusy(false);
      }
    }
  };
  const publish = async (retry = false) => {
    if (!p.isOpen() || sending.current || (!retry && composingDraft.current)) return;
    if (retry ? !pending || !retryReview || retryToken.current !== retryReview || retryReady === undefined : !!pending) return;
    if (retry) clearRetryReview();
    if (!base || !p.request) { p.onProblem("Publishing needs the Board app, in a team workspace."); return; }
    if (problem) { p.onProblem(problem); return; }
    const revision = draftRevision.current;
    p.onProblem(null); sending.current = true; setBusy(true);
    try {
      if (!live()) throw new Error("Reconnect to this workshop and review its current decision.");
      await requireWorkshopPublication(p.request, me.id);
      const seen = current();
      if (!live() || !seen || seen.session.stage !== "decide" || readSession(p.room.entries())?.id !== s.id) {
        throw new Error("Reconnect to this workshop and review its current decision.");
      }
      if (!retry && revision !== draftRevision.current) {
        throw new Error("The decision draft changed. Review it and publish again.");
      }
      const reviewed = reviewKey(d);
      if (seen.session.publication?.state === "publishing") {
        if (!pending || !retry || seen.entry.seq !== retryReady || !seen.session.decision || reviewKey(seen.session.decision) !== reviewed) {
          throw new Error("Another pane started publishing. Review that decision before retrying.");
        }
      } else {
        freezing.current = true; setFreezingDraft(true);
        const claimed = await p.room.update(mine, publishing(seen.session, d, me, Date.now()), { ifSeq: seen.entry.seq });
        if (claimed.pending) throw new Error("Canvas hasn’t confirmed the reviewed decision. Nothing was sent to the Board.");
      }
      const started = current();
      if (!live() || !started || started.session.stage !== "decide" ||
          started.session.publication?.state !== "publishing" || !started.session.decision ||
          reviewKey(started.session.decision) !== reviewed || readSession(p.room.entries())?.id !== s.id) {
        throw new Error("The workshop changed. Review its current decision before trying again.");
      }

      setRetryReady(undefined); clearRetryReview();
      const out = await publishDecision(p.request, base, started.session, started.session.decision);
      await reconcile(started.entry.seq, out);
    } catch (e) {
      if (live()) p.onProblem(isCollabPermissionError(e) ? "Your role on this board is view-only, so you cannot publish." :
        `Publication not confirmed: ${explain(e)}`);
    } finally {
      sending.current = false; setBusy(false);
      freezing.current = false; setFreezingDraft(false);
    }
  };

  const setRow = (i: number, patch: Partial<FollowUpRow>) => editDraft(form => ({ rows: form.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)) }));
  if (pending && saved) {
    return (
      <section ref={publishingPanel} class="wk-section" aria-labelledby="wk-decide">
        <KeepsKeys of={publishingPanel} />
        <h3 id="wk-decide">Publishing</h3>
        <p class="chat-note" role="status">{pending.by.id === me.id ? "You" : pending.by.name} started publishing "{saved.title}" with {plural(saved.followUps.length, "follow-up task")}. Checking does not send anything to the Board.</p>
        <Button class="wk-check-receipt" kind="primary" size="sm" disabled={busy} onClick={() => void check()}>Check publication</Button>
        {checkingReceipt && <Button size="sm" onClick={stopChecking}>Stop checking</Button>}
        {retryReady !== undefined && retryReady === current()?.entry.seq && <>
          <p class="chat-note">No receipt for this decision yet. An earlier request could still arrive.</p>
          {retryReview ? <section aria-label="Confirm workshop publication retry">
            <p>Retry "{saved.title}" with these follow-ups?</p>
            <ul>{saved.followUps.map((f, i) => <li key={i}>{f.title} · {f.assignee.name}</li>)}</ul>
            <Button size="sm" disabled={busy} onClick={() => void publish(true)}>Confirm retry</Button>
            <Button size="sm" disabled={busy} onClick={clearRetryReview}>Cancel retry</Button>
          </section> : <Button size="sm" disabled={busy} onClick={() => { setRetryReview(retryToken.current = Symbol()); }}>Review retry</Button>}
        </>}
      </section>
    );
  }
  return (
    <section class="wk-section" aria-labelledby="wk-decide">
      <h3 id="wk-decide">Decision</h3>
      <form class="wk-form" onSubmit={(e) => { e.preventDefault(); void publish(); }}
        onCompositionStart={() => { composingDraft.current = true; markDraft(); }}
        onCompositionEnd={() => { composingDraft.current = false; }}>
        <fieldset class="wk-field" disabled={freezingDraft}>
          <legend>Chosen idea</legend>
          {results.map((r) => (
            <Radio key={r.idea} name="wk-idea" checked={idea === r.idea} label={`${r.text} (${plural(r.votes, "vote")})`}
              onChange={() => editDraft(form => ({ idea: r.idea, title: !form.title || results.some(x => x.text.slice(0, LIMITS.task) === form.title) ? r.text.slice(0, LIMITS.task) : form.title }))} />
          ))}
        </fieldset>
        <label class="wk-field"><span>Decision title</span><input class="inp" value={title} maxLength={LIMITS.task} disabled={freezingDraft} onInput={(e) => editDraft(() => ({ title: e.currentTarget.value }))} /></label>
        <details class="set-disc" open={!!rationale || !!review}>
          <summary>More decision options</summary>
          <label class="wk-field"><span>Why (optional)</span><textarea class="inp" rows={2} value={rationale} maxLength={LIMITS.rationale} disabled={freezingDraft} onInput={(e) => editDraft(() => ({ rationale: e.currentTarget.value }))} /></label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the date box in it is an input */}
          <label class="wk-field"><span>Review date (optional)</span><DateInput class="inp" value={review} disabled={freezingDraft} onInput={(day) => editDraft(() => ({ review: day }))} /></label>
        </details>
        <fieldset ref={followUps} class="wk-field" disabled={freezingDraft}>
          <legend>Follow-up tasks</legend>
          <KeepsKeys of={followUps} />
          {rows.map((r, i) => (
            <section key={i} class="wk-row" aria-label={`Follow-up ${i + 1}`}>
              <input class="inp" aria-label={`Follow-up ${i + 1} title`} value={r.title} maxLength={LIMITS.task} placeholder="What needs doing" onInput={(e) => setRow(i, { title: e.currentTarget.value })} />
              <select class="inp" aria-label={`Follow-up ${i + 1} owner`} value={r.assignee} onChange={(e) => setRow(i, { assignee: e.currentTarget.value })}>
                <option value="">Owner…</option>
                {people.map((x) => <option key={x.id} value={x.id}>{x.id === me.id ? `${x.name} (you)` : x.name}</option>)}
              </select>
              <DateInput class="inp" aria-label={`Follow-up ${i + 1} due date`} value={r.due} onInput={(due) => setRow(i, { due })} />
              {rows.length > 1 && <IconButton icon="trash" label={`Remove follow-up ${i + 1}`} onClick={() => editDraft(form => ({ rows: form.rows.filter((_, k) => k !== i) }))} />}
            </section>
          ))}
          {rows.length < LIMITS.followUps && <Button size="sm" kind="ghost" class="flush" onClick={() => editDraft(form => ({ rows: [...form.rows, blankRow()] }))}>Add follow-up</Button>}
        </fieldset>
        {problem && <p class="chat-note" role="note">{problem}</p>}
        <Button type="submit" kind="primary" size="sm" disabled={busy || !!problem}>{busy ? "Publishing…" : "Publish decision and tasks"}</Button>
      </form>
    </section>
  );
}

function Published({ session: s, room }: { session: Session; room: WorkshopRoom }) {
  const pub = s.publication, d = s.decision;
  // Where each follow-up stands on the Board now (boardTasks.ts). Without that they are listed as they were published.
  const place = useMemo(() => taskPlace(room.scope), [room]), reads = useBoardReads(place, (pub?.tasks ?? []).map((t) => t.id), true);
  const [problem, setProblem] = useState<string | null>(null);
  if (!pub || !d) return null;
  return (
    <section class="wk-section" aria-labelledby="wk-published">
      <h3 id="wk-published">Published to the Board</h3>
      <p class="chat-note" role="status" title={pub.decisionTask ? `Task ${pub.decisionTask.id}` : undefined}>Decision "{d.title}" published by {pub.by.name}.</p>
      <ul class="wk-list" aria-label="Follow-up tasks">
        {(pub.tasks ?? []).map((t) => (
          <li key={t.id} class="wk-item" title={`Task ${t.id}`}><div class="wk-idea"><span class="chat-body">{t.title}</span><span class="chat-meta"><TaskStand standing={standing(reads.read, t.id)} was={t.assignee?.name ?? "Unassigned"} /></span></div>
            {place && reads.installed && standing(reads.read, t.id).is !== "gone" && <Button size="sm" kind="ghost" label={`Open “${t.title}” on the Board`} onClick={() => setProblem(openTask(place, t.id))}>Open</Button>}
          </li>
        ))}
      </ul>
      <ErrorNote error={problem} />
    </section>
  );
}
