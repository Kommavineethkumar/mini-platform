// The Trust ledger (TRUST-SPEC.md 6.11): every lasting yes as one sentence, where it applies, who set it and when it ends.
// Strike is one press with no confirm (it only tightens) and a Restore for 30 days. Org lines come first and are locked.
// Lines come from the host's read model (GET /api/v1/trust); an older host without it gets lines built from its rules.
// "Add a line" (spec 6.8) is offered here and nowhere else, and only by a host that makes lines (TRUST-HOST.md Part 2).
// A harness line (an agent's "Allow for this conversation", TRUST-HOST.md Part 3) is struck by ending the agent, after this turn
// or now, and never comes back. Pi asks nothing, and a static row says so.
// Each row has a menu (spec 6.11): Renew for a line that ends soon, ended, or ended while struck (renewed in place, so it keeps
// its id, limits and uses; a line only the ledger may make has its sentence typed back), Disconnect for a line that names an
// external agent, and Details. Lines that ended in the last 30 days stay, greyed: "Ended, it asks again". Export saves the lines
// on screen as JSON (the host's own file where it has one) or CSV (spec 6.10). Yeses made before yeses had an end get a banner
// and "Give them 30 days", which gives them an end in place (spec step 13; TRUST-HOST.md Part 6).
// A step the Agent ran under a line links here ("the mark left after a permission", spec 5.9): `focusLine` names the line, whose
// row is shown, opened and focused once.
// Round one hundred and seventy-two: the Library's line about an area the map does not draw opens the ledger with `focusAreas`
// (the app and its areas): the lines for them are shown under Yeses, scrolled to and lit for a moment, without taking the keyboard;
// when none matches, one calm line says so and the ledger opens as before.
// Earned leash (spec 6.12, step 9c): proposals sit above the list as a "1 proposal" strip; a row the leash touched shows its
// beads, its level, its end and its because sentence; a rewind that shortens a line changes its row and is announced. A line
// the leash widened renews only through a new proposal, so its Renew moves to that card. Its Strike ends the widening and keeps
// it asking every time. Each rewind shows as a tick the person can forgive (it counts as clean again; nothing widens by it).
// Replay (labs): a row's rewinds also offer "See it in Replay" for each run they came from (up to three, newest first), which
// opens the Agent at that run; it only opens a view, and the Agent says why when it can't.
// Round one hundred and eighty-seven: a search that finds nothing in the list on screen says what the other list holds for it
// ("Nothing under Yeses matches “notes”. 2 blocks do.") with Show blocks (or Show yeses), and Clear search when neither has one.
// Round one hundred and ninety: the Sort list also offers Last used where the host counts uses: the most recently used lines
// first, those not used yet after them, each row then showing "Used 3 times, last 2 Dec" (or "Not used yet").
// Round one hundred and ninety-three: a Source list beside Sort (spec 6.11 "filter by source") shows only the lines whose source
// chip reads, say, Task; it shows only when the list holds two sources or more, and says so when the pick has nothing here.
// Round one hundred and ninety-nine: `forApp` narrows the whole ledger to the lines that reach one app (trustForApp.ts), for the
// sheet a pane opens (frame/PaneTrustSheet.tsx, spec 6.11). Every control works as here; Add a line and the Pi row stay in the
// whole ledger, since neither belongs to one app.
// Round two hundred and twenty: the Sort and Source picks are remembered per place (Settings, or a pane's sheet) for the
// session, in memory only (trustPick.ts). A remembered source opens only where Yeses holds a line of it, and then says so.
// (Round two hundred and thirty-eight: with What it can touch on, the Sort, Source and list also outlive a reload of the window,
// in its session storage; never the search.)
// Round two hundred and twenty-three: while a search has matches, the summary line counts them, struck and ended ones named
// ("3 yeses match “notes”, 1 of them struck."), and the words for what the other list holds name them too.
// Round two hundred and twenty-nine: the summary line is a polite live region, so a screen reader hears what a search found and
// that Details opened. A search that finds more than `DETAILS_OPEN_MAX` lines only in their Details leaves those Details shut, says
// how many, and offers one press (`DETAILS_OPEN_BUTTON`) that opens them for that search, the keyboard on the first such row.
// Round two hundred and thirty-two: the summary line shows each count at once, and a polite live region beside it says the count
// once typing pauses (`SUMMARY_SAY_MS`). The Yeses or Blocks tab and the search are remembered per place with Sort and Source.
// Round two hundred and thirty-five: the words a search that finds nothing says (Nothing under Yeses matches …) wait for that
// pause too, in their own unseen live region (`useSaidAfterTyping`); the words beside their button show at once.
// Round two hundred and forty-one: a change made elsewhere while the ledger is open (a yes on a card in another pane, a revoke on
// the Library's map, a task that ended, a strike in another window) is said in the status line (`ledgerChanges`), and when it
// takes the control that held the keyboard, the keyboard lands on what that row shows now, else a row beside it, never the page.
// Round two hundred and forty-four: the banner about yeses that end within 3 days has its own Renew (spec 6.11 "Expiring"), which
// opens the renewal of the one that ends first, in its row, and brings the keyboard back to the banner while more are left.
// Round two hundred and forty-seven: the empty list offers Open the agent’s mode (spec 6.11 Empty, "A link to how modes work"),
// since with no lasting yes the agent's mode alone decides what asks first (`openAgentMode`).
// Round two hundred and fifty: when the first read fails (spec 6.11 "Error"), the standard `ErrorState` says so with Try again,
// the lines built from the rules stay below, said to be only those, and the keyboard lands on the list once a read works.
// Round two hundred and sixty-eight: `rulesFailed` (the rules could not be read again, those passed are the last read) shows the
// same card over the lines, said as last read, where the lines are built from the rules (an older host); `recovered` (the pane's
// sheet's own failed read of the rules worked) says the ledger loaded and lands the keyboard on it once its lines are read.
// Round two hundred and seventy-one: the ledgers open in one window share the person's own presses (`joinOwnPresses`), so a
// strike in a pane's sheet is not said again as made elsewhere by Settings › Trust behind it.
// Round two hundred and seventy-four: each row's control is named by its words and its line (`rowControlLabel`), the status line
// says the same words again when they are a new result (`useSaid`), and in a pane's sheet Escape closes a renewal or the ways to end
// an agent before the sheet (`useEscapeLayer`).
// Round two hundred and seventy-seven: the toasts for results the status line already says (Restored, Renewed, Kept for 30 days,
// a disconnect, Line made) are shown but not said (`SAID_HERE`), so a screen reader hears each result once; and Details opened
// from a row's menu is said (`detailsOpenSaid`) and takes the keyboard, which Escape gives back to the row's menu (`LineDetails`).
// Round two hundred and eighty-three: with hundreds of lines a row (`LedgerRow`) is drawn again only when what it shows changes, its
// menu's items are worked out as it opens, and as the ledger first fills the first `FIRST_ROWS` rows are drawn at once and the rest
// after the first paint, in reading order; a link to a line or a press that moves the keyboard draws them all at once.
// Round two hundred and eighty-six: while the rest are still to be drawn, the keyboard entering the list, Tab in it, the browser's
// find keys and printing draw them all at once first (`drawAllNow`), so the browser's own find and Tab past the first rows reach
// every line; the listeners last only while the ledger is open and filling.
import "./trustLedger.css";
import { options, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { memo } from "preact/compat";
import type { ActionKind, LeashTick, Risk, Rule, TrustRenewPreview, TrustRevokeBody } from "@mini/types";
import { Button, Empty, ErrorNote, Field, Icon, MenuItem, Popover, Segmented, Select, textPx, useFocusScope } from "@mini/kit";
import { api } from "../../api/client";
import { openCore, openView, rulesTick } from "../../state";
import { AGENT_APP } from "./harnessLogic";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { humanError } from "../common/errors";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { downloadText } from "../onboarding/Recovery";
import {
  EXACT_KINDS, GONE_LINE, areaLines, areaLinesSaid, ledgerAreasKey, noAreaLine, HARNESS_ENDS, LEGACY_KEEP_DAYS, LINE_KIND_OPTIONS, PI_ROW, STRUCK_DAYS, STRUCK_KEY, canRenew, canStrike, DETAILS_OPEN_BUTTON, detailHits, detailOnlyText, detailRows, detailsOpenAlone, disconnectTarget, matchesOnlyInDetails, emptyLineForm,
  endLabel, endText, endTone, expiredWhileStruck, exportCsv, exportHostJson, exportJson, exportName, forgiveRefusal, forgivenMessage, groupCount, groupLines, hasLiveTwin, hostLedgerLines,
  gaveMessage, isConnectionLine, isHarnessLine, isLegacyLine, keptEnd, keptLineMessage, ledgerLines, ledgerRowId, linkedLine, leashCardId, leashDrops, leashRow, lineDraft, lineEnd, lineEnds, lineProblems, lineRefusal, lineRisk,
  mismatchSentence, parseStruck, proposalFor, renewDaysTo, renewGone, renewRefusal, renewedMessage, replayRunLabel, replayRunParams, replayRuns, restoreBody, restoreRefusal, rewindTicks, showsNoEnd, struckMessage, summary, tickLabel, typedBack,
  OWN_CHANGE_MS, changedElsewhereText, ledgerChanges,
  detailsOpenSaid, expiringText, renewSoonLabel, renewingSaid, rowControlLabel, soonestToRenew,
  LOAD_FAILED_SAFE, LOAD_FAILED_TITLE, LOADED_AFTER_FAILING, LOADED_AGAIN, STILL_FAILING, lateFailedText, loadFailedText,
  scopeChips, givenText, searchElsewhere, searchElsewhereButton, searchMatchText, searchElsewhereSaid, searchElsewhereText, sortOptions, usedSortSaid, usedText, viewLines, wasShortened,
  SOURCE_ALL_BUTTON, sourceChip, sourceEmptyText, sourceLabel, sourceOptions, sourceSaid,
  type LedgerAreas, type LedgerSort, type LedgerView, type LineForm, type SearchElsewhere, type SourceFilter, type Struck,
} from "./trustLogic";
import { joinOwnPresses, ownPressHere } from "./trustOwnPresses";
import { KIND_TITLE, RISK_WORD, kindOf, type TrustLine } from "../../state/trustModel";
import type { LeashLevel } from "../../state/leash";
import { RowMenu, SettingGroup, focusSetting, settingEl } from "./SettingsUi";
import { LeashBeads } from "../../frame/LeashProposal";
import { LeashStrip } from "./LeashStrip";
import { APP_EMPTY_SUB, MODE_BUTTON, MODE_PARAMS, appEmptyTitle, appLedgerLines, type LedgerApp } from "./trustForApp";
import { ledgerPlace, openLedgerPick, openingQuery, openingSource, rememberPick } from "./trustPick";
import { labTouch } from "../../state/labSignals";

const kvGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const kvSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage full or off: the strike still happened */ } };

/** A row's menu button, where the keyboard goes when the control it wants is not on the row. */
const MENU_TRIGGER = 'button[aria-label^="More for: "]';
/** Where the keyboard goes after a strike: Restore, else Renew, else the row's words ("It will ask again.", "Forgotten."). */
const AFTER_STRIKE = [".tl-restore", ".tl-renew-btn", ".tl-gone"];
/** Round two hundred and seventy-seven: a toast for a result the status line already says in longer words: shown, not said. */
const SAID_HERE = { quiet: true } as const;
/**
 * Round two hundred and forty-one: the controls on a row the keyboard can be on when a change made elsewhere redraws it. The one
 * it was on is tried first, then what a strike or a restore leaves (`AFTER_STRIKE`, Strike), then the row's menu, then the row.
 */
const ROW_CONTROLS = [".tl-strike", ".tl-restore", ".tl-renew-btn", ".tl-forget", ".tl-keep", MENU_TRIGGER];
/** Round two hundred and forty-four: the expiring banner's Renew, where a renewal it opened gives the keyboard back. */
const RENEW_SOON = ".tl-renew-soon";
/** How long the lines for an app's areas stay lit once the ledger opens at them. */
export const AREA_LIT_MS = 4000;

/**
 * Round two hundred and forty-seven: the empty ledger's Open the agent’s mode. In Settings the Default mode group sits just above
 * the ledger, so it is found from `from` (the ledger, or nothing for a sheet that has closed), scrolled to and lit as a search
 * jump lights a row, and the keyboard lands on the mode that is picked (else the first), whose name says what that mode asks.
 * With no such group on screen, Settings opens at it (Agent and access, Default mode), as a refusal's card opens it. It only
 * moves the view and the keyboard: no mode, rule or line changes.
 */
export function openAgentMode(from?: Element | null): void {
  let root: ParentNode | null = from ?? null;
  while (root && !settingEl(MODE_PARAMS.row, root)) root = (root as Element).parentElement;
  root ??= settingEl(MODE_PARAMS.row) ? document : null;
  if (!root || !focusSetting(MODE_PARAMS.row, root)) { openCore("settings", "", { ...MODE_PARAMS }); return; }
  const group = settingEl(MODE_PARAMS.row, root);
  const pick = group?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? group?.querySelector<HTMLElement>('[role="radio"]');
  pick?.focus();
}

/**
 * Round two hundred and thirty-two: how long after the last key typed in the search the summary line's live region says the new
 * count (the pause WAI-ARIA's typeahead takes as the end of a word, as the kit's `createTypeahead` does).
 */
export const SUMMARY_SAY_MS = 500;

/**
 * Round two hundred and eighty-three: as the ledger first fills with many lines, the first `FIRST_ROWS` rows are drawn at once and
 * the rest after the first paint, `ROWS_PER_CHUNK` at a time, in reading order, until every row is drawn; from then on every list
 * is drawn whole. A link to a line, an app's areas and every press that moves the keyboard draw them all at once first.
 */
export const FIRST_ROWS = 60;
export const ROWS_PER_CHUNK = 120;
/**
 * Round two hundred and eighty-six: the keys that open or step the browser's own find (Ctrl or Cmd with F, F3 and Shift with F3).
 * A key that only looks like one draws every row a little early, which is harmless.
 */
export const isFindKey = (e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean =>
  e.key === "F3" || ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "f" || e.key === "F" || e.code === "KeyF"));
/** What sequential focus navigation stops on, for the list's last stop after a Shift+Tab into it from below. */
const TAB_STOPS = 'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]';
const lastStop = (box: HTMLElement): HTMLElement | undefined =>
  [...box.querySelectorAll<HTMLElement>(TAB_STOPS)].filter((el) => el.tabIndex >= 0).at(-1);
/**
 * Run `set` and draw what it changes now, before the event that asked returns (a key's own default, the print's layout), as the
 * shell's `openOnStage` does: Preact draws a change on its next turn, which is too late for a Tab or the browser's find. Only
 * from an event's listener, never while Preact is drawing.
 */
function drawNow(set: () => void): void {
  const previous = options.debounceRendering;
  let draw: (() => void) | undefined;
  options.debounceRendering = (render) => { draw = render; };
  try { set(); draw?.(); } finally { options.debounceRendering = previous; }
}
/** Run `fn` once the next frame has been painted (a frame, then a task); returns a cancel, so an effect can return it. */
function afterPaint(fn: () => void): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => { t = setTimeout(fn, 0); }) : undefined;
  if (raf === undefined) t = setTimeout(fn, 0);
  return () => { if (raf !== undefined) cancelAnimationFrame(raf); if (t !== undefined) clearTimeout(t); };
}

/**
 * Words a polite live region says: a change no typing made at once, else `SUMMARY_SAY_MS` after the last key typed in the search
 * (`typedAt`), so a word typed key by key is heard once. Round two hundred and thirty-two for the summary line; round two hundred
 * and thirty-five for the words a search that finds nothing says ("Nothing under Yeses matches …").
 */
function useSaidAfterTyping(text: string, typedAt: { readonly current: number }, query: string): string {
  const [heard, setHeard] = useState(text);
  useEffect(() => {
    if (heard === text) return;
    const wait = typedAt.current + SUMMARY_SAY_MS - Date.now();
    if (wait <= 0) { setHeard(text); return; }
    const t = setTimeout(() => setHeard(text), wait);
    return () => clearTimeout(t);
  }, [text, query]);
  return heard;
}

/**
 * Round two hundred and seventy-four: what the status line says, with a count of how often it was set. The same words set again
 * (a second Export, a Try again that fails again) are a new result, so the line's text is drawn afresh (`StatusLine`) and a screen
 * reader hears it again; before, words equal to the last ones changed nothing on screen, so they were not heard at all.
 */
export function useSaid(): [{ text: string; n: number }, (text: string) => void] {
  const [said, set] = useState({ text: "", n: 0 });
  return [said, (text: string) => set((s) => ({ text, n: s.n + 1 }))];
}

/** The ledger's status line (a polite live region): each result once, drawn afresh each time it is said. */
export function StatusLine({ said }: { said: { text: string; n: number } }) {
  return <div role="status" class="tl-said" style={{ fontSize: textPx(12.5) }}>{said.text ? <span key={said.n}>{said.text}</span> : null}</div>;
}

/** Open the Agent's main view at a rewound run (view params `replay`); the Agent finds the run's chat and turn. */
function openReplayRun(run: string): void {
  openView({ appId: AGENT_APP, viewId: "main", params: replayRunParams(run) });
}

/** Where the keyboard goes once a row's action is done, beyond the row and its controls (see `askFocus`). */
type FocusMore = { first?: string; among?: string[]; onRow?: boolean };
type FocusReq = { n: number; id: string; want: string[]; order: string[] } & FocusMore;

export function TrustLedger({ rules, orgNameOf, reload, toast, focusLine, focusAreas, openReplay = openReplayRun, replayOn, forApp, openMode, rulesFailed, recovered }: {
  rules: Rule[]; orgNameOf: (id: string) => string | undefined; reload: () => void;
  /** A short toast for a result. `quiet`: the status line already says it, so the toast is shown but not said (round 277). */
  toast: (t: string, o?: { quiet?: boolean }) => void;
  /** A line to show, from a link (a step's "Allowed by your yes" mark): its row is opened and focused once the lines load. */
  focusLine?: string;
  /**
   * Round one hundred and seventy-two: an app's areas, from the Library's line about an area the map does not draw. Their lines
   * are shown, scrolled to and lit for a moment once the lines load (the keyboard stays where it is); none says so in one line.
   */
  focusAreas?: LedgerAreas;
  /**
   * Replay (labs): open the Agent at a run a rewind tick names. Only opens a view; the Agent says why when it can't (Replay
   * off, the run no longer kept). Tests pass their own.
   */
  openReplay?: (run: string) => void;
  /** Whether the Agent's Replay lab is on; read from the Agent's settings when not given. The buttons show only when it is. */
  replayOn?: boolean;
  /** Round one hundred and ninety-nine: show only the lines that reach this app (the pane's sheet). Nothing else changes. */
  forApp?: LedgerApp;
  /**
   * Round two hundred and forty-seven: what the empty list's Open the agent’s mode does. Settings leaves it out (the Default mode
   * group above the ledger is found, lit and given the keyboard); a pane's sheet closes first, then opens it.
   */
  openMode?: () => void;
  /**
   * Round two hundred and sixty-eight: a later read of the rules failed, so `rules` are the ones read before. Only where the
   * lines are built from the rules (a host without the ledger) are they then old: the ledger says so as it does when its own later
   * read fails, and its Try again reads both again. Where the host serves the ledger, its lines do not come from the rules.
   */
  rulesFailed?: { error: string; cause?: unknown; retry: () => Promise<unknown> };
  /**
   * Round two hundred and sixty-eight: the ledger appears because a pane's sheet read its rules after that read failed (its card
   * stood here). Once the lines are read, the status line says the ledger loaded, and with `land` (the keyboard was in that card)
   * the keyboard lands on the first row, else the empty list's own button, else the search field; if the ledger's own read fails
   * instead, it lands on that card's Try again. Read once, as the ledger opens.
   */
  recovered?: { land: boolean };
}) {
  // The sheet's rows get their own ids, so a row in the sheet is never mistaken for the same line's row in Settings behind it.
  const rowIdOf = (lineId: string): string => `${forApp ? "tl-app-" : ""}${ledgerRowId(lineId)}`;
  const [replayLab, setReplayLab] = useState(replayOn === true);
  useEffect(() => {
    if (replayOn !== undefined) { setReplayLab(replayOn); return; }
    let live = true;
    api.settings(AGENT_APP).then((s) => { if (live) setReplayLab(s?.labsReplay === true); }).catch(() => { /* unread: the buttons stay away */ });
    return () => { live = false; };
  }, [replayOn]);
  const [struck, setStruck] = useState<Struck[]>(() => parseStruck(kvGet(STRUCK_KEY), Date.now()));
  // Round two hundred and twenty: the person's last Sort and Source picks in this place this session (memory only). Round two
  // hundred and thirty-two: the list (Yeses or Blocks) and the search too.
  // Round two hundred and thirty-eight: while What it can touch is on, the Sort, Source and list are also kept in this window's
  // session storage (never the search), read here as the ledger opens and written on the person's own presses (`keepPick`).
  const place = ledgerPlace(forApp);
  const [opened] = useState(() => openLedgerPick(place, labTouch.peek()));
  const keepPick = (pick: Parameters<typeof rememberPick>[1]) => rememberPick(place, pick, labTouch.peek());
  const [view, setView] = useState<LedgerView>(opened.view);
  const [query, setQuery] = useState(opened.query);
  // When the person last typed in the search (round two hundred and thirty-two), for the summary line's pause.
  const typedAt = useRef(0);
  const [sort, setSort] = useState<LedgerSort>(opened.sort);
  const [source, setSource] = useState<SourceFilter>(opened.source);
  const [said, setSaid] = useSaid();
  const [adding, setAdding] = useState(false);
  const [noLines, setNoLines] = useState(false);
  // The harness line whose two ways to end are showing (TRUST-HOST.md Part 3).
  const [ending, setEnding] = useState<string | undefined>();
  // The line being renewed with the host's preview (its end, and the sentence to type back when it needs one), the agent
  // Disconnect asks about, and the rows whose details are open. `from: "banner"` when the expiring banner's Renew opened it.
  const [renewing, setRenewing] = useState<{ id: string; preview: TrustRenewPreview; from?: "banner" } | undefined>();
  // `from`: the row Disconnect was pressed on, where the keyboard goes once it is done.
  const [disconnecting, setDisconnecting] = useState<{ id: string; name: string; from: string } | undefined>();
  const [details, setDetails] = useState<ReadonlySet<string>>(() => new Set());
  const addRef = useRef<HTMLButtonElement | null>(null);
  const act = useAction();
  // The host's read model; `null` from an older host (404), which keeps the rules-derived ledger below.
  const trust = useLoad(() => api.trust({ includeBlocks: true, includeEnded: true }), [], { cacheKey: "settings:trust" });
  useWatch(() => rulesTick.value, () => { void trust.reload(); });
  const fromHost = !!trust.data;
  // Round two hundred and fifty: the first read failed (an older host's 404 is `null`, not a failure). The lines built from the
  // rules are still shown, said to be only those, with the spec's `ErrorState` and its Try again above them (TRUST-SPEC 6.11
  // "Error"). Nothing that waits for the lines (a link to a line, an app's areas, a remembered source or search) is settled
  // against those until a read works, so a line is never said to be gone only because the ledger could not be read.
  const readFailed = trust.data === undefined && !!trust.error;
  // Round two hundred and fifty-three: a later read failed (the host's word that the ledger changed, a press's own read again)
  // while the lines it read before are on screen. Those are the whole ledger, only old, so they stay with every button, but the
  // same card and Try again say the ledger cannot load, the summary line says the lines are as Mini last read them and when, and
  // nothing that waits for the lines is settled against them until a read works. An older host's `null` is never this.
  // Round two hundred and sixty-eight: on a host without the ledger (`null`) the lines are built from the rules, so a later read
  // of the rules that failed leaves them old in the same way.
  const rulesLate = trust.data === null && !!rulesFailed;
  const lateFailed = (!!trust.data && !!trust.error) || rulesLate;
  const failed = readFailed || lateFailed;
  const listLoading = trust.loading && trust.data === undefined && !trust.error;
  // When the lines on screen were last read whole: set as a read that worked lands (a cached read paints with no time).
  const lastRead = useRef<{ data?: unknown; at?: number }>({});
  if (trust.data && !trust.loading && !trust.error && lastRead.current.data !== trust.data) lastRead.current = { data: trust.data, at: Date.now() };
  // The same for the rules, for lines built from them: a read that failed keeps the rules read before, so their time stays.
  const rulesRead = useRef<{ data?: Rule[]; at?: number }>({});
  if (!rulesFailed && rulesRead.current.data !== rules) rulesRead.current = { data: rules, at: Date.now() };
  const readAt = trust.data ? lastRead.current.at : rulesRead.current.at;
  const failBox = useRef<HTMLDivElement>(null);
  // When a read works after a failed one, the card and its Try again go: if the keyboard was in the card, it lands on the first
  // row now shown, else on what the empty list offers, else the search field, never the page; the status line says it loaded.
  // A link to a line or an app's areas, settled by the effects after this one, still says its own words and takes the keyboard.
  const failedWas = useRef(failed);
  const landAfterLoad = useRef(recovered?.land === true);
  if (failedWas.current !== failed) {
    if (failedWas.current) {
      const a = typeof document === "undefined" ? null : document.activeElement;
      landAfterLoad.current = !!(a && failBox.current?.contains(a));
    }
    failedWas.current = failed;
  }
  // Which read failed: the first (only the rules' lines were shown) or a later one (the lines were whole, only old).
  // Round two hundred and sixty-eight: a sheet whose own read failed first counts as the first read failing (`recovered`).
  const failing = useRef<"first" | "late" | undefined>(recovered ? "first" : undefined);
  useEffect(() => {
    if (failed) {
      failing.current = failing.current ?? (readFailed ? "first" : "late");
      // Only the sheet's card that went (`recovered`) leaves the keyboard waiting here while this read fails: it goes to Try again.
      if (landAfterLoad.current) { landAfterLoad.current = false; failBox.current?.querySelector<HTMLElement>("button")?.focus(); }
      return;
    }
    const was = failing.current;
    // A read still under way (the sheet's card has just gone) is waited for, so the keyboard lands on what it shows.
    if (!was || listLoading) return;
    failing.current = undefined;
    setSaid(was === "late" ? LOADED_AGAIN : LOADED_AFTER_FAILING);
    if (!landAfterLoad.current) return;
    landAfterLoad.current = false;
    const box = bar.current?.parentElement;
    const to = box?.querySelector<HTMLElement>("li.tl-row:not(.static)")
      ?? box?.querySelector<HTMLElement>(".mini-empty button, .tl-elsewhere button")
      ?? bar.current?.querySelector<HTMLElement>("input");
    to?.focus();
  }, [failed, listLoading]);
  // The card's Try again reads the ledger again. Still failing, the card stays, the status line says so, and the keyboard stays
  // on Try again (put back there if the redraw dropped it to the page).
  const retryLoad = async () => {
    await Promise.all([trust.reload(), rulesFailed?.retry()]);
    setTimeout(() => {
      const card = failBox.current;
      if (!card?.isConnected) return;
      setSaid(STILL_FAILING);
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) card.querySelector<HTMLElement>("button")?.focus();
    }, 0);
  };
  // Only a host with the read model can make lines; one without the lines endpoint (404) never shows the button.
  const lines = useLoad(() => (fromHost ? api.trustLinesSupported() : Promise.resolve(false)), [fromHost], { cacheKey: "settings:trust:lines" });
  const canAdd = fromHost && lines.data === true && !noLines && !forApp;
  const closeAdd = () => { setAdding(false); setTimeout(() => addRef.current?.focus(), 0); };
  const now = Date.now();
  const forAppKey = forApp ? `${forApp.id}\n${forApp.actions.map((x) => x.id).join(",")}` : "";
  const all = useMemo(() => {
    const every = trust.data ? hostLedgerLines(trust.data.lines, now, orgNameOf) : ledgerLines(rules, struck, now, orgNameOf);
    return forApp ? appLedgerLines(every, forApp) : every;
  }, [trust.data, rules, struck, forAppKey]);
  // Last used needs the host's counts; an older host's lines built from rules have none, so its ledger keeps Ends soonest.
  const sortBy: LedgerSort = sort === "used" && !fromHost ? "expiry" : sort;
  const shown = viewLines(all, view, query, sortBy, now, source);
  // Round one hundred and ninety-three: the Source list, offered only when this list holds two sources or more (or one is picked).
  const sources = sourceOptions(all, view, source, now);
  const pickedLabel = source === "all" ? "" : sourceLabel(all, view, source, now);
  // Round one hundred and eighty-seven: a search that finds nothing here says what it finds in the other list, one press away.
  // With a source picked, the empty list offers Show all sources first instead.
  const elsewhere = shown.length === 0 && source === "all" ? searchElsewhere(all, view, query, now, sortBy) : undefined;
  // Round two hundred and twenty-three: while a search has matches, the summary line counts them and says how many are struck
  // or ended ("3 yeses match “notes”, 1 of them struck."); those rows already come after the live ones in the sort picked.
  const searching = !!query.trim() && shown.length > 0;
  // Round two hundred and twenty-six: the search also reads what a row's Details shows. A row it finds only there has its Details
  // open while the search stands, with the rows that hold the words marked, so the person sees why it is listed. Hide details
  // shuts it for this search; a new search, or none, leaves only the Details the person opened.
  const searchKey = query.trim().toLowerCase();
  const detailOnly = new Set(searchKey ? shown.filter((l) => matchesOnlyInDetails(l, searchKey, now, sortBy)).map((l) => l.id) : []);
  const [shut, setShut] = useState<{ q: string; ids: ReadonlySet<string> }>({ q: "", ids: new Set() });
  // Round two hundred and twenty-nine: past a handful, a search leaves those Details shut until the person presses to open them;
  // `openedFor` is the search that press was for, so a new search with as many shuts them again.
  const [openedFor, setOpenedFor] = useState<string | undefined>();
  const manyInDetails = !detailsOpenAlone(detailOnly.size) && openedFor !== searchKey;
  const detailsOpen = (id: string): boolean => details.has(id)
    || (detailOnly.has(id) && !manyInDetails && !(shut.q === searchKey && shut.ids.has(id)));
  // A rewind (or an end) that shortens a line changes its row at once (`trust.changed` reads the lines again) and says so.
  // Round two hundred and forty-one: so does a change made elsewhere (`ledgerChanges`), counted from the first read the ledger
  // made itself, so what changed while it was shut (a read kept from before) is never said as new. The lines the person's own
  // presses here changed (`marks`), or in another ledger open in this window (round two hundred and seventy-one), are left out:
  // those presses say their own words.
  const seen = useRef<TrustLine[] | undefined>(undefined);
  const changeBase = useRef<{ lines: TrustLine[]; app: string } | undefined>(undefined);
  const marks = useRef(new Map<string, number>());
  const markMine = (ls: readonly TrustLine[], keys: string[] = []) => {
    const at = Date.now();
    for (const [k, t] of marks.current) if (at - t >= OWN_CHANGE_MS) marks.current.delete(k);
    for (const k of [...ls.map((l) => `id:${l.id}`), ...keys]) marks.current.set(k, at);
  };
  // Round two hundred and seventy-one: a press in another ledger open in this window is the person's own here too.
  useEffect(() => joinOwnPresses(marks.current), []);
  useEffect(() => {
    const words: string[] = [];
    if (trust.data) {
      words.push(...(seen.current ? leashDrops(seen.current, all) : []));
      seen.current = all;
    }
    // Round two hundred and fifty: lines built from the rules while the read fails are not the ledger, so the first read that
    // works starts the count afresh rather than saying every task's or app's yes was added elsewhere.
    // Round two hundred and fifty-three: the same after a later read failed, so what changed meanwhile (the person's own strike
    // whose read failed among it) is never said as made elsewhere once a read works; the status line says it loaded again.
    if (failed) changeBase.current = undefined;
    else if (!trust.loading || changeBase.current) {
      const base = changeBase.current;
      changeBase.current = { lines: all, app: forAppKey };
      const text = base && base.app === forAppKey && base.lines !== all
        ? changedElsewhereText(ledgerChanges(base.lines, all, (l) => ownPressHere(l, marks.current, Date.now())))
        : "";
      if (text) words.push(text);
    }
    if (words.length) setSaid(words.join(" "));
    // Round two hundred and sixty-eight: `failed` too, since a failed read of the rules changes neither the lines nor the load.
  }, [all, trust.loading, failed]);
  // A remembered source is checked once the lines are read: kept, and said in the status line, while Yeses holds a line of it;
  // else the ledger opens with every source. A link to a line or to an app's areas says its own words (and clears the source
  // when it finds what it names), so the remembered source is then kept quietly.
  // Round two hundred and thirty-two: a remembered search is checked the same way, against the list the ledger opens on: kept
  // while that list holds a match, else the ledger opens with no search (and the search stays remembered for the next place).
  const sourceChecked = useRef(opened.source === "all");
  const queryChecked = useRef(!opened.query.trim());
  useEffect(() => {
    if (trust.loading || failed) return;
    let q = query;
    if (!queryChecked.current) {
      queryChecked.current = true;
      q = openingQuery(all, query, Date.now(), view);
      if (q !== query) setQuery(q);
    }
    if (sourceChecked.current) return;
    sourceChecked.current = true;
    const keep = openingSource(all, opened.source, Date.now(), view);
    if (keep === "all") { setSource("all"); return; }
    if (focusLine || focusAreas) return;
    const count = viewLines(all, view, q, sortBy, Date.now(), keep).length;
    // With a remembered search that the source leaves nothing of, the empty list says so itself (and offers Show all sources).
    if (count) setSaid(sourceSaid(count, view, keep, sourceLabel(all, view, keep, Date.now())));
  }, [trust.loading, all]);
  const groups = groupLines(shown);
  // Round two hundred and eighty-three: how many rows are drawn while the ledger first fills (`FIRST_ROWS`, then a chunk after each
  // paint); `Infinity` once every row has been drawn, or at once for a link to a line or an app's areas, which land on a row.
  const [upTo, setUpTo] = useState(() => (focusLine || focusAreas ? Infinity : FIRST_ROWS));
  const drawAll = () => setUpTo(Infinity);
  const filling = !listLoading && upTo < shown.length;
  useEffect(() => {
    if (upTo === Infinity || listLoading || !shown.length) return;
    if (!filling) { drawAll(); return; }
    return afterPaint(() => setUpTo((n) => n + ROWS_PER_CHUNK));
  }, [upTo, filling, listLoading, shown.length > 0]);
  // Round two hundred and eighty-six: until every row is drawn, the browser's own find and Tab past the rows drawn so far would
  // meet only those. So the keyboard entering the list draws the rest (on Preact's next turn, before any next key), a Tab in it
  // draws them now, before the browser moves the keyboard, and so do the find keys and printing, before the find or the print
  // reads the page. These listeners are the ledger's own, added while it is open and some rows are still to be drawn, and removed
  // once every row is drawn or the ledger closes; they read nothing but the ledger's own state.
  const allDrawn = upTo === Infinity;
  const drawnWhole = useRef(allDrawn);
  drawnWhole.current = allDrawn;
  // `redraw` makes sure the ledger is asked to draw now even when every row was already asked for (the keyboard entered the list
  // just before), which Preact would otherwise leave to its next turn.
  const [, redraw] = useState(0);
  const drawAllNow = () => { if (!drawnWhole.current) drawNow(() => { drawAll(); redraw((n) => n + 1); }); };
  // Whether the key going down now is Shift+Tab: the browser moves the keyboard right after the key's listeners, in the same task.
  const shiftTabbing = useRef(false);
  useEffect(() => {
    if (allDrawn) return;
    let unmark: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (isFindKey(e)) drawAllNow();
      if (e.key !== "Tab" || !e.shiftKey) return;
      shiftTabbing.current = true;
      clearTimeout(unmark);
      unmark = setTimeout(() => { shiftTabbing.current = false; }, 0);
    };
    const onPrint = () => drawAllNow();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("beforeprint", onPrint);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("beforeprint", onPrint);
      clearTimeout(unmark);
      shiftTabbing.current = false;
    };
  }, [allDrawn]);
  // A Shift+Tab into the list from below lands on the last row drawn so far; once every row is drawn it goes on to the list's
  // last stop, as it would have with the whole list there, unless something else has taken the keyboard meanwhile. A press with
  // the pointer, or a script, entering the list keeps the keyboard where it went.
  const enteredFromBelow = useRef<{ box: HTMLElement; at: EventTarget | null } | undefined>(undefined);
  const enterList = (e: FocusEvent) => {
    const box = e.currentTarget as HTMLElement;
    const from = e.relatedTarget;
    if (shiftTabbing.current && from instanceof Node && !box.contains(from) && box.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING) {
      enteredFromBelow.current = { box, at: e.target };
    }
    drawAll();
  };
  const tabInList = (e: KeyboardEvent) => { if (e.key === "Tab") drawAllNow(); };
  useLayoutEffect(() => {
    const below = enteredFromBelow.current;
    if (!allDrawn || !below) return;
    enteredFromBelow.current = undefined;
    if (document.activeElement === below.at && below.box.isConnected) lastStop(below.box)?.focus();
  }, [allDrawn]);
  // The groups as drawn: their lines in reading order up to `upTo`, a group shown once its first line is.
  let budget = upTo;
  const drawnGroups = groups.flatMap((g) => {
    if (budget <= 0) return [];
    const ls = budget >= g.lines.length ? g.lines : g.lines.slice(0, budget);
    budget -= ls.length;
    return [{ ...g, drawn: ls }];
  });
  // The summary line under the bar: a search's count while it has matches, else the list's own count.
  const summaryText = searching
    ? `${searchMatchText(shown, view, query)}${manyInDetails ? detailOnlyText(detailOnly.size, false) : detailOnlyText(shown.filter((l) => detailsOpen(l.id) && detailOnly.has(l.id)).length)}${view === "blocks" && !forApp ? " Edit them in Rules below." : ""}`
    : readFailed ? loadFailedText(all, view, now)
    : lateFailed ? lateFailedText(all, view, readAt, now)
    : view === "yes" ? summary(all, now) : `${shown.length} ${shown.length === 1 ? "block" : "blocks"}.${forApp ? "" : " Edit them in Rules below."}`;
  // Round two hundred and thirty-two: the line shows each new count at once, but what a screen reader hears (`heard`, the polite
  // live region beside it) waits until `SUMMARY_SAY_MS` after the last key typed in the search, so typing "phone" is heard once,
  // as the count for "phone", not as five counts. A change that no typing made (a press, the lines read again) is heard at once.
  const heard = useSaidAfterTyping(summaryText, typedAt, query);
  // Round two hundred and thirty-five: the words a search that finds nothing here says (Nothing under Yeses matches “notes”.
  // 2 blocks do.), or with a source picked (Nothing marked Task under Yeses matches “notes”.), are shown at once beside their
  // button, and heard the same way as the summary line: from an unseen polite live region that waits for the pause in typing.
  const emptyText = listLoading || shown.length > 0 || ((view === "yes" || failed) && !query && source === "all") ? ""
    : source !== "all" ? sourceEmptyText(view, pickedLabel, query)
    : elsewhere ? searchElsewhereText(elsewhere) : "";
  const emptyHeard = useSaidAfterTyping(emptyText, typedAt, query);
  // The line a link named: shown in its view with its details open, scrolled to and focused, once per link.
  const [lit, setLit] = useState<string | undefined>();
  const focused = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusLine || focused.current === focusLine || trust.loading || failed) return;
    focused.current = focusLine;
    const l = all.find((x) => x.id === focusLine);
    if (!l) { setSaid(GONE_LINE); return; }
    // A block line is opened from a refusal (Pre-mended, STA-07): it stopped something rather than allowed it. A yes a
    // rewind shortened is opened from Replay's note: it is listed under Yeses, and says the rewind took it back.
    const linked = linkedLine(l, Date.now());
    drawAll();
    setView(linked.view);
    setQuery("");
    setSource("all");
    setDetails((d) => new Set(d).add(l.id));
    setLit(l.id);
    setSaid(linked.said);
    setTimeout(() => {
      const el = document.getElementById(rowIdOf(l.id));
      el?.scrollIntoView?.({ block: "center" });
      el?.focus();
    }, 0);
  }, [focusLine, trust.loading, all]);
  // The lines for an app's areas (round one hundred and seventy-two): shown under Yeses, scrolled to and lit for a moment, once
  // per open. It never moves the keyboard; with no line for them it says so and changes nothing else. Round one hundred and
  // eighty-one: each press of the Library's button is its own open (the key holds the press's time), so a second press while
  // Settings stays open at them shows Yeses again, scrolls back to the lines and lights them for another moment.
  const [areaLit, setAreaLit] = useState<ReadonlySet<string>>(() => new Set());
  const areasKey = ledgerAreasKey(focusAreas);
  const areasDone = useRef("");
  useEffect(() => {
    if (!focusAreas || !areasKey || areasDone.current === areasKey || trust.loading || failed) return;
    areasDone.current = areasKey;
    const found = areaLines(all, focusAreas);
    if (!found.length) { setSaid(noAreaLine(focusAreas.areas.length)); return; }
    const ids = new Set(found.map((l) => rowIdOf(l.id)));
    drawAll();
    setView("yes");
    setQuery("");
    setSource("all");
    setAreaLit(new Set(found.map((l) => l.id)));
    setSaid(areaLinesSaid(found, focusAreas.areas.length, Date.now()));
    setTimeout(() => {
      const rows = [...document.querySelectorAll<HTMLElement>("li.tl-row")];
      rows.find((r) => ids.has(r.id))?.scrollIntoView?.({ block: "center" });
    }, 0);
  }, [areasKey, trust.loading, all]);
  useEffect(() => {
    if (!areaLit.size) return;
    const t = setTimeout(() => setAreaLit(new Set()), AREA_LIT_MS);
    return () => clearTimeout(t);
  }, [areaLit]);
  // Round two hundred and thirty-two: the person's own press on Yeses or Blocks is remembered for this place; a link that opens
  // the ledger at a line moves the list with `setView` and leaves what is remembered as it was.
  const pickView = (next: LedgerView) => {
    setView(next);
    keepPick({ view: next });
  };
  // What the person types is remembered for this place too, and marks the moment, so the summary line's live region waits for a
  // pause in typing before it says the new count (`SUMMARY_SAY_MS`).
  const typeQuery = (next: string) => {
    typedAt.current = Date.now();
    queryChecked.current = true;
    setQuery(next);
    keepPick({ query: next });
  };
  // A new sort only reorders what is shown; Last used says how it reads, and any other sort leaves the status line quiet.
  const pickSort = (next: LedgerSort) => {
    setSort(next);
    keepPick({ sort: next });
    setSaid(next === "used" ? usedSortSaid(viewLines(all, view, query, "used", now, source), view) : "");
  };
  // A source only narrows what is shown, and says how many lines it leaves; All sources says the list is whole again.
  const pickSource = (next: SourceFilter) => {
    sourceChecked.current = true;
    setSource(next);
    keepPick({ source: next });
    const label = next === "all" ? "" : sourceLabel(all, view, next, now);
    setSaid(sourceSaid(viewLines(all, view, query, sortBy, now, next).length, view, next, label));
  };
  // The press beside a picked source that has nothing here: every source again, the search kept, the keyboard on the first row
  // now shown, else on what the empty list now offers, else the search field (the Source list may go with the pick).
  const showAllSources = () => {
    pickSource("all");
    setTimeout(() => {
      const box = bar.current?.parentElement;
      const to = box?.querySelector<HTMLElement>("li.tl-row:not(.static)") ?? box?.querySelector<HTMLElement>(".tl-elsewhere button");
      (to ?? bar.current?.querySelector<HTMLElement>("input"))?.focus();
    }, 0);
  };
  const keep = (next: Struck[]) => { setStruck(next); kvSet(STRUCK_KEY, JSON.stringify(next)); };

  // Where the keyboard goes after a row's control is pressed: the first of `want` on the row, else its menu, else the row
  // itself; if the row has gone, the next row that was shown at the press, else the one before, else the search field. A
  // passive effect that waits for the lines to load, so it runs once the row has its new controls (and has moved: a struck
  // line sorts last), and after a dialog has given the focus back to its opener. `first` is a control outside the rows to
  // try before them (the banner's "Give them 30 days"); `among` lands on the first of those rows as now shown, not on `id`;
  // `onRow` puts the keyboard on the row itself rather than a control on it.
  const bar = useRef<HTMLDivElement>(null);
  const [focusReq, setFocusReq] = useState<FocusReq>({ n: 0, id: "", want: [], order: [] });
  const placed = useRef(0);
  const askFocus = (id: string, want: string[], more: FocusMore = {}) => {
    drawAll();
    setFocusReq((x) => ({ n: x.n + 1, id, want, order: shown.map((l) => l.id), ...more }));
  };
  useEffect(() => {
    if (!focusReq.n || placed.current === focusReq.n || trust.loading) return;
    placed.current = focusReq.n;
    const { id, want, order, first, among, onRow } = focusReq;
    const box = bar.current?.parentElement;
    const lead = first ? box?.querySelector<HTMLElement>(first) : null;
    if (lead) { lead.focus(); return; }
    const amongIds = new Set((among ?? []).map(rowIdOf));
    const firstOf = [...(box?.querySelectorAll<HTMLElement>("li.tl-row") ?? [])].find((r) => amongIds.has(r.id));
    landOn(firstOf ?? null, rowIdOf(id), want, order.map(rowIdOf), onRow);
  }, [focusReq.n, trust.loading, all]);
  // The row `rowId` (or `row`, when found another way): the first of `want` on it, else its menu, else the row itself (`onRow`:
  // the row itself). With the row gone, the next row of `order` (row ids, as shown before) still shown, else the one before,
  // else the search field.
  const landOn = (row: HTMLElement | null, rowId: string, want: string[], order: string[], onRow = false) => {
    const here = row ?? document.getElementById(rowId);
    if (here) {
      const hit = onRow ? null : want.reduce<HTMLElement | null>((got, sel) => got ?? here.querySelector<HTMLElement>(sel), null);
      (hit ?? (onRow ? null : here.querySelector<HTMLElement>(MENU_TRIGGER)) ?? here).focus();
      return;
    }
    const at = order.indexOf(rowId);
    const near = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0)).reverse()]
      .reduce<HTMLElement | null>((got, x) => got ?? document.getElementById(x), null);
    (near ?? bar.current?.querySelector<HTMLElement>("input"))?.focus();
  };
  // The press beside a search that found nothing here: to the other list, the keyboard on its first row (the button goes with
  // the words), or, when neither list has a match, the search cleared and the keyboard back in the search field.
  const showElsewhere = (e: SearchElsewhere) => {
    setSaid(searchElsewhereSaid(e));
    if (e.count) pickView(e.view); else { queryChecked.current = true; setQuery(""); keepPick({ query: "" }); }
    setTimeout(() => {
      const box = bar.current?.parentElement;
      const to = e.count ? box?.querySelector<HTMLElement>("li.tl-row:not(.static)") : bar.current?.querySelector<HTMLElement>("input");
      (to ?? bar.current?.querySelector<HTMLElement>("input"))?.focus();
    }, 0);
  };
  // While a row's action runs its buttons are disabled, which can drop the focus to the page: the row holds it meanwhile.
  const pending = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (pending.current && (!a || a === document.body)) document.getElementById(rowIdOf(pending.current))?.focus();
  });
  const held = async <T,>(id: string, fn: () => Promise<T>): Promise<T | undefined> => {
    pending.current = id;
    try { return await act.run(fn); } finally { pending.current = undefined; }
  };
  // Round two hundred and forty-one: a change made elsewhere redraws the rows while the keyboard is on one of them. Before the
  // new lines are drawn, note which row and control hold the keyboard, and the rows as shown; once drawn, if that control went
  // (a line struck elsewhere loses its Strike, a task's line leaves) and the keyboard fell to the page, put it on the same control
  // if it is still there, else on what the row shows now, else on a row beside it, the order the ledger's own presses use. A row
  // the person's own press changed is left to that press (`askFocus`), and a row whose action is running holds the focus itself.
  const shownRows = useRef<string[]>([]);
  useLayoutEffect(() => { shownRows.current = shown.map((l) => rowIdOf(l.id)); });
  const drawnFrom = useRef(all);
  const keyboardWas = useRef<{ el: HTMLElement; rowId: string; want?: string; order: string[] } | undefined>(undefined);
  if (drawnFrom.current !== all) {
    const prev = drawnFrom.current;
    drawnFrom.current = all;
    const a = typeof document === "undefined" ? null : document.activeElement;
    const box = bar.current?.parentElement;
    const row = a instanceof HTMLElement && box?.contains(a) ? a.closest<HTMLElement>("li.tl-row") : null;
    const line = row ? prev.find((l) => rowIdOf(l.id) === row.id) : undefined;
    keyboardWas.current = a instanceof HTMLElement && row && line && !ownPressHere(line, marks.current, Date.now())
      ? { el: a, rowId: row.id, want: ROW_CONTROLS.find((sel) => a.matches(sel)), order: shownRows.current }
      : undefined;
  }
  useLayoutEffect(() => {
    const was = keyboardWas.current;
    keyboardWas.current = undefined;
    if (!was || pending.current || placed.current !== focusReq.n) return;
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    if (was.el.isConnected && !(was.el as HTMLButtonElement).disabled) { was.el.focus(); return; }
    landOn(null, was.rowId, [...(was.want ? [was.want] : []), ...AFTER_STRIKE, ".tl-strike"], was.order);
  }, [all]);

  const strike = async (l: TrustLine, when?: TrustRevokeBody["when"]) => {
    if (l.locked) return;
    markMine([l]);
    // A refused strike leaves the keyboard on what was pressed: Forget, Strike, or the first way to end the agent.
    const again = when ? [".tl-end button"] : l.source === "vouch" ? [".tl-forget"] : [".tl-strike"];
    if (l.fromHost) {
      const ok = await held(l.id, () => (when ? api.revokeTrust(l.id, { when }) : api.revokeTrust(l.id)));
      if (ok === undefined) { askFocus(l.id, again); return; }
      setEnding(undefined);
      setSaid(struckMessage(l, when));
      await trust.reload();
      askFocus(l.id, AFTER_STRIKE);
      reload();
      return;
    }
    const rule = rules.find((r) => r.id === l.ref.id);
    if (!rule || l.locked) return;
    const ok = await held(l.id, () => api.deleteRule(rule.id));
    if (ok === undefined) { askFocus(l.id, again); return; }
    keep([{ rule, struckAt: Date.now() }, ...struck.filter((s) => s.rule.id !== rule.id)]);
    askFocus(l.id, AFTER_STRIKE);
    setSaid(struckMessage(l));
    reload();
  };
  const restore = async (l: TrustLine) => {
    // An older host's Restore makes the rule again under a new id, so the line is marked by its sentence too.
    markMine([l], l.fromHost ? [] : [`s:${l.sentence}`]);
    if (l.fromHost) {
      const ok = await held(l.id, async () => {
        try { return await api.restoreTrust(l.id); } catch (e) { const plain = restoreRefusal(e); throw plain ? new Error(plain) : e; }
      });
      if (ok === undefined) { await trust.reload(); askFocus(l.id, AFTER_STRIKE); return; }
      setSaid(`Restored: ${l.sentence}.`);
      toast("Restored", SAID_HERE);
      await trust.reload();
      askFocus(l.id, [".tl-strike"]);
      reload();
      return;
    }
    const s = struck.find((x) => x.rule.id === l.ref.id);
    if (!s) return;
    const ok = await held(l.id, () => api.createRule(restoreBody(s.rule)));
    if (ok === undefined) { askFocus(l.id, [".tl-restore"]); return; }
    keep(struck.filter((x) => x !== s));
    askFocus(l.id, [".tl-strike"]);
    setSaid(`Restored: ${l.sentence}.`);
    toast("Restored", SAID_HERE);
    reload();
  };

  const refreshed = () => { void trust.reload(); reload(); };
  // Whether a line can be renewed here: the host renews it in place; a line that ended and was made again needs no second Renew.
  const renewable = (l: TrustLine) => canRenew(l, now) && !((l.status === "revoked" || l.status === "expired") && hasLiveTwin(l, all));
  // Renew asks the host first: the end it would get, and the sentence to type back when the line is one only the ledger makes.
  // Round two hundred and forty-four: from the expiring banner (`from: "banner"`), a refusal, Cancel or Escape gives the keyboard
  // back to the banner's Renew, and so does a renewal that worked while another yes still ends soon.
  const backTo = (from?: "banner"): FocusMore => (from ? { first: RENEW_SOON } : {});
  // Round two hundred and sixty-two: a line the host no longer knows (`renewGone`) is said once, by the error, and the ledger reads
  // its lines again so the row goes; as the person's own press, it is not said again as a change made elsewhere. The keyboard
  // then lands as after any press whose row went (the next row, else the one before, else the search field).
  const renewLineGone = async (l: TrustLine, from?: "banner") => {
    markMine([l]);
    setRenewing((r) => (r && r.id === l.id ? undefined : r));
    await trust.reload();
    askFocus(l.id, [], backTo(from));
    reload();
  };
  const startRenew = async (l: TrustLine, from?: "banner") => {
    const lost = { gone: false };
    const preview = await held(l.id, async () => {
      try { return await api.previewRenewTrust(l.id); } catch (e) { lost.gone = renewGone(e); const plain = renewRefusal(e); throw plain ? new Error(plain) : e; }
    });
    if (preview === undefined) { if (lost.gone) await renewLineGone(l, from); else askFocus(l.id, [".tl-renew-btn"], backTo(from)); return; }
    setAdding(false);
    setRenewing({ id: l.id, preview, from });
  };
  // The expiring banner's Renew: the yes that ends first (one on screen if any), shown with its search and source cleared when
  // they hide it (as a link to a line does, leaving what is remembered as it was), its renewal opened in its row and named.
  const renewSoonest = (l: TrustLine) => {
    if (!shown.some((x) => x.id === l.id)) {
      queryChecked.current = true;
      sourceChecked.current = true;
      setQuery("");
      setSource("all");
    }
    setSaid(renewingSaid(l, Date.now()));
    void startRenew(l, "banner");
  };
  const renew = async (l: TrustLine, confirm?: string): Promise<string | undefined> => {
    const from = renewing?.id === l.id ? renewing.from : undefined;
    markMine([l]);
    const got: { sentence?: string; gone?: boolean } = {};
    const res = await held(l.id, async () => {
      try { return await api.renewTrust(l.id, confirm ? { confirm } : {}); }
      catch (e) { got.sentence = mismatchSentence(e); got.gone = renewGone(e); const plain = renewRefusal(e); throw plain ? new Error(plain) : e; }
    });
    if (res === undefined) {
      if (got.gone) { await renewLineGone(l, from); return undefined; }
      const sentence = got.sentence;
      // A mismatch shows the host's sentence to type again (the renew line focuses its field); any other refusal keeps the
      // keyboard on the renew line's own button.
      if (sentence) setRenewing((r) => (r && r.id === l.id ? { ...r, preview: { ...r.preview, sentence } } : r));
      else askFocus(l.id, [".tl-renew-line .btn.primary"]);
      return sentence;
    }
    setRenewing(undefined);
    setSaid(renewedMessage(l, res.line?.expiresAt));
    toast("Renewed", SAID_HERE);
    // The renewed line moves (it no longer ends soon): the keyboard follows it to its menu, or from the banner back to its Renew
    // while another yes still ends soon.
    await trust.reload();
    askFocus(l.id, [], backTo(from));
    reload();
    return undefined;
  };
  // Legacy yeses given 30 days in place (`POST /api/v1/trust/keep`): each keeps its id, its limits and its uses. A row's Keep
  // goes to that row's Strike once the line has an end (its Keep is gone, and it may have moved); "Give them 30 days" goes to
  // the first kept row as now shown, since the banner goes once none is left. A refusal, or a keep that kept nothing, stays on
  // the button pressed. While the host works the row (the first of them for the banner) holds the focus.
  const keepLegacy = async (targets: TrustLine[], from: "row" | "banner") => {
    const head = targets[0];
    if (!head) return;
    const one = from === "row";
    markMine(targets);
    const pressed = (): void => (one ? askFocus(head.id, [".tl-keep", ".tl-strike"]) : askFocus(head.id, [], { first: ".tl-keep-all", onRow: true }));
    const at = Date.now();
    const res = await held(head.id, async () => {
      try { return await api.keepTrust({ ids: targets.map((l) => l.id), days: LEGACY_KEEP_DAYS }); }
      catch (e) { throw (e as { status?: number })?.status === 404 ? new Error("This version of Mini can't give these yeses an end here yet.") : e; }
    });
    if (res === undefined) { pressed(); return; }
    const done = res.kept.length;
    const end = keptEnd(res.kept, at);
    setSaid(one && done === 1 ? keptLineMessage(head, end) : gaveMessage(done, targets.length, end));
    if (done) toast(`Kept for ${LEGACY_KEEP_DAYS} days`, SAID_HERE);
    await trust.reload();
    if (!done) pressed();
    else if (one) askFocus(head.id, [".tl-strike"]);
    else askFocus(head.id, [], { among: res.kept.map((k) => k.id), onRow: true });
    reload();
  };
  // A rewind forgiven (spec 6.12): it counts as clean again. Nothing widens by it; a proposal still waits for the person.
  // The pressed tick becomes a ring (another element), so the keyboard is put back on it by its `data-tick`: on the ring, which
  // takes the focus from script only and can't be pressed, else the next tick still to forgive. A refusal stays on the tick.
  const forgive = async (l: TrustLine, t: LeashTick) => {
    const stale = { reload: false };
    const here = [`[data-tick="${t.at}"]`];
    markMine([l]);
    const ok = await held(l.id, async () => {
      try { return await api.forgiveLeash(l.id, { at: t.at, via: "ledger" }); }
      catch (e) { const r = forgiveRefusal(e); if (r) { stale.reload = r.reload; throw new Error(r.text); } throw e; }
    });
    if (ok === undefined) { if (stale.reload) await trust.reload(); askFocus(l.id, here); return; }
    setSaid(forgivenMessage(l, t));
    await trust.reload();
    askFocus(l.id, [...here, "button.tl-tick"]);
  };
  // Round two hundred and seventy-four: the dialog shows only what its own press says, so an earlier press's refusal is cleared as
  // it opens; and one it said is cleared as it closes, so the ledger behind it does not say it a second time.
  const openDisconnect = (target: { id: string; name: string; from: string }) => { act.setError(undefined); setDisconnecting(target); };
  const disconnect = async (target: { id: string; name: string; from: string }) => {
    // Disconnect also strikes the agent's yeses for panes, so every line that names the agent is the person's own change.
    markMine([], [`id:${target.from}`, `who:${target.id}`]);
    const ok = await held(target.from, () => api.revokeAgent(target.id));
    if (ok === undefined) return;
    setDisconnecting(undefined);
    setSaid(`Disconnected ${target.name}. It has to ask before it connects again.`);
    toast(`${target.name} was disconnected`, SAID_HERE);
    // The dialog gives the focus back to its opener, which the reload may take away: the row's words, else its menu.
    await trust.reload();
    askFocus(target.from, [".tl-gone"]);
    reload();
  };
  // JSON comes from the host's own file where it has one (cut to the lines on screen); an older host's comes from the lines here.
  const exportShown = async (ext: "json" | "csv") => {
    const at = Date.now();
    const lines = shown;
    let text = ext === "csv" ? exportCsv(lines) : exportJson(lines, at);
    if (ext === "json" && fromHost) {
      const file = await api.trustExport().catch(() => null);
      if (file) text = exportHostJson(file, lines);
    }
    downloadText(exportName(at, ext), text, ext === "json" ? "application/json" : "text/csv");
    setSaid(`Exported ${lines.length} ${lines.length === 1 ? "line" : "lines"}. Inputs and previews are never in the file.`);
  };
  // Round two hundred and twenty-nine: open every Details this search found its words in, and put the keyboard on the first such
  // row (the button goes once they are open, and the summary line, a live region, says they are).
  const openDetailOnly = () => {
    const among = shown.filter((l) => detailOnly.has(l.id)).map((l) => l.id);
    setOpenedFor(searchKey);
    setShut({ q: "", ids: new Set() });
    if (among.length) askFocus(among[0], [], { among, onRow: true });
  };
  // Round two hundred and seventy-seven: `l` when the row's menu opened them, which says so in the status line and puts the keyboard
  // on them; hiding them from the menu leaves the keyboard on the menu's button, where the menu gives it back.
  const toggleDetails = (id: string, l?: TrustLine) => {
    const open = detailsOpen(id);
    if (l && !open) { setSaid(detailsOpenSaid(l)); askFocus(id, [".tl-details"]); }
    setDetails((d) => { const n = new Set(d); if (open) n.delete(id); else n.add(id); return n; });
    if (detailOnly.has(id)) setShut((x) => {
      const ids = new Set(x.q === searchKey ? x.ids : []);
      if (open) ids.add(id); else ids.delete(id);
      return { q: searchKey, ids };
    });
  };
  // Renew on a line the leash took back to asking is the proposal card (spec 6.12): focus moves to it in the strip.
  const focusCard = (id: string) => {
    const el = document.getElementById(leashCardId(id));
    el?.scrollIntoView?.({ block: "nearest" });
    el?.focus();
  };
  const menuFor = (l: TrustLine) => {
    const items: { text: string; icon?: string; danger?: boolean; run: () => void }[] = [];
    if (wasShortened(l, now) && proposalFor(l, now)) items.push({ text: "Renew", icon: "refresh", run: () => focusCard(l.id) });
    // A line that ended, or ended while struck, shows Renew as its button, so the menu doesn't offer it twice.
    if (renewable(l) && l.status === "expiring") items.push({ text: "Renew", icon: "refresh", run: () => void startRenew(l) });
    const target = disconnectTarget(l);
    // A guest's connection line has Disconnect as its own button, so the menu doesn't offer it twice.
    if (target && !isConnectionLine(l)) items.push({ text: `Disconnect ${target.name}`, icon: "logout", danger: true, run: () => openDisconnect({ ...target, from: l.id }) });
    items.push({ text: detailsOpen(l.id) ? "Hide details" : "Details", icon: "info", run: () => toggleDetails(l.id, l) });
    return items;
  };

  // Round two hundred and eighty-three: what a row shows that is worked out against `now` or the other lines, worked out here on
  // every draw, so a row (`LedgerRow`) is drawn again only when it or what it shows changes; and the row's presses, reached through
  // one ref that always holds this draw's, so a row that is not drawn again still presses with the ledger's current state.
  const rowTimed = (l: TrustLine): RowTimed => {
    const lr = leashRow(l, now);
    const ended = (l.status === "revoked" && expiredWhileStruck(l, now)) || l.status === "expired";
    return {
      end: endText(l, now), shortened: wasShortened(l, now), ended, renewable: ended && renewable(l), leashLevel: lr?.level, leashLabel: lr?.label, leashEnds: lr?.ends, leashBecause: lr?.because,
    };
  };
  const rowActs: RowActs = {
    strike: (l, when) => void strike(l, when), restore: (l) => void restore(l), startRenew: (l) => void startRenew(l), renew,
    keep: (l) => void keepLegacy([l], "row"), forgive: (l, t) => void forgive(l, t), openDisconnect, openReplay, menuFor,
    startEnding: (l) => setEnding(l.id),
    cancelEnding: (l) => { setEnding(undefined); askFocus(l.id, [".tl-strike"]); },
    cancelRenew: (l) => { const from = renewing?.from; setRenewing(undefined); askFocus(l.id, [".tl-renew-btn"], backTo(from)); },
    escapeDetails: (l) => { toggleDetails(l.id); askFocus(l.id, []); },
  };
  const acts = useRef(rowActs);
  acts.current = rowActs;

  const yeses = all.filter((l) => l.decision === "allow");
  // Legacy yeses: the host gives them an end in place, limits and all (TRUST-HOST.md Part 6).
  const legacy = fromHost ? all.filter(isLegacyLine) : [];
  // Spec 6.11 "Expiring": a banner when a yes that can be renewed here ends within 3 days.
  const expiring = yeses.filter((l) => l.status === "expiring" && renewable(l));
  const expiringSoon = expiring.length;
  // Round two hundred and forty-four: the line the banner's Renew opens, the one that ends first.
  const soonest = soonestToRenew(expiring, shown);
  // Round two hundred and forty-seven: with no lasting yes, the agent's mode alone decides what asks first (spec 6.11 Empty).
  const modeLink = (
    <Button size="sm" class="tl-mode" onClick={() => (openMode ? openMode() : openAgentMode(bar.current))}>{MODE_BUTTON}</Button>
  );
  return (
    <SettingGroup id={forApp ? undefined : "trust"} title={forApp ? undefined : "Trust"}
      sub={forApp ? undefined : "Every lasting yes, where it applies and when it ends. Strike one and the agent asks again next time."}>
      <div class="tl-bar" ref={bar}>
        <Segmented label="Show" value={view} onChange={pickView} items={[{ value: "yes", label: "Yeses" }, { value: "blocks", label: "Blocks" }]} />
        <Field ariaLabel="Search the ledger" value={query} onInput={typeQuery} placeholder="Search" icon="search" />
        <Select ariaLabel="Sort" value={sortBy} onChange={pickSort} options={sortOptions(fromHost)} />
        {sources.length > 0 && <Select ariaLabel="Source" value={source} onChange={pickSource} options={sources} />}
        {canAdd && (
          <span ref={(el) => { addRef.current = el?.querySelector("button") ?? null; }}>
            <Button size="sm" icon="plus" expanded={adding} disabled={adding} onClick={() => { setRenewing(undefined); setAdding(true); }}>Add a line</Button>
          </span>
        )}
        <ExportMenu disabled={shown.length === 0 || failed} onPick={(ext) => void exportShown(ext)} />
      </div>
      {adding && canAdd && (
        <AddLine onCancel={closeAdd} onMaking={(sentence) => markMine([], [`s:${sentence}`])}
          onMissing={() => { setNoLines(true); setAdding(false); setSaid("This version of Mini can't make lines here yet."); }}
          onMade={(sentence) => { closeAdd(); setSaid(`Made: ${sentence}.`); toast("Line made", SAID_HERE); void trust.reload(); reload(); }} />
      )}
      {failed && (
        <div class="tl-load-failed" ref={failBox}>
          <ErrorState error={trust.error ?? rulesFailed?.error ?? ""} cause={trust.error ? trust.cause : rulesFailed?.cause} onRetry={() => void retryLoad()} title={LOAD_FAILED_TITLE} safe={LOAD_FAILED_SAFE} />
        </div>
      )}
      <div class="tl-summary-row">
        <div class="tl-summary muted" aria-hidden="true">{summaryText}</div>
        <div class="tl-summary-said sr-only" aria-live="polite" aria-atomic="true">{heard}</div>
        <div class="tl-elsewhere-said sr-only" aria-live="polite" aria-atomic="true">{emptyHeard}</div>
        {searching && manyInDetails && <Button size="sm" class="tl-open-details" onClick={openDetailOnly}>{DETAILS_OPEN_BUTTON}</Button>}
      </div>
      {view === "yes" && !readFailed && yeses.some(showsNoEnd) && (
        <div class="tl-banner" role="note">
          <span>{!fromHost
            ? "Some yeses show no end date. They were made before yeses had an end, or Mini can't read the end yet. Still right? Strike any you don't need."
            : legacy.length
              ? `Some yeses were made before yeses had an end date. Still right? Give them ${LEGACY_KEEP_DAYS} days, or strike any you don't need. Nothing changes until you do.`
              : "Some yeses were made before yeses had an end date. Still right? Strike any you don't need."}</span>
          {legacy.length > 0 && <Button size="sm" class="tl-keep-all" disabled={act.busy} onClick={() => void keepLegacy(legacy, "banner")}>Give them {LEGACY_KEEP_DAYS} days</Button>}
        </div>
      )}
      {view === "yes" && soonest && (
        <div class="tl-banner" role="note">
          <span>{expiringText(expiringSoon)}</span>
          <Button size="sm" class="tl-renew-soon" disabled={act.busy} label={renewSoonLabel(soonest, now)} title={renewSoonLabel(soonest, now)}
            onClick={() => renewSoonest(soonest)}>Renew</Button>
        </div>
      )}
      {fromHost && (
        <LeashStrip lines={all} surface="ledger" now={now}
          onAnswered={(text) => { markMine(all.filter((l) => proposalFor(l, Date.now()))); setSaid(text); refreshed(); }} onStale={() => void trust.reload()} />
      )}
      {listLoading ? <Loading rows={2} /> : shown.length === 0 ? (
        // Round two hundred and fifty: with the read failed, an empty list proves nothing, so the summary line's words stand alone.
        failed && !query && source === "all" ? null
        : view === "yes" && !query && source === "all"
          ? forApp
            ? <Empty icon="shield" title={appEmptyTitle(forApp.name)} sub={APP_EMPTY_SUB} action={modeLink} />
            : <Empty icon="shield" title="No lasting yeses" sub="Everything that can change something outside Mini asks first." action={modeLink} />
          : source !== "all"
            ? (
              <div class="tl-elsewhere">
                <span class="muted" aria-hidden="true">{emptyText}</span>
                <Button size="sm" onClick={showAllSources}>{SOURCE_ALL_BUTTON}</Button>
              </div>
            )
          : elsewhere
            ? (
              <div class="tl-elsewhere">
                <span class="muted" aria-hidden="true">{emptyText}</span>
                <Button size="sm" onClick={() => showElsewhere(elsewhere)}>{searchElsewhereButton(elsewhere)}</Button>
              </div>
            )
            : <div class="muted" style={{ padding: "var(--sp-3) 0" }}>{query ? "Nothing matches." : "No blocks."}</div>
      ) : (
        <div class="tl-groups" onFocusIn={allDrawn ? undefined : enterList} onKeyDown={allDrawn ? undefined : tabInList}>
          {drawnGroups.map((g) => (
            <section key={g.who} aria-label={g.who}>
              <h4 class="tl-who">{g.who} <span class="muted">{groupCount(g.lines)}</span></h4>
              <ul class="tl-list">
                {g.drawn.map((l) => {
                  const open = detailsOpen(l.id);
                  return (
                    <LedgerRow key={l.id} l={l} rowId={rowIdOf(l.id)} timed={rowTimed(l)} now={now} lit={lit === l.id || areaLit.has(l.id)} busy={act.busy}
                      details={open} query={open ? searchKey : ""} renewing={renewing?.id === l.id ? renewing.preview : undefined} ending={ending === l.id}
                      used={sortBy === "used"} replay={replayLab} layer={!!forApp} acts={acts} />
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {view === "yes" && fromHost && !query && source === "all" && !forApp && (
        <section class="tl-static" aria-label="Pi">
          <h4 class="tl-who">Pi</h4>
          <ul class="tl-list"><li class="tl-row static"><div class="tl-main"><div class="tl-sentence">{PI_ROW}</div></div></li></ul>
        </section>
      )}
      <StatusLine said={said} />
      <div class="muted" style={{ fontSize: textPx(12) }}>A struck yes can be restored for {STRUCK_DAYS} days{fromHost ? "" : " from this computer"}.</div>
      {/* While Disconnect asks, a refusal is said by its dialog alone, not again by the ledger behind it. */}
      <ErrorNote error={disconnecting ? undefined : act.error} />
      {disconnecting && (
        <ConfirmDialog title={`Disconnect ${disconnecting.name}?`} sub="Its token stops working at once, and its yeses for panes are struck." confirm="Disconnect" danger busy={act.busy} error={act.error}
          onClose={() => { setDisconnecting(undefined); act.setError(undefined); }} onConfirm={() => void disconnect(disconnecting)}>
          <div style={{ fontSize: "var(--fs-body)" }}>It can connect again, but it has to ask you first.</div>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}

/** Round two hundred and eighty-three: a row's words that are worked out against `now` or the other lines (see `rowTimed`). */
interface RowTimed {
  end: string; shortened: boolean; ended: boolean; renewable: boolean;
  leashLevel?: LeashLevel; leashLabel?: string; leashEnds?: string; leashBecause?: string;
}
/** A row's presses: the ledger's own, as it holds them on its latest draw (see `rowActs`). */
interface RowActs {
  strike: (l: TrustLine, when?: TrustRevokeBody["when"]) => void; restore: (l: TrustLine) => void; startRenew: (l: TrustLine) => void;
  renew: (l: TrustLine, confirm?: string) => Promise<string | undefined>; keep: (l: TrustLine) => void; forgive: (l: TrustLine, t: LeashTick) => void;
  openDisconnect: (target: { id: string; name: string; from: string }) => void; openReplay: (run: string) => void;
  menuFor: (l: TrustLine) => { text: string; icon?: string; danger?: boolean; run: () => void }[];
  startEnding: (l: TrustLine) => void; cancelEnding: (l: TrustLine) => void; cancelRenew: (l: TrustLine) => void; escapeDetails: (l: TrustLine) => void;
}
interface RowProps {
  l: TrustLine; rowId: string; timed: RowTimed; now: number; lit: boolean; busy: boolean;
  /** Whether its Details are open, and the search they are lit for (empty when they are shut, so typing leaves a shut row alone). */
  details: boolean; query: string;
  /** The host's preview while this row's renewal is open. */
  renewing?: TrustRenewPreview; ending: boolean; used: boolean; replay: boolean; layer: boolean;
  acts: { readonly current: RowActs };
}
const sameTimed = (a: RowTimed, b: RowTimed): boolean => a.end === b.end && a.shortened === b.shortened && a.ended === b.ended && a.renewable === b.renewable
  && a.leashLevel === b.leashLevel && a.leashLabel === b.leashLabel && a.leashEnds === b.leashEnds && a.leashBecause === b.leashBecause;
/**
 * Whether a row would draw the same: every prop the same, its timed words the same, and `now` only where the row reads it itself
 * (open Details, an open renewal). So a draw of the ledger that changes nothing on a row (the status line, a count said after a
 * pause in typing, another row's press, a key typed that keeps it listed) leaves it alone.
 */
const sameRow = (a: RowProps, b: RowProps): boolean => a.l === b.l && a.rowId === b.rowId && sameTimed(a.timed, b.timed) && a.lit === b.lit && a.busy === b.busy
  && a.details === b.details && a.query === b.query && a.renewing === b.renewing && a.ending === b.ending && a.used === b.used && a.replay === b.replay
  && a.layer === b.layer && a.acts === b.acts && (a.now === b.now || !(b.details || b.renewing));

/**
 * Round two hundred and eighty-three: one line of the ledger, drawn as the ledger drew it inline before. With 300 lines and more,
 * the ledger drew every row again on each of its draws (three as it first opens, one per key typed), so a row is now drawn again
 * only when what it shows changes (`sameRow`), and its menu's items are worked out only when the menu opens.
 */
const LedgerRow = memo(function LedgerRow({ l, rowId, timed, now, lit, busy, details, query, renewing, ending, used, replay, layer, acts }: RowProps) {
  const target = disconnectTarget(l);
  const runs = replay ? replayRuns(l) : [];
  const ticks = rewindTicks(l);
  return (
    <li id={rowId} tabIndex={-1} class={`tl-row ${l.status}${l.locked ? " locked" : ""}${timed.shortened ? " shortened" : ""}${lit ? " lit" : ""}`}>
      <div class="tl-main">
        <div class="tl-sentence" id={`${rowId}-sentence`}>{l.sentence}</div>
        {timed.leashLevel && (
          <div class="tl-leash">
            <LeashBeads level={timed.leashLevel} />
            <span>{timed.leashLabel}</span>
            {timed.leashEnds && <span class="tl-leash-ends">{timed.leashEnds}</span>}
          </div>
        )}
        {timed.leashBecause && <div class="tl-because">{timed.leashBecause}</div>}
        {ticks.length > 0 && (
          <div class="tl-ticks" role="group" aria-label={rowControlLabel("Rewinds", l)}>
            <span class="muted">Rewinds</span>
            {ticks.map((t) => t.forgiven
              ? <span key={t.at} class="tl-tick forgiven" role="img" tabIndex={-1} data-tick={t.at} aria-label={tickLabel(t)} title={tickLabel(t)} />
              : <button key={t.at} type="button" class="tl-tick" data-tick={t.at} aria-label={rowControlLabel(tickLabel(t), l)} title={tickLabel(t)} disabled={busy} onClick={() => acts.current.forgive(l, t)} />)}
            {runs.map((r) => (
              <Button key={r.run} size="sm" kind="ghost" icon="agent" class="tl-replay" label={rowControlLabel(replayRunLabel(r, runs.length > 1), l)} title="Opens the chat in the Agent at that run. Nothing is rewound or changed."
                onClick={() => acts.current.openReplay(r.run)}>{replayRunLabel(r, runs.length > 1)}</Button>
            ))}
          </div>
        )}
        <div class="tl-chips">
          <span class="tl-chip">{sourceChip(l)}</span>
          {scopeChips(l).map((c, i) => <span key={i} class="tl-chip" title={c.title}>{c.text}</span>)}
          <span class="tl-chip">{l.whereLabel}</span>
          <span class="tl-chip">{givenText(l)}</span>
          {used && <span class="tl-chip tl-used">{usedText(l)}</span>}
          <span class={`tl-chip end ${endTone(l)}`}>{timed.end}</span>
        </div>
        {details && (() => { const hits = new Set(detailHits(l, query, now)); return (
          <LineDetails label={`Details: ${l.sentence}`} layer={layer} onEscape={() => acts.current.escapeDetails(l)}>
            {detailRows(l, now).map(([k, v]) => <div key={k} class={hits.has(k) ? "hit" : undefined}><dt>{k}</dt><dd>{v}</dd></div>)}
          </LineDetails>
        ); })()}
        {renewing && (
          <RenewLine key={`${l.id}:${renewing.sentence}`} preview={renewing} now={now} busy={busy} line={`${rowId}-sentence`} layer={layer}
            onRenew={(confirm) => acts.current.renew(l, confirm)} onCancel={() => acts.current.cancelRenew(l)} />
        )}
      </div>
      <div class="tl-act">
        {l.locked ? <span class="tl-lock" title={`Set by ${l.locked.orgName}`}><Icon name="lock" size={13} /> Set by {l.locked.orgName}</span>
          : isHarnessLine(l) && l.fromHost ? (
            // Struck, or ended with its conversation (listed with `?include=ended`): nothing to strike.
            l.status === "revoked" || l.status === "expired" ? <span class="muted tl-gone" tabIndex={-1}>It will ask again.</span>
              : ending ? <EndChoices busy={busy} line={`${rowId}-sentence`} layer={layer} onPick={(when) => acts.current.strike(l, when)} onCancel={() => acts.current.cancelEnding(l)} />
              : l.decision === "allow" ? <Button size="sm" class="tl-strike" label={rowControlLabel("Strike", l)} disabled={busy} onClick={() => acts.current.startEnding(l)}>Strike</Button>
              : null)
          // A guest's connection (TRUST-HOST.md Part 5): its strike is Disconnect, asked once, and it can't be restored.
          : isConnectionLine(l) && l.fromHost ? (
            l.status === "revoked" ? <span class="muted tl-gone" tabIndex={-1}>It will ask to connect again.</span>
              : target ? <Button size="sm" label={rowControlLabel("Disconnect", l)} disabled={busy} onClick={() => acts.current.openDisconnect({ ...target, from: l.id })}>Disconnect</Button>
              : null)
          // A vouch record (Stain): one send that has happened. Forget is its strike, and it can't come back.
          : l.source === "vouch" && l.fromHost ? (
            l.status === "revoked" ? <span class="muted tl-gone" tabIndex={-1}>Forgotten. It was for one send.</span>
              : <Button size="sm" class="tl-forget" label={rowControlLabel("Forget", l)} disabled={busy} onClick={() => acts.current.strike(l)}>Forget</Button>)
          : l.revocable !== "now" ? null
          : renewing ? null
          : timed.ended
            ? (timed.renewable ? <Button size="sm" class="tl-renew-btn" label={rowControlLabel("Renew", l)} disabled={busy} onClick={() => acts.current.startRenew(l)}>Renew</Button> : <span class="muted tl-gone" tabIndex={-1}>It will ask again.</span>)
          : l.status === "revoked" ? <Button size="sm" class="tl-restore" label={rowControlLabel("Restore", l)} disabled={busy} onClick={() => acts.current.restore(l)}>Restore</Button>
          : canStrike(l) ? <>
            {isLegacyLine(l) && <Button size="sm" class="tl-keep" label={rowControlLabel(`Keep ${LEGACY_KEEP_DAYS} days`, l)} disabled={busy} onClick={() => acts.current.keep(l)}>Keep {LEGACY_KEEP_DAYS} days</Button>}
            <Button size="sm" class="tl-strike" label={rowControlLabel("Strike", l)} disabled={busy} onClick={() => acts.current.strike(l)}>Strike</Button>
          </>
          : null}
        {!l.locked && <RowMenu label={`More for: ${l.sentence}`} items={() => acts.current.menuFor(l)} />}
      </div>
    </li>
  );
}, sameRow);

/** "Export lines" (spec 6.10): the lines on screen saved as a `mini-trust.v1` JSON file or as CSV. */
function ExportMenu({ disabled, onPick }: { disabled: boolean; onPick: (ext: "json" | "csv") => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  const pick = (ext: "json" | "csv") => { setAt(undefined); onPick(ext); };
  return (
    <>
      <Button size="sm" icon="download" haspopup="menu" expanded={!!at} disabled={disabled}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>Export lines</Button>
      {at && (
        <Popover x={at.x} y={at.y} width={200} label="Export lines" onClose={() => setAt(undefined)}>
          <MenuItem icon="download" onClick={() => pick("json")}>As JSON</MenuItem>
          <MenuItem icon="download" onClick={() => pick("csv")}>As CSV</MenuItem>
        </Popover>
      )}
    </>
  );
}

/**
 * Round two hundred and seventy-four: inside the pane's sheet (a dialog), an open renewal or choice of ends is a layer of its own:
 * the dialog hears Escape before the row does (its keys are heard first, on the way down), so Escape closed the whole sheet with
 * the renewal in it. As a layer on top of it, Escape now closes only the renewal (Cancel's own step), and the next one the sheet.
 * In Settings the row's own Escape stays as it was, so an Escape pressed elsewhere on the page never closes it.
 */
function useEscapeLayer(ref: { current: HTMLElement | null }, on: boolean | undefined, onEscape: () => void): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useFocusScope(ref, { onEscape: on ? () => latest.current() : undefined, autofocus: false, restore: false });
}

/**
 * Round two hundred and seventy-seven: a row's Details. It takes the keyboard from script only (the row's menu puts it here as it
 * opens them), and Escape while it has the keyboard hides them, the keyboard back on the row's menu (`onEscape`). Inside the pane's
 * sheet (`layer`) that Escape is a layer above the sheet only while the keyboard is in the Details, so an Escape anywhere else
 * still closes the sheet, and open Details never stand between the person and closing it.
 */
function LineDetails({ label, layer, onEscape, children }: { label: string; layer: boolean; onEscape: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDListElement>(null);
  const [inside, setInside] = useState(false);
  return (
    <dl ref={ref} class="tl-details" aria-label={label} tabIndex={-1} onFocus={() => setInside(true)} onBlur={() => setInside(false)}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onEscape(); } }}>
      {layer && inside && <EscapeWhileIn at={ref} onEscape={onEscape} />}
      {children}
    </dl>
  );
}
/** The Escape layer of `LineDetails` in the pane's sheet, mounted only while the keyboard is in them. Draws nothing. */
function EscapeWhileIn({ at, onEscape }: { at: { current: HTMLElement | null }; onEscape: () => void }): null {
  useEscapeLayer(at, true, onEscape);
  return null;
}

/**
 * Renewing a line in place (TRUST-HOST.md Part 6): the host's end, and for a line only the ledger may make (a send, pay, delete,
 * share or install, a high-risk line, a capped payment) its sentence typed back, exactly as in "Add a line". Any other line is
 * one confirm. Esc or Cancel keeps the line as it was.
 */
function RenewLine({ preview, now, busy, onRenew, onCancel, line, layer }: {
  preview: TrustRenewPreview; now: number; busy: boolean; onRenew: (confirm?: string) => Promise<string | undefined>; onCancel: () => void;
  /** Round two hundred and seventy-four: the id of the row's sentence, which the group is described by, so it names its line. */
  line?: string;
  /** Inside the pane's sheet: Escape closes this renewal first, not the sheet around it (see `useEscapeLayer`). */
  layer?: boolean;
}) {
  const [typed, setTyped] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEscapeLayer(ref, layer, onCancel);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("input, button")?.focus(); }, []);
  const days = renewDaysTo(preview.expiresAt, now);
  const matches = typedBack(typed, preview.sentence);
  const go = () => { if (!preview.needsConfirm || matches) void onRenew(preview.needsConfirm ? typed.trim() : undefined); };
  return (
    <div class="tl-renew-line" ref={ref} role="group" aria-label="Renew this line" aria-describedby={line} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      {preview.needsConfirm ? <>
        <div class="tl-add-sentence">{preview.sentence}</div>
        <Field label="Type the sentence above to confirm" value={typed} onInput={setTyped} invalid={!!typed && !matches}
          hint={typed && !matches ? "It must read exactly like the sentence." : undefined} onEnter={go} />
      </> : <div class="muted">The same line, its limits and its uses kept, for {days} {days === 1 ? "day" : "days"} more.</div>}
      <div class="tl-renew">
        <Button size="sm" kind="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={busy || (preview.needsConfirm && !matches)} onClick={go}>
          {preview.needsConfirm ? preview.sentence : `Renew for ${days} ${days === 1 ? "day" : "days"}`}
        </Button>
      </div>
    </div>
  );
}

/**
 * Striking a harness line (TRUST-HOST.md Part 3): Mini ends the agent, after this turn (the default, focused) or now. Esc or
 * Cancel keeps the line.
 */
function EndChoices({ busy, onPick, onCancel, line, layer }: {
  busy: boolean; onPick: (when: TrustRevokeBody["when"]) => void; onCancel: () => void; line?: string; layer?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEscapeLayer(ref, layer, onCancel);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("button")?.focus(); }, []);
  return (
    <div class="tl-end" ref={ref} role="group" aria-label="End the agent" aria-describedby={line} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      {HARNESS_ENDS.map((c, i) => (
        <Button key={c.when} size="sm" kind={i === 0 ? "primary" : undefined} disabled={busy} onClick={() => onPick(c.when)}>{c.label}</Button>
      ))}
      <Button size="sm" kind="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
  );
}

const RISK_ITEMS: { value: Risk; label: string }[] = [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }];
type FieldName = "action" | "where" | "amount" | "currency";

/**
 * "Add a line" (spec 6.8): every field typed out, the host's sentence shown (`POST /api/v1/trust/lines/preview`, debounced),
 * and the line made only once the person has typed the sentence back exactly. The confirm button reads the sentence back.
 */
function AddLine({ onCancel, onMade, onMissing, onMaking }: {
  onCancel: () => void; onMade: (sentence: string) => void; onMissing: () => void;
  /** Round two hundred and forty-one: the line about to be made, so its arrival is not said as a change made elsewhere. */
  onMaking?: (sentence: string) => void;
}) {
  const [f, setF] = useState<LineForm>(() => emptyLineForm());
  const [kindSet, setKindSet] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [preview, setPreview] = useState<{ key: string; sentence: string; expiresAt: number | null } | undefined>();
  const [previewErr, setPreviewErr] = useState("");
  const [typed, setTyped] = useState("");
  const act = useAction();
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("button, input, select")?.focus(); }, []);

  const set = (p: Partial<LineForm>, field?: FieldName) => { setF((x) => ({ ...x, ...p })); if (field) setTouched((t) => ({ ...t, [field]: true })); };
  const risk = lineRisk(f.kind, f.risk);
  const ends = lineEnds(risk);
  const end = lineEnd(f);
  const problems = lineProblems(f);
  const draft = lineDraft(f);
  const key = draft ? JSON.stringify(draft) : "";

  useEffect(() => {
    setPreviewErr("");
    if (!draft) { setPreview(undefined); return; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const p = await api.previewTrustLine(draft);
        if (!live) return;
        if (p === null) { onMissing(); return; }
        setPreview({ key, sentence: p.sentence, expiresAt: p.expiresAt ?? null });
      } catch (e) {
        if (live) { setPreview(undefined); setPreviewErr(lineRefusal(e) ?? humanError(e)); }
      }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [key]);

  const current = preview && preview.key === key ? preview : undefined;
  const matches = typedBack(typed, current?.sentence);
  const make = async () => {
    if (!draft || !current || !matches) return;
    const got: { sentence?: string } = {};
    onMaking?.(current.sentence);
    const made = await act.run(async () => {
      try { return await api.createTrustLine({ ...draft, confirm: typed.trim() }); }
      catch (e) {
        // The host's own sentence on a mismatch (TRUST-HOST.md Part 2): show it, and let the person type it again.
        got.sentence = mismatchSentence(e);
        const plain = lineRefusal(e); throw plain ? new Error(plain) : e;
      }
    });
    if (made !== undefined) { onMade(current.sentence); return; }
    if (got.sentence) { setPreview({ key, sentence: got.sentence, expiresAt: current.expiresAt }); setTyped(""); }
  };
  const err = (k: FieldName) => (touched[k] ? problems[k] : undefined);
  const endsOn = current?.expiresAt ? new Date(current.expiresAt).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : undefined;

  return (
    <fieldset class="tl-add" ref={ref} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <legend class="tl-add-head">Add a line</legend>
      <div class="muted tl-add-sub">The only way to make a high-risk yes, a capped payment or a low-risk yes with no end. Type it all out.</div>
      <div class="tl-add-grid">
        <div>
          <div class="lbl">Who</div>
          <Segmented label="Who" value={f.who} onChange={(who) => set({ who })} items={[{ value: "agent", label: "The agent" }, { value: "external", label: "External guests" }]} />
        </div>
        <Field label="Action" mono value={f.action} placeholder="mail.send.v1" error={err("action")}
          onInput={(action) => set({ action, ...(kindSet ? {} : { kind: guessKind(action) }) }, "action")} />
        <Select label="Kind" value={f.kind} options={LINE_KIND_OPTIONS} onChange={(kind: ActionKind) => { setKindSet(true); set({ kind }); }} />
        <Field label="Place" value={f.where} placeholder="northwind.example or ~/Projects" error={err("where")}
          hint={EXACT_KINDS.includes(f.kind) || risk === "high" ? "Required for this kind and risk." : "Leave empty for anywhere."}
          onInput={(where) => set({ where }, "where")} />
        <div>
          <div class="lbl">Risk</div>
          <Segmented label="Risk" value={f.risk} onChange={(r) => set({ risk: r })} items={RISK_ITEMS} />
          {risk !== f.risk && <div class="hint">{KIND_TITLE[f.kind]} is {RISK_WORD[risk].toLowerCase()} at least.</div>}
        </div>
        {f.kind === "pay" && (
          <div class="tl-add-pay">
            <Field label="Most it may pay" value={f.amount} placeholder="50" error={err("amount")} onInput={(amount) => set({ amount }, "amount")} />
            <Field label="Currency" value={f.currency} placeholder="GBP" width={96} error={err("currency")} onInput={(currency) => set({ currency }, "currency")} />
          </div>
        )}
      </div>
      <div>
        <div class="lbl" id="tl-add-end">Ends</div>
        <div class="tl-add-chips" role="radiogroup" aria-labelledby="tl-add-end">
          {ends.choices.map((c) => (
            <button key={String(c)} type="button" role="radio" aria-checked={c === end} class={`tl-pick${c === end ? " on" : ""}`} onClick={() => set({ end: c })}>{endLabel(c)}</button>
          ))}
        </div>
      </div>
      <div class="tl-add-sentence" aria-live="polite">
        {current ? <>{current.sentence}{endsOn ? <span class="muted"> Ends {endsOn}.</span> : current.expiresAt === null ? <span class="muted"> It has no end.</span> : null}</>
          : previewErr ? null : draft ? <span class="muted">Writing the sentence…</span>
          : <span class="muted">{Object.keys(touched).length ? `Still needed: ${Object.values(problems).join(" ")}` : "Fill in the fields to see the line as one sentence."}</span>}
      </div>
      {previewErr && <div class="tl-add-err" role="alert">{previewErr}</div>}
      {current && (
        <Field label="Type the sentence above to confirm" value={typed} onInput={setTyped} invalid={!!typed && !matches}
          hint={typed && !matches ? "It must read exactly like the sentence." : undefined} onEnter={() => void make()} />
      )}
      <div class="tl-add-row">
        <Button onClick={onCancel} disabled={act.busy}>Cancel</Button>
        <Button kind="primary" disabled={!current || !matches || act.busy} onClick={() => void make()}>{current?.sentence ?? "Make this line"}</Button>
      </div>
      <ErrorNote error={act.error} />
    </fieldset>
  );
}

/** The kind an action id reads as, until the person picks one. */
const guessKind = (action: string): ActionKind => {
  const k = kindOf({ kind: "action", action: action.replace(/\*/g, ""), detail: {} } as Parameters<typeof kindOf>[0]);
  return k === "connect" || k === "update" ? "other" : k;
};
