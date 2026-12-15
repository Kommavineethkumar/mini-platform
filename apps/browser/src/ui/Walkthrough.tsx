// Live walkthrough (Prompt 41): start or join from the "Live walkthrough…" dialog, then a bar under the toolbar.
// The presenter shares the current page and selected text only when they press "Share this page", invites the people
// waiting in the room and can take anyone off again. A teammate's Browser opens each shared step in its own tab with its
// own sign-in (`identityFor`), can pause to explore and rejoin, and shows a page it cannot open as a problem — it never
// retries with anyone else's credentials. Cookies, page contents, form values, private tabs and keystrokes never leave.
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, Field, Icon } from "@mini/kit";
import { inspectTeamRoomRecovery, type TeamRoomRecoveryState } from "@mini/sdk";
import { followPhase, followTarget, landingProblem, stepFrom, stepTab, walkthroughProblem, type FollowState, type WalkthroughAccess, type WalkthroughMeta, type WalkthroughPerson, type WalkthroughStep } from "../core/walkthrough";
import { hostOf } from "../core/url";
import { STORE_PREFIX, validKey } from "../core/identity";
import { mini } from "../mini";
import { evalIn, findIn, navigate, pages, waitLoaded, webviewIdOf } from "../pages";
import { activeTab, commitReviewedBackgroundTab, tabs } from "../state";
import { profiles, projectsSupported } from "../profileState";
import { activate, copyText, openTab } from "../tabActions";
import { wv } from "../webview";
import {
  follow, identityFor, inviteCode, newWalkthroughRoomName, openWalkthroughRoom, parseInviteCode, present,
  type Follower, type FollowerView, type Presenter, type WalkthroughInvite, type WalkthroughRoom,
} from "../walkthroughRoom";
import { walkthroughActive } from "./walkthroughState";
import { confirmsWalkthroughShareSupport, exactWalkthroughShareStep, savedInviteCandidates, savedPresentationSnapshot, savedShareReceipt,
  savedWalkthroughStatus, walkthroughBinding, walkthroughBindingKey, walkthroughCheckPath, walkthroughResumeStore, walkthroughShareCheckPath, walkthroughShareStore,
  type PendingWalkthroughShare, type SavedPresentationFence, type SavedWalkthrough, type WalkthroughBinding } from "../walkthroughResume";

/** How long a teammate's tab gets to open a step before it counts as one they cannot open. */
const STEP_LOAD_MS = 20_000;

/** Selected page text, but never the contents of a form field or editable area the selection sits in. */
interface SharedSelection { url: string; highlight: string }
const SELECTION_SCRIPT = `(() => {
  const a = document.activeElement;
  const highlight = a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)
    ? "" : String(window.getSelection?.() ?? "").trim().slice(0, 4000);
  return { url: window.location.href, highlight };
})()`;

function walkthroughContext(): string {
  const ctx = mini.context;
  return JSON.stringify([ctx?.account, ctx?.org, ctx?.workspace, ctx?.project]);
}

function currentWalkthroughBinding(canPresent = false): WalkthroughBinding | null {
  try {
    const scope = mini.collab.scope();
    return canPresent && !scope.capabilities.canWrite ? null : walkthroughBinding(mini.context, scope);
  } catch { return null; }
}
function sameWalkthroughBinding(binding: WalkthroughBinding, canPresent = false) {
  const current = currentWalkthroughBinding(canPresent);
  return current !== null && walkthroughBindingKey(current) === walkthroughBindingKey(binding);
}

function sameAddress(first: string, second: string): boolean {
  try { return new URL(first).href === new URL(second).href; }
  catch { return false; }
}

async function checkSavedPresenterRecovery(
  binding: WalkthroughBinding, saved: SavedWalkthrough, epoch: number | undefined,
): Promise<TeamRoomRecoveryState> {
  try {
    if (epoch === undefined || !sameWalkthroughBinding(binding, true)) return "unverified";
    return await inspectTeamRoomRecovery({
      kv: mini.kv, scope: () => mini.collab.scope(), workspace: () => mini.context.workspace,
      onScope: (cb) => mini.collab.onScope(cb),
    }, saved.room, mini.collab.scope(), epoch);
  } catch { return "unverified"; }
}

function presenterRecoveryNote(state: Exclude<TeamRoomRecoveryState, "clear">): string {
  if (state === "pending-writes") return "This device has unconfirmed changes for this presentation. No action was sent.";
  if (state === "restore-check") return "This presentation may still need recovery after a Portal restore. No action was sent.";
  return "Mini could not verify local recovery for this presentation. No action was sent.";
}

interface SavedShareVisit {
  id: string;
  url: string;
  wvId: string;
  loadStart?: number;
  loadCompletion?: number;
}
type SavedShareReview = { visit: SavedShareVisit; page: Pick<WalkthroughStep, "url" | "title" | "highlight"> };

function captureSavedShareVisit(): SavedShareVisit | undefined {
  const tab = activeTab.value;
  if (!tab || tab.private) return;
  const page = pages.value[tab.id];
  if (!page?.wvId || page.loading || page.failed || page.elsewhere) return;
  return { id: tab.id, url: tab.url, wvId: page.wvId, loadStart: page.loadStart, loadCompletion: page.loadCompletion };
}

function matchesSavedShareVisit(reviewed: SavedShareVisit): boolean {
  const current = captureSavedShareVisit();
  return !!current && current.id === reviewed.id && current.url === reviewed.url && current.wvId === reviewed.wvId
    && current.loadStart === reviewed.loadStart && current.loadCompletion === reviewed.loadCompletion;
}

interface PresenterSession { role: "presenter"; context: string; room: WalkthroughRoom; presenter: Presenter; code: string; title: string }
/**
 * Flow BRW-26: the tabs this walkthrough opened, by the page they were opened for (address without its #fragment). Each shared page
 * opens in its own tab; a step back to a page already opened goes to that tab again instead of opening another.
 */
interface FollowNavigation {
  tab: string | null; opening: boolean; pages: Map<string, { id: string; url: string }>;
  recap?: ReturnType<typeof pausedRecap>;
}

interface TeammateSession { role: "teammate"; context: string; invite: WalkthroughInvite; room: WalkthroughRoom; follower: Follower; state: FollowState; stop: () => void; nav: FollowNavigation }

const session = signal<PresenterSession | TeammateSession | null>(null);
let unwatchContext: (() => void) | undefined;
const setSession = (next: PresenterSession | TeammateSession | null) => {
  session.value = next;
  walkthroughActive.value = next !== null;
  if (!next) {
    unwatchContext?.();
    unwatchContext = undefined;
  } else {
    unwatchContext ??= mini.on("context", () => {
      const active = session.value;
      if (active && active.context !== walkthroughContext()) leave();
    });
  }
};

export const walkthroughOn = (): boolean => session.value !== null;

// ---------------------------------------------------------------- teammate: open published steps in their own Browser

const following = (follower: Follower) => {
  const active = session.value;
  return active?.role === "teammate" && active.follower === follower && active.context === walkthroughContext();
};

type RecapStep = Pick<WalkthroughStep, "seq" | "title" | "url">;
type RecapShelf = { era: object; steps: readonly RecapStep[] };
const MAX_RECAP_STEPS = 12;

function pausedRecap(room: WalkthroughRoom, follower: Follower, invite: WalkthroughInvite) {
  const observer = room.liveSnapshot;
  const binding = walkthroughBinding(mini.context, room.scope);
  if (!observer || !binding || binding.person === invite.presenter || room.name !== invite.room) return;
  const owner = walkthroughBindingKey(binding);
  const inScope = () => {
    if (!following(follower) || !room.capabilities.canRead || !sameWalkthroughBinding(binding)) return false;
    const joined = walkthroughBinding(mini.context, room.scope);
    return !!joined && walkthroughBindingKey(joined) === owner;
  };
  const observe = () => {
    if (!inScope()) return;
    const snapshot = observer.read();
    if (!snapshot?.current()) return;
    const [meta, access, step] = snapshot.rows;
    if (!meta || !access || !step || meta.id !== "meta" || access.id !== "access" || step.id !== "step" ||
        [meta, access, step].some(row => row.by !== invite.presenter || walkthroughProblem(row.id, row.value) !== null)) return;
    const { started, ended } = meta.value as WalkthroughMeta;
    const guests = (access.value as WalkthroughAccess).guests;
    if (!Number.isSafeInteger(started) || ended !== undefined || !guests.some(guest => guest.id === binding.person)) return;
    const { seq, title, url } = step.value as WalkthroughStep;
    // Keep neither the room snapshot nor shared selection/highlight data.
    return { era: snapshot.era, continuity: snapshot.continuity, fence: JSON.stringify([snapshot.generation, started, meta.seq, access.seq]),
      step: { seq, title, url } };
  };
  let source: { tabId: string; openedAt: number; profile: string | null; continuity: object; fence: string } | undefined;
  let rows: readonly RecapStep[] = [];
  let refreshing = false;
  const shelf = signal<RecapShelf>();
  const opening = signal(false);
  const retire = () => { source = undefined; rows = []; shelf.value = undefined; };
  const matches = (now: NonNullable<ReturnType<typeof observe>>) =>
    source?.continuity === now.continuity && source.fence === now.fence;
  const profileCurrent = () => {
    if (!source) return false;
    const tab = tabs.value.tabs.find(row => row.id === source?.tabId);
    const profile = source.profile;
    return !!tab && !tab.private && !tab.agent && !tab.peek &&
      tab.openedAt === source.openedAt && (tab.profile ?? null) === profile &&
      (profile === null || (projectsSupported.value && profiles.value.some(p => STORE_PREFIX + p.key === profile)));
  };
  const paused = () => {
    const s = follower.state();
    return s.mode === "exploring" && s.access === "invited" && !s.ended;
  };
  const sync = () => {
    const s = follower.state();
    if (!inScope() || s.access !== "invited" || s.ended) { retire(); return; }
    if (!paused()) { rows = []; shelf.value = undefined; return; }
    if (refreshing) return;
    const now = observe();
    if (!now || !matches(now) || !profileCurrent()) { retire(); return; }
    const last = rows.at(-1);
    if (last && (now.step.seq < last.seq ||
        (now.step.seq === last.seq && (now.step.url !== last.url || now.step.title !== last.title)))) {
      retire();
      return;
    }
    if (!last || now.step.seq > last.seq) rows = [...rows.slice(-(MAX_RECAP_STEPS - 1)), now.step];
    // One isolated full reply is not proof of continuity on an older or recovered presenter connection.
    if (rows.length >= 2 && shelf.peek()?.era !== now.era) shelf.value = { era: now.era, steps: rows };
  };
  const off = observer.subscribe(phase => {
    refreshing = phase === "refreshing";
    if (phase === "retired") retire();
    else if (refreshing) shelf.value = undefined;
    else sync();
  });
  const view = () => {
    const reviewed = shelf.value;
    const now = reviewed && !refreshing && paused() && profileCurrent() && observe();
    return reviewed && now && matches(now) && reviewed.era === now.era ? reviewed : undefined;
  };
  return {
    sync, view, opening,
    stop() { off(); retire(); },
    noteLiveTab(step: WalkthroughStep, tabId: string) {
      const now = observe();
      const tab = tabs.peek().tabs.find(row => row.id === tabId);
      if (paused() || !now || now.step.seq !== step.seq || now.step.url !== step.url ||
          !tab || tab.private || tab.agent || tab.peek || typeof tab.openedAt !== "number" ||
          (tab.profile !== undefined && (!tab.profile.startsWith(STORE_PREFIX) || !validKey(tab.profile.slice(STORE_PREFIX.length))))) return;
      source = { tabId, openedAt: tab.openedAt, profile: tab.profile ?? null, continuity: now.continuity, fence: now.fence };
    },
    async open(reviewed: RecapShelf, step: RecapStep) {
      const current = () => view() === reviewed && reviewed.steps.includes(step);
      if (opening.peek() || !current() || !source) return;
      const profile = source.profile;
      opening.value = true;
      try {
        const opened = await commitReviewedBackgroundTab(step.url, profile, current);
        if (!opened && current()) mini.ui.toastError("Mini could not open this step in a new tab.");
      } catch {
        if (current()) mini.ui.toastError("Mini could not open this step in a new tab.");
      } finally { opening.value = false; }
    },
  };
}

const withoutHash = (url: string) => url.split("#")[0];

/** Where the tab's network log ends now, so a later read sees only the next navigation (none for a tab without a native view). */
async function logEnd(tabId: string): Promise<number | undefined> {
  const id = webviewIdOf(tabId);
  return id ? wv.network(id, { limit: 1 }).then((r) => r.next).catch(() => undefined) : undefined;
}

/**
 * The HTTP status the host logged for the tab's main document at `url` (logged after `since`), or undefined when it has
 * none: no native view, an engine that doesn't report statuses, or no matching entry. Only the status is read.
 */
async function documentStatus(tabId: string, url: string, since: number | undefined): Promise<number | undefined> {
  const id = webviewIdOf(tabId);
  if (!id) return undefined;
  const log = await wv.network(id, { since, limit: 500 }).catch(() => null);
  return log?.entries.filter((e) => e.type === "document" && withoutHash(e.url) === withoutHash(url)).pop()?.status;
}

/** A reload can replace the document without changing the address. */
function followerVisit(tabId: string) {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return undefined;
  const page = pages.value[tabId];
  return { url: tab.url, failed: page?.failed, key: JSON.stringify([
    tab.url, !!tab.private, page?.wvId, page?.loadStart, page?.loadCompletion, !!page?.loading,
  ]) };
}

async function openStep(room: WalkthroughRoom, follower: Follower, nav: FollowNavigation) {
  const step = followTarget(follower.state());
  if (!step || nav.opening || !following(follower)) return;
  nav.opening = true;
  // Pause, revoke, a newer step or leaving the session supersedes the rest of this navigation.
  const current = () => following(follower) && followTarget(follower.state())?.seq === step.seq;
  try {
    let tabId = stepTab(step.url, nav, tabs.value.tabs);
    let since: number | undefined;
    if (tabId) {
      const reuseId = tabId;
      const stillWalkthroughTab = () => {
        if (stepTab(step.url, nav, tabs.peek().tabs) === reuseId) return true;
        // The teammate reused or closed the old tab while we waited. An explicit retry starts in a new tab.
        const key = withoutHash(step.url);
        if (nav.tab === reuseId) nav.tab = null;
        if (nav.pages.get(key)?.id === reuseId) nav.pages.delete(key);
        follower.failed(step.seq, "The walkthrough tab changed before Mini could open this step.");
        return false;
      };
      await activate(tabId);
      if (!current() || !stillWalkthroughTab()) return;
      const visit = followerVisit(tabId);
      const page = pages.value[tabId];
      const prior = nav.pages.get(withoutHash(step.url));
      // Another highlight on a confirmed page must not reload the teammate's local work.
      const reuseLoaded = prior?.id === tabId && visit && sameAddress(visit.url, step.url) &&
        page?.wvId && !page.loading && !page.failed && !page.elsewhere;
      if (!reuseLoaded) {
        since = await logEnd(tabId);
        if (!current() || !stillWalkthroughTab()) return;
        await navigate(tabId, step.url);
      }
    } else tabId = await openTab(step.url, { private: identityFor(room.scope).private });
    nav.tab = tabId;
    if (!current()) return;
    const loaded = await waitLoaded(tabId, STEP_LOAD_MS);
    if (!current()) return;
    const visit = followerVisit(tabId);
    if (!visit) { follower.failed(step.seq, "The walkthrough tab was closed."); return; }
    // A page that loads can still be a refusal or a detour to sign in.
    const problem = visit.failed || (!loaded ? "The page did not finish loading." : landingProblem(step.url, visit.url, await documentStatus(tabId, visit.url, since)));
    if (!current()) return;
    if (followerVisit(tabId)?.key !== visit.key) {
      follower.failed(step.seq, "The tab changed before Mini could confirm the walkthrough page.");
      return;
    }
    if (problem) follower.failed(step.seq, problem);
    else {
      nav.pages.set(withoutHash(step.url), { id: tabId, url: visit.url });
      nav.recap?.noteLiveTab(step, tabId);
      follower.opened(step.seq);
      if (step.highlight) await findIn(tabId, step.highlight).catch(() => undefined);
    }
  } catch (e) {
    if (current()) follower.failed(step.seq, (e as Error).message || "The page could not be opened.");
  } finally {
    nav.opening = false;
    if (following(follower)) void openStep(room, follower, nav);
  }
}

function startFollowing(room: WalkthroughRoom, follower: Follower, context: string, invite: WalkthroughInvite): TeammateSession {
  const nav: FollowNavigation = { tab: null, opening: false, pages: new Map(), recap: pausedRecap(room, follower, invite) };
  const stop = follower.subscribe((state) => {
    const current = session.value;
    if (current?.role !== "teammate" || !following(follower)) return;
    setSession({ ...current, state });
    nav.recap?.sync();
    void openStep(room, follower, nav);
  });
  return { role: "teammate", context, invite, room, follower, state: follower.state(),
    stop: () => { nav.recap?.stop(); stop(); }, nav };
}

function leave() {
  const s = session.value;
  if (!s) return;
  setSession(null);
  // Each handle closes its own room subscriptions and then the room.
  if (s.role === "teammate") { s.stop(); s.follower.close(); }
  else s.presenter.close();
}

// ---------------------------------------------------------------- start / join dialog

export function WalkthroughDialog({ onClose }: { onClose: () => void }) {
  const [title, paintTitle] = useState(() => activeTab.value?.title ?? "");
  const latestTitle = useRef(title);
  const composingTitle = useRef(false);
  const setTitle = (value: string) => { latestTitle.current = value; paintTitle(value); };
  const [code, paintCode] = useState("");
  const latestCode = useRef(code);
  const composingCode = useRef(false);
  const setCode = (value: string) => { latestCode.current = value; paintCode(value); };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dismissed = useRef(false);
  const context = useRef(walkthroughContext()).current;
  const canConnect = () => !dismissed.current && !session.value && context === walkthroughContext();
  const dismiss = () => {
    if (dismissed.current) return;
    dismissed.current = true;
    onClose();
  };
  useEffect(() => () => { dismissed.current = true; }, []);
  useEffect(() => mini.on("context", () => {
    if (context !== walkthroughContext()) dismiss();
  }), [context, onClose]);

  const savedBinding = useRef(currentWalkthroughBinding()).current;
  const [saved, setSaved] = useState<SavedWalkthrough | undefined>();
  const [savedReadFailed, setSavedReadFailed] = useState(false);
  const retrySavedRead = useRef<() => void>();
  const presenterBinding = useRef(currentWalkthroughBinding(true)).current;
  const [presentation, setPresentation] = useState<SavedWalkthrough | undefined>();
  const [presentationRead, setPresentationRead] = useState<"failed" | "retrying" | "missing">();
  const retryPresentationRead = useRef<() => void>();
  const presentationRetryButton = useRef<HTMLButtonElement>(null);
  const presentationCheckButton = useRef<HTMLButtonElement>(null);
  const presentationMissingNote = useRef<HTMLParagraphElement>(null);
  const presentationRetryFocus = useRef<HTMLButtonElement>();
  const [presentationNote, setPresentationNote] = useState("");
  const [presentationFence, setPresentationFence] = useState<SavedPresentationFence>();
  const [presentationCanShowPresence, setPresentationCanShowPresence] = useState(false);
  type Presence = { binding: WalkthroughBinding; exact: SavedWalkthrough; fence: SavedPresentationFence; session: string };
  const presence = useRef<Presence>();
  const [presenceShown, setPresenceShown] = useState(false);
  const clearPresence = () => { presence.current = undefined; setPresenceShown(false); };
  const [reviewEnd, paintReviewEnd] = useState<symbol>();
  const activeEndReview = useRef<symbol>();
  const setReviewEnd = (open: boolean) => {
    activeEndReview.current = open ? Symbol() : undefined;
    paintReviewEnd(activeEndReview.current);
  };
  const [presentationCanShare, setPresentationCanShare] = useState(false);
  const [pendingShare, setPendingShare] = useState<PendingWalkthroughShare>();
  type ConfirmedShare = { pending: PendingWalkthroughShare; step: number };
  const activeConfirmedShare = useRef<ConfirmedShare>();
  const [confirmedShare, paintConfirmedShare] = useState<ConfirmedShare>();
  const setConfirmedShare = (share?: ConfirmedShare) => {
    activeConfirmedShare.current = share;
    paintConfirmedShare(share);
  };
  const [pendingShareReady, setPendingShareReady] = useState(false);
  const [pendingShareRead, setPendingShareRead] = useState<"failed" | "retrying">();
  const retryPendingShareRead = useRef<() => void>();
  const [shareReview, setShareReview] = useState<SavedShareReview>();
  const [presentationGuests, setPresentationGuests] = useState<WalkthroughPerson[]>();
  const [presentationCanInvite, setPresentationCanInvite] = useState(false);
  const [presentationCanRemove, setPresentationCanRemove] = useState(false);
  const [manageGuests, setManageGuests] = useState(false);
  const [guestQuery, paintGuestQuery] = useState("");
  const guestDraft = useRef({ text: guestQuery });
  const [candidateList, setCandidateList] = useState<ReturnType<typeof savedInviteCandidates> & { draft: typeof guestDraft.current }>();
  const setGuestQuery = (text: string) => {
    guestDraft.current = { text };
    paintGuestQuery(text);
    setCandidateList(undefined);
  };
  const [guestReview, setGuestReview] = useState<{ mode: "remove" | "invite"; person: WalkthroughPerson; label: string }>();
  const presentationScopeActive = useRef(true);
  const presentationCurrent = (binding: WalkthroughBinding) => presentationScopeActive.current && canConnect() && sameWalkthroughBinding(binding, true);
  useLayoutEffect(() => {
    const from = presentationRetryFocus.current;
    presentationRetryFocus.current = undefined;
    if (!from || !presenterBinding || !presentationCurrent(presenterBinding)) return;
    const active = from.ownerDocument.activeElement;
    if (active !== from && active !== from.ownerDocument.body) return;
    // The settled read removes Retry. Focus, but never activate, the next step.
    const check = presentationCheckButton.current;
    if (presentation && check && !check.disabled) check.focus({ preventScroll: true });
    else if (presentationRead === "missing") presentationMissingNote.current?.focus({ preventScroll: true });
  }, [presentation, presentationRead]);
  const [savedNote, setSavedNote] = useState("");
  const [canResume, setCanResume] = useState(false);
  const [savedBusy, setSavedBusy] = useState(false);
  const savedAction = useRef(false);
  const savedScopeActive = useRef(true);
  const savedCurrent = (binding: WalkthroughBinding) => savedScopeActive.current && canConnect() && sameWalkthroughBinding(binding);
  useEffect(() => {
    if (!savedBinding) return;
    const binding = savedBinding;
    let live = true, reading = false, failed = false;
    const current = () => live && savedCurrent(binding);
    const load = async () => {
      if (!current() || reading) return;
      reading = true;
      failed = false;
      setSavedReadFailed(false);
      try {
        const entry = await walkthroughResumeStore(mini.kv, binding).read();
        if (current()) setSaved(entry);
      } catch {
        if (current()) { failed = true; setSavedReadFailed(true); }
      } finally { reading = false; }
    };
    const off = mini.collab.onScope(() => {
      if (!sameWalkthroughBinding(binding)) {
        live = false;
        savedScopeActive.current = false;
        setSaved(undefined);
        setSavedReadFailed(false);
        setCanResume(false);
        setSavedNote("");
      }
    });
    retrySavedRead.current = () => { if (failed && !savedAction.current) void load(); };
    void load();
    return () => { live = false; retrySavedRead.current = undefined; off(); };
  }, [savedBinding]);
  useEffect(() => {
    if (!presenterBinding) return;
    const binding = presenterBinding;
    let reading = false, failed = false;
    let presentationReading = false, presentationFailed = false;
    const loadPresentation = async () => {
      if (!presentationCurrent(binding) || presentationReading) return;
      presentationReading = true;
      const retrying = presentationFailed;
      if (retrying) setPresentationRead("retrying");
      presentationFailed = false;
      try {
        const entry = await walkthroughResumeStore(mini.kv, binding, "presenter").read();
        if (presentationCurrent(binding)) {
          const from = presentationRetryButton.current;
          if (retrying && from && from.ownerDocument.activeElement === from) presentationRetryFocus.current = from;
          setPresentation(entry);
          setPresentationRead(retrying && !entry ? "missing" : undefined);
        }
      } catch {
        if (presentationCurrent(binding)) {
          presentationFailed = true;
          setPresentationRead("failed");
        }
      } finally { presentationReading = false; }
    };
    const loadPendingShare = async () => {
      if (!presentationCurrent(binding) || reading) return;
      reading = true;
      if (failed) setPendingShareRead("retrying");
      failed = false;
      try {
        const entry = await walkthroughShareStore(mini.kv, binding).read();
        if (presentationCurrent(binding)) {
          setPendingShare(entry);
          setPendingShareReady(true);
          setPendingShareRead(undefined);
        }
      } catch {
        if (presentationCurrent(binding)) { failed = true; setPendingShareRead("failed"); }
      } finally { reading = false; }
    };
    const off = mini.collab.onScope(() => {
      if (!sameWalkthroughBinding(binding, true)) {
        presentationScopeActive.current = false;
        setPresentation(undefined);
        setPresentationRead(undefined);
        clearPresence();
        setPresentationCanShowPresence(false);
        setPresentationFence(undefined);
        setReviewEnd(false);
        setPresentationCanShare(false);
        setPendingShare(undefined);
        setConfirmedShare(undefined);
        setPendingShareReady(false);
        setPendingShareRead(undefined);
        setShareReview(undefined);
        setPresentationGuests(undefined);
        setPresentationCanInvite(false);
        setPresentationCanRemove(false);
        setManageGuests(false);
        setGuestQuery("");
        setCandidateList(undefined);
        setGuestReview(undefined);
        setPresentationNote("");
      }
    });
    retryPresentationRead.current = () => { if (presentationFailed && !savedAction.current) void loadPresentation(); };
    retryPendingShareRead.current = () => { if (failed && !savedAction.current) void loadPendingShare(); };
    void loadPresentation();
    void loadPendingShare();
    return () => {
      presentationScopeActive.current = false;
      presence.current = undefined;
      retryPresentationRead.current = undefined;
      retryPendingShareRead.current = undefined;
      off();
    };
  }, [presenterBinding]);
  async function changeSavedPresence(action: "join" | "beat" | "leave") {
    if (savedAction.current || busy) return;
    const live = presence.current;
    const target: Presence | undefined = action === "join"
      ? presenterBinding && presentation && presentationFence && presentationCanShowPresence
        ? { binding: presenterBinding, exact: presentation, fence: presentationFence, session: crypto.randomUUID() } : undefined
      : live;
    if (!target || (action === "join" && live) || !presentationCurrent(target.binding)) return;
    const { binding, exact, fence, session } = target;
    const current = () => presentationCurrent(binding) && presence.current === live;
    savedAction.current = true;
    setSavedBusy(true);
    if (action !== "beat") setPresentationNote("");
    let tried = false;
    try {
      const local = walkthroughResumeStore(mini.kv, binding, "presenter");
      const matches = (entry: SavedWalkthrough | undefined) => JSON.stringify(entry) === JSON.stringify(exact);
      if (!matches(await local.read()) || !current()) throw new Error("Saved presentation changed");
      const observed = await mini.request("GET", walkthroughCheckPath(binding, exact));
      if (!current()) return;
      const latest = savedPresentationSnapshot(observed, binding, exact);
      if (!latest.canShowPresence || !latest.fence || latest.fence.expectedEpoch !== fence.expectedEpoch ||
          latest.recoveryEpoch !== fence.expectedEpoch ||
          (action === "join" && latest.fence.expectedHead !== fence.expectedHead)) throw new Error("Fresh presence check required");
      const recovery = await checkSavedPresenterRecovery(binding, exact, latest.recoveryEpoch);
      if (recovery !== "clear" || !matches(await local.read()) || !current()) throw new Error("Local presentation recovery changed");
      tried = true;
      const receipt = await mini.request<{ ok?: boolean }>("POST", walkthroughCheckPath(binding, exact, "walkthrough-presence"),
        { ...latest.fence, session, ...(action === "leave" ? { bye: true } : {}) });
      if (!current()) return;
      if (receipt?.ok !== true) throw new Error("Presence confirmation missing");
      if (action === "join") { presence.current = target; setPresenceShown(true); }
      if (action === "leave") {
        clearPresence();
        setPresentationNote("Your presence was cleared. The presentation is still active.");
      }
    } catch {
      if (!current()) return;
      clearPresence();
      setPresentationCanShowPresence(false);
      setPresentationNote(tried
        ? "Mini could not confirm your presence. Check the saved presentation again before trying again."
        : "Check the saved presentation again before changing your presence.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setSavedBusy(false);
    }
  }
  useEffect(() => {
    if (!presenceShown) return;
    return mini.activeInterval(() => { void changeSavedPresence("beat"); }, 15_000, { resume: "never" });
  }, [presenceShown]);

  async function reviewSavedShare() {
    const binding = presenterBinding, tab = activeTab.value;
    if (!binding || !presentation || !presentationFence || !presentationCanShare || !pendingShareReady || pendingShare ||
        !presentationCurrent(binding) || busy || savedAction.current || reviewEnd || shareReview || manageGuests) return;
    setPresentationNote("");
    if (tab?.private) { setPresentationNote("Private tabs are never shared in a walkthrough."); return; }
    const visit = captureSavedShareVisit();
    if (!tab || !visit) { setPresentationNote("Open a loaded page before sharing it."); return; }
    savedAction.current = true;
    setSavedBusy(true);
    try {
      const probe = await evalIn<SharedSelection>(visit.id, SELECTION_SCRIPT);
      if (!presentationCurrent(binding)) return;
      if (!matchesSavedShareVisit(visit) || !probe || typeof probe.url !== "string" || !sameAddress(visit.url, probe.url)) {
        setPresentationNote("The page changed. Nothing was shared.");
        return;
      }
      const step = stepFrom(tab, typeof probe.highlight === "string" ? probe.highlight : undefined, 1, 0);
      if (!step.ok) { setPresentationNote(step.reason); return; }
      const { url, title, highlight } = step.step;
      setShareReview({ visit, page: { url, title, ...(highlight ? { highlight } : {}) } });
    } catch {
      if (presentationCurrent(binding)) setPresentationNote("Mini could not verify the current page. Nothing was shared.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setSavedBusy(false);
    }
  }

  async function checkPendingShare() {
    const binding = presenterBinding, pending = pendingShare;
    if (!binding || !pending || activeConfirmedShare.current || !presentationCurrent(binding) || savedAction.current || busy) return;
    savedAction.current = true;
    setSavedBusy(true);
    setPresentationNote("");
    try {
      const local = walkthroughShareStore(mini.kv, binding);
      const current = await local.read();
      if (!presentationCurrent(binding)) return;
      if (!current || JSON.stringify(current) !== JSON.stringify(pending)) {
        setPendingShare(current);
        setPresentationNote(current
          ? "The saved share check changed. Mini couldn’t confirm the earlier share. Nothing was sent again."
          : "The saved share check is no longer available. Mini couldn’t confirm the earlier share. Nothing was sent again.");
        return;
      }
      const result = await mini.request("GET", walkthroughShareCheckPath(binding, pending, pending.operationId));
      if (!presentationCurrent(binding)) return;
      const step = exactWalkthroughShareStep(result, pending);
      if (step === undefined) {
        setPresentationNote("Mini could not confirm this share. Nothing was sent again.");
        return;
      }
      const cleared = await local.clear(pending, () => presentationCurrent(binding)).catch(() => false);
      if (!presentationCurrent(binding)) return;
      if (cleared) {
        setPendingShare(undefined);
        setPresentationNote(`Confirmed shared step ${step}. Nothing was sent again.`);
      } else setConfirmedShare({ pending, step });
    } catch {
      if (presentationCurrent(binding)) setPresentationNote("Mini could not confirm this share. Nothing was sent again.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setSavedBusy(false);
    }
  }

  async function clearConfirmedShare(reviewed: ConfirmedShare) {
    const binding = presenterBinding;
    if (!binding || activeConfirmedShare.current !== reviewed || savedAction.current || busy || !presentationCurrent(binding)) return;
    const current = () => activeConfirmedShare.current === reviewed && presentationCurrent(binding);
    savedAction.current = true;
    setSavedBusy(true);
    setPresentationNote("");
    try {
      const local = walkthroughShareStore(mini.kv, binding);
      const readExact = () => local.readExact((key, expectedWorkspace) => {
        if (!current()) throw new Error("The saved share changed.");
        return mini.cap<unknown>("storage.kv", "getMany", { keys: [key], expectedWorkspace });
      });
      const exact = (marker: PendingWalkthroughShare) => JSON.stringify(marker) === JSON.stringify(reviewed.pending);
      let stored = await readExact();
      if (!current()) return;
      if (stored && exact(stored)) {
        const cleared = await local.clear(reviewed.pending, current).catch(() => false);
        if (!current()) return;
        // On an unknown cleanup reply, prove scoped raw absence, not expiry/normalization.
        stored = cleared ? undefined : await readExact();
        if (!current()) return;
      }
      if (stored) {
        setPresentationNote(exact(stored) ? "Mini could not confirm the saved check was cleared."
          : "The saved check changed. Reopen the walkthrough to check the current share.");
        return;
      }
      setPendingShare(undefined);
      setConfirmedShare(undefined);
      setPresentationNote(`Confirmed shared step ${reviewed.step}. No saved check remains.`);
    } catch {
      if (current()) setPresentationNote("Mini could not confirm the saved check was cleared.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setSavedBusy(false);
    }
  }

  async function findSavedGuest() {
    const draft = guestDraft.current;
    const binding = presenterBinding, exact = presentation, fence = presentationFence, query = draft.text.trim();
    if (!binding || !exact || !fence || !presentationCanInvite || !manageGuests || guestReview || query.length < 2 ||
        query.length > 80 || !presentationCurrent(binding) || savedAction.current || busy) return;
    savedAction.current = true;
    setSavedBusy(true);
    setPresentationNote("");
    setCandidateList(undefined);
    try {
      const local = walkthroughResumeStore(mini.kv, binding, "presenter");
      const sameReference = async () => {
        const current = await local.read();
        if (!presentationCurrent(binding)) return false;
        if (JSON.stringify(current) === JSON.stringify(exact)) return true;
        setPresentation(current);
        setPresentationFence(undefined);
        setManageGuests(false);
        setPresentationNote("The saved presentation changed. Check the current reference.");
        return false;
      };
      if (!await sameReference() || guestDraft.current !== draft) return;
      const response = await mini.request("POST", walkthroughCheckPath(binding, exact, "walkthrough-invite-candidates"), { ...fence, query });
      if (guestDraft.current !== draft || !await sameReference() || guestDraft.current !== draft) return;
      setCandidateList({ ...savedInviteCandidates(response), draft });
    } catch {
      if (presentationCurrent(binding) && guestDraft.current === draft) setPresentationNote("Mini could not find teammates for this presentation. Check the saved presentation again.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setSavedBusy(false);
    }
  }

  async function doPresentation(action: "check" | "forget" | "end" | "share" | "remove-guest" | "invite-guest") {
    const binding = presenterBinding, exact = presentation, reviewed = presentationFence, page = shareReview, guest = guestReview;
    if (!binding || !exact || !presentationCurrent(binding) || savedAction.current || busy ||
        (action === "end" && (!reviewEnd || reviewEnd !== activeEndReview.current || !reviewed)) ||
        (action === "share" && (!page || !reviewed || !presentationCanShare || !pendingShareReady || pendingShare)) ||
        (action === "remove-guest" && (guest?.mode !== "remove" || !reviewed || !manageGuests || !presentationCanRemove)) ||
        (action === "invite-guest" && (guest?.mode !== "invite" || !reviewed || !manageGuests || !presentationCanInvite))) return;
    savedAction.current = true;
    setSavedBusy(true);
    setPresentationNote("");
    setPresentationFence(undefined);
    setPresentationCanShowPresence(false);
    if (action === "forget" || action === "end") clearPresence();
    setReviewEnd(false);
    setPresentationCanShare(false);
    setShareReview(undefined);
    setPresentationGuests(undefined);
    setPresentationCanInvite(false);
    setPresentationCanRemove(false);
    setManageGuests(false);
    setGuestQuery("");
    setCandidateList(undefined);
    setGuestReview(undefined);
    let triedWrite = false;
    const endedNote = "Your saved presentation has ended.";
    try {
      if (action === "share" && page && !matchesSavedShareVisit(page.visit)) {
        setPresentationNote("The page changed. Nothing was shared.");
        return;
      }
      const local = walkthroughResumeStore(mini.kv, binding, "presenter");
      const current = await local.read();
      if (!presentationCurrent(binding)) return;
      if (JSON.stringify(current) !== JSON.stringify(exact)) {
        setPresentation(current);
        setPresentationNote("The saved presentation changed. Check the current reference.");
        return;
      }
      if (action === "forget") {
        await local.forget(exact);
        if (presentationCurrent(binding)) setPresentation(undefined);
        return;
      }
      const checkPath = walkthroughCheckPath(binding, exact);
      const response = await mini.request("GET", checkPath);
      if (!presentationCurrent(binding)) return;
      const latest = savedPresentationSnapshot(response, binding, exact);
      if (latest.status === "ended") { setPresentationNote(endedNote); return; }
      if (action === "check") {
        if (latest.fence) {
          const recovery = await checkSavedPresenterRecovery(binding, exact, latest.recoveryEpoch);
          if (!presentationCurrent(binding)) return;
          if (recovery !== "clear") { setPresentationNote(presenterRecoveryNote(recovery)); return; }
        }
        setPresentationFence(latest.fence);
        setPresentationCanShowPresence(latest.canShowPresence === true);
        setPresentationCanShare(latest.canShare === true);
        setPresentationGuests(latest.guests);
        setPresentationCanInvite(latest.canInvite === true);
        setPresentationCanRemove(latest.canRemove === true);
        setPresentationNote("Your saved presentation is still active. Nothing was opened.");
        return;
      }
      if (!latest.fence || latest.fence.expectedEpoch !== reviewed?.expectedEpoch || latest.fence.expectedHead !== reviewed.expectedHead ||
          (action === "share" && !latest.canShare) ||
          (action === "remove-guest" && (!latest.canRemove || !latest.guests?.some((p) => p.id === guest?.person.id && p.name === guest.person.name))) ||
          (action === "invite-guest" && (!latest.canInvite || latest.guests?.some((p) => p.id === guest?.person.id)))) {
        const verb = action === "share" ? "sharing" : action === "remove-guest" ? "removing a guest"
          : action === "invite-guest" ? "inviting a teammate" : "ending it";
        setPresentationNote(`The presentation changed. Check it again before ${verb}.`);
        return;
      }
      const recovery = await checkSavedPresenterRecovery(binding, exact, latest.recoveryEpoch);
      const beforeWrite = await local.read();
      if (!presentationCurrent(binding)) return;
      if (recovery !== "clear") { setPresentationNote(presenterRecoveryNote(recovery)); return; }
      if (JSON.stringify(beforeWrite) !== JSON.stringify(exact)) {
        setPresentation(beforeWrite);
        setPresentationNote("The saved presentation changed. Check the current reference.");
        return;
      }
      if (action === "share" && page) {
        const shareStore = walkthroughShareStore(mini.kv, binding);
        const support = await mini.request("GET", walkthroughShareCheckPath(binding, exact)).catch(() => undefined);
        if (!presentationCurrent(binding)) return;
        if (!confirmsWalkthroughShareSupport(support, latest.fence)) {
          setPresentationNote("Mini could not verify share recovery for this presentation. Check the presentation again. Nothing was shared.");
          return;
        }
        const stillCurrent = () => presentationCurrent(binding) && matchesSavedShareVisit(page.visit);
        if (!stillCurrent()) { setPresentationNote("The page changed. Nothing was shared."); return; }
        const pending = await shareStore.reserve(exact, latest.fence, stillCurrent);
        if (!pending) {
          const currentPending = await shareStore.read();
          if (presentationCurrent(binding)) {
            setPendingShare(currentPending);
            setPresentationNote(currentPending ? "Check the previous share first. Nothing was shared."
              : "Mini could not reserve a share check. Nothing was shared.");
          }
          return;
        }
        const savedBeforeSend = await local.read().catch(() => undefined);
        if (!stillCurrent() || JSON.stringify(savedBeforeSend) !== JSON.stringify(exact)) {
          const cleared = await shareStore.clear(pending).catch(() => false);
          if (presentationCurrent(binding)) {
            setPendingShare(cleared ? undefined : pending);
            setPresentationNote("The page or saved presentation changed. Nothing was shared.");
          }
          return;
        }
        setPendingShare(pending);
        triedWrite = true;
        const result = await mini.request<{ shareReceipt?: unknown }>("POST", walkthroughCheckPath(binding, exact, "walkthrough-share"),
          { ...latest.fence, ...page.page, operationId: pending.operationId });
        if (!presentationCurrent(binding)) return;
        const step = exactWalkthroughShareStep(result?.shareReceipt, pending);
        if (step === undefined || step !== savedShareReceipt(result, latest.fence)) {
          setPresentationNote("Mini could not confirm this share. Check the recorded share before trying again.");
          return;
        }
        const cleared = await shareStore.clear(pending).catch(() => false);
        if (presentationCurrent(binding)) {
          if (cleared) setPendingShare(undefined);
          setPresentationNote(`Shared step ${step}.`);
        }
        return;
      }
      triedWrite = true;
      try {
        if ((action === "remove-guest" || action === "invite-guest") && guest) {
          const route = action === "remove-guest" ? "walkthrough-remove-guest" : "walkthrough-invite";
          await mini.request("POST", walkthroughCheckPath(binding, exact, route), { ...latest.fence, guestId: guest.person.id });
        } else {
          await mini.request("POST", walkthroughCheckPath(binding, exact, "walkthrough-end"), latest.fence);
        }
      } catch { /* A failed reply does not prove failure. Read the same room instead of retrying. */ }
      if (!presentationCurrent(binding)) return;
      const currentRoom = await mini.request("GET", checkPath);
      const afterWrite = await local.read();
      if (!presentationCurrent(binding)) return;
      if (JSON.stringify(afterWrite) !== JSON.stringify(exact)) {
        setPresentation(afterWrite);
        setPresentationNote("The saved presentation changed. Check the current reference.");
        return;
      }
      const result = savedPresentationSnapshot(currentRoom, binding, exact);
      const ended = result.status === "ended";
      if (action === "remove-guest" && guest) {
        setPresentationNote(ended ? endedNote
          : result.guests && !result.guests.some((p) => p.id === guest.person.id)
            ? `${guest.label} is no longer listed as an invited guest.`
            : "Mini could not confirm removal. Check the invited guests before trying again.");
      } else if (action === "invite-guest" && guest) {
        setPresentationNote(ended ? endedNote
          : result.guests?.some((p) => p.id === guest.person.id)
            ? `${guest.label} is listed as an invited guest.`
            : "Mini could not confirm the invitation. Check the invited guests before trying again.");
      } else {
        setPresentationNote(ended ? endedNote : "The presentation was still active when checked. Check it again before ending it.");
      }
    } catch {
      if (presentationCurrent(binding)) setPresentationNote(triedWrite
        ? action === "share" ? "Mini could not confirm this share. Check the recorded share before trying again."
        : action === "remove-guest" ? "Mini could not confirm removal. Check the invited guests before trying again."
        : action === "invite-guest" ? "Mini could not confirm the invitation. Check the invited guests before trying again."
        : "Mini could not confirm whether the presentation ended. Check it again before retrying."
        : action === "forget" ? "Mini could not forget the saved presentation."
        : action === "share" ? "Mini could not prepare the share safely. Nothing was shared."
        : "Mini could not verify the saved presentation. Nothing was opened.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setSavedBusy(false);
    }
  }
  async function doSaved(action: "check" | "forget" | "resume") {
    const binding = savedBinding, exact = saved;
    if (!binding || !exact || !savedCurrent(binding) || savedAction.current || busy || (action === "resume" && !canResume)) return;
    savedAction.current = true;
    setSavedBusy(true);
    setCanResume(false);
    setSavedNote("");
    if (action === "resume") clearPresence();
    let openingRoom: WalkthroughRoom | null = null;
    try {
      const local = walkthroughResumeStore(mini.kv, binding);
      const current = await local.read();
      if (!savedCurrent(binding)) return;
      if (JSON.stringify(current) !== JSON.stringify(exact)) {
        setSaved(current);
        setSavedNote("The saved walkthrough changed. Check the current reference.");
        return;
      }
      if (action === "forget") {
        await local.forget(exact);
        if (savedCurrent(binding)) setSaved(undefined);
      } else {
        const response = await mini.request("GET", walkthroughCheckPath(binding, exact));
        if (!savedCurrent(binding)) return;
        const status = savedWalkthroughStatus(response, binding, exact);
        if (status !== "listed" || action === "check") {
          setCanResume(status === "listed");
          setSavedNote(status === "listed" ? "Your invitation is still listed. Nothing was opened."
            : status === "ended" ? "This walkthrough has ended."
            : "Your invitation is no longer listed.");
          return;
        }
        openingRoom = await openWalkthroughRoom(mini.collab, exact.room);
        const latest = await local.read();
        if (!savedCurrent(binding)) return;
        const joinedBinding = walkthroughBinding(mini.context, openingRoom.scope);
        if (JSON.stringify(latest) !== JSON.stringify(exact) || !joinedBinding ||
            walkthroughBindingKey(joinedBinding) !== walkthroughBindingKey(binding) ||
            openingRoom.name !== exact.room || openingRoom.status !== "live" ||
            savedWalkthroughStatus({ v: 1, room: openingRoom.name, entries: {
              meta: openingRoom.get("meta"), access: openingRoom.get("access"),
            } }, binding, exact) !== "listed") {
          throw new Error("The current walkthrough could not be verified.");
        }
        const invite = { room: exact.room, presenter: exact.presenter };
        const follower = follow(openingRoom, exact.presenter, { paused: true });
        const started = startFollowing(openingRoom, follower, context, invite);
        setSession(started);
        openingRoom = null;
        dismiss();
      }
    } catch {
      if (savedCurrent(binding)) setSavedNote(action !== "forget"
        ? "Mini could not verify the saved walkthrough. Nothing was opened."
        : "Mini could not forget this saved walkthrough.");
    } finally {
      openingRoom?.close();
      savedAction.current = false;
      if (savedCurrent(binding)) setSavedBusy(false);
    }
  }

  async function start() {
    if (!canConnect() || busy || savedAction.current || composingTitle.current) return;
    const titleToStart = latestTitle.current;
    savedAction.current = true;
    clearPresence();
    setBusy(true); setError(null);
    let room: WalkthroughRoom | null = null;
    try {
      const name = newWalkthroughRoomName();
      room = await openWalkthroughRoom(mini.collab, name);
      if (!canConnect()) { room.close(); return; }
      const presenter = await present(room, titleToStart);
      if (!canConnect()) { presenter.close(); return; }
      setSession({ role: "presenter", context, room, presenter, code: inviteCode({ room: name, presenter: presenter.self.id }), title: titleToStart.trim() || "Walkthrough" });
      dismiss();
    } catch (e) {
      room?.close();
      if (!canConnect()) return;
      setError((e as Error).message || "The walkthrough could not start.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setBusy(false);
    }
  }

  async function join() {
    if (!canConnect() || busy || savedAction.current || composingCode.current) return;
    const invite = parseInviteCode(latestCode.current);
    if (!invite) { setError("That is not a walkthrough invite code."); return; }
    savedAction.current = true;
    clearPresence();
    setBusy(true); setError(null);
    let room: WalkthroughRoom | null = null;
    try {
      room = await openWalkthroughRoom(mini.collab, invite.room, { observeSteps: true });
      if (!canConnect()) { room.close(); return; }
      const follower = follow(room, invite.presenter);
      const started = startFollowing(room, follower, context, invite);
      setSession(started);
      void openStep(room, follower, started.nav);
      dismiss();
    } catch (e) {
      room?.close();
      if (!canConnect()) return;
      setError((e as Error).message || "The walkthrough could not be joined.");
    } finally {
      savedAction.current = false;
      if (canConnect()) setBusy(false);
    }
  }

  return (
    <Dialog title="Live walkthrough" sub="Share pages with teammates in your project. They open each page in their own Browser, with their own sign-in." width={480} onClose={dismiss}
      footer={<Button onClick={dismiss}>Cancel</Button>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
        <section aria-label="Start a walkthrough" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}><Field label="Start a walkthrough" value={title} onInput={setTitle}
            onCompositionStart={() => { composingTitle.current = true; }}
            onCompositionEnd={(value) => { setTitle(value); composingTitle.current = false; }}
            placeholder="Walkthrough title" disabled={busy || savedBusy} onEnter={() => void start()} /></div>
          <Button kind="primary" disabled={busy || savedBusy} onClick={() => void start()}>Start</Button>
        </section>
        <section aria-label="Join a walkthrough" style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}><Field label="Join with an invite code" value={code} onInput={setCode}
            onCompositionStart={() => { composingCode.current = true; }}
            onCompositionEnd={(value) => { setCode(value); composingCode.current = false; }}
            placeholder="walkthrough:…" mono disabled={busy || savedBusy} onEnter={() => void join()} /></div>
          <Button disabled={busy || savedBusy || !code.trim()} onClick={() => void join()}>Join</Button>
        </section>
        {busy && canConnect() && <p role="status">Connecting to the walkthrough…</p>}
        {savedReadFailed && <div>
          <p role="alert">Couldn’t load your saved walkthrough from this device.</p>
          <Button disabled={savedBusy || busy} onClick={() => retrySavedRead.current?.()}>Retry saved walkthrough</Button>
        </div>}
        {saved && <section aria-label="Saved walkthrough" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" }}>
          <span>Saved walkthrough from this project</span>
          <Button disabled={savedBusy || busy} onClick={() => void doSaved("check")}>Check saved walkthrough</Button>
          {canResume && <Button kind="primary" disabled={savedBusy || busy} onClick={() => void doSaved("resume")}>Resume paused</Button>}
          <Button disabled={savedBusy || busy} onClick={() => void doSaved("forget")}>Forget saved walkthrough</Button>
        </section>}
        {pendingShareRead === "retrying" && <p role="status">Reading the saved share check…</p>}
        {pendingShareRead === "failed" && <div>
          <p role="alert">Mini could not read the saved share check from this device.</p>
          <Button disabled={savedBusy || busy} onClick={() => retryPendingShareRead.current?.()}>Retry saved share check</Button>
        </div>}
        {pendingShare && (confirmedShare ? <section aria-label="Confirmed walkthrough share">
          <p role="status">Confirmed shared step {confirmedShare.step}. The saved check could not be cleared.</p>
          <Button disabled={savedBusy || busy} onClick={() => void clearConfirmedShare(confirmedShare)}>Retry clearing saved check</Button>
        </section> : <section aria-label="Unconfirmed walkthrough share">
          <Button disabled={savedBusy || busy} onClick={() => void checkPendingShare()}>Check recorded share</Button>
        </section>)}
        {(presentationRead === "failed" || presentationRead === "retrying") && canConnect() && <div>
          {presentationRead === "retrying" ? <p role="status">Reading the saved presentation…</p>
            : <p role="alert">Couldn’t load your saved presentation from this device.</p>}
          <button ref={presentationRetryButton} type="button" class="btn" disabled={savedBusy || busy}
            aria-disabled={presentationRead === "retrying" || undefined} onClick={() => retryPresentationRead.current?.()}>Retry saved presentation</button>
        </div>}
        {presentationRead === "missing" && canConnect() &&
          <p ref={presentationMissingNote} tabIndex={-1} role="status">No saved presentation was found on this device.</p>}
        {presentation && <section aria-label="Saved presentation" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" }}>
          <span>Saved presentation from this project</span>
          <button ref={presentationCheckButton} type="button" class="btn" disabled={savedBusy || busy}
            onClick={() => void doPresentation("check")}>Check saved presentation</button>
          <Button disabled={savedBusy || busy} onClick={() => void doPresentation("forget")}>Forget saved presentation</Button>
          {presentationFence && presentationCanShowPresence && !presenceShown && !reviewEnd && !shareReview && !manageGuests &&
            <Button disabled={savedBusy || busy} onClick={() => void changeSavedPresence("join")}>Show I’m here</Button>}
          {presenceShown && <>
            <span role="status">You’re shown as present while this panel stays open and connected.</span>
            <Button disabled={savedBusy || busy} onClick={() => void changeSavedPresence("leave")}>Show I’m away</Button>
          </>}
          {presentationFence && !reviewEnd && !shareReview && !manageGuests && <Button disabled={savedBusy || busy} onClick={() => setReviewEnd(true)}>Review ending presentation</Button>}
          {presentationFence && presentationCanShare && pendingShareReady && !pendingShare && !reviewEnd && !shareReview && !manageGuests && <Button disabled={savedBusy || busy} onClick={() => void reviewSavedShare()}>Review sharing current page</Button>}
          {presentationFence && (presentationCanInvite || !!presentationGuests?.length) && !reviewEnd && !shareReview &&
            <Button disabled={savedBusy || busy} onClick={() => {
              setManageGuests(!manageGuests); setGuestReview(undefined); setGuestQuery("");
            }}>
              {manageGuests ? "Hide invited guests" : "Manage invited guests"}
            </Button>}
          {presentationFence && manageGuests && !guestReview && presentationCanRemove && !!presentationGuests?.length && <ul aria-label="Invited guests">
            {presentationGuests.map((person) => {
              const name = person.name || person.id;
              const label = presentationGuests.some((other) => other.id !== person.id && other.name === person.name)
                ? `${name} (${person.id})` : name;
              return <li key={person.id}><Button disabled={savedBusy || busy} onClick={() => setGuestReview({ mode: "remove", person, label })}>
                Review removing {label}
              </Button></li>;
            })}
          </ul>}
          {presentationFence && manageGuests && !guestReview && presentationCanInvite && <section aria-label="Find invitees">
            <Field label="Find project teammate" value={guestQuery} onInput={setGuestQuery}
              disabled={savedBusy || busy} onEnter={() => void findSavedGuest()} />
            <Button disabled={savedBusy || busy || guestQuery.trim().length < 2} onClick={() => void findSavedGuest()}>Find teammate</Button>
            {candidateList && <>
              {candidateList.candidates.length ? <ul aria-label="Eligible teammates">
                {candidateList.candidates.map((person) => {
                  const name = person.name || person.id;
                  const label = candidateList.candidates.some((other) => other.id !== person.id && other.name === person.name)
                    ? `${name} (${person.id})` : name;
                  return <li key={person.id}><Button disabled={savedBusy || busy} onClick={() => {
                    if (candidateList.draft === guestDraft.current) setGuestReview({ mode: "invite", person, label });
                  }}>
                    Review inviting {label}
                  </Button></li>;
                })}
              </ul> : <p>No eligible teammates found.</p>}
              {candidateList.moreMatches && <p>Enter more of the name or the exact ID to narrow the matches.</p>}
            </>}
          </section>}
          {presentationFence && manageGuests && guestReview && <section aria-label="Confirm guest change">
            {guestReview.mode === "remove" ? <p>Remove {guestReview.label} from this walkthrough? This does not change project membership.</p>
              : <p>Invite {guestReview.label} to this walkthrough? This does not send a message or change project membership.</p>}
            <Button disabled={savedBusy || busy} onClick={() => void doPresentation(guestReview.mode === "remove" ? "remove-guest" : "invite-guest")}>
              {guestReview.mode === "remove" ? "Confirm remove guest" : "Confirm invite guest"}
            </Button>
            <Button disabled={savedBusy || busy} onClick={() => setGuestReview(undefined)}>{guestReview.mode === "remove" ? "Keep invited" : "Do not invite"}</Button>
          </section>}
          {presentationFence && shareReview && <section aria-label="Confirm sharing page">
            <p>Share <b>{shareReview.page.title}</b><br />{shareReview.page.url}</p>
            {shareReview.page.highlight && <p>Selected text: {shareReview.page.highlight}</p>}
            <Button disabled={savedBusy || busy} onClick={() => void doPresentation("share")}>Confirm share current page</Button>
            <Button disabled={savedBusy || busy} onClick={() => setShareReview(undefined)}>Do not share</Button>
          </section>}
          {presentationFence && reviewEnd && <section aria-label="Confirm ending presentation">
            <p>This ends the walkthrough for everyone. It does not open a page.</p>
            <Button disabled={savedBusy || busy} onClick={() => void doPresentation("end")}>Confirm end presentation</Button>
            <Button disabled={savedBusy || busy} onClick={() => setReviewEnd(false)}>Keep presentation active</Button>
          </section>}
        </section>}
        {presentationNote && <p role="status">{presentationNote}</p>}
        {savedNote && <p role="status">{savedNote}</p>}
        {error && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{error}</div>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- bars

export function WalkthroughBar() {
  const s = session.value;
  if (!s) return null;
  return s.role === "presenter" ? <PresenterBar key={s.code} s={s} /> : <TeammateBar s={s} />;
}

function followerText(f: FollowerView): string {
  const sig = f.signal;
  if (!sig) return "joining";
  if (sig.blocked !== undefined) return `can't open step ${sig.blocked}`;
  if (sig.mode === "exploring") return "exploring on their own";
  return sig.on !== undefined ? `on step ${sig.on}` : "waiting for a page";
}

function PresenterBar({ s }: { s: PresenterSession }) {
  const { presenter } = s;
  const [, setTick] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [guestNotes, setGuestNotes] = useState<Record<string, string>>({});
  const changingGuests = useRef(new Set<string>());
  const [ending, setEnding] = useState(false);
  const endFeedbackRevision = useRef(0);
  const reviewedEndRevision = endFeedbackRevision.current;
  const sharing = useRef(false);
  const remembering = useRef(false);
  const ownBinding = currentWalkthroughBinding(true);
  const [queuedEnd, setQueuedEnd] = useState(false);
  const [endRefused, setEndRefused] = useState(false);
  useEffect(() => presenter.subscribe(() => setTick((t) => t + 1)), [presenter]);
  const tab = activeTab.value;
  const followers = new Map(presenter.followers().map((person) => [person.id, person]));
  const waiting = presenter.waiting();
  const isCurrent = () => session.value === s && s.context === walkthroughContext();
  const canManageGuests = () => isCurrent() && s.room.status !== "closed" && s.room.status !== "access-removed";
  const guests = canManageGuests() ? presenter.guests() : [];
  useEffect(() => {
    if (!queuedEnd) return;
    const reconcile = () => {
      if (!isCurrent()) return;
      const status = presenter.endStatus();
      if (status === "confirmed") leave();
      else if (status === "refused") {
        setQueuedEnd(false); setEndRefused(true);
        setNote("Portal refused End. The walkthrough did not end for teammates. If your access is restored, try End again.");
      }
    };
    reconcile();
    // A change in the room is checked as it comes, also while the Browser is parked, so a confirmed End closes the room then.
    const off = presenter.subscribe(reconcile);
    // Sync can acknowledge an optimistic write with the same text and not emit a second change: look again every 500 ms while
    // the Browser is on screen, and at once when it comes back.
    const stop = mini.activeInterval(reconcile, 500);
    return () => { off(); stop(); };
  }, [queuedEnd, presenter, s]);

  async function changeGuest(id: string, change: () => Promise<void>) {
    if (!isCurrent() || changingGuests.current.has(id)) return;
    changingGuests.current.add(id);
    setGuestNotes((previous) => {
      if (!Object.hasOwn(previous, id)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
    try { await change(); }
    catch (error) {
      if (isCurrent()) setGuestNotes((previous) => ({ ...previous, [id]: error instanceof Error ? error.message : "Could not change guest access." }));
    } finally { changingGuests.current.delete(id); }
  }

  function removeGuest(id: string) {
    if (!canManageGuests() || !presenter.guests().some((guest) => guest.id === id)) return;
    void changeGuest(id, () => presenter.revoke(id));
  }

  async function share() {
    if (!tab || sharing.current || ending || queuedEnd || endRefused ||
        endFeedbackRevision.current !== reviewedEndRevision || !isCurrent()) return;
    sharing.current = true;
    const selected = tab; // The tab visible when the presenter confirmed Share, not whatever comes next.
    const page = pages.value[selected.id];
    const context = walkthroughContext();
    const currentShare = () => isCurrent() && endFeedbackRevision.current === reviewedEndRevision;
    // A newer End outcome owns the status, even if this Share operation already reached the room.
    const reportShare = (message: string) => {
      if (currentShare()) setNote(message);
    };
    try {
      if (!selected.private && page?.loading) {
        reportShare("Wait for this page to finish loading before sharing it.");
        return;
      }
      const selection = selected.private ? undefined :
        await evalIn<SharedSelection>(selected.id, SELECTION_SCRIPT).catch(() => undefined);
      // An explicit End retires any unsent Share, even if End has already failed.
      if (!currentShare()) return;
      const now = activeTab.value;
      const livePage = pages.value[selected.id];
      if (context !== walkthroughContext() || now?.id !== selected.id || now.url !== selected.url || now.private !== selected.private
          || livePage?.wvId !== page?.wvId || livePage?.loadStart !== page?.loadStart
          || livePage?.loadCompletion !== page?.loadCompletion || (!selected.private && livePage?.loading)
          || (selection && !sameAddress(selected.url, selection.url))) {
        reportShare("The page changed. Nothing was shared.");
        return;
      }
      const highlight = typeof selection?.highlight === "string" ? selection.highlight : undefined;
      const problem = await presenter.share({ url: selected.url, title: selected.title, private: !!selected.private }, highlight || undefined)
        .catch((e: Error) => e.message);
      reportShare(problem ?? `Shared ${hostOf(selected.url) || "this page"}${highlight ? " and the selected text" : ""}.`);
    } finally { sharing.current = false; }
  }

  async function remember() {
    const binding = ownBinding;
    if (!binding || remembering.current || ending || queuedEnd || endRefused || presenter.self.id !== binding.person) return;
    const current = () => {
      if (!isCurrent() || !sameWalkthroughBinding(binding, true) || presenter.endStatus() !== "active" ||
          s.room.status !== "live" || !s.room.scope.capabilities.canWrite) return false;
      const roomBinding = walkthroughBinding(mini.context, s.room.scope);
      return !!roomBinding && walkthroughBindingKey(roomBinding) === walkthroughBindingKey(binding);
    };
    if (!current()) return;
    remembering.current = true;
    try {
      const meta = s.room.get("meta");
      if (!meta || meta.pending || meta.seq <= 0 || meta.by !== binding.person ||
          walkthroughProblem("meta", meta.value) !== null || (meta.value as WalkthroughMeta).ended !== undefined) {
        throw new Error("The presentation could not be verified.");
      }
      const started = (meta.value as WalkthroughMeta).started;
      await walkthroughResumeStore(mini.kv, binding, "presenter").remember(
        { room: s.room.name, presenter: binding.person }, started, () => current() && s.room.get("meta")?.seq === meta.seq,
      );
      if (current()) mini.ui.toast("Presentation remembered in this project.");
    } catch {
      if (current()) mini.ui.toastError("Mini could not remember this presentation.");
    } finally { remembering.current = false; }
  }

  async function end() {
    if (ending || queuedEnd || !isCurrent()) return;
    endFeedbackRevision.current++;
    setEnding(true);
    try {
      const result = await presenter.end();
      if (!isCurrent()) return;
      if (result === "confirmed") leave();
      else if (result === "pending") { setQueuedEnd(true); setEndRefused(false); setNote("End is waiting for confirmation from Portal."); }
      else if (result === "refused") {
        setEndRefused(true);
        setNote("Portal refused End. The walkthrough did not end for teammates. If your access is restored, try End again.");
      }
    } catch {
      setNote("Could not end the walkthrough. Try End again.");
    } finally { setEnding(false); }
  }

  return (
    <section aria-label="Live walkthrough">
      <div class="prompt-bar">
        <span class="prompt-ic" aria-hidden="true"><Icon name="users" size={15} /></span>
        <span class="prompt-t">Presenting <b>{s.title}</b><span class="muted"> · {followers.size} invited {followers.size === 1 ? "teammate" : "teammates"} in the room</span></span>
        <Button size="sm" icon="send" disabled={!tab || ending || queuedEnd || endRefused} onClick={() => void share()}>Share this page</Button>
        <Button size="sm" icon="copy" onClick={async () => { if (!isCurrent()) return; const copied = await copyText(s.code, isCurrent); if (!isCurrent()) return; if (copied) mini.ui.toast("Invite code copied"); else mini.ui.toastError("Couldn't copy the invite code"); }}>Copy invite code</Button>
        {ownBinding?.person === presenter.self.id && <Button size="sm" disabled={ending || queuedEnd || endRefused || s.room.status !== "live"} onClick={() => void remember()}>Remember as presenter</Button>}
        <Button size="sm" disabled={ending || queuedEnd} onClick={() => void end()}>{queuedEnd ? "End queued" : ending ? "Ending…" : "End"}</Button>
      </div>
      {note && <Banner class="br-note" layout="bleed" role="status">{note}</Banner>}
      {(waiting.length > 0 || guests.length > 0) && (
        <ul aria-label="People in this walkthrough" class="prompt-bar" style={{ listStyle: "none", flexWrap: "wrap" }}>
          {waiting.map((p) => (
            <li key={p.id} style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}>
              <span>{p.name} <span class="muted">wants to join</span></span>
              <Button size="sm" disabled={ending || queuedEnd || endRefused} label={`Invite ${p.name}`} onClick={() => void changeGuest(p.id, () => presenter.invite([p]))}>Invite</Button>
              {Object.hasOwn(guestNotes, p.id) && <span role="status">{guestNotes[p.id]}</span>}
            </li>
          ))}
          {guests.map((guest) => {
            const follower = followers.get(guest.id);
            const name = follower?.name ?? guest.name;
            return <li key={guest.id} style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}>
              <span>{name} <span class="muted">{follower ? followerText(follower) : "Not in the room"}</span></span>
              <Button size="sm" label={`Remove ${name}`} onClick={() => removeGuest(guest.id)}>Remove</Button>
              {Object.hasOwn(guestNotes, guest.id) && <span role="status">{guestNotes[guest.id]}</span>}
            </li>;
          })}
        </ul>
      )}
    </section>
  );
}

function teammateText(state: FollowState): string {
  const phase = followPhase(state);
  if (phase === "notInvited") return "You're in the room. The presenter has to invite you before any page is shown.";
  if (phase === "revoked") return "The presenter took you off this walkthrough.";
  if (phase === "ended") return "The walkthrough has ended.";
  const away = phase === "presenterAway" ? " The presenter is away right now." : "";
  if (state.mode === "exploring") return `Exploring on your own.${state.step ? ` The presenter is on step ${state.step.seq}.` : ""}${away}`;
  const step = state.step;
  if (!step) return phase === "presenterAway" ? "The presenter is away right now." : "Waiting for the presenter to share a page.";
  if (state.blocked?.seq === step.seq) return `Step ${step.seq} didn't open.${away}`;
  const page = `${step.title} · ${hostOf(step.url)}`;
  if (state.shown === step.seq) return `Following: ${page}.${away}`;
  if (phase === "presenterAway") return `The presenter is away right now. Step ${step.seq} has not opened.`;
  return `Waiting for step ${step.seq} to open: ${page}.`;
}

function TeammateBar({ s }: { s: TeammateSession }) {
  const { state, follower } = s;
  const phase = followPhase(state);
  const over = phase === "ended" || phase === "revoked";
  const canFollow = state.access === "invited" && !state.ended;
  const exploring = state.mode === "exploring";
  const blocked = state.blocked?.seq === state.step?.seq ? state.blocked : null;
  const modeControl = useRef<HTMLButtonElement>(null);
  const retryFocus = useRef<{ trigger: HTMLButtonElement; seq: number; follower: Follower }>();
  useLayoutEffect(() => {
    const retry = retryFocus.current;
    if (!retry) return;
    retryFocus.current = undefined;
    const active = document.activeElement;
    if (blocked || !canFollow || exploring || retry.follower !== follower || !following(follower) ||
        retry.seq !== state.step?.seq || (active !== retry.trigger && active !== document.body)) return;
    modeControl.current?.focus({ preventScroll: true });
  }, [blocked, canFollow, exploring, follower, state.step?.seq]);
  const retryBlocked = (e: MouseEvent) => {
    const current = follower.state();
    if (!blocked || !following(follower) || current.mode !== "following" || current.ended ||
        current.access !== "invited" || current.step?.seq !== blocked.seq || current.blocked !== blocked) return;
    const trigger = e.currentTarget;
    if (trigger instanceof HTMLButtonElement && document.activeElement === trigger) {
      retryFocus.current = { trigger, seq: blocked.seq, follower };
    }
    follower.rejoin();
  };
  const [saving, setSaving] = useState(false);
  const remembering = useRef(false);
  const binding = walkthroughBinding(mini.context, s.room.scope);
  const remember = async () => {
    if (remembering.current || !binding || !canFollow || !following(follower) || !sameWalkthroughBinding(binding)) return;
    remembering.current = true;
    setSaving(true);
    const current = () => following(follower) && sameWalkthroughBinding(binding) &&
      follower.state().access === "invited" && !follower.state().ended;
    const activeStart = () => {
      const meta = s.room.get("meta");
      if (!meta || meta.pending || meta.seq <= 0 || meta.by !== s.invite.presenter ||
          walkthroughProblem("meta", meta.value) !== null) return undefined;
      const value = meta.value as WalkthroughMeta;
      return value.ended === undefined ? value.started : undefined;
    };
    try {
      const started = activeStart();
      if (started === undefined) throw new Error("The walkthrough could not be verified.");
      const canSave = () => current() && activeStart() === started;
      await walkthroughResumeStore(mini.kv, binding).remember(s.invite, started, canSave);
      if (canSave()) mini.ui.toast("Walkthrough remembered in this project.");
    } catch {
      if (current()) mini.ui.toastError("Mini could not remember this walkthrough.");
    } finally {
      remembering.current = false;
      if (following(follower)) setSaving(false);
    }
  };
  const recap = s.nav.recap;
  const reviewed = recap?.view();
  return (
    <section aria-label="Live walkthrough">
      <div class="prompt-bar">
        <span class="prompt-ic" aria-hidden="true"><Icon name="users" size={15} /></span>
        <span class="prompt-t" role="status">{teammateText(state)}</span>
        {canFollow && <button ref={modeControl} type="button" class={exploring ? "btn primary sm" : "btn sm"}
          onKeyDown={(e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); }}
          onClick={() => { if (following(follower)) { if (exploring) follower.rejoin(); else follower.explore(); } }}>
          <Icon name={exploring ? "play" : "pause"} size={14} />
          {exploring ? "Rejoin presenter" : "Explore on my own"}
        </button>}
        {canFollow && binding && <Button size="sm" disabled={saving} onClick={() => void remember()}>Remember walkthrough</Button>}
        <Button size="sm" onClick={leave}>{over ? "Close" : "Leave"}</Button>
      </div>
      {recap && reviewed && <details aria-label="Walkthrough recap" class="br-note">
        <summary>Review {reviewed.steps.length} observed steps</summary>
        <ol>{reviewed.steps.map(step => <li key={step.seq} value={step.seq}>
          <button type="button" class="btn sm" aria-disabled={recap.opening.value}
            onClick={event => {
              if (event.currentTarget.closest("details")?.open) void recap.open(reviewed, step);
            }}>Open step {step.seq} in a new tab</button>
          {" "}{step.title} · {hostOf(step.url)}
        </li>)}</ol>
      </details>}
      {blocked && !over && (
        <Banner class="br-note" layout="bleed" tone="warn" role="alert"
          action={state.mode === "following" ? <Button size="sm" onClick={retryBlocked}>Try again</Button> : undefined}>
          You can't open step {blocked.seq} ({hostOf(blocked.url)}) with your own sign-in: {blocked.reason}. It was not opened with the presenter's.
        </Banner>
      )}
    </section>
  );
}
