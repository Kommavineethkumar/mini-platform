// Smaller shell-level overlays: toasts, shortcuts sheet, request review, move-to-workspace, new workspace, confirm, app context menu.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentType } from "preact";
import { Banner, Button, Dialog, ErrorNote, Field, Kbd, MenuItem, MenuSep, Pill, Popover, Segmented, ToastStack, UNDO_WINDOW_MS, formatShortcut, type StackToast } from "@mini/kit";
import type { ApprovalRequest, Actor, Decision, MiniEvent, QuestionAnswer } from "@mini/types";
import { api, decideShown, explain } from "../api/client";
import { PASSWORD_NOTE, QUESTION_TEXT_MAX, buildAnswer, looksSecret, questionOf, questionShown } from "../pages/requests/logic";
import { appMenu, finishAppMenu } from "../state/appMenu";
import { getPages } from "../state/pages";
import { orderedWorkspaces, workspaceGoNumber } from "../state/workspaceStepModel";
import {
  appById, confirmDlg, holdToasts, contexts, eventTaps, createWorkspace, dismissedRequests, dismissToast, layout, moveDialogFor, moveToWorkspace, navigate, newWorkspaceOpen, openCore, pendingRequests, phoneMode, refreshRequests, requestAnswered, reviewRequestId, shortcutsOpen, sidebarMode, sidebarSheet, sidebarWidth, toastTimedOut, toasts, failToast, toast,
  focused, winH, winW,
} from "../state/store";
import { phoneFocusBack } from "../state/phoneShellStore";
import { findItem } from "../state/layout";
import { occlude, snapshotSrc, snapshots } from "../state/occlusion";
import { nativePageRects } from "../state/tooltipSetup";
import { visibleFrames } from "../state/frames";
import { intersects, toWindowRect } from "./rect";
import { quickStyleOpen } from "../state/quickStyle";
import { labBar, labCommons, labCopyCall, labCueSheet, labTide, labTideLine, labTideSnooze, labZoomOut } from "../state/labSignals";
import { AGENT_APP, labById, labHyper, labOn, readLab } from "../state/labs";
import { CUE_GO, CUE_SHORTCUT } from "./cueSheetCommands";
import { SHOW_CALLS_KEY } from "./palette/callToggle";
import { PIN_KEY } from "./palette/pins";
import { KEEP_KEY } from "./palette/useKeptSearches";
import { TideLine } from "./TideLine";
import { EXPIRY_SOON_MS, EXPIRY_WATCH_MS, clearSnoozes, expiryOf, expiryText, snoozeLabel, snoozeRequest, snoozeState, snoozedRequests, waitText } from "../state/requestSnooze";
import { homeRequests } from "../state/homeShown";
import { entries } from "../state/sidebar";
import { requestRowKeys } from "../state/attention";
import { askedIn, inWords } from "../state/askedIn";
import { keyOf } from "../state/sidebarModel";
import { onScreenKeys } from "../state/threadModel";
import { columnSlots, sidePanelOf } from "../state/layout";
import { agentPanelView } from "../state/agentPanel";
import { useToastLift } from "./toastLift";
import { TideCells, clearShown, guardArmed, guardEnds, noteShown, toastLine } from "./tideCells";
import { noticeSourceMark, sourceSub } from "./tideSource";
import { besideFor, besidePress, goToFor, goToPress } from "./tideGoTo";
import { askGoToFor, askGoToPress } from "./tideAskGoTo";
import { moreWaiting, moreWaitingText, requestToastOrder } from "./tideToastOrder";
import { DONT_ALLOW } from "../pages/requests/logic";
import { agentAskerName, watchLapsedRequests } from "../state/requestLapsed";
import { watchAnsweredRequests } from "../state/requestAnswered";
import { restoreSettled } from "../state/tideSettledKeep";
import { quietActive, quietHeldRequests } from "../state/quietSignals";
import { focusDimActive, focusHeldRequests, unionHeld } from "../state/focusDimSignals";
import { glanceAudience } from "../state/glanceSafeStore";
import { glanceNotice, glanceRequest } from "../state/glanceSafe";
import { stainLabOn } from "../state/stainLab";
import { FolderField } from "../pages/common/FolderField";
import { StainHint } from "../pages/common/StainHint";
import { validateWorkspace } from "../pages/settings/workspacesLogic";
import { current as environment } from "../state/environments";
import { saysTeamPlace } from "../state/teamWhere";
import { CLICK_GUARD_MS, kindLabel, alwaysLimits, cardFor, cardKey, decideRefusal, detailMasked, inPlace, isNetAsk, linesMasked, narrowForRefusal, ownAddressesOf, placeIsSite, placeOf, requestStainHint, stainSwapsOf, swapRefusalText, swapsOnMiniCard, type DecideRefusal, type Offer } from "../state/trustModel";
import { appWords, askSentence, askingApp } from "../state/askWords";
import { summaryShown } from "../state/summaryShown";
import { redactSecrets } from "../pages/common/redact";
import { activeBindings, chordLabel, recordingChord, runBinding, saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { spaceCount } from "../state/spaceCount";
import { ARRANGE_CHORDS, assign, canonical, checkChord, DEFAULT_KEYS, EXTRA_COMMANDS, formatChord, isAppKey, isSpaceKey, resetTo, spaceGoCommand, TOAST_GO, type CatalogEntry, type Overrides } from "../state/shortcutsModel";
import { SaidWhenSettled } from "../pages/common/said";
import { appSheetGroup, buildSheet, filterSheet, isChordTyped, looksLikeKeys, ownSheetGroup, takenHere, type Keys, type RegistryEntry, type SheetGroup, type SheetRow } from "../state/shortcutsSheetModel";
import { appKeyOf } from "@mini/types/appKeys";
import { launcherApps } from "../state/launcher";
import { launcherSettings } from "../state/launcherSettings";
import { KeyboardMap } from "../pages/settings/KeyboardMap";
import { useLauncherTitles } from "../pages/settings/launcherTitles";
import type { WantedKey } from "../pages/commands/KeyPick";
import { KeyRow } from "./keyMap/KeyRow";
import { ROW_KEY, rowEntries } from "./picker/rowKeys";
import { loadCommands } from "./commandsLoader";
import { lassoPrefs } from "../state/lasso";
import { ApprovalCardBody, ApprovalCardButtons, RadioChoices, ScopeSheet, useClickGuard, type StainKeptLink, type StainSwapControls } from "./ApprovalCard";
import { useStainCopies } from "./useStainCopies";
import { decidedLedgerAction } from "./decidedLedger";
import { useStainPlaces } from "./useStainPlaces";
import { readStainPlaces, rereadStainPlaces } from "../state/stainPlaces";
import { howLongAsked } from "../pages/library/accessUse";
import { takenLibraryParams } from "../state/widgetsTaken";
import "./toastRow.css";

// ---------------------------------------------------------------- occlusion snapshots (CONTRACT § 5)
/** Pictures of the native pages, painted exactly where the pages are while an overlay holds occlusion.
 *  Above the panes, below every overlay; never takes clicks. */
export function OcclusionLayer() {
  const s = snapshots.value;
  if (!s?.pages.length) return null;
  return (
    <div class="occlusion-layer" aria-hidden="true">
      {s.pages.map((p) => (
        <img key={p.id} data-occlusion={p.id} alt="" draggable={false} src={snapshotSrc(p)}
          style={{ left: p.x, top: p.y, width: p.w, height: p.h }} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the Look panel (⌘⇧L), loaded on first use
let QuickStylePanel: ComponentType | null = null;
let loading: Promise<ComponentType> | null = null;
/** Import the panel (frame/QuickStyle.tsx) once; boot never pays for it. */
export function loadQuickStyle(): Promise<ComponentType> {
  loading ??= import("./QuickStyle").then((m) => (QuickStylePanel = m.QuickStylePanel));
  return loading;
}
/** Mounts the panel while `quickStyleOpen`. Loaded strictly on first open so startup pays zero cost. */
export function QuickStyleMount() {
  const open = quickStyleOpen.value;
  const [Panel, setPanel] = useState<ComponentType | null>(() => QuickStylePanel);
  useEffect(() => {
    if (!open || Panel) return;
    let live = true;
    void loadQuickStyle().then((c) => { if (live) setPanel(() => c); });
    return () => { live = false; };
  }, [open, Panel]);
  return open && Panel ? <Panel /> : null;
}

// ---------------------------------------------------------------- toasts
/** Panes and the sidebar glide to their place for about this long. */
const PAGE_SETTLE_MS = 400;
/**
 * Toasts occlude native pages only while they overlap one (pages sit over `iframe[data-native]`). A page also comes up, leaves or moves
 * under a toast that is there already, a request waiting to be answered most of all, so it is looked at again then. `n`: how many show.
 */
function useOverPage(ref: { current: HTMLElement | null }, n: number): void {
  const hold = useRef<(() => void) | null>(null);
  const look = () => {
    const el = n ? ref.current?.querySelector(".mini-toasts") : null;
    const box = el && toWindowRect(el.getBoundingClientRect());
    const up = el?.querySelector(".mini-toast.above") ? 320 : 160; // a notice standing over a waiting request reaches higher
    const over = !!box && nativePageRects().some((r) => intersects({ ...box, y: box.y - up, h: box.h + up }, toWindowRect(r)));
    if (over) hold.current ??= occlude("toast");
    else { hold.current?.(); hold.current = null; }
  };
  useLayoutEffect(look, [n, visibleFrames.value]);
  const moved = [layout.value, sidebarMode.value, sidebarWidth.value, winW.value, winH.value];
  useEffect(() => {
    if (!n || !document.querySelector("iframe[data-native]")) return;
    const h = setTimeout(look, PAGE_SETTLE_MS);
    return () => clearTimeout(h);
  }, [n, ...moved]);
  useEffect(() => () => { hold.current?.(); hold.current = null; }, []);
}

/** Requests that arrived in the last few minutes surface as actionable toasts (older ones wait in the island). */
const FRESH_MS = 10 * 60 * 1000;
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** Whether a request's words can stand whole in its toast: about eight lines of it. */
const wordsFit = (words: string) => words.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 40)), 0) <= 9;

/** `tide`: the Tide lab is on (command.html#tide). A request's toast then can't be put away (no close button, swipe or
 *  Esc): it is answered, or snoozed (Snooze, state/requestSnooze.ts), and its line says how long it has waited. A snoozed
 *  request is raised again when its snooze ends, and no request's toast lapses with age.
 *  A snooze never outlasts the request: it ends two minutes before the request expires, says so ("Snooze 6 min"), and is
 *  not offered when less than a minute of it would be left (state/requestSnooze.ts `snoozeEnd`).
 *  `cells`: Tide itself is on. A request's toast then shows its card's four cells in the Line form (frame/tideCells.tsx),
 *  and allows once in place only when it shows them, with the card's click-through guard on Approve. Its line also says
 *  when the request expires once that is near ("expires in 4 min"); it only shows. */
export function requestToasts(tide = false, now = Date.now(), cells = false): StackToast[] {
  const open = reviewRequestId.value;
  const gone = dismissedRequests.value;
  // Quiet hour (labs.quiet) holds requests that can wait: still pending and unanswered, raised again when the hour ends.
  // Focus dims the world (labs.focusdim) keeps a block's requests to the band chip's soft dot: never a toast.
  const held = unionHeld(quietHeldRequests.value, focusHeldRequests.value);
  // The Requests page already lists them: no toasts on top of it.
  if (layout.value.items.some((i) => i.appId === "core" && i.viewId === "requests")) return [];
  // So does the home page, for the ones it is showing.
  const listed = homeRequests.value;
  // And so does the chat that asked, while it is on screen: its card has the same way to answer. The island still says who waits.
  const side = entries.value;
  const here = onScreenKeys(layout.value, side);
  const inChat = (r: ApprovalRequest) => {
    const [key] = requestRowKeys([r], side, now);
    const run = key ? side.find((e) => keyOf(e) === key) : undefined;
    if (!run) return false;
    // The app's own main view, or its panel beside another app: a run's page shows no such card.
    const views = appById.value.get(run.appId)?.manifest.views ?? [];
    const cards = [views[0]?.id, agentPanelView({ id: run.appId, views })];
    const open = [...columnSlots(layout.value, layout.value.mode), sidePanelOf(layout.value)];
    if (!open.some((v) => v?.appId === run.appId && cards.includes(v.viewId))) return false;
    return here.has(keyOf(run)) || (!!run.parentId && here.has(keyOf({ appId: run.appId, id: run.parentId })));
  };
  const snoozes = tide ? snoozedRequests.value : null;
  const stainLab = stainLabOn.value;
  const pending = pendingRequests.value;
  const toastable = pending
    .filter((r) => {
      if (r.id === open || held.has(r.id) || listed.has(r.id) || inChat(r) || (!snoozes && gone.has(r.id))) return false;
      // Requests wait for an answer: age never takes the toast away, only an answer or a snooze does (so a request
      // that was never snoozed is still raised after the freshness window, and after a reload that forgot its snooze).
      if (snoozes) return snoozeState(r.id, now, snoozes) !== "snoozed";
      return now - asMs(r.createdAt) < FRESH_MS;
    });
  // Tide: the three that have waited longest, the longest-waiting in front, so the one nearest to lapsing never drops
  // out of the toasts; the front one says how many more wait (frame/tideToastOrder.ts). Without Tide, the newest three.
  const shown = requestToastOrder(toastable, cells);
  const front = shown.at(-1);
  const more = cells && front ? moreWaitingText(moreWaiting(pending, held, front.id)) : "";
  // Under Tide each toast's Approve is guarded from the moment it shows, and again when another request takes its place.
  const cardOf = (r: ApprovalRequest) => (r.kind === "question" ? undefined : cardFor(r));
  const audience = glanceAudience.value;
  const wordsOf = (r: ApprovalRequest) => glanceRequest({ summary: askSentence(r), actor: actorName(r.actor), kindLabel: KIND_LABEL[r.kind] ?? r.kind }, audience);
  // Tide: Go to the pane the request belongs to, when it is on screen and not in focus (frame/tideAskGoTo.ts). Its coming
  // or going starts the Approve guard again, as a change of place does.
  const goOf = (r: ApprovalRequest) => (cells ? askGoToFor(r, !wordsOf(r).reduced) : null);
  const rows = shown.map((r) => [r, cardOf(r), goOf(r)] as const);
  if (cells) noteShown(rows.map(([r, card, go], i) => [r.id, card, `${rows.length - 1 - i}${go ? " go" : ""}`] as const), now);
  return rows
    .map(([r, card, go]) => {
      const decide = async (d: Decision) => {
        try { await decideShown(r, d); await requestAnswered(r.id); toast(d === "deny" ? `Declined: ${summaryShown(r)}` : `Allowed once: ${summaryShown(r)}`, { icon: d === "deny" ? "x" : "check", private: true }); }
        catch (e) { const no = decideRefusal(e); if (no) toast(no.text, { icon: "warn" }); else failToast(e); }
      };
      const review = () => { reviewRequestId.value = r.id; };
      // High-risk requests and installs are only answered from the full review; a question is answered, never approved.
      // A toast allows in place only when every cell is known and the risk is below high (TRUST-SPEC.md 5.11, "Line" form);
      // under Tide, only when it also shows those cells.
      const question = r.kind === "question";
      // Glance-safe (Labs): while anyone else may be looking the notice says only who asks and what kind, and is never answered in place.
      const seen = wordsOf(r);
      // Tide: the four cells in the toast (never while someone else may be looking); a yes in place only beside them.
      const line = cells && !seen.reduced ? toastLine(card) : undefined;
      // Labs Stain: a request that carries a value a page showed says so, by site, before its card is opened (never while
      // someone else may be looking). Words only: it changes none of the toast's buttons.
      const stain = !seen.reduced && r.kind !== "question" ? requestStainHint(r, stainLab) : undefined;
      // Words it would write or send (a poll's question and answers, a note) stand beside the yes, whole: when they do not
      // fit, the toast offers Review, whose card shows them, as it does for a cell that does not fit.
      const words = !seen.reduced && card?.preview?.kind === "text" ? card.preview.text.trim() : "";
      const fit = !words || (!card?.preview?.more && wordsFit(words));
      // An app asking for its own access says why, in its words, right here. The yes is on the card, where how long is chosen.
      const why = !seen.reduced && card?.because?.by === "app" ? card.because.text : "";
      const quick = !why && seen.inPlace && !!card && inPlace(card) && r.kind !== "install" && r.kind !== "update" && (!cells || !!line) && fit;
      // The guard shows: Approve is disabled until it may act (TRUST-SPEC 5.10), so a press is never taken and dropped.
      // `approve` still checks the clock itself, for a press that lands before the stack has drawn the button disabled.
      const guarded = cells && !guardArmed(r.id, now);
      const approve = () => (cells && !guardArmed(r.id) ? undefined : decide("allow_once"));
      // The line under the title does not repeat a name the title starts with ("Claude Code wants to connect to Mini").
      const sub = seen.reduced ? seen.sub : `${seen.text.startsWith(`${actorName(r.actor)} `) ? "" : `${actorName(r.actor)} · `}${KIND_LABEL[r.kind] ?? r.kind}${r.risk !== "low" ? ` · ${r.risk} risk` : ""}`;
      const answer: StackToast["actions"] = quick
        ? [{ label: DONT_ALLOW, run: () => decide("deny") }, { label: "Allow once", kind: "primary", run: approve, disabled: guarded }]
        : [{ label: question ? "Answer" : "Review", kind: "primary", run: review }];
      // Snooze only takes the toast away for a while: the request stays pending, in the island and on the Requests page.
      // It never runs past the request's own expiry, and is not offered when the request expires too soon for one.
      const snoozeWords = tide ? snoozeLabel(now, r.expiresAt) : null;
      const snooze = snoozeWords
        ? [{ label: snoozeWords, kind: "ghost" as const, run: () => { snoozeRequest(r.id, pendingRequests.peek().map((x) => x.id), Date.now(), r.expiresAt); } }]
        : [];
      // Tide: how soon it expires, once that is near (not while someone else may be looking: the reduced line stays as it is).
      const soon = cells && !seen.reduced ? expiryText(now, r.expiresAt) : undefined;
      // Tide: only the press moves focus; nothing is answered and the toast stays (frame/tideAskGoTo.ts).
      const goTo = go ? [{ label: go.label, kind: "ghost" as const, run: () => { askGoToPress(r.id); } }] : [];
      // Which of the Agent's chats or bots asks: several can at once (state/askedIn.ts).
      const from = seen.reduced ? "" : inWords(askedIn(r, side, now)).replace(/^i/, "I");
      const line2 = [from, sub, tide ? waitText(now - asMs(r.createdAt)) : "", soon ?? "", r === front ? more : ""].filter(Boolean).join(" · ");
      return {
        id: `req:${r.id}`, kind: "needs", icon: r.kind === "agent_connect" ? "link" : "agent", attention: true,
        text: seen.text, sub: line2,
        actions: [...goTo, ...(tide ? [...snooze, ...answer] : answer)],
        ...(line || (quick && words) || stain || why ? { detail: <>{why && <span class="toast-words" data-toast-why="">{why}</span>}{line && <TideCells line={line} />}{quick && words && <span class="toast-words" data-toast-words="">{words}</span>}{stain && <StainHint text={stain} class="toast-stain" />}</> } : {}),
        ...(tide ? { dismissible: false } : {}),
      } satisfies StackToast;
    });
}

/** The kit's toast timer props under the Tide lab (BUILD.md row 18): the stack times plain toasts, waits while hovered
 *  or focused and while the window is hidden, shows the time left, and keeps a toast with an action (Undo) up for the
 *  undo window. A toast whose timer runs out while the person is elsewhere collects in the tide line (TideLine.tsx).
 *  Without Tide no toast carries a duration, so the kit times none: the store's timer does, and waits the same way
 *  (`toastsHeld` below, through state/store.ts `holdToasts`). */
export const TIDE_TOAST_PROPS = { pauseOnHover: true, pauseWhenHidden: true, countdown: true, undoWindowMs: UNDO_WINDOW_MS } as const;

/** Whether the person is reading the toasts: the pointer or the focus is in the stack, or the window is hidden. */
export function toastsHeld(stack: Element | null | undefined): boolean {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return true;
  return !!stack && (stack.matches(":hover") || stack.contains(document.activeElement));
}

export function Toasts() {
  const ref = useRef<HTMLDivElement>(null);
  const tide = labTide.value;
  const audience = glanceAudience.value;
  const names = appById.value;
  const plain: StackToast[] = toasts.value.map((t) => {
    const seen = glanceNotice(t, audience);
    // Tide: an app's notice says which app it came from, in words and the app's hue (frame/tideSource.tsx). Mini's own
    // carry none, and a notice cut down for someone else's eyes already names the app.
    const sub = tide && !seen.reduced ? sourceSub(t, noticeSourceMark(t, (id) => names.get(id)?.manifest.name)) : undefined;
    // Tide: a notice from an app whose pane is open here but not focused offers Go to that pane (frame/tideGoTo.ts). Only
    // the press moves focus; the toast stays with its own action.
    // When that pane is closed or the app is not open here, it offers Open beside instead, only with a free column.
    const go = tide ? goToFor(t) : null;
    const side = tide && !go ? besideFor(t) : null;
    // An app's second button comes after its own and goes the same way: pressed, it runs and the toast goes.
    const second = t.action && t.second ? [{ label: t.second.label, run: () => { t.second?.run(); dismissToast(t.id); } }] : [];
    const own = t.action ? [{ label: t.action, run: () => { t.onAction?.(); dismissToast(t.id); } }, ...second] : [];
    const taken = (label: string) => label === t.action || label === t.second?.label;
    const goTo = go && !taken(go.label) ? [{ label: go.label, kind: "ghost" as const, run: () => { goToPress(t); } }]
      : side && !taken(side.label) ? [{ label: side.label, kind: "ghost" as const, run: () => { besidePress(t); } }] : [];
    return {
      id: t.id, text: seen.text, icon: t.icon, kind: t.icon === "warn" ? "warn" : t.icon === "agent" ? "agent" : "neutral",
      ...(sub ? { sub } : {}),
      actions: own.length || goTo.length ? [...goTo, ...own] : undefined,
      // Shown but not said: the page that raised it says the same result in its own status line.
      ...(t.quiet ? { quiet: true } : {}),
      // Requests are never timed: they stay until answered or dismissed.
      ...(tide && t.ttl ? { duration: t.ttl } : {}),
    };
  });
  // Under Tide a request's line says how long it has waited and how soon it expires: read again each 30 s while one is
  // pending (the Snooze button's length follows the same clock).
  const [now, setNow] = useState(() => Date.now());
  const asks = tide && labTideSnooze.value; // Requests wait for an answer (labs.tidesnooze)
  // Requests wait for an answer: the wait line moves while any request is pending. Under Tide alone only the expiry line
  // moves, so the clock ticks only while a request expires within EXPIRY_SOON_MS, and before that one wake is set for the
  // moment the soonest enters that window (when it is due within EXPIRY_WATCH_MS).
  const pend = pendingRequests.value;
  const soonest = tide ? Math.min(...pend.map((r) => expiryOf(r.expiresAt) ?? Infinity)) : Infinity;
  const clock = Date.now();
  const nearing = soonest > clock && soonest - clock <= EXPIRY_SOON_MS;
  const waiting = (asks && pend.length > 0) || nearing;
  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const h = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(h);
  }, [waiting]);
  const enters = !waiting && Number.isFinite(soonest) && soonest - EXPIRY_SOON_MS > clock && soonest - EXPIRY_SOON_MS - clock <= EXPIRY_WATCH_MS ? soonest : null;
  useEffect(() => {
    if (enters == null) return;
    const h = setTimeout(() => setNow(Date.now()), Math.max(0, enters - EXPIRY_SOON_MS - Date.now()) + 50);
    return () => clearTimeout(h);
  }, [enters]);
  // Lab off: no snooze is kept and no wake timer is left running (turning it back on raises the requests again).
  useEffect(() => { if (!asks) clearSnoozes(); }, [asks]);
  useEffect(() => { if (!tide) clearShown(); }, [tide]);
  // Tide: a request this window showed as waiting that lapses unanswered leaves one plain notice (state/requestLapsed.ts).
  useEffect(() => (tide ? watchLapsedRequests() : undefined), [tide]);
  // Tide: one answered on the phone or by the organization leaves one plain notice too (state/requestAnswered.ts).
  useEffect(() => (tide ? watchAnsweredRequests() : undefined), [tide]);
  // Tide: after a reload, the island's settled lines come back, read again from the host (state/tideSettledKeep.ts).
  useEffect(() => (tide ? restoreSettled() : undefined), [tide]);
  void now; void snoozedRequests.value; // the clock moving, or a snooze ending, draws the requests again
  // Requests stay in front of plain notices (the last item is the front of the stack); the newest notice stands whole above them (kit toasts.tsx).
  const drawnAt = Date.now();
  const items = [...plain, ...requestToasts(asks, drawnAt, tide)];
  // A guarded Approve is drawn disabled: draw again when the next guard ends, or it would stay that way. Only while one
  // is drawn so (a toast with no Approve needs no timer). Keyed on the clock too, so a timer that fires a moment early
  // is set again rather than leaving the button dead.
  const guardEnd = items.some((t) => t.actions?.some((a) => a.disabled)) ? guardEnds(drawnAt) : 0;
  useEffect(() => {
    if (!guardEnd) return;
    const h = setTimeout(() => setNow(Date.now()), Math.max(0, guardEnd - Date.now()));
    return () => clearTimeout(h);
  }, [guardEnd, now]);
  const n = items.length;
  // The store's timer (no Tide) asks the stack before it dismisses a toast.
  useEffect(() => holdToasts(() => toastsHeld(ref.current?.querySelector(".mini-toasts"))), []);
  useOverPage(ref, n);
  // They rest above an app's message box, never on it (state/keepClear.ts).
  useToastLift(ref, items.map((t) => t.id).join("\n"));
  return (
    <div ref={ref} class="toasts">
      <ToastStack items={items} label="Notifications" goShortcut={chordLabel(TOAST_GO)} {...(tide ? TIDE_TOAST_PROPS : {})} onDismiss={(id, reason) => {
        // Requests are never timed and never collect in the tide line.
        if (typeof id === "string" && id.startsWith("req:")) dismissedRequests.value = new Set([...dismissedRequests.value, id.slice(4)]);
        else if (reason === "timeout") toastTimedOut(id as number);
        else dismissToast(id as number);
      }} />
      {/* While a quiet hour runs the line stays down; what would have collected goes into the hour's account. */}
      {tide && labTideLine.value && !quietActive.value && !focusDimActive.value && <TideLine />}
    </div>
  );
}

// ---------------------------------------------------------------- shortcuts sheet (Mod+/)
const sc = (s: string): Keys => ({ sc: s });
/** In the palette: ⌘K, then type. Commands reached this way have no chord of their own (no collision to manage). */
const inPalette = (typed: string): string => `${formatShortcut("Mod+K")}, then type “${typed}”`;
/**
 * The sheet's hand-written table, by group. A row whose chord is one of the shell's default keys names that command on the sheet
 * (its group and key come from the registry, state/shortcutsSheetModel.ts); every other row is listed as written here, since no
 * command carries it. Exported for the chord-collision tests.
 */
export const SHORTCUTS: [string, [string, Keys][]][] = [
  ["General", [["Command bar", sc("Mod+K")], ["All apps", sc("Mod+Shift+A")], ["Settings", sc("Mod+,")], ["Keyboard map", sc("Mod+/")], ["Next workspace", sc("Ctrl+Shift+]")], ["Previous workspace", sc("Ctrl+Shift+[")], ["Switch workspace", "Two-finger swipe on the sidebar"], ["Close dialog or menu", sc("Esc")], ["Bring back a hidden top bar", sc("F6")]]],
  ["Layout", [["Toggle sidebar", sc("Mod+\\")], ["Focus mode (hide sidebar)", sc("Mod+Shift+\\")], ["Peek at hidden sidebar", sc("Mod+Alt+\\")], ["Show or hide side panel", sc("Mod+;")], ["Hide side panels (full view)", sc("Mod+Shift+;")], ["One pane", sc("Mod+1")], ["Two panes", sc("Mod+2")], ["Three panes", sc("Mod+3")], ["Close view", sc("Mod+W")], ["Edit layout", sc("Mod+Shift+E")], ["Appearance & layout", sc("Mod+Shift+L")]]],
  ["Workspace", [["Search this workspace", inPalette("what you are looking for")], ["Switch to a workspace by name", inPalette("its name")], ["Start a workspace from a template", inPalette("template")], ["Save this workspace as a template", inPalette("save template")]]],
  ["Palette", [["Move through results", ["↑", "↓"]], ["Move a page", ["Page Up", "Page Down"]], ["Next group of results", sc("Mod+ArrowDown")], ["Previous group of results", sc("Mod+ArrowUp")], ["First or last result", "Home or End, with the caret already at that end"], ["Run", sc("Enter")], ["Edit fields", sc("Tab")], ["Look in one kind of thing, or everywhere", ["Alt", "↑ ↓"]], ["Keep this search", sc(KEEP_KEY)], ["Everything you can do with the result", sc("Mod+K")], ["Ask the agent instead", sc("Mod+Enter")]]],
  ["Arrange", [["Move a view", "Drag its header"], ["Cancel a move", sc("Esc")], ["Resize panes", "Drag a grip, or press ← → on it"], ["Reset sizes", "Double-click a grip"], ...ARRANGE_CHORDS.map((c): [string, Keys] => [c.does, sc(c.chord)])]],
];
/** Said under the Ctrl+Alt rows: they are a fixed accessibility spec, so Settings › Shortcuts does not list them (docs/design/collaborative-sdk-and-accessibility.md § 6.2). */
export const ARRANGE_FIXED_NOTE = "The Ctrl+Alt keys are fixed. They cannot be changed in Settings.";
/** Palette rows that only exist with a lab on: "Copy as call" (labs.copycall) adds its show-calls chord. */
export const COPY_CALL_ROWS: [string, Keys][] = [["Show or hide the command behind each action", sc(SHOW_CALLS_KEY)]];
/** Pinned results (SRC-15) live in the window's bar, so they are listed while "The bar knows the pane" (labs.bar) is on. */
export const PIN_ROWS: [string, Keys][] = [["Pin or unpin the selected result", sc(PIN_KEY)], ["Open the selected result's menu", "Shift+F10, the menu key, or a right click"]];
/** "Cue sheet" (labs.cuesheet) adds its own key: open the sheet, then the next cue. */
export const CUE_SHEET_ROWS: [string, Keys][] = [["Meeting plan: open, then next step (in a Room)", sc(CUE_SHORTCUT)]];
/** The sheet's rows, with `palette` added to the Palette group. */
const withPaletteRows = (palette: [string, Keys][]): [string, [string, Keys][]][] =>
  palette.length ? SHORTCUTS.map(([g, rows]): [string, [string, Keys][]] => [g, g === "Palette" ? [...rows, ...palette] : rows]) : SHORTCUTS;
/** The hand-written groups whose rows name `query` (case-insensitive); groups with no match drop out. Exported for tests. */
export function findShortcuts(query: string, palette: [string, Keys][] = []): [string, [string, Keys][]][] {
  const q = query.trim().toLowerCase();
  const all = withPaletteRows(palette);
  if (!q) return all;
  return all.map(([g, rows]): [string, [string, Keys][]] => [g, rows.filter(([n]) => n.toLowerCase().includes(q))]).filter(([, rows]) => rows.length > 0);
}
/** Keys the shell handles only while their lab (or Lasso) is on: the sheet lists them only then, as Frame.tsx runs them only then. */
const LAB_KEYED: Readonly<Record<string, () => boolean>> = {
  "lasso.capture": () => lassoPrefs.value.enabled, "zoomout.toggle": () => labZoomOut.value, "commons.toggle": () => labCommons.value, [CUE_GO]: () => labCueSheet.value,
};
type Registry = { titles: ReadonlyMap<string, RegistryEntry>; carried: { cmd: string; chord: string }[]; /** Can this command be run by name, now? */ runs: (cmd: string) => boolean };
/** Before the command list has loaded, the shell's own keyed commands (state/shortcutsModel.ts) name the rows. */
const BASE_REGISTRY: Registry = { titles: new Map(EXTRA_COMMANDS.map((c) => [c.name, { title: c.title, keywords: c.keywords }])), carried: [], runs: () => false };
/** The command registry: the bar's commands (frame/commands.ts, loaded on first open) and the shell's keyed ones, by name. */
function useRegistry(): Registry {
  const [reg, setReg] = useState<Registry>(BASE_REGISTRY);
  useEffect(() => {
    let live = true;
    loadCommands().then((m) => {
      if (!live) return;
      const titles = new Map(BASE_REGISTRY.titles);
      for (const c of m.PALETTE_COMMANDS) if (!titles.has(c.name)) titles.set(c.name, { title: c.title, keywords: c.keywords });
      const carried = m.PALETTE_COMMANDS.flatMap((c) => (c.shortcut && !(c.name in DEFAULT_KEYS) && safeAvailable(c.available) ? [{ cmd: c.name, chord: c.shortcut }] : []));
      // One command can have two rows, for the way in and the way out. A space's number is never a row in the bar, yet its key works.
      const listed = new Map<string, (() => boolean)[]>();
      for (const c of m.PALETTE_COMMANDS) listed.set(c.name, [...(listed.get(c.name) ?? []), c.available]);
      const runs = (cmd: string) => !!m.COMMANDS && Object.hasOwn(m.COMMANDS, cmd) && (isSpaceKey(cmd) || (listed.get(cmd)?.some(safeAvailable) ?? true));
      setReg({ titles, carried, runs });
    }, () => { /* the list did not load: the shell's own titles stand */ });
    return () => { live = false; };
  }, []);
  return reg;
}
const safeAvailable = (f: () => boolean): boolean => { try { return f(); } catch { return false; } };

/** A jump to workspace or space N is listed only while there is one (two workspaces show two rows, not nine). */
function jumpExists(cmd: string): boolean {
  const n = workspaceGoNumber(cmd), space = cmd.startsWith(spaceGoCommand(0).slice(0, -1)) ? Number(cmd.slice(cmd.lastIndexOf(".") + 1)) : 0;
  if (space) return space <= spaceCount.value;
  return n === null || n <= orderedWorkspaces(contexts.value).length;
}

type Which = "here" | "every" | "changed";
/** Whether the keyboard is drawn above the list, kept on this device: the choice made on Settings › Shortcuts counts here too. */
const BOARD_KEY = "mini.shortcuts.keyboard";
const boardOn = (): boolean => { try { return localStorage.getItem(BOARD_KEY) !== "off"; } catch { return true; } };
const matches = (n: number) => `${n} ${n === 1 ? "action matches" : "actions match"}`;

/** Is this one of the person's changes, and one that can be put back? */
const changedKey = (cmd: string | undefined): boolean => !!cmd && shortcutPrefs.value.overrides[cmd] !== undefined;

/**
 * The keyboard map (⌘/): every key that works where the person is, first those of the app in front and of their own commands, then
 * Mini's. A row runs what it names, records other keys for it, or puts its own back. The whole list, app by app, is one press away.
 */
export function ShortcutsSheet() {
  const [query, setQuery] = useState("");
  const [which, setWhich] = useState<Which>("here");
  const [board, setBoard] = useState(boardOn);
  const [done, setDone] = useState<{ text: string; back?: Overrides } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const reg = useRegistry();
  // A sidebar that floats lies over a dialog in a narrow window: the map takes its place.
  useEffect(() => { sidebarSheet.value = false; }, []);
  const os = shortcutOs, overrides = shortcutPrefs.value.overrides;
  const lab = [...(labBar.value ? PIN_ROWS : []), ...(labCopyCall.value ? COPY_CALL_ROWS : []), ...(labCueSheet.value ? CUE_SHEET_ROWS : [])];
  // Groups follow the command registry: keys the person moved show where they are now, keys they added show too (Settings › Shortcuts).
  const mini = buildSheet({
    os, bindings: activeBindings.value.filter((b) => !b.cmd.startsWith(ROW_KEY)), registry: reg.titles, carried: reg.carried, hand: withPaletteRows(lab),
    shown: (cmd) => (LAB_KEYED[cmd]?.() ?? true) && jumpExists(cmd), appName: (id) => appById.value.get(id)?.manifest.name,
  });
  const view = focused.value && focused.value.slot !== "sidebar-panel" ? appById.value.get(focused.value.appId) : undefined;
  const front = view && { id: view.id, name: view.manifest.name };
  const settings = launcherSettings.value;
  const rows = rowEntries(settings, overrides, [], NO_ENTRIES, NO_TITLES)
    // One of their own that is gone, or not read yet, has only its id for a name.
    .filter((e) => (e.cmd.startsWith(`${ROW_KEY}own:`) ? settings.commands.some((c) => e.cmd === `${ROW_KEY}own:${c.id}`) : overrides[e.cmd]));
  const named = useLauncherTitles(rows.some((e) => !e.cmd.startsWith(`${ROW_KEY}own:`)));
  const own = ownSheetGroup(rows.map((e) => ({ ...e, title: named.get(e.cmd.slice(ROW_KEY.length)) ?? e.title })), overrides, os);
  const apps = which === "here" ? [] : launcherApps.value.filter((a) => a.id !== front?.id).flatMap((a) => appSheetGroup({ id: a.id, name: a.manifest.name }, overrides, os));
  const ofFront = appSheetGroup(front, overrides, os), listed = [...ofFront, ...own, ...mini, ...apps];
  const all = which === "changed" ? listed.map(([g, r]): SheetGroup => [g, r.filter((x) => changedKey(x.cmd))]).filter(([, r]) => r.length) : listed;
  const groups = filterSheet(all, query, os), theirs = takenHere(front, overrides, os);
  const close = () => { shortcutsOpen.value = false; };
  /** The sheet goes first, so what runs finds the window as the person left it. */
  const runs = (r: SheetRow): (() => void) | undefined => (r.cmd && r.cmd !== "openShortcuts" && !isAppKey(r.cmd) && (r.cmd.startsWith("open:") || r.cmd.startsWith(ROW_KEY) || reg.runs(r.cmd))
    ? () => { const cmd = r.cmd!; close(); setTimeout(() => runBinding(cmd), RUN_AFTER_MS); } : undefined);
  const top = query.trim() ? groups.flatMap(([, r]) => r).find((r) => runs(r)) : undefined;
  const keep = async (next: Overrides, text: string) => {
    const before = shortcutPrefs.peek().overrides;
    if (await saveShortcutPrefs({ ...shortcutPrefs.peek(), overrides: next })) setDone({ text, back: before });
  };
  const nameOf = (cmd: string) => listed.flatMap(([, r]) => r).find((r) => r.cmd === cmd)?.name ?? reg.titles.get(cmd)?.title ?? "The other action";
  const give = (r: SheetRow, k: WantedKey) => void keep(assign(shortcutPrefs.peek().overrides, r.cmd!, "key", k.chord, { os, hyper: labHyper.peek() }, k.from),
    k.chord ? `${r.name} is now ${formatChord(k.chord, os)}.${k.from ? ` ${nameOf(k.from.cmd)} has no key now.` : ""}` : `${r.name} has no key now.`);
  const putBack = (r: SheetRow) => void keep(resetTo(shortcutPrefs.peek().overrides, r.cmd!), `${r.name} has its own keys again.`);
  const undo = done?.back && (() => { const back = done.back!; void saveShortcutPrefs({ ...shortcutPrefs.peek(), overrides: back }).then((ok) => { if (ok) setDone({ text: "Undone." }); }); });
  // Down from the field goes into the list; the arrows move through it, and Up from the first goes back to the field.
  const step = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.ctrlKey || e.metaKey || e.altKey || recordingChord.peek()) return;
    const at = e.target as HTMLElement, stops = [...(list.current?.querySelectorAll<HTMLElement>(".km-run") ?? [])];
    const typing = at.tagName === "INPUT", i = typing ? -1 : stops.indexOf(at.closest(".km-row")?.querySelector<HTMLElement>(".km-run") ?? at);
    if (!typing && !list.current?.contains(at)) return;
    e.preventDefault();
    const next = i + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0) at.closest(".mini-dialog")?.querySelector<HTMLElement>("input")?.focus();
    else stops[Math.min(next, stops.length - 1)]?.focus();
  };
  const uses = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const [, rs] of listed) for (const r of rs) for (const c of r.chords.length ? r.chords : r.keys && typeof r.keys === "object" && !Array.isArray(r.keys) ? [canonical(r.keys.sc, os) ?? ""] : []) if (c && !m.get(c)?.includes(r.name)) m.set(c, [...(m.get(c) ?? []), r.name]);
    return m;
  }, [overrides, which, front?.id, reg, activeBindings.value, settings]);
  const picked = looksLikeKeys(query) ? [...uses.keys()].find((c) => isChordTyped(c, query, os)) ?? null : null;
  const count = groups.reduce((n, [, r]) => n + r.length, 0);
  return (
    <Dialog title="Keyboard map" label="Keyboard shortcuts" class="km" width={860} onClose={close}
      sub={front && ofFront.length ? `Everything you can press now, in ${front.name} and in Mini` : "Everything you can press now"}
      footer={<>
        <span class="km-said" role="status">{done ? done.text : top ? <>Press <Kbd>{formatShortcut("Enter")}</Kbd> for {top.name}</> : ""}</span>
        {undo && <Button size="sm" onClick={undo}>Undo</Button>}
        <Button onClick={() => { close(); navigate("settings/shortcuts"); }}>All settings…</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between the field and the rows, which are buttons themselves */}
      <div class="km-body" onKeyDown={step}>
        <div class="km-top">
          <div class="km-find"><Field ariaLabel="Find a binding" placeholder="Find an action, or type keys" icon="search" value={query} onInput={setQuery} onEnter={() => { if (top) runs(top)!(); }} autoFocus /></div>
          <Segmented<Which> label="Which keys" kind="choice" value={which} onChange={setWhich} items={[{ value: "here", label: "Here" }, { value: "every", label: "Every app" }, { value: "changed", label: "Changed" }]} />
          <span class="km-draw"><Button icon="keyboard" pressed={board} label={board ? "Hide the keyboard" : "Show the keyboard"} onClick={() => { const on = !board; setBoard(on); try { localStorage.setItem(BOARD_KEY, on ? "on" : "off"); } catch { /* not kept */ } }} /></span>
        </div>
        {board && (!query.trim() || looksLikeKeys(query)) && <div class="km-board"><KeyboardMap os={os} uses={(c) => uses.get(c) ?? []} picked={picked} quiet={recordingChord.value} onPick={(c) => setQuery((q) => (q === formatChord(c, os) ? "" : formatChord(c, os)))} /></div>}
        {groups.length === 0 && <p class="muted km-none" role="status">{which === "changed" && !query.trim() ? "You have not changed any keys." : looksLikeKeys(query) ? `No binding matches. ${keySays(query, uses)}` : "No binding matches. Try “pane” or “sidebar”."}</p>}
        <div class="sc-grid km-grid" ref={list}>
          {groups.map(([g, rs]) => (
            <section key={g} class="km-group">
              <h4>{g}</h4>
              {/* A list of pairs, so each action is read with its keys and the list with its length. */}
              <dl>{rs.map((r) => (
                <KeyRow key={r.cmd ?? r.name} r={r} top={r === top} here={r.cmd && !isAppKey(r.cmd) ? r.chords.map((c) => theirs.get(c)).find(Boolean) : undefined} fixed={!!r.cmd && isAppKey(r.cmd) && !!appKeyOf(r.cmd)?.row.fixed}
                  onRun={runs(r)} onKey={(k) => give(r, k)} onBack={changedKey(r.cmd) ? () => putBack(r) : undefined} />
              ))}</dl>
              {g === "Arrange" && rs.some((r) => !!r.keys && typeof r.keys === "object" && !Array.isArray(r.keys) && r.keys.sc.startsWith("Ctrl+Alt+")) && <p class="muted km-fixed">{ARRANGE_FIXED_NOTE}</p>}
            </section>
          ))}
        </div>
      </div>
      <SaidWhenSettled text={query.trim() && groups.length ? matches(count) : ""} />
    </Dialog>
  );
}
const NO_ENTRIES: readonly CatalogEntry[] = [];
const NO_TITLES: ReadonlyMap<string, string> = new Map();
/** Time for the sheet to go and give the keyboard back, before what was picked runs. */
const RUN_AFTER_MS = 60;
/** What keys nothing is listed for are: free, or kept by the system or by text fields. */
function keySays(query: string, uses: ReadonlyMap<string, string[]>): string {
  const c = canonical(query.trim().replace(/\s*\+\s*|\s+/g, "+"), shortcutOs);
  if (!c || uses.has(c)) return "";
  const r = checkChord(c, "", "key", shortcutPrefs.peek().overrides, { os: shortcutOs, hyper: labHyper.peek() });
  return r.kind === "reserved" ? `${formatChord(c, shortcutOs)} belongs to ${r.owner}.` : r.kind === "ok" ? `${formatChord(c, shortcutOs)} is free.` : "";
}

// ---------------------------------------------------------------- request review
const actorName = (a: Actor): string => {
  switch (a.kind) {
    case "user": return "You";
    case "app": return askingApp(a.appId);
    case "agent": return agentAskerName(appWords(a.appId));
    case "external": return a.name;
    default: return "Mini";
  }
};
const KIND_LABEL: Record<string, string> = { action: "Action", capability: "Permission", credential: "Credential", agent_connect: "Connect an agent", install: "Install", update: "Update", question: "Question" };

/**
 * A question someone asked you inside a task (kind `question`): pick a choice, type an answer (when it takes one) or press
 * Done after a hand-off, or cancel it. The host takes only "answer" or "deny" for a question: there is nothing to allow.
 */
function QuestionReview({ r, close }: { r: ApprovalRequest; close: () => void }) {
  const q = questionOf(r)!;
  const [choice, setChoice] = useState<string | undefined>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const handoff = !!q.waitFor && !q.choices.length && !q.allowText;
  // Round two hundred and fifty-seven: the prompt and the choices show masked, as on the Requests page; the answer is built from
  // `q` and sent by the choice's id.
  const shown = questionShown(q);
  // A question the organisation's rules route to its admins is theirs to answer (the host and the app bridge refuse it here).
  const canAnswer = !r.routedTo || r.routedTo === "user";
  const locked = busy || !canAnswer;
  const decide = async (d: "answer" | "deny", answer?: QuestionAnswer) => {
    if (!canAnswer) return;
    setBusy(true); setErr("");
    try { await api.decide(r.id, d, undefined, undefined, answer); await requestAnswered(r.id); toast(d === "deny" ? "Question cancelled." : "Answered.", { icon: d === "deny" ? "x" : "check" }); close(); }
    catch (e) { setErr(explain(e)); setBusy(false); }
  };
  const send = () => {
    const b = buildAnswer(q, { choiceId: choice, text });
    if (b.problem || !b.answer) setErr(b.problem ?? "Choose an option or write an answer.");
    else void decide("answer", b.answer);
  };
  const hasPage = getPages().some((p) => p.id === "requests");
  return (
    <Dialog title="Question" sub={`Asked by ${actorName(r.actor)}`} label="Answer the question" width={520} still onClose={close}
      footer={<>
        {hasPage && <Button kind="ghost" size="sm" onClick={() => { close(); navigate(`requests/${r.id}`); }}>All requests</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={locked} onClick={() => void decide("deny")}>{handoff ? "Cancel" : "Cancel the question"}</Button>
        <Button kind="primary" disabled={locked} onClick={send}>{handoff ? "Done" : "Send answer"}</Button>
      </>}>
      {!canAnswer && <div style={{ display: "flex", gap: "var(--sp-15)" }}><Pill kind="private" icon="org">Routed to your organisation</Pill></div>}
      <div style={{ fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{shown.prompt}</div>
      {q.waitFor && (
        <Banner role="status">
          {q.waitFor.label} in the tab{q.waitFor.tabId ? "" : " the agent opened"}, then press Done. The agent waits until you do.
        </Banner>
      )}
      {q.choices.length > 0 && (
        <RadioChoices label="Choices" class="ac-choices" itemClass="ac-choice" value={choice} disabled={locked}
          onChange={(id) => { setChoice(id); setErr(""); }} items={shown.choices.map((c) => ({ value: c.id, face: c.label }))} />
      )}
      {q.allowText && <Field label={q.choices.length ? "Or write an answer" : "Your answer"} value={text} onInput={(v) => { setText(v.slice(0, QUESTION_TEXT_MAX)); setErr(""); }} placeholder="Type here" onEnter={() => { if (canAnswer) send(); }} disabled={locked}
        hint={looksSecret(text) ? <span style={{ color: "var(--danger-ink)" }}>This looks like a password or code. {PASSWORD_NOTE}</span> : PASSWORD_NOTE} />}
      {!q.allowText && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{PASSWORD_NOTE} Sign in on the page itself.</div>}
      {!canAnswer && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>Your organisation's rules send this question to its admins. You will see their answer in Requests.</div>}
      <ErrorNote error={err} />
    </Dialog>
  );
}

export function RequestReview({ id }: { id: string }) {
  const r: ApprovalRequest | undefined = pendingRequests.value.find((x) => x.id === id);
  // An earlier decision may settle while the person is reviewing a different request.
  const close = () => { if (reviewRequestId.peek() === id) reviewRequestId.value = null; };
  if (!r) {
    return <Dialog title="Request" width={440} onClose={close} footer={<Button onClick={close}>Close</Button>}><div class="muted">This request has already been answered or has expired.</div></Dialog>;
  }
  if (r.kind === "question" && questionOf(r)) return <QuestionReview key={r.id} r={r} close={close} />;
  return <ActionReview key={r.id} r={r} close={close} />;
}

/**
 * Whether the Stain lab (the Agent's `labsStain`) is on, read only while `wanted` (a card with "Marked:" lines) and the Agent
 * is here, and again when the Agent's settings change. Off until read, and off when the host can't be asked.
 */
function useStainLab(wanted: boolean): boolean {
  const here = appById.value.has(AGENT_APP);
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(false);
    const lab = labById("stain");
    if (!wanted || !here || !lab) return;
    let live = true;
    const pull = () => { readLab(lab).then((v) => { if (live) setOn(v); }, () => { /* the host is away: stays as it was */ }); };
    pull();
    const tap = (ev: MiniEvent) => {
      if (ev.appId !== AGENT_APP || ev.type !== "app.settings") return;
      if (ev.settings && typeof ev.settings === "object") setOn(labOn((ev.settings as Record<string, unknown>).labsStain));
      else pull();
    };
    eventTaps.add(tap);
    return () => { live = false; eventTaps.delete(tap); };
  }, [wanted, here]);
  return on;
}

/**
 * Every request but a question, as one approval card (TRUST-SPEC.md 5): the four cells, the preview, and the buttons the
 * matrix allows for the action's kind and risk. Esc closes without deciding; the request keeps waiting.
 *
 * The shell at phone widths (labs.phoneshell): the same dialog, card, buttons and rules, placed as a sheet over the pane
 * (`ac-phone-sheet`, frame/phoneShell.css). When it goes, the focus goes back where it was; if that is gone (a toast's
 * Review button), to the pane on screen or the home screen's card (`phoneFocusBack`).
 */
function ActionReview({ r, close }: { r: ApprovalRequest; close: () => void }) {
  const phone = phoneMode.value;
  // What had the focus as the card came up (read while rendering, before the dialog moves the focus into itself).
  const opener = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  useEffect(() => () => phoneFocusBack(opener.current), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sheet, setSheet] = useState<Offer | undefined>();
  // Simple first: the longer ways to allow wait behind "More ways to allow"; once shown they stay, also after the scope sheet.
  const [moreWays, setMoreWays] = useState(false);
  // Back or Escape on the scope sheet steps back to the card: the focus returns to "Allow for a while…", which comes back with
  // the card's buttons, instead of falling to the page with the sheet. A focus is not a press, so the click guard is untouched.
  const sheetBack = useRef(false);
  const closeSheet = () => { sheetBack.current = true; setSheet(undefined); };
  useLayoutEffect(() => {
    if (sheet || !sheetBack.current) return;
    sheetBack.current = false;
    document.querySelector<HTMLElement>(".mini-dialog .trust-always")?.focus();
  }, [sheet]);
  // Decisions the host refused (TRUST-HOST.md "Decide", Part 2): each narrows the card to what is left, the latest is said on it.
  const [refused, setRefused] = useState<DecideRefusal[]>([]);
  const base = useMemo(() => cardFor(r), [r]);
  // A guest's Always is a pane scope (TRUST-HOST.md Part 5): the pane is its place, and it binds to no folder or site.
  const place = placeOf(r) ?? base.guest?.pane;
  const card = useMemo(() => refused.reduce(narrowForRefusal, { ...base, offers: base.offers.filter((o) => o.id !== "always" || !!place) }), [base, place, refused]);
  // "See what Stain kept" (Labs Stain): the sheet opens over the card and decides nothing. As it closes, the grant buttons
  // wait the guard again, so a quick second press on the sheet's own buttons never lands on Allow under it.
  const [keptClosed, setKeptClosed] = useState(0);
  const stainLab = useStainLab(!!card.stain?.values?.length);
  const kept: StainKeptLink | undefined = stainLab ? { onClose: () => setKeptClosed((n) => n + 1) } : undefined;
  const marked = useMemo(() => (card.stain?.values ?? []).map((v) => v.value), [card.stain]);
  const copies = useStainCopies(r, marked, stainLab);
  // Round one hundred and sixteen: where the Agent had put each marked value, with an Open for each note or file, read once
  // for this card with the lab on. The grant buttons wait the guard again as the line comes, so a press aimed before it never
  // lands on a grant the line moved.
  // Round one hundred and thirty-seven: when the view comes back while the card stays open, Notes' Trash is asked again for
  // the notes shown and their marks follow; each change of the places (the line coming, a mark that moved) waits the guard again.
  // Round one hundred and forty-three: it asks the Agent's places again instead (one `agent.stain.places.v1` call, then the
  // same Trash check), so a note or file the run wrote while the card was up shows; a new place waits the guard again too.
  const placesOf = useStainPlaces(r.id, card.stain?.values ?? [], stainLab, readStainPlaces, (asks) => rereadStainPlaces(asks));
  const places = placesOf ? { of: placesOf } : undefined;
  const placesSeen = useRef<{ of?: typeof placesOf; n: number }>({ n: 0 });
  if (placesSeen.current.of !== placesOf) placesSeen.current = { of: placesOf, n: placesSeen.current.n + 1 };
  // The longer ways take the place of the button that showed them, so a second press meant for it never lands on one of them.
  const armed = useClickGuard(card, keptClosed * 2 + placesSeen.current.n + (moreWays ? 0.5 : 0));
  const key = cardKey(card);
  // Initial focus (spec 5.10): Don't allow at high risk; the primary button at low and medium, once the guard lets it be pressed.
  // A Stain swap changes the send, so the card's key, and this runs again: where the person is working on the marked values
  // ("Send to my address instead", Undo swap), the focus stays there and never moves to a button that decides. As the card
  // first opens it goes where it always has, even when the dialog's own first focus landed on a swap button.
  const focusedOnce = useRef(false);
  useEffect(() => {
    const again = focusedOnce.current;
    focusedOnce.current = true;
    const q = (sel: string) => document.querySelector<HTMLElement>(`.mini-dialog ${sel}`);
    const swapping = () => again && !!document.activeElement?.closest(".ac-stain-values, .ac-swap-choice");
    const first = setTimeout(() => { if (card.risk === "high" && !swapping()) q(".trust-deny")?.focus(); }, 0);
    const later = setTimeout(() => {
      if (card.risk === "high") return;
      const a = document.activeElement as HTMLElement | null;
      if (!a?.closest(".trust-offer, .ac-sheet, .mini-sheet, .ac-kept-layer, details") && !swapping()) q(".trust-primary")?.focus();
    }, CLICK_GUARD_MS + 30);
    return () => { clearTimeout(first); clearTimeout(later); };
  }, [key]);
  const decide = async (d: Decision, limits?: Record<string, unknown>) => {
    setBusy(true); setErr("");
    try {
      await decideShown(r, d, limits); await requestAnswered(r.id);
      // Round two hundred and fifty-six: a yes that leaves a line in the Trust ledger offers Open the Trust ledger, at that line.
      const ledger = decidedLedgerAction(r.id, d);
      toast(d === "deny" ? `Not allowed. ${card.who.name} was told no.` : d === "allow_always" ? (isNetAsk(r) ? "Always allowed. You can take it back in Settings." : "Allowed for a while. You can take it back in Settings.") : "Allowed.", { private: true, icon: d === "deny" ? "x" : "check", ...(ledger ?? {}) });
      close();
    } catch (e) {
      const no = decideRefusal(e);
      if (no) {
        setRefused((x) => [...x, no]);
        // A wrong place keeps the scope sheet open to pick another; any other refusal closes it.
        if (no.reason !== "where_not_a_parent") setSheet(undefined);
      } else setErr(explain(e));
      setBusy(false);
    }
  };
  // An Always with no end to choose (an own-network address, a saved key to one server) names its one thing already.
  const pick = (o: Offer) => { if (o.id === "always" && o.maxExpiryMs !== undefined) setSheet(o); else void decide(o.decision); };
  // "Send to my address instead" (Labs Stain): a swap or its undo rewrites the waiting send; the card then shows it as it is
  // now, and Allow once covers only that (the host binds it to the new input, `decideShown` passes the swaps it showed).
  const [swapErr, setSwapErr] = useState("");
  // True once the send is rewritten, false when the host refused it (the line under the values says why).
  const rewrite = async (call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setSwapErr("");
    try { await call(); await refreshRequests(); return true; }
    catch (e) { setSwapErr(swapRefusalText(e, explain)); return false; }
    finally { setBusy(false); }
  };
  const swap: StainSwapControls = {
    own: ownAddressesOf(contexts.value), swapped: stainSwapsOf(r), canSwap: swapsOnMiniCard(r), busy, error: swapErr || undefined,
    onSwap: (from, to) => rewrite(() => api.stainSwap(r.id, from, to)),
    onUndo: () => rewrite(() => api.stainUnswap(r.id)),
  };
  const org = r.routedTo.startsWith("org:");
  // Round two hundred and twenty-one: what the request carries, with every card or routing number in it masked (`detailMasked`).
  const raw = r.detail && (typeof r.detail === "string" ? linesMasked(r.detail) : JSON.stringify(detailMasked(redactSecrets(r.detail)), null, 2));
  const hasPage = getPages().some((p) => p.id === "requests");
  return (
    <Dialog title={card.title} sub={`${kindLabel(card, r.action)} · asked by ${actorName(r.actor)}`} label={`Review: ${card.title}`} width={600} still onClose={close} class={phone ? "ac-phone-sheet" : undefined}
      footer={<>
        {hasPage && <Button kind="ghost" size="sm" onClick={() => { close(); navigate("requests"); }}>All requests</Button>}
        <span style={{ flex: 1 }} />
        {/* An app asking for its own access: how long is chosen on its page, and a yes there answers the app too. */}
        {card.because?.by === "app" && r.appId && r.capability && <Button disabled={busy || !armed} onClick={() => {
          howLongAsked.value = { appId: r.appId ?? "", id: r.capability ?? "" };
          close(); openCore("library", `app/${r.appId}`, takenLibraryParams(r.appId ?? "", [r.capability ?? ""]));
        }}>Choose for how long…</Button>}
        {!sheet && <ApprovalCardButtons card={card} busy={busy} armed={armed} onPick={pick} more={moreWays} onMore={() => setMoreWays(true)} />}
      </>}>
      <ApprovalCardBody card={saysTeamPlace(card, r, contexts.value)} from={askedIn(r)} refusal={refused.at(-1)?.text} swap={swap} kept={kept} copies={copies} places={places}
        extra={sheet && place ? <ScopeSheet card={card} offer={sheet} action={r.action ?? r.capability ?? ""} place={place} isSite={placeIsSite(r)} busy={busy}
          onCancel={closeSheet} onConfirm={(ms, parent) => void decide("allow_always", alwaysLimits(sheet, ms, !base.guest, parent))} /> : null} />
      <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "flex", gap: "var(--sp-2)", flexWrap: "wrap", alignItems: "center" }}>
        {org && <Pill kind="private" icon="org">Routed to your organisation</Pill>}
        <span>Waits until <time dateTime={new Date(r.expiresAt).toISOString()}>{new Date(r.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>.</span>
      </div>
      {raw && <details class="ac-raw"><summary>Request details</summary><div class="mono-box" role="region" tabIndex={0} aria-label="Request details">{raw}</div></details>}
      {org && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Your organisation's rules send this to its admins. You can still answer for your own device if your role allows it.</div>}
      <ErrorNote error={err} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- move to workspace (M6)
export function MoveDialog({ id }: { id: string }) {
  const t = contexts.value;
  const item = findItem(layout.value, id);
  const close = () => { moveDialogFor.value = null; };
  const targets: { id: string; name: string; sub: string }[] = [];
  for (const w of t?.local ?? []) targets.push({ id: w.id, name: w.name, sub: "Personal" });
  for (const a of t?.accounts ?? []) for (const o of a.orgs) for (const w of o.workspaces) targets.push({ id: w.id, name: w.name, sub: o.name });
  const here = t?.active?.workspace;
  return (
    <Dialog title="Move to workspace" sub={item ? `${appById.value.get(item.appId)?.manifest.name ?? "This view"} moves to the workspace you choose. It leaves this one.` : undefined} width={420} onClose={close}>
      <div role="menu" aria-label="Workspaces" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
        {targets.filter((x) => x.id !== here).map((x) => <MenuItem key={x.id} icon="layers" sub={x.sub} onClick={() => { close(); void moveToWorkspace(id, x.id, x.name); }}>{x.name}</MenuItem>)}
        {!targets.some((x) => x.id !== here) && <div class="muted" style={{ padding: "var(--sp-2)" }}>There is no other workspace yet. Create one from the sidebar.</div>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- new workspace
export function NewWorkspaceDialog() {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [errs, setErrs] = useState<ReturnType<typeof validateWorkspace>>({});
  const at = environment.value;
  const close = () => { newWorkspaceOpen.value = false; };
  const go = async () => {
    // The same rules as Settings › Workspaces, said beside the field they are about.
    const e = validateWorkspace({ name, folder }, contexts.value?.local.map((w) => w.name));
    setErrs(e); setErr("");
    if (Object.keys(e).length) return;
    setBusy(true);
    try { await createWorkspace(name.trim(), folder.trim() || undefined); close(); }
    catch (e) { setErr(explain(e)); setBusy(false); }
  };
  return (
    <Dialog title="New personal workspace" sub={at.kind === "remote" ? `Only you use it. It stays on ${at.name.trim() || "the remote computer"}.` : "Only you use it. It stays on this computer."} width={440} onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={busy} onClick={go}>Create</Button></>}>
      <Field label="Name" value={name} onInput={setName} error={errs.name} placeholder="Mini planning" autoFocus onEnter={go} />
      <FolderField label="Folder (optional)" value={folder} onInput={setFolder} error={errs.folder} hint="Apps that work with files start here." onEnter={go} />
      <ErrorNote error={err} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- confirm
export function ConfirmDialog() {
  const c = confirmDlg.value;
  const [busy, setBusy] = useState(false);
  if (!c) return null;
  const close = () => { confirmDlg.value = null; };
  const cancel = () => { c.cancel?.(); close(); };
  return (
    <Dialog title={c.title} width={420} onClose={cancel} alert={c.danger}
      footer={<><Button onClick={cancel}>Cancel</Button><Button kind={c.danger ? "danger" : "primary"} disabled={busy} onClick={async () => { setBusy(true); try { await c.run(); } finally { close(); } }}>{c.confirm}</Button></>}>
      <div style={{ fontSize: "var(--fs-body)" }}>{c.body}</div>
      {c.list && c.list.length > 0 && <ul class="confirm-list" style={{ margin: "var(--sp-2) 0 0", paddingLeft: "var(--sp-5)", fontSize: "var(--fs-body)" }}>{c.list.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </Dialog>
  );
}

// ---------------------------------------------------------------- app-requested context menu
/** The menu an app asked for. Answers `selected: null` when it ends any way but a pick (state/appMenu.ts). */
export function AppContextMenu() {
  const m = appMenu.value;
  if (!m) return null;
  return (
    <Popover x={m.x} y={m.y} width={220} onClose={() => finishAppMenu(null)} label="Context menu">
      {m.items.map((it) => it.separator ? <MenuSep key={it.id} /> : <MenuItem key={it.id} icon={it.icon} danger={it.danger} disabled={it.disabled} onClick={() => finishAppMenu(it.id)}>{it.label}</MenuItem>)}
    </Popover>
  );
}
