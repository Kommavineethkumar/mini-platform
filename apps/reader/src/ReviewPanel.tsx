// The review side panel (Prompt 32): notes on the revision that is open, where each one stands in the latest copy, the
// accessible page-text fallback, and — for a PDF from this device — the explicit "share for review" step that shows what
// leaves before anything is sent. All Portal calls go through `ReviewClient` (review.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Icon, LinkButton, linkButtonClass, PresenceStack, useListMotion } from "@mini/kit";
import { MiniApiError } from "@mini/sdk";
import { anchorFor, explainReview, MAX_SHARE_BYTES, noteStatus, sharePlan, uploadBody, type Note, type ReviewClient, type ReviewRef, type ReviewView, type RevisionMeta, type RevisionPages, type ReplyReceipt } from "./review";
import { draftKey, reviewDraftStore, samePassage, type Draft, type DraftKv } from "./reviewDrafts";
import { PeopleHere } from "./live/PeopleHere";
import { useSeen, useSteady } from "./live/panelHooks";
import { noteKey, replyKeyOf } from "./live/people";
import type { FollowPerson } from "./live/useFollowPerson";
import type { LiveReview } from "./live/useLiveReview";
import { didReview, type Discussion, discussWords } from "./live/useSharedReview";
import { lazyPanel } from "./lazyPanel";
import { useSidePanel } from "./motion";
import { type LineDraft, lineUnsent } from "./looks/line";
import type { ReviewMarks } from "./reviewMarks/useReviewMarks";
import type { WorkApi } from "./reviewwork/seam";
import { sortOut } from "./tasks/resolve";
import type { TasksApi } from "./tasks/ReviewTasks";
import { matchesReply, matchesReplyDraft, replyReceiptStore, savedReplyStore, type PendingReply, type SavedReply } from "./replyReceipts";

const Looks = lazyPanel(() => import("./looks/Looks").then((m) => m.Looks));

export interface ActiveReview {
  view: ReviewView;
  /** The revision on screen. */
  revision: number;
  /** Its page text, the fallback when a passage cannot be shown exactly or Reader cannot draw it. */
  pages: RevisionPages["pages"];
  textLayer: boolean;
  /** The note the link pointed at, when it could not be placed exactly on the page. */
  inexact?: { page: number; reason: string } | null;
  /** The session's document generation this review was opened into; another document means no review. */
  generation: number;
}

export interface ProjectChoice { projectId: string; label: string }
export type EarlierRevisionResult = "selected" | "unavailable" | "draft" | "retired";
export interface EarlierRevisions {
  key: string;
  rows: Pick<RevisionMeta, "revision" | "sha256" | "readable">[];
  open(row: EarlierRevisions["rows"][number], mayReplace: () => boolean): Promise<EarlierRevisionResult>;
}

export interface ReviewPanelProps {
  client: ReviewClient | null;
  /** Why there is no client (no Portal account here, or Reader not allowed to reach it). */
  unavailable: string;
  active: ActiveReview | null;
  page: number;
  /** Present only when the normal review GET and the verified open PDF have the same active Portal scope. */
  commentRefresh?: { key: string; current(): boolean; matches(view: ReviewView): boolean; apply(view: ReviewView): void; read(): Promise<ReviewView> };
  /** For sharing (only once its text is read, so a PDF with text is never shared as a scan): the open file's base name, bytes (null when it cannot be shared) and page text. */
  local: { name: string; bytes: Uint8Array | null; texts: string[]; title: string; textReady: boolean } | null;
  projects: () => Promise<ProjectChoice[]>;
  selection: () => string;
  onOpen: (ref: ReviewRef) => void;
  /** Local return for the already-open draft and verified PDF; other review opens use onOpen. */
  onDraftPage?: (ref: ReviewRef, hash: string) => unknown;
  earlierRevisions?: EarlierRevisions;
  /** A local cue only for the already-confirmed review and exact page opened by a note link. */
  linkedNote?: { ref: ReviewRef; current(): boolean };
  onGoto: (note: Note) => void;
  matchingPage?: { forNote(note: Note): number | undefined; go(note: Note, page: number): void };
  onChanged: (view: ReviewView) => void;
  onClose: () => void;
  draftKv?: DraftKv;
  draftWorkspace?: string;
  isDraftScopeCurrent?: (account: string, workspace: string | undefined) => boolean;
  /** True while a comment or a reply is written here and not sent, for the Reader to ask before a PDF is closed from the sidebar. */
  unsent?: { current: boolean };
  /** Who else is reading and what is new (live/). Left out, the panel is as it is with nobody else and no room. */
  live?: { review: LiveReview; follow: FollowPerson; pages: number; go(page: number): void };
  /** Review notes on the page (Labs): each comment's mark, and the comment whose mark was chosen. */
  marks?: ReviewMarks | null;
  /** Who has looked at this review (Labs; looks/). Only while the review's project is in front. */
  looks?: boolean;
  /** Tasks made from comments, and which are resolved (Labs; tasks/): what stands under each comment, and which are listed. */
  tasks?: TasksApi | null;
  /** How much of the review is settled, and going over the rest together (Labs; reviewwork/). */
  work?: Pick<WorkApi, "head" | "more"> | null;
  /** A link led to this comment: its row comes into view and takes the focus, once it is here. */
  reveal?: { id: string; shown(): void };
  /** Mini's discussion of this review. A comment here is always about a page or a passage; what is about the whole document goes there. */
  discussion?: Discussion;
}

type OpenDraft = Draft & { savedId?: string };
type DraftClose = { opening: string; edit: number };
const MAX_OPEN_DRAFTS = 8;
const MAX_REPLY_DRAFTS = 16;
/** How long "Comment added." stays: the comment itself is in the list by then. */
const ADDED_MS = 6000;
type ReplyDrafts = {
  compositionIn: (container: Element | null) => boolean;
  getReply: (id: string) => string;
  mayEditReply: (id: string) => boolean;
  editReply: (id: string, body: string) => void;
  pendingReply: (id: string) => PendingReply | undefined;
  replyBlock: string;
  checkReply: (pending: PendingReply) => void;
  replyCleanup: (pending: PendingReply) => boolean;
  retryReplyCleanup: (pending: PendingReply) => void;
  savedReply: (note: Note) => SavedReply | undefined;
  keepReply: ((note: Note, body: string) => void) | undefined;
  restoreReply: (note: Note) => void;
  removeReply: (note: Note) => void;
};
/** A comment among the resolved ones is only in sight with their line open. */
const unfold = (el: HTMLElement | undefined) => { const line = el?.closest("details"); if (line && !line.open) line.open = true; };
const NOTHING_NEW: ReadonlySet<string> = new Set();
/** A number that is another one for another view object, for a dependency written as text. */
const stamps = new WeakMap<ReviewView, number>();
let stampCount = 0;
const stamp = (view: ReviewView): number => {
  const had = stamps.get(view);
  if (had !== undefined) return had;
  stamps.set(view, ++stampCount);
  return stampCount;
};
const replyKey = (reviewId: string, noteId: string) => JSON.stringify([reviewId, noteId]);

export function ReviewPanel(p: ReviewPanelProps) {
  return <ReviewPane key={JSON.stringify([p.client?.account, p.draftWorkspace])} {...p} />;
}

function ReviewPane(p: ReviewPanelProps) {
  const composing = useRef<EventTarget | null>(null);
  // Focus leaving an IME input is not proof that its final text was committed.
  const historyComposition = useRef<EventTarget | null>(null);
  const historyDraftVisit = useRef(0);
  const ownUnsent = useRef(false);
  const hasOpenDraft = p.unsent ?? ownUnsent;
  const compositionIn = (container: Element | null) =>
    composing.current instanceof Node && !!container?.contains(composing.current);
  const [drafts, setDrafts] = useState<Record<string, OpenDraft>>({});
  const [replies, setReplies] = useState<Map<string, string>>(() => new Map());
  const active = p.active;
  const reviewId = active?.view.review.id ?? "";
  // Here, not in the thread: that one begins anew with every revision.
  const [lines, setLines] = useState<Record<string, LineDraft | null>>({});
  const lineDraft = lines[reviewId] ?? null;
  const getReply = (id: string) => replies.get(replyKey(reviewId, id)) ?? "";
  const editReply = (id: string, body: string) => {
    if (body) hasOpenDraft.current = true;
    historyDraftVisit.current++;
    setReplies(previous => {
      const slot = replyKey(reviewId, id);
      if (body && !previous.has(slot) && previous.size >= MAX_REPLY_DRAFTS) return previous;
      const next = new Map(previous);
      if (body) next.set(slot, body);
      else next.delete(slot);
      return next;
    });
  };
  const meta = active?.view.revisions.find(r => r.revision === active.revision);
  const key = active && meta ? draftKey({ reviewId:active.view.review.id, revision:meta.revision }, meta.sha256) : "";
  const account = p.client?.account, workspace = p.draftWorkspace;
  const openReviewKey = active && key ? JSON.stringify([key, active.generation]) : "";
  const deniedComments = useRef("");
  const live = p.live?.review;
  const commentsDenied = () => !!openReviewKey && (deniedComments.current === openReviewKey || live?.denied === true);
  const [refreshNote, setRefreshNote] = useState<{ key: string; message: string }>();
  const storage = useMemo(() => p.draftKv && account && workspace ? reviewDraftStore(p.draftKv, account, workspace) : null,
    [p.draftKv, account, workspace]);
  const reviewScopeCurrent = () => !!account && !commentsDenied() && (p.isDraftScopeCurrent?.(account, workspace) ?? true);
  const scopeCurrent = () => !!workspace && reviewScopeCurrent();
  const replyStorage = useMemo(() => p.draftKv && account && workspace ? replyReceiptStore(p.draftKv, account, workspace) : null,
    [p.draftKv, account, workspace]);
  const savedReplyStorage = useMemo(() => p.draftKv && account && workspace ? savedReplyStore(p.draftKv, account, workspace) : null,
    [p.draftKv, account, workspace]);
  const [savedReplies, setSavedReplies] = useState<SavedReply[]>([]);
  const [readySavedReplyStore, setReadySavedReplyStore] = useState<typeof savedReplyStorage>(null);
  const [failedSavedReplyStore, setFailedSavedReplyStore] = useState<typeof savedReplyStorage>(null);
  const failedSavedReplyLoad = useRef<typeof savedReplyStorage>(null);
  const [savedReplyAttempt, retrySavedReplyRead] = useState(0);
  const savedReplyReadFailed = !!savedReplyStorage && failedSavedReplyStore === savedReplyStorage && scopeCurrent();
  const savedReplyReady = !!savedReplyStorage && readySavedReplyStore === savedReplyStorage;
  const replyAnchor = (note: Note) => ({ reviewId, commentId:note.id, revision:note.revision, contentHash:note.contentHash, page:note.anchor.page });
  const savedReply = (note: Note) => savedReplyReady && scopeCurrent() ? savedReplies.find(row => matchesReplyDraft(row, replyAnchor(note))) : undefined;
  useEffect(() => {
    if (!savedReplyStorage) return;
    let live = true;
    failedSavedReplyLoad.current = null;
    setFailedSavedReplyStore(null);
    void savedReplyStorage.list().then(rows => {
      if (live && scopeCurrent()) { setSavedReplies(rows); setReadySavedReplyStore(savedReplyStorage); }
    }, () => {
      if (live && scopeCurrent()) {
        failedSavedReplyLoad.current = savedReplyStorage;
        setFailedSavedReplyStore(savedReplyStorage);
      }
    });
    return () => { live = false; };
  }, [savedReplyStorage, savedReplyAttempt]);

  const [pendingReplies, setPendingReplies] = useState<PendingReply[]>([]);
  const [readyReplyStore, setReadyReplyStore] = useState<typeof replyStorage>(null);
  const [failedReplyStore, setFailedReplyStore] = useState<typeof replyStorage>(null);
  const failedReplyLoad = useRef<typeof replyStorage>(null);
  const [replyReadAttempt, retryReplyRead] = useState(0);
  const replyReadFailed = !!replyStorage && failedReplyStore === replyStorage && scopeCurrent();
  const replyReady = !!replyStorage && readyReplyStore === replyStorage;
  const keyedReplies = active?.view.replyReceipts === 1;
  const pendingReply = (id: string) => replyReady ? pendingReplies.find(r => r.reviewId === reviewId && r.commentId === id) : undefined;
  const replyBlock = replyReadFailed ? "Replies are unavailable until Reader can check pending replies." :
    replyStorage && !replyReady ? "Checking for pending replies on this device." : keyedReplies && !replyStorage
    ? "This workspace needs private reply storage before sending." : "";
  const mayEditReply = (id: string) => !replyBlock && !pendingReply(id)
    && (replies.has(replyKey(reviewId, id)) || replies.size < MAX_REPLY_DRAFTS);
  useEffect(() => {
    if (!replyStorage) return;
    let live = true;
    failedReplyLoad.current = null;
    setFailedReplyStore(null);
    void replyStorage.list().then(rows => {
      if (live && scopeCurrent()) { setPendingReplies(rows); setReadyReplyStore(replyStorage); }
    }, () => {
      if (live && scopeCurrent()) {
        failedReplyLoad.current = replyStorage;
        setFailedReplyStore(replyStorage);
      }
    });
    return () => { live = false; };
  }, [replyStorage, replyReadAttempt]);
  const [stored, setStored] = useState<Awaited<ReturnType<NonNullable<typeof storage>["list"]>>>([]);
  const [readyStore, setReadyStore] = useState<typeof storage>(null);
  const [failedStore, setFailedStore] = useState<typeof storage>(null);
  const failedLoad = useRef<typeof storage>(null);
  const [readAttempt, retryRead] = useState(0);
  const ready = !!storage && readyStore === storage && scopeCurrent();
  const commentReadFailed = !!storage && failedStore === storage && scopeCurrent();
  useEffect(() => {
    if (!storage) return;
    let live = true;
    failedLoad.current = null;
    setFailedStore(null);
    void storage.list().then(rows => {
      if (live && scopeCurrent()) { setStored(rows); setReadyStore(storage); }
    }, () => {
      if (live && scopeCurrent()) {
        failedLoad.current = storage;
        setFailedStore(storage);
      }
    });
    return () => { live = false; };
  }, [storage, readAttempt]);
  const visibleKey = useRef(key);
  visibleKey.current = key;
  const visiblePage = useRef(p.page);
  visiblePage.current = p.page;
  useLayoutEffect(() => () => { visibleKey.current = ""; }, []);
  const draft = drafts[key];
  const mayDraft = !!draft || Object.keys(drafts).length < MAX_OPEN_DRAFTS;
  const otherDrafts = Object.entries(drafts).filter(([k, d]) => k !== key && d.ref.reviewId === active?.view.review.id);
  const setDraft = (value?: OpenDraft) => {
    if (value) hasOpenDraft.current = true;
    historyDraftVisit.current++;
    setDrafts(previous => {
      const next = { ...previous };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  };
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState<{ key: string; message: string }>();
  const visibleError = actionError?.key === key ? actionError.message : error;
  const [busy, setBusy] = useState(false);
  /** `passing`: it only says that all went well, and goes by itself. */
  const [receiptNote, setReceiptNote] = useState<{ key: string; message: string; passing?: boolean }>();
  useEffect(() => { if (!receiptNote?.passing) return; const t = setTimeout(() => setReceiptNote(undefined), ADDED_MS); return () => clearTimeout(t); }, [receiptNote]);
  const confirmedCommentChecks = useRef(new Set<string>());
  const submitting = useRef(false);
  const keepingLocalDraft = useRef(false);
  const closed = useRef(false);
  useLayoutEffect(() => {
    closed.current = false;
    return () => { closed.current = true; hasOpenDraft.current = false; };
  }, []);
  const close = () => {
    if (closed.current) return;
    closed.current = true;
    p.onClose();
  };
  const currentOpening = () => !closed.current && visibleKey.current === key && visiblePage.current === p.page &&
    (!p.isDraftScopeCurrent || !account || !workspace || p.isDraftScopeCurrent(account, workspace));
  const currentNavigation = () => !commentsDenied() && currentOpening();
  const earlier = p.earlierRevisions;
  const noPrivateDraft = Object.keys(drafts).length === 0 && replies.size === 0;
  hasOpenDraft.current = !noPrivateDraft || Object.values(lines).some(lineUnsent);
  const closeOpening = JSON.stringify([openReviewKey, p.page, p.commentRefresh?.key]);
  const visibleCloseOpening = useRef(closeOpening);
  visibleCloseOpening.current = closeOpening;
  const requestedClose = useRef<DraftClose>();
  const [draftClose, setDraftClose] = useState<DraftClose>();
  // A refusal hides shared comments; it does not retire this opening's private draft or authorize discarding it.
  const mayReviewClose = () => !!openReviewKey && currentOpening() &&
    (p.commentRefresh?.current() ?? true) && !submitting.current;
  const reviewCurrent = (choice: DraftClose) => requestedClose.current === choice &&
    visibleCloseOpening.current === choice.opening && choice.edit === historyDraftVisit.current &&
    mayReviewClose() && historyComposition.current === null && hasOpenDraft.current;
  const dismissClose = (choice: DraftClose) => {
    if (requestedClose.current !== choice) return;
    requestedClose.current = undefined;
    setDraftClose(undefined);
  };
  const reviewingClose = !!draftClose && reviewCurrent(draftClose);
  useLayoutEffect(() => {
    if (draftClose && !reviewingClose) dismissClose(draftClose);
  }, [draftClose, reviewingClose]);
  const requestClose = () => {
    if (closed.current || keepingLocalDraft.current) return;
    if (!mayReviewClose()) { close(); return; } // The existing close path still cancels a preparing send.
    if (historyComposition.current !== null) return;
    if (!hasOpenDraft.current) { close(); return; }
    if (requestedClose.current && reviewCurrent(requestedClose.current)) return;
    const choice = { opening: closeOpening, edit: historyDraftVisit.current };
    requestedClose.current = choice;
    setDraftClose(choice);
  };
  const drawnDraftStatus = useRef({ clean: false, visit: 0 });
  drawnDraftStatus.current = { clean: noPrivateDraft, visit: historyDraftVisit.current };
  const earlierRead = useRef<symbol>();
  const [earlierStatus, setEarlierStatus] = useState<
    { key: string; state: "loading"; revision: number; sha256: string } |
    { key: string; state: "unavailable" | "draft" | "composing" }
  >();
  useLayoutEffect(() => {
    if (historyComposition.current instanceof Node && !historyComposition.current.isConnected) historyComposition.current = null;
  }, [key]);
  const status = earlierStatus?.key === earlier?.key ? earlierStatus : undefined;
  const chooseEarlier = async (row: EarlierRevisions["rows"][number]) => {
    const visit = historyDraftVisit.current;
    const clean = () => currentNavigation() && !submitting.current && historyComposition.current === null &&
      drawnDraftStatus.current.clean && drawnDraftStatus.current.visit === visit && historyDraftVisit.current === visit;
    if (!earlier || earlierRead.current || row.readable !== true || !currentNavigation()) return;
    if (historyComposition.current !== null) { setEarlierStatus({ key: earlier.key, state: "composing" }); return; }
    if (!clean()) return;
    const request = Symbol();
    earlierRead.current = request;
    setEarlierStatus({ key: earlier.key, state: "loading", revision: row.revision, sha256: row.sha256 });
    try {
      const result = await earlier.open(row, () => earlierRead.current === request && clean());
      if (earlierRead.current !== request || closed.current) return;
      setEarlierStatus(result === "draft" || result === "unavailable" ? { key: earlier.key, state: result } : undefined);
    } finally { if (earlierRead.current === request) earlierRead.current = undefined; }
  };
  const openRef = (ref: ReviewRef) => { if (currentNavigation()) p.onOpen(ref); };
  const returnToDraftPage = (ref: ReviewRef, hash: string) => {
    if (!currentNavigation()) return;
    if (p.onDraftPage) return p.onDraftPage(ref, hash);
    p.onOpen(ref);
  };
  const goToNote = (note: Note) => { if (currentNavigation()) p.onGoto(note); };
  const matching = p.matchingPage;
  const safeMatch = matching && {
    forNote: matching.forNote,
    go: (note: Note, page: number) => { if (currentNavigation() && !submitting.current) matching.go(note, page); },
  };
  const run = async (fn: () => Promise<void>) => {
    // A second form submit can arrive before the disabled controls render.
    if (closed.current || submitting.current) return;
    historyDraftVisit.current++;
    submitting.current = true;
    setBusy(true);
    setError("");
    setActionError(undefined);
    try { await fn(); }
    catch (e) { setActionError({ key, message:explainReview(e) }); }
    finally { submitting.current = false; setBusy(false); }
  };

  const rereadComments = () => {
    const scope = p.commentRefresh, client = p.client;
    const current = () => !closed.current && visibleKey.current === key && !!scope?.current() &&
      !!account && (p.isDraftScopeCurrent?.(account, workspace) ?? true);
    if (!scope || !client || !openReviewKey || !current()) return;
    void run(async () => {
      setRefreshNote(undefined);
      try {
        const fresh = await scope.read();
        if (!current()) return;
        if (!scope.matches(fresh)) {
          setRefreshNote({ key: scope.key, message: "Couldn’t verify fresh comments for this exact review." });
          return;
        }
        deniedComments.current = "";
        setReceiptNote(undefined);
        setRefreshNote({ key: scope.key, message: "Review comments refreshed." });
        scope.apply(fresh);
      } catch (error) {
        if (!current()) return;
        const status = (error as { status?: number })?.status;
        if (status === 401 || status === 403 || status === 404) {
          deniedComments.current = openReviewKey;
          live?.deny();
          setRefreshNote({ key: scope.key, message: "Review comments are no longer available. Your PDF is still open." });
        } else {
          setRefreshNote({ key: scope.key, message: "Couldn’t refresh review comments. Try again." });
        }
      }
    });
  };

  const keepReply = (note: Note, body: string) => run(async () => {
    if (!savedReplyStorage || !savedReplyReady || !scopeCurrent() || visibleKey.current !== key
        || !body.trim() || savedReply(note) || !mayEditReply(note.id)) return;
    keepingLocalDraft.current = true;
    try {
      const rows = await savedReplyStorage.keep({ ...replyAnchor(note), body });
      if (!scopeCurrent() || !visibleKey.current) return;
      setSavedReplies(rows);
      setReplies(previous => {
        const slot = replyKey(reviewId, note.id);
        if (previous.get(slot) !== body) return previous;
        const next = new Map(previous);
        next.delete(slot);
        return next;
      });
    } finally { keepingLocalDraft.current = false; }
  });
  const restoreReply = (note: Note) => run(async () => {
    const saved = savedReply(note);
    if (!saved || !savedReplyStorage || getReply(note.id) || visibleKey.current !== key || !mayEditReply(note.id)) return;
    const rows = await savedReplyStorage.list();
    if (!scopeCurrent() || visibleKey.current !== key) return;
    setSavedReplies(rows);
    const exact = rows.find(row => row.id === saved.id && row.body === saved.body && matchesReplyDraft(row, replyAnchor(note)));
    if (!exact) throw new Error("The saved reply changed in another Reader view. Nothing was restored.");
    setReplies(previous => {
      const slot = replyKey(reviewId, note.id);
      if (previous.has(slot) || previous.size >= MAX_REPLY_DRAFTS) return previous;
      return new Map(previous).set(slot, exact.body);
    });
  });
  const removeReply = (note: Note) => run(async () => {
    const saved = savedReply(note);
    if (!saved || !savedReplyStorage || visibleKey.current !== key) return;
    const rows = await savedReplyStorage.remove(saved);
    if (scopeCurrent() && visibleKey.current) setSavedReplies(rows);
  });

  const clearSentDraft = async (draft: SavedReply | undefined, requireCleanup = false) => {
    if (!draft) return;
    if (!savedReplyStorage || !scopeCurrent()) {
      if (requireCleanup) throw new Error("The original private reply draft is unavailable.");
      return;
    }
    try {
      const rows = await savedReplyStorage.remove(draft);
      if (scopeCurrent() && visibleKey.current) setSavedReplies(rows);
    } catch (error) {
      if (requireCleanup) throw error;
      if (scopeCurrent() && visibleKey.current === key) setError("Your reply was confirmed, but Reader couldn't clear its private saved copy.");
    }
  };

  const readOriginalReview = async (client: ReviewClient, id: string) => {
    const project = active?.view.review.projectId;
    const fresh = await client.view(id).catch(() => null);
    return fresh?.review?.id === id && fresh.review.projectId === project ? fresh : null;
  };
  const refreshAfterSend = async (client: ReviewClient, id: string, kind: "Comment" | "Reply") => {
    live?.written();
    if (!reviewScopeCurrent() || visibleKey.current !== key) return;
    setReceiptNote(undefined);
    didReview(kind === "Comment" ? "commented on it" : "replied to a comment");
    const fresh = await readOriginalReview(client, id);
    if (!reviewScopeCurrent() || visibleKey.current !== key) return;
    if (fresh) p.onChanged(fresh);
    else setReceiptNote({ key, message:`${kind} sent. Reopen the review to refresh it.` });
  };

  const replyStatusKey = (id: string) => replyKey(reviewId, id);
  const [replyStatus, setReplyStatus] = useState<{ key: string; message: string }>();
  const confirmedReplyChecks = useRef(new Map<string, ReplyReceipt>());
  const clearConfirmedReply = async (pending: PendingReply) => {
    const exact = confirmedReplyChecks.current.get(pending.requestId);
    if (!exact || !replyStorage || !scopeCurrent()) return;
    try {
      if (pending.savedDraftId) await clearSentDraft({ ...pending, id:pending.savedDraftId }, true);
      await replyStorage.confirm(pending, exact);
      const rows = await replyStorage.list();
      if (scopeCurrent() && !closed.current) {
        confirmedReplyChecks.current.delete(pending.requestId);
        setPendingReplies(rows);
      }
    } catch {
      if (scopeCurrent() && !closed.current && visibleKey.current === key) {
        setActionError({ key, message:"Your organisation confirmed the reply, but Reader couldn't clear this device's check." });
      }
    }
  };
  const finishConfirmedReply = async (pending: PendingReply, receipt: ReplyReceipt | undefined, client: ReviewClient, checked = false) => {
    if (!receipt || !matchesReply(pending, receipt)) throw new Error("Your organisation didn't confirm this exact reply. Nothing was sent again.");
    if (!scopeCurrent()) return;
    const current = () => scopeCurrent() && !closed.current && visibleKey.current === key;
    confirmedReplyChecks.current.set(pending.requestId, receipt);
    live?.written();
    editReply(pending.commentId, "");
    if (current()) {
      setReplyStatus({ key:replyStatusKey(pending.commentId), message: checked ? "Your organisation confirmed this reply. Nothing was sent again." : "Reply added." });
      didReview("replied to a comment");
    }
    await clearConfirmedReply(pending);
    if (!current()) return;
    const fresh = await readOriginalReview(client, pending.reviewId);
    if (fresh && current()) p.onChanged(fresh);
  };
  const sendReply = (note: Note, body: string) => run(async () => {
    const client = p.client;
    if (!client || !reviewScopeCurrent() || visibleKey.current !== key || !body.trim() || !mayEditReply(note.id)) return;
    setReplyStatus(undefined);
    const saved = savedReply(note);
    const sentDraft = saved?.body === body ? saved : undefined;
    if (keyedReplies) {
      if (!replyStorage || !scopeCurrent() || visibleKey.current !== key) return;
      const pending: PendingReply = { reviewId, commentId:note.id, revision:note.revision, contentHash:note.contentHash,
        page:note.anchor.page, requestId:crypto.randomUUID(), body, ...(sentDraft ? { savedDraftId:sentDraft.id } : {}) };
      const pendingReplies = await replyStorage.begin(pending);
      if (closed.current || !scopeCurrent() || visibleKey.current !== key) {
        await replyStorage.discardUnsent(pending);
        return;
      }
      setPendingReplies(pendingReplies);
      const result = await client.reply(reviewId, note.id, body, pending.requestId);
      const cites = result?.reply?.cites;
      await finishConfirmedReply(pending, result?.requestId && cites ? {
        requestId:result.requestId, commentId:note.id, replyId:result.reply.id,
        revision:cites.revision, contentHash:cites.contentHash, page:cites.page,
      } : undefined, client);
      return;
    } else {
      await client.reply(reviewId, note.id, body);
    }
    await clearSentDraft(sentDraft);
    editReply(note.id, "");
    await refreshAfterSend(client, reviewId, "Reply");
  });
  const checkReply = (pending: PendingReply) => run(async () => {
    const client = p.client;
    if (!client || !replyStorage || !scopeCurrent() || pending.reviewId !== reviewId || visibleKey.current !== key || confirmedReplyChecks.current.has(pending.requestId)) return;
    setReplyStatus(undefined);
    let receipt;
    try { receipt = await client.checkReply(reviewId, pending.requestId); }
    catch (error) {
      if (error instanceof MiniApiError && error.code === "not_found" && error.status === 404
          && error.message === "Review reply request not found." && scopeCurrent() && visibleKey.current === key) {
        setReplyStatus({ key:replyStatusKey(pending.commentId), message:"Your organisation has no record of this reply yet. Nothing was sent again." });
        return;
      }
      throw error;
    }
    if (!scopeCurrent() || visibleKey.current !== key) return;
    await finishConfirmedReply(pending, receipt, client, true);
  });

  const availableStored = ready ? stored : [];
  const storedHere = availableStored.filter(x => draftKey(x.draft.ref, x.hash) === key);
  const pendingComment = storedHere.find(x => x.state === "pending");
  const saved = pendingComment ?? storedHere.find(x => x.state === "saved");
  const storedElsewhere = availableStored.filter(x => draftKey(x.draft.ref, x.hash) !== key && x.draft.ref.reviewId === active?.view.review.id);
  const saveLocal = (d: OpenDraft, body: string) => run(async () => {
    if (!storage || !meta || !scopeCurrent() || !currentOpening() || saved || !body.trim()) return;
    // Track the exact live text being kept, without replacing a later edit.
    const keeping = body === d.body ? d : { ...d, body };
    if (keeping !== d) setDrafts(previous => previous[key] === d ? { ...previous, [key]: keeping } : previous);
    const { ref, passage } = d;
    keepingLocalDraft.current = true;
    try {
      const rows = await storage.keep(meta.sha256, { ref, body, passage });
      if (!scopeCurrent() || !visibleKey.current) return;
      setDrafts(previous => {
        if (previous[key] !== keeping) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
      setStored(rows);
    } finally { keepingLocalDraft.current = false; }
  });
  const restore = () => run(async () => {
    const current = () => scopeCurrent() && currentNavigation();
    if (saved?.state !== "saved" || !storage || !current() || draft || !p.client || p.page !== saved.draft.ref.page) return;
    const { ref, passage } = saved.draft;
    const exact = await p.client.revision(ref.reviewId, ref.revision);
    if (!current()) return;
    const text = exact.pages.find(x => x.page === ref.page);
    if (exact.revision.revision !== ref.revision || exact.revision.sha256 !== saved.hash || !exact.revision.readable || !text
        || (passage && !samePassage(anchorFor(text.text, passage.quote), passage))) {
      throw new Error("Reader couldn't verify the original revision and passage. The draft is still saved on this device.");
    }
    const rows = await storage.list();
    if (!current()) return;
    setStored(rows);
    const latest = rows.find(row => row.id === saved.id && row.state === "saved");
    if (!latest || draftKey(latest.draft.ref, latest.hash) !== key || latest.draft.ref.page !== ref.page
        || latest.draft.body !== saved.draft.body || !samePassage(latest.draft.passage, passage)) {
      throw new Error("The saved draft changed in another Reader view. Check the refreshed draft before restoring.");
    }
    setDrafts(previous => previous[key] ? previous : { ...previous, [key]: { ...latest.draft, savedId: latest.id } });
  });
  const clearConfirmedComment = async (id: string) => {
    if (!storage || !scopeCurrent() || !confirmedCommentChecks.current.has(id)) return;
    try {
      const rows = await storage.clearPending(id);
      if (scopeCurrent() && !closed.current) {
        confirmedCommentChecks.current.delete(id);
        setStored(rows);
      }
    } catch {
      if (scopeCurrent() && !closed.current && visibleKey.current === key) {
        setActionError({ key, message:"Your organisation confirmed the comment, but Reader couldn't clear this device's check." });
      }
    }
  };
  const finishConfirmedComment = async (id: string, client: ReviewClient, originalReview: string, checked = false) => {
    if (!scopeCurrent()) return;
    const current = () => scopeCurrent() && !closed.current && visibleKey.current === key;
    confirmedCommentChecks.current.add(id);
    live?.written();
    if (current()) {
      setReceiptNote(checked ? { key, message: "Your organisation confirmed this comment. Nothing was sent again." } : { key, message: "Comment added.", passing: true });
      didReview("commented on it");
    }
    await clearConfirmedComment(id);
    if (!current()) return;
    const fresh = await readOriginalReview(client, originalReview);
    if (fresh && current()) p.onChanged(fresh);
  };
  const prepareComment = async <T,>(prepare: () => Promise<T>): Promise<{ value: T } | undefined> => {
    try { return { value: await prepare() }; }
    catch (error) {
      const current = () => scopeCurrent() && !closed.current && visibleKey.current === key;
      if (current()) setActionError({ key, message:explainReview(error) });
      // Another pane may have prepared this comment. Keep Send blocked until its private list is rechecked.
      if (storage && current()) {
        const rows = await storage.list().catch(() => null);
        if (rows && current()) setStored(rows);
      }
      return undefined;
    }
  };
  const submitComment = (d: OpenDraft) => run(async () => {
    const onDraftPage = () => !closed.current && reviewScopeCurrent() && visibleKey.current === key && visiblePage.current === d.ref.page;
    if (!p.client || !meta || !key || pendingComment || !onDraftPage()) return;
    let requestId: string | undefined;
    let pendingId: string | undefined;
    if (d.savedId) {
      if (!storage || !scopeCurrent()) return;
      const { ref, body, passage } = d;
      const fresh = await p.client.view(ref.reviewId);
      if (!scopeCurrent() || !onDraftPage()) return;
      if (fresh.review.id !== ref.reviewId || fresh.review.projectId !== active?.view.review.projectId || !fresh.revisions.some(r =>
          r.revision === ref.revision && r.sha256 === meta.sha256 && r.readable)) {
        throw new Error("Reader couldn't verify the draft's original revision. Nothing was sent.");
      }
      // Older Portals do not accept request IDs. Never fall back to a second POST if the first was uncertain.
      requestId = fresh.commentReceipts === 1 ? crypto.randomUUID() : undefined;
      const savedId = d.savedId;
      if (!await prepareComment(() => storage.markPending(savedId, meta.sha256, { ref, body, passage }, requestId))) return;
      if (!onDraftPage()) {
        // The local receipt was prepared but no request started.
        await storage.restoreUnsent(d.savedId, requestId);
        return;
      }
      pendingId = d.savedId;
      setDraft();
      setStored(rows => rows.map(x => x.id === pendingId
        ? { ...x, state:"pending", requestId, draft:{ ref, body, passage } } : x));
    } else if (active?.view.commentReceipts === 1) {
      if (!storage || !ready || !scopeCurrent()) throw new Error("Private comment storage isn't available. Nothing was sent.");
      const freshId = crypto.randomUUID();
      requestId = freshId;
      const { ref, body, passage } = d;
      const prepared = await prepareComment(() => storage.beginPending(meta.sha256, { ref, body, passage }, freshId));
      if (!prepared) return;
      if (!onDraftPage()) {
        await storage.clearPending(requestId);
        return;
      }
      pendingId = requestId;
      setDraft();
      setStored(prepared.value);
    }
    setReceiptNote(undefined);
    const result = await p.client.comment(d.ref.reviewId, meta, d.ref.page, d.body, d.passage, requestId);
    if (pendingId && storage) {
      const note = result?.comment;
      // Even Portals without request IDs return the saved note and its exact revision and page.
      if ((requestId && result?.requestId !== requestId) || typeof note?.id !== "string" || !note.id || note.revision !== d.ref.revision
          || note.contentHash !== meta.sha256 || note.anchor?.page !== d.ref.page) {
        throw new Error("Your organisation didn't confirm this exact comment.");
      }
      if (requestId) {
        await finishConfirmedComment(pendingId, p.client, d.ref.reviewId);
        return;
      }
      await storage.clearPending(pendingId);
      if (scopeCurrent()) setStored(await storage.list());
    } else setDraft();
    await refreshAfterSend(p.client, d.ref.reviewId, "Comment");
  });
  const checkReceipt = () => run(async () => {
    if (!saved?.requestId || saved.state !== "pending" || !storage || !scopeCurrent() || !p.client || confirmedCommentChecks.current.has(saved.id)) return;
    setReceiptNote(undefined);
    const ref = saved.draft.ref;
    try {
      const result = await p.client.checkComment(ref.reviewId, saved.requestId);
      if (!scopeCurrent() || visibleKey.current !== key) return;
      if (result?.requestId !== saved.requestId || typeof result.commentId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(result.commentId)
          || result.revision !== ref.revision || result.contentHash !== saved.hash || result.page !== ref.page) {
        throw new Error("Your organisation didn't confirm this exact comment. Nothing was sent again.");
      }
      await finishConfirmedComment(saved.id, p.client, ref.reviewId, true);
    } catch (error) {
      if (error instanceof MiniApiError && error.code === "not_found" && error.status === 404
          && error.message === "Review comment request not found." && scopeCurrent() && visibleKey.current === key) {
        setReceiptNote({ key, message:"Your organisation has no record of this send yet. Nothing was sent again." });
        return;
      }
      throw error;
    }
  });

  // A review that comes in by itself waits while a send, an earlier revision or an input method is under way.
  useLayoutEffect(() => {
    if (!live) return;
    const busyNow = () => submitting.current || composing.current !== null || earlierRead.current !== undefined;
    live.busy.current = busyNow;
    return () => { if (live.busy.current === busyNow) live.busy.current = undefined; };
  }, [live?.busy]);
  const body = useRef<HTMLDivElement>(null);
  const people = live && active && !commentsDenied() ? live.people : [];
  const fresh = live?.fresh ?? NOTHING_NEW;
  const showsNew = fresh.size > 0 && !commentsDenied();
  useSteady(body, `${live?.connection}/${people.map(x => x.id).join()}/${active ? stamp(active.view) : 0}/${fresh.size > 0}/${p.tasks?.stamp ?? ""}/${!!p.work?.head}`);
  useSeen(body, fresh, live?.seen);
  // A mark was chosen on the page: its comment comes into view and takes the focus. Once, also when the panel opened for it.
  const { marks } = p, progress = p.tasks?.progress;
  const revealId = marks?.reveal?.id;
  const rowOf = (id: string) => [...body.current?.querySelectorAll<HTMLElement>("li[data-note]") ?? []].find(el => el.dataset.note === id);
  const showRow = (id: string) => {
    const row = rowOf(id);
    unfold(row);
    row?.scrollIntoView({ block: "center", inline: "nearest" });
    row?.querySelector<HTMLElement>(".note-go")?.focus({ preventScroll: true });
    return !!row;
  };
  useEffect(() => {
    if (!revealId || !marks) return;
    // Left out by the choice of what to show: that goes back first.
    if (!rowOf(revealId) && progress && progress.show !== "open") { progress.setShow("open"); return; }
    showRow(revealId);
    marks.revealed();
  }, [marks?.reveal, progress?.show]);
  // The review a link opened may come after this panel does.
  useEffect(() => {
    if (!p.reveal) return;
    if (showRow(p.reveal.id)) p.reveal.shown();
    else if (progress && progress.show !== "open" && active?.view.comments.some(n => n.id === p.reveal?.id)) progress.setShow("open");
  }, [p.reveal?.id, active?.view, progress?.show]);
  const showNew = () => {
    const first = [...body.current?.querySelectorAll<HTMLElement>("[data-news]") ?? []].find(el => fresh.has(el.dataset.news ?? ""));
    unfold(first);
    first?.scrollIntoView({ block: "center", inline: "nearest" });
    first?.closest("li")?.querySelector<HTMLElement>(".note-go")?.focus({ preventScroll: true });
  };

  const panel = useRef<HTMLElement>(null);
  useSidePanel(panel);
  return (
    <>
    <aside ref={panel} class="side review" aria-label="Review" data-mini-region="review" data-mini-region-label="Review panel"
      onCompositionStart={e => { composing.current = e.target; historyComposition.current = e.target; }}
      onCompositionEnd={e => {
        if (composing.current === e.target) composing.current = null;
        if (historyComposition.current === e.target) historyComposition.current = null;
      }}
      onFocusOut={e => { if (composing.current === e.target) composing.current = null; }}
      onKeyDown={e => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        if (e.isComposing || e.keyCode === 229 || (composing.current !== null && composing.current === e.target)) {
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        e.preventDefault();
        if (e.repeat) return;
        if (p.live?.follow.on) p.live.follow.stop();
        else requestClose();
      }}>
      <div class="side-head">
        <h2 class="review-title">{p.active && !commentsDenied() ? p.active.view.review.title : "Review"}</h2>
        {busy && keepingLocalDraft.current && <span class="note-status" role="status">Keeping draft on this device…</span>}
        <PresenceStack peers={people} max={3} onOverflow={() => body.current?.scrollTo?.({ top: 0 })} />
        {active && !commentsDenied() && p.work?.more}
        <button type="button" class="tool plain" aria-label="Close review" title="Close review" disabled={busy && keepingLocalDraft.current} onClick={requestClose}><Icon name="x" size={14} /></button>
      </div>
      {active && !commentsDenied() && p.work?.head}
      <div class="side-body" ref={body}>
        {p.live && live && active && !commentsDenied() && <PeopleHere people={people} connection={live.connection} revision={active.revision} pages={p.live.pages}
          follow={p.live.follow} go={p.live.go} />}
        {(p.commentRefresh || showsNew) && <p class="news-bar" data-new={showsNew || undefined}>
          {p.commentRefresh && <LinkButton size="inline" disabled={busy} onClick={rereadComments}>Refresh comments</LinkButton>}
          {showsNew && <LinkButton size="inline" onClick={showNew}>Show {fresh.size} new</LinkButton>}
        </p>}
        {refreshNote && refreshNote.key === p.commentRefresh?.key && <p class="note-status" role="status">{refreshNote.message}</p>}
        {commentsDenied() ? <p class="note-status">Shared comments are hidden. Any private draft stays in this review pane.</p> : <>
        {earlier && <details aria-label="Earlier revisions">
          <summary>Earlier revisions</summary>
          {!noPrivateDraft && <p class="note-status">Finish your open comment or reply before switching revisions.</p>}
          {status && <p class="note-status" role="status">{status.state === "loading" ? "Checking the earlier revision…" :
            status.state === "composing" ? "Finish composing the text before switching revisions." :
              status.state === "draft" ? "The earlier revision was not opened. Your current PDF stayed open." :
                "Could not open that exact revision. Your current PDF stayed open."}</p>}
          <ul>{earlier.rows.map(row => {
            const loading = status?.state === "loading";
            const waitingHere = loading && status.revision === row.revision && status.sha256 === row.sha256;
            return <li key={row.revision}>
              {/* Keep the initiating control focused during its exact read. Other choices stay natively disabled. */}
              {row.readable ? <button type="button" class={linkButtonClass("accent", "inline")}
                disabled={busy || !noPrivateDraft || (loading && !waitingHere)} aria-disabled={waitingHere || undefined} aria-busy={waitingHere || undefined}
                onClick={() => { if (!waitingHere) void chooseEarlier(row); }}>Open revision {row.revision}</button> :
                <span class="note-status">Revision {row.revision} unavailable</span>}
            </li>;
          })}</ul>
        </details>}
        {!p.client ? <EmptyPanel size="compact" icon={null} title={p.unavailable} attrs={{ role: "note" }} />
          : active && meta ? <Thread key={key} {...p} onOpen={openRef} onDraftPage={returnToDraftPage} onGoto={goToNote}
            matchingPage={safeMatch} active={active} meta={meta} draft={draft} mayDraft={mayDraft} setDraft={setDraft}
            keep={storage && ready ? saveLocal : undefined} hasSaved={!!saved} sendBlocked={!!pendingComment || (active.view.commentReceipts === 1 && !ready)} submit={submitComment}
            compositionIn={compositionIn} getReply={getReply} mayEditReply={mayEditReply} editReply={editReply} pendingReply={pendingReply} replyBlock={replyBlock}
            checkReply={checkReply} replyCleanup={pending => confirmedReplyChecks.current.has(pending.requestId)}
            retryReplyCleanup={pending => void run(async () => {
              if (visibleKey.current === key && pending.reviewId === reviewId) await clearConfirmedReply(pending);
            })} reply={sendReply} replyMessage={id => replyStatus?.key === replyStatusKey(id) ? replyStatus.message : undefined}
            lineDraft={lineDraft} setLineDraft={(d) => { historyDraftVisit.current++; setLines((all) => ({ ...all, [reviewId]: d })); }}
            savedReply={savedReply} keepReply={savedReplyReady ? keepReply : undefined} restoreReply={restoreReply} removeReply={removeReply}
            busy={busy} />
          // Before the wait for its text and before the form: nobody fills anything in for a PDF that cannot be sent.
          : p.local && (!p.local.bytes || p.local.bytes.length > MAX_SHARE_BYTES) ? <TooLarge bytes={p.local.bytes?.length} />
          : p.local?.bytes ? <Share key={JSON.stringify([p.client.account, p.draftWorkspace])} {...p} local={p.local} bytes={p.local.bytes} client={p.client} busy={busy} run={run} />
          : <EmptyPanel size="compact" icon={null} title="Open a PDF to share it for review, or open a review link." />}
        {commentReadFailed && <div>
          <p class="note-status" role="status">Mini couldn't read the drafts saved on this device.</p>
          <LinkButton size="inline" disabled={busy} onClick={() => {
            if (closed.current || submitting.current || failedLoad.current !== storage || !scopeCurrent()) return;
            failedLoad.current = null;
            setFailedStore(null);
            retryRead(attempt => attempt + 1);
          }}>Retry saved comment drafts</LinkButton>
        </div>}
        {saved && <section aria-label="Saved review draft">
          {saved.state === "pending"
            ? confirmedCommentChecks.current.has(saved.id)
              ? <><p class="note-status" role="status">Your organisation confirmed this comment. Only the check on this device remains.</p>
                <LinkButton size="inline" disabled={busy} onClick={() => void run(async () => {
                  if (visibleKey.current === key && saved.id === pendingComment?.id) await clearConfirmedComment(saved.id);
                })}>Try clearing this device again</LinkButton></>
              : <><p class="note-status" role="status">{busy ? "Waiting for your organisation to confirm the send." : "A send was not confirmed. Reader will not send this saved draft again."}</p>
              {saved.requestId && <LinkButton size="inline" disabled={busy} onClick={() => void checkReceipt()}>Check again</LinkButton>}
              {!busy && <details><summary>View private copy</summary><p class="note-body">{saved.draft.body}</p></details>}</>
            : saved.draft.ref.page !== p.page
              ? <LinkButton size="inline" disabled={busy} onClick={() => returnToDraftPage(saved.draft.ref, saved.hash)}>Return to saved draft page {saved.draft.ref.page}</LinkButton>
              : <LinkButton size="inline" disabled={busy || !!draft} onClick={() => void restore()}>Restore saved draft</LinkButton>}
        </section>}
        {storedElsewhere.map(x => <p key={x.id} class="note-status">
          <LinkButton size="inline" disabled={busy} onClick={() => openRef(x.draft.ref)}>
            Return to saved draft on revision {x.draft.ref.revision}, page {x.draft.ref.page}
          </LinkButton>
        </p>)}
        {otherDrafts.map(([k, d]) => <p key={k} class="note-status">
          <LinkButton size="inline" disabled={busy} onClick={() => openRef(d.ref)}>
            Return to draft on revision {d.ref.revision}, page {d.ref.page}
          </LinkButton>
        </p>)}
        {receiptNote?.key === key && !(pendingComment && confirmedCommentChecks.current.has(pendingComment.id)) && <p class="note-status" role="status">{receiptNote.message}</p>}
        {savedReplyReadFailed && active && <div>
          <p class="note-status" role="status">Reader couldn't check saved reply drafts.</p>
          <LinkButton size="inline" disabled={busy} onClick={() => {
            if (closed.current || submitting.current || failedSavedReplyLoad.current !== savedReplyStorage || !scopeCurrent()) return;
            failedSavedReplyLoad.current = null;
            setFailedSavedReplyStore(null);
            retrySavedReplyRead(attempt => attempt + 1);
          }}>Retry saved reply drafts</LinkButton>
        </div>}
        {replyReadFailed && active && <div>
          <p class="err-line" role="alert">Reader couldn't check pending replies on this device.</p>
          <LinkButton size="inline" disabled={busy} onClick={() => {
            if (closed.current || !replyStorage || failedReplyLoad.current !== replyStorage || !scopeCurrent()) return;
            failedReplyLoad.current = null;
            setFailedReplyStore(null);
            retryReplyRead(value => value + 1);
          }}>Retry pending replies</LinkButton>
        </div>}
        {visibleError && <p class="err-line" role="alert">{visibleError}</p>}
        </>}
      </div>
    </aside>
    {reviewingClose && draftClose && (
      <div role="none" style={{ display: "contents" }} onKeyDown={e => e.stopPropagation()}>
        <Dialog alert title="Close review?" width={420}
          sub="Unsaved comment or reply text in this panel will be lost."
          onClose={() => dismissClose(draftClose)} footer={<>
            <Button kind="primary" onClick={() => dismissClose(draftClose)}>Keep editing</Button>
            <Button kind="danger" onClick={() => {
              if (!reviewCurrent(draftClose)) return;
              dismissClose(draftClose);
              close();
            }}>Discard and close</Button>
          </>} />
      </div>
    )}
    </>
  );
}

function Thread(p: ReviewPanelProps & ReplyDrafts & { active: ActiveReview; meta: ReviewView["revisions"][number]; busy: boolean;
  reply: (n: Note, body: string) => void; replyMessage: (id: string) => string | undefined;
  lineDraft: LineDraft | null; setLineDraft: (draft: LineDraft | null) => void;
  draft?: OpenDraft; mayDraft: boolean; setDraft: (value?: OpenDraft) => void; onDraftPage: NonNullable<ReviewPanelProps["onDraftPage"]>;
  keep?: (draft: OpenDraft, body: string) => Promise<void>; hasSaved: boolean; sendBlocked: boolean; submit: (draft: OpenDraft) => Promise<void> }) {
  const { view, revision } = p.active;
  const latest = view.review.latestRevision;
  const { draft } = p;
  const field = useRef<HTMLTextAreaElement>(null);
  const currentDraft = useRef(draft);
  useLayoutEffect(() => { currentDraft.current = draft; }, [draft]);
  const away = !!draft && draft.ref.page !== p.page;
  const pageText = p.active.pages.find((x) => x.page === p.page);
  const progress = p.tasks?.progress;
  const top = useRef<HTMLParagraphElement>(null);
  const rowOf = (id: string) => [...top.current?.closest(".side-body")?.querySelectorAll<HTMLElement>("li[data-note]") ?? []].find((el) => el.dataset.note === id);
  const focused = top.current?.ownerDocument.activeElement ?? null, inRow = focused?.closest<HTMLElement>("li[data-note]")?.dataset.note;
  // A comment that a teammate has just resolved stays where it is while this person is writing in it, or has the keyboard there.
  const kept = (id: string) => {
    const row = rowOf(id);
    return !!row && !row.closest("details") && (!!p.getReply(id) || !!row.querySelector(".note-task-form") || (inRow === id && progress?.leaving.current?.id !== id));
  };
  const { listed, folded } = progress ? sortOut(view.comments, progress.show, { ...progress, kept }) : { listed: view.comments, folded: [] };
  const mine = listed.filter((n) => n.revision === revision);
  const older = listed.filter((n) => n.revision !== revision);
  // The row that had the keyboard has moved (resolved, open again): the keyboard goes with it, or on to the next one when it was resolved here.
  const wentOn = progress?.leaving.current;
  useLayoutEffect(() => {
    const doc = top.current?.ownerDocument;
    if (!inRow || !doc || focused?.isConnected || (doc.activeElement && doc.activeElement !== doc.body)) return;
    const next = (wentOn?.id === inRow && wentOn.next ? rowOf(wentOn.next) : undefined) ?? rowOf(inRow);
    const line = next?.closest("details");
    (line && !line.open ? line.querySelector<HTMLElement>("summary") : next?.querySelector<HTMLElement>(".note-go"))?.focus({ preventScroll: true });
    if (wentOn?.id !== inRow) next?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  const linkedRow = useRef<HTMLLIElement>(null);
  const linkedNote = () => {
    const link = p.linkedNote;
    if (!link?.current()) return;
    const ref = link.ref;
    if (!ref.commentId || ref.reviewId !== view.review.id || ref.revision !== revision || ref.page !== p.page) return;
    const matches = view.comments.filter(note => note.id === ref.commentId);
    if (matches.length !== 1) return;
    const note = matches[0];
    if (note?.revision === revision && note.contentHash === p.meta.sha256 && note.anchor?.page === ref.page &&
      (note.anchor.quote ?? null) === (ref.quote ?? null) && note.reference?.reviewId === ref.reviewId &&
      note.reference?.revision === revision && note.reference?.page === ref.page && note.reference?.commentId === ref.commentId &&
      (note.reference.quote ?? null) === (ref.quote ?? null)) return note;
  };
  const linked = linkedNote();
  const showLinkedNote = () => {
    if (linked && linkedNote() === linked && linkedRow.current?.isConnected) {
      linkedRow.current.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  const [ownOpen, setOpenNote] = useState<string>();
  const openNote = progress ? progress.at : ownOpen;
  /** Its page when it is on this revision, and its row here. The keyboard stays where it is unless `focus`. */
  const showNote = (note: Note, focus = false) => {
    setOpenNote(note.id);
    progress?.setAt(note.id);
    if (note.revision === revision) p.onGoto(note);
    const row = rowOf(note.id);
    unfold(row);
    row?.scrollIntoView({ block: "center", inline: "nearest" });
    if (focus) row?.querySelector<HTMLElement>(".note-go")?.focus({ preventScroll: true });
  };
  const passage = draft ? draft.passage : anchorFor(pageText?.text ?? "", p.selection());
  const edit = (body: string) => {
    const previous = currentDraft.current;
    if ((previous && previous.ref.page !== p.page) || !p.mayDraft || p.busy) return;
    const anchor = previous ? previous.passage : anchorFor(pageText?.text ?? "", p.selection());
    const ref = previous?.ref ?? { reviewId: view.review.id, revision, page: p.page, ...(anchor ? { quote: anchor.quote } : {}) };
    const next = body ? { ...previous, ref, body, passage: anchor } : undefined;
    currentDraft.current = next;
    p.setDraft(next);
  };
  const add = () => {
    const current = currentDraft.current;
    if (p.sendBlocked || !current?.body.trim() || current.ref.page !== p.page) return;
    return p.submit(current);
  };
  return (
    <>
      <p class="rev-line" ref={top}>Revision {revision} of {latest} · {p.meta.fileName}</p>
      {p.linkedNote && (linked
        ? <LinkButton size="inline" onClick={showLinkedNote}>Show linked note</LinkButton>
        : <p class="note-status" role="status">Reader couldn’t confirm the linked note in this review.</p>)}
      {revision < latest && (
        <p class="rev-newer" role="note">A newer revision exists. Notes stay on the revision they were written on.{" "}
          <LinkButton size="inline" onClick={() => p.onOpen({ reviewId: view.review.id, revision: latest, page: 1 })}>Open revision {latest}</LinkButton></p>
      )}
      {p.looks && p.client && <Looks client={p.client} view={view} revision={revision} open={progress?.open} onNote={(n) => showNote(n, true)} draft={p.lineDraft} onDraft={p.setLineDraft} />}
      {(p.active.inexact || !p.active.textLayer) && <Fallback page={p.page} text={pageText} reason={p.active.inexact?.reason ?? "no_text"} />}
      <form class="note-form" onSubmit={(e) => { e.preventDefault(); if (!p.compositionIn(e.currentTarget)) void add(); }}>
        <label for="note-body">Comment on {passage ? "the selected passage" : `page ${draft?.ref.page ?? p.page}`}</label>
        {draft && away && <p class="note-status" role="status">Draft is on revision {draft.ref.revision}, page {draft.ref.page}. Return there before sending.</p>}
        {away && <LinkButton size="inline" disabled={p.busy} onClick={e => {
          const button = e.currentTarget;
          const accepted = p.onDraftPage(draft.ref, p.meta.sha256) === true;
          // Navigation is local and synchronous; hand focus back before the return control disappears.
          if (accepted && button instanceof HTMLElement && button.ownerDocument.activeElement === button) field.current?.focus({ preventScroll: true });
        }}>Return to draft page</LinkButton>}
        {passage && <blockquote class="note-quote">“{passage.quote}”</blockquote>}
        {!draft && !passage && p.selection() && <p class="note-status">The selection is not on page {p.page}'s text, so this comment applies to the whole page.</p>}
        {!p.mayDraft && <p class="note-status">Finish an open draft before starting another.</p>}
        <textarea ref={field} id="note-body" class="inp" rows={3} value={draft?.body ?? ""} maxLength={4000} readOnly={p.busy || away || !p.mayDraft}
          onInput={(e) => edit((e.currentTarget as HTMLTextAreaElement).value)} />
        <button type="submit" class="btn primary" disabled={p.busy || away || p.sendBlocked || !draft?.body.trim()}>Add comment</button>
        {p.keep && <LinkButton size="inline" disabled={p.busy || p.hasSaved || !draft?.body.trim()}
          onClick={e => {
            const input = field.current, current = currentDraft.current, button = e.currentTarget;
            if (!current || !input?.form || !(button instanceof Element) || !input.form.contains(button) || p.compositionIn(input.form)) return;
            // Away from the draft page this is only a read-only display of the existing draft.
            const body = current.ref.page === p.page ? input.value : current.body;
            if (body.trim()) void p.keep?.(current, body);
          }}>Keep draft on device</LinkButton>}
      </form>
      {p.discussion && <p class="whole-doc"><LinkButton size="inline" onClick={p.discussion.open}>{discussWords(p.discussion)}</LinkButton></p>}
      {p.tasks?.bar(revision, showNote)}
      <h3 class="notes-h">On this revision{mine.length ? ` (${mine.length})` : ""}</h3>
      <NoteList notes={mine} {...p} openNote={openNote} linked={linked} linkedRow={linkedRow}
        empty={!view.comments.some((n) => n.revision === revision) ? undefined : progress?.show === "untasked" ? "Every open comment here has a task." : "No open comments here."} />
      {older.length > 0 && <><h3 class="notes-h">On other revisions ({older.length})</h3><NoteList notes={older} {...p} openNote={openNote} /></>}
      {progress && folded.length > 0 && <details class="notes-done" open={progress.unfolded} onToggle={(e) => progress.setUnfolded(e.currentTarget.open)}>
        <summary>{folded.length} resolved</summary>
        <NoteList notes={folded} {...p} openNote={openNote} linked={linked} linkedRow={linkedRow} />
      </details>}
    </>
  );
}

function NoteList(p: ReviewPanelProps & ReplyDrafts & { notes: Note[]; /** What stands there with none to list. */ empty?: string; openNote?: string; linked?: Note; linkedRow?: { current: HTMLLIElement | null }; busy: boolean; reply: (n: Note, body: string) => void; replyMessage: (id: string) => string | undefined }) {
  // A comment the person adds arrives in its place, and the ones under it make room; so do they for a reply.
  const list = useRef<HTMLUListElement>(null);
  const fresh = p.live?.review.fresh;
  useListMotion(list, p.notes.map((n) => n.id), { view: p.active?.view.review.id ?? "", layout: p.notes.map((n) => n.replies.length).join() });
  if (!p.notes.length) return <EmptyPanel size="compact" icon={null} title={p.empty ?? "No comments yet."} />;
  return (
    <ul class="notes" ref={list}>
      {p.notes.map((n) => {
        const pending = p.pendingReply(n.id);
        const saved = p.savedReply(n);
        const message = p.replyMessage(n.id);
        const matchingPage = p.matchingPage?.forNote(n);
        const mark = p.marks?.index.of(n.id), done = p.tasks?.progress?.resolved(n.id);
        return (
          <li key={n.id} data-flip-key={n.id} data-note={n.id} data-shown={(mark && mark.key === p.marks?.current) || n.id === p.openNote ? "" : undefined} data-at={n.id === p.openNote ? "" : undefined} class={n.outdated ? "note old" : "note"} ref={n === p.linked ? p.linkedRow : undefined}
            aria-current={n === p.linked ? "true" : undefined}>
            {n === p.linked && <strong class="note-status">Linked review note</strong>}
            <button type="button" class="note-go" onClick={() => p.onGoto(n)} aria-label={`Go to ${n.cites.text}${mark ? `, mark ${mark.n}` : ""}`}>
              {mark && <span class="note-marker" data-done={mark.done ? "" : undefined} aria-hidden="true">{mark.done && <Icon name="check" size={10} />}{mark.n}</span>}{n.cites.text}</button>
            <p class="note-status">{noteStatus(n, p.active?.view.revisions.find((r) => r.revision === n.onLatest.revision)?.pages)}</p>
            {matchingPage !== undefined && <LinkButton size="inline" disabled={p.busy} onClick={() => p.matchingPage?.go(n, matchingPage)}>
              View matching page {matchingPage} in this revision
            </LinkButton>}
            <p class="note-body" data-news={noteKey(n.id)}>{fresh?.has(noteKey(n.id)) && <NewMark />}<b>{n.author.name}:</b> {n.body}</p>
            {n.replies.map((r) => <p key={r.id} class="note-reply" data-news={replyKeyOf(r.id)}>{fresh?.has(replyKeyOf(r.id)) && <NewMark />}<b>{r.author.name}:</b> {r.body} <span class="cites">{r.cites.text}</span></p>)}
            <form onSubmit={(e) => {
              e.preventDefault();
              if (p.busy || !p.mayEditReply(n.id) || p.compositionIn(e.currentTarget)) return;
              const field = e.currentTarget.elements.namedItem("reply");
              if (field instanceof HTMLInputElement && field.value.trim()) p.reply(n, field.value);
            }}>
              <input class="inp" name="reply" aria-label={`Reply to ${n.author.name}`} placeholder={done ? "Reply and open it again" : "Reply"} value={p.getReply(n.id)} maxLength={4000} readOnly={p.busy || !p.mayEditReply(n.id)} onInput={(e) => { if (!p.busy && p.mayEditReply(n.id)) p.editReply(n.id, e.currentTarget.value); }} />
            </form>
            {pending && p.replyCleanup(pending) ? <section aria-label="Confirmed reply cleanup">
              <p class="note-status" role="status">Your organisation confirmed this reply. Only the check on this device remains.</p>
              <LinkButton size="inline" disabled={p.busy} onClick={() => p.retryReplyCleanup(pending)}>Retry reply cleanup</LinkButton>
            </section> : pending ? <section aria-label="Unconfirmed reply">
              <p class="note-status" role="status">Reply not confirmed. Reader will not send it again.</p>
              <LinkButton size="inline" disabled={p.busy} onClick={() => p.checkReply(pending)}>Check reply again</LinkButton>
              <details><summary>View private reply</summary><p class="note-body">{pending.body}</p></details>
            </section> : !p.mayEditReply(n.id) && <p class="note-status">{p.replyBlock || "Finish an open reply before starting another."}</p>}
            {!pending && (saved ? <div aria-label="Saved reply draft">
              <p class="note-status">Saved privately on this device. Nothing was sent.</p>
              <button type="button" class={linkButtonClass("accent", "inline")} disabled={p.busy || !!p.getReply(n.id) || !p.mayEditReply(n.id)}
                onClick={() => p.restoreReply(n)}>Restore saved reply</button>
              <button type="button" class={linkButtonClass("accent", "inline")} disabled={p.busy} onClick={() => p.removeReply(n)}>Remove saved reply</button>
            </div> : p.keepReply && p.getReply(n.id).trim() && <button type="button" class={linkButtonClass("accent", "inline")} disabled={p.busy || !p.mayEditReply(n.id)}
              onClick={e => {
                const row = e.currentTarget.closest("li");
                const field = row?.querySelector<HTMLInputElement>('input[name="reply"]');
                // The latest paste or clear may precede the reply state's next render.
                if (field?.isConnected && !field.readOnly && !p.compositionIn(row) && field.value.trim()) p.keepReply?.(n, field.value);
              }}>Keep reply draft</button>)}
            {message && !(pending && p.replyCleanup(pending)) && <p class="note-status" role="status">{message}</p>}
            {p.tasks?.row(n)}
          </li>
        );
      })}
    </ul>
  );
}

/** The dot and the word: never the dot alone. */
const NewMark = () => <span class="note-new">New </span>;

/** The accessible text fallback: the page's own text, or a plain statement that it has none. */
export function Fallback({ page, text, reason }: { page: number; text?: { text: string; hasText: boolean }; reason: string }) {
  return (
    <section class="fallback" aria-label={`Text of page ${page}`}>
      {reason === "passage_not_found" && <p class="note-status">The exact passage could not be marked on the page. Here is the page's text.</p>}
      {text?.hasText ? <p class="fallback-text" tabIndex={0}>{text.text}</p> : <p class="fallback-text">Page {page} has no selectable text (it looks like a scan). Comments on it apply to the whole page.</p>}
    </section>
  );
}

/** One revision has a limit, set by the organisation's Portal. `bytes` is left out for a PDF so large that Reader does not hold all of it. */
function TooLarge({ bytes }: { bytes?: number }) {
  return (
    <div class="share too-large" role="note">
      <p><b>This PDF is too large to share for review.</b></p>
      <p>{bytes ? `It is ${bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`}, and the limit is` : "The limit is"} {MAX_SHARE_BYTES / 1024} KB for each revision. You can still read it here.</p>
      <p class="note-status">To share it, make a smaller copy (with fewer pages, or smaller pictures) and open that in Reader.</p>
    </div>
  );
}

function Share(p: ReviewPanelProps & { local: NonNullable<ReviewPanelProps["local"]>; bytes: Uint8Array; client: ReviewClient; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const [projects, setProjects] = useState<ProjectChoice[] | null>(null);
  const [projectsFailed, setProjectsFailed] = useState(false);
  const [projectsAttempt, setProjectsAttempt] = useState(0);
  const [project, showProject] = useState("");
  const requestedProject = useRef(project);
  const setProject = (next: string) => {
    requestedProject.current = next;
    showProject(next);
  };
  const [listing, setListing] = useState<{ project: string; reviews: { id: string; title: string; latestRevision: number }[] | null } | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  const currentList = listing?.project === project ? listing : null;
  const reviews = currentList?.reviews ?? [];
  const [target, setTarget] = useState("new");
  const [title, setTitle] = useState(p.local.title);
  const currentTitle = useRef(title);
  const composingTitle = useRef(false);
  const editTitle = (text: string) => { currentTitle.current = text; setTitle(text); };
  const destinationRevision = useRef(0);
  const reviewedDestination = destinationRevision.current;
  useEffect(() => {
    let current = true;
    void p.projects().then((c) => {
      if (current) { setProjects(c); setProject(c[0]?.projectId ?? ""); }
    }, () => { if (current) setProjectsFailed(true); });
    return () => { current = false; };
  }, [projectsAttempt]);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void p.client.list(project).then(
      result => {
        if (!current) return;
        const reviews = result?.reviews;
        const usable = Array.isArray(reviews) && reviews.every(review => typeof review?.id === "string" && !!review.id
          && typeof review.title === "string" && Number.isSafeInteger(review.latestRevision) && review.latestRevision > 0)
          && new Set(reviews.map(review => review.id)).size === reviews.length;
        setListing({ project, reviews: usable ? reviews : null });
      },
      () => { if (current) setListing({ project, reviews: null }); },
    );
    return () => { current = false; };
  }, [project, listAttempt]);
  const changeProject = (next: string) => {
    if (next === requestedProject.current) return;
    destinationRevision.current++;
    setTarget("new");
    setListing(null);
    setProject(next);
    setListAttempt(value => value + 1);
  };
  if (!p.local.textReady) return <EmptyPanel size="compact" icon={null} announce title="Reading the PDF's text first, so teammates can quote it…" />;
  const { bytes } = p;
  const plan = sharePlan(p.local.name, bytes.length, p.local.texts);
  const existing = reviews.find((r) => r.id === target);
  const canShare = !p.busy && !plan.tooBig && !!project && !!currentList?.reviews && (target === "new" ? !!title.trim() : !!existing);
  const send = () => p.run(async () => {
    const reviewedTitle = currentTitle.current.trim();
    if (reviewedDestination !== destinationRevision.current || (!existing && !reviewedTitle)) return;
    if (p.isDraftScopeCurrent?.(p.client.account, p.draftWorkspace) === false) return;
    const body = uploadBody(plan, bytes, p.local.texts);
    const view = existing ? await p.client.revise(existing.id, existing.latestRevision, body) : await p.client.share(project, reviewedTitle, body);
    const receipt = view?.review;
    const expectedRevision = existing ? existing.latestRevision + 1 : 1;
    if (receipt?.projectId !== project || typeof receipt.id !== "string" || !receipt.id.trim()
        || (existing && receipt.id !== existing.id) || receipt.latestRevision !== expectedRevision) {
      throw new Error("Reader could not confirm this share. Check the selected project with your organisation before trying again.");
    }
    p.onChanged(view);
  });
  return (
    <form class="share" onSubmit={(e) => { e.preventDefault(); if (canShare && (existing || !composingTitle.current)) void send(); }}>
      {/* A choice appears only when there is one to make: the project with two or more, the review with one to add to. */}
      {projects && projects.length > 1 ? <>
        <label for="share-project">Project</label>
        <select id="share-project" class="inp" value={project} onChange={(e) => changeProject((e.currentTarget as HTMLSelectElement).value)} disabled={p.busy}>
          {projects.map((c) => <option key={c.projectId} value={c.projectId}>{c.label}</option>)}
        </select>
      </> : projects?.length === 1 && <p class="note-status" role="status">Shares to {projects[0]?.label}</p>}
      {projectsFailed ? <div>
        <p role="alert">Could not load your organisation's projects.</p>
        <LinkButton size="inline" disabled={p.busy} onClick={() => {
          setProjectsFailed(false);
          setProjectsAttempt(value => value + 1);
        }}>Retry projects</LinkButton>
      </div> : projects === null ? <p role="status">Checking projects…</p>
        : projects.length === 0 ? <p role="status">No projects available for sharing.</p> : null}
      {reviews.length > 0 && <>
        <label for="share-target">Share as</label>
        <select id="share-target" class="inp" value={target} disabled={p.busy} onChange={(e) => { destinationRevision.current++; setTarget(e.currentTarget.value); }}>
          <option value="new">A new review</option>
          {reviews.map((r) => <option key={r.id} value={r.id}>Revision {r.latestRevision + 1} of “{r.title}”</option>)}
        </select>
      </>}
      {project && !currentList && <p role="status">Checking reviews in this project…</p>}
      {currentList?.reviews === null && <div>
        <p role="alert">Could not verify reviews in this project.</p>
        <LinkButton size="inline" disabled={p.busy} onClick={() => { setListing(null); setListAttempt(value => value + 1); }}>Retry reviews</LinkButton>
      </div>}
      {target === "new" && <><label for="share-title">Title</label><input id="share-title" class="inp" value={title} maxLength={120} readOnly={p.busy}
        onCompositionStart={() => { composingTitle.current = true; }}
        onCompositionEnd={e => { editTitle(e.currentTarget.value); composingTitle.current = false; }}
        onInput={e => editTitle(e.currentTarget.value)} /></>}
      <p class="note-status">Sends this one file and its text. Only people in the project can open it.</p>
      <details class="leaves" aria-label="What leaves this device">
        <summary>What leaves this device</summary>
        <ul>
          <li>This one file, named <b>{plan.fileName}</b> ({Math.ceil(plan.bytes / 1024)} KB). Not its folder, and no other file.</li>
          <li>The text of its {plan.pages} pages ({plan.textPages ? `${plan.textChars} characters on ${plan.textPages} pages` : "it has no selectable text"}), so teammates without Reader can read it.</li>
          <li>Only people who can see the chosen project can open it.</li>
        </ul>
      </details>
      <button type="submit" class="btn primary" disabled={!canShare}>Share for review</button>
    </form>
  );
}
