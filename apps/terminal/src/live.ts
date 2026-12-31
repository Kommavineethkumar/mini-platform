// One xterm.js instance bound to one host PTY session. Output arrives as binary frames over the PTY websocket (see
// ptylink.ts for the flow control that keeps a flood from burying the webview); keystrokes go back the same way.
import { focusOrFirstKey } from "@mini/kit/src/firstKey";
import type { AfterFail } from "./afterFailBar";
import type { AfterPull } from "./afterPullBar";
import type { ServerNow } from "./serverLine";
import { outputText } from "./cmdStatus";
import { FitAddon } from "@xterm/addon-fit";
import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal, type IMarker } from "@xterm/xterm";
import type { PaneNow } from "./callType";
import { copilotView, type CopilotView } from "./copilot";
import { dragLabel, readDropped, type Dropped, type ShellKind } from "./drop";
import { CopilotOverlay, type CellGeometry } from "./copilotOverlay";
import { leaveGhost } from "@mini/kit";
import { columns, readLine, SecretCovers } from "./coverSecrets";
import { maskedText } from "./secretCover";
import type { HighlightLayer } from "./highlights/layer";
import { LatestPill } from "./latest";
import { isSecretPrompt } from "./history";
import { pasteChord, shortcutFor, shortcutLabel, type Shortcut } from "./keys";
import { LastCommand } from "./lastCommand";
import type { Tell } from "./sameChat";
import { PromptLine } from "./promptLine";
import type { RerunNow } from "./rerun";
import { SessionLog } from "./sessionLog";
import { StickyCommand } from "./stickyCommand";
import { type FirstLine, isAnswer } from "./desk/firstLine";
import { LineTracker } from "./linetrack";
import { needsPasteConfirm, sanitizePaste } from "./paste";
import { attachRenderer, probeGl, type GlProbe, type RendererDeps, type RendererHandle, type RendererKind } from "./renderer";
import { lastLines } from "./sessions";
import { xtermOptions, type OsKind, type TermSettings } from "./settings";
import type { Rect } from "./layout";
import { AskPill, pillPlace } from "./askPill";
import { CommandMarks, findFileLinks, jumpTarget, parseOsc133, parseOsc7, type FileLink } from "./shellint";
import { findColors } from "./theme";
import { shownTheme, themeIsDark, xtermTheme } from "./themes/registry";
import type { CloseReason, PtyLink } from "./ptylink";
import { CutStart } from "./pictures/format";
import { TermPictures } from "./pictures/session";

export const invalidFindRegex = (regex: boolean, query: string) => {
  if (!regex || !query) return false;
  try { new RegExp(query); return false; } catch { return true; }
};

export interface LiveHooks {
  onSelection(text: string): void;
  onContextMenu(x: number, y: number): void;
  onAskAgent(): void;
  onCopied(ok: boolean): void;
  onExit(code: number | null, id: string): void;
  /** Open the find bar. */
  onFind(): void;
  /** Move to the next (1) or previous (-1) match of the current search. */
  onFindStep(dir: 1 | -1): void;
  /** Font zoom: 1 bigger, -1 smaller, 0 back to the default. */
  onZoom(step: 1 | -1 | 0): void;
  /** Ask the person before pasting this text; resolve true to paste. */
  onConfirmPaste(text: string, valid: () => boolean): Promise<boolean>;
  capturePasteScope?(id: string): () => boolean;
  /** A link was activated (Cmd/Ctrl-click). */
  onLink(uri: string): void;
  onRenderer?(kind: RendererKind, reason: string): void;
  onFindResults?(index: number, count: number, id: string): void;
  /** Open the command history picker. */
  onHistory?(): void;
  /** Labs, Co-pilot terminal: the person's own command history in Terminal, newest first (suggestions only; never sent anywhere). */
  copilotHistory?(): readonly string[];
  /**
   * A line was typed and submitted in this session (never from a full-screen program or an echo-off prompt). `atPrompt`: the
   * shell marks its prompts (OSC 133) and was at one, not running a command, so the line went to the shell itself.
   */
  onCommand?(line: string, id: string, atPrompt: boolean): void;
  /** Any other app shortcut pressed inside the terminal (tabs, splits, prompt jumps, ...). */
  onShortcut?(sc: Shortcut): void;
  /** Keystrokes typed into this session (for broadcast input to the other panes of the tab). */
  onInput?(data: string, id: string): void;
  /** Something was typed into this session or it printed output: the program in its foreground may have changed. */
  onActivity?(id: string): void;
  /** The pane was clicked or focused (it becomes the tab's focused pane). */
  onFocus?(id: string): void;
  /** Whether the selection pill may show (the Agent app is not known to be missing). Defaults to yes. */
  askAvailable?(): boolean;
  /** Shell integration: the folder (OSC 7), the title (OSC 0/2), a finished command (OSC 133 D), a bell. */
  onCwd?(cwd: string, id: string): void;
  onTitle?(title: string, id: string): void;
  onCommandDone?(exitCode: number | null, id: string, readBack?: boolean): void;
  /** Shell integration: a command started running (OSC 133 C). `readBack` for both: it was on the screen this window opened with, so it is not known when. */
  onCommandStart?(id: string, readBack?: boolean): void;
  onBell?(id: string): void;
  /** A `path:line` link was activated (Cmd/Ctrl-click); `cwd` is the folder the shell was in. */
  onFileLink?(link: FileLink, cwd: string, id: string): void;
  /** A picture in this session was pressed, or its menu was asked for at a place on screen. */
  onPicture?(id: string, picture: number, menu?: { x: number; y: number }): void;
  /** Labs, Drop files to paste paths: something was dropped on this pane. Only names and URLs were read, never a file's contents. */
  onDropped?(drop: Dropped, id: string): void;
  /** Labs, Commands in this session and Errors you can open: a session's command log changed. */
  onLogChange?(id?: string): void;
  /** Labs, What to do after a command fails: its Run again and Ask the Agent were pressed in this session. */
  onRunAgain?(id: string): void;
  /** Another app opened this session for this very command, to run it (task.ts). */
  openedFor?(id: string, command: string | null): boolean;
  /** Run only the tests that failed again: the runner's own command for them, in the folder they ran in. */
  onRunOnly?(id: string, command: string, cwd: string): void;
  /** Put this command at the prompt, for the person to start. */
  onPutNext?(id: string, command: string, cwd: string): void;
  /** How its shell reads a line, for a folder's name in a command. */
  shellOf?(id: string): ShellKind;
  onAskLast?(id: string): void;
  /** ... and its words, which go to where the command started. */
  onShowLast?(id: string): void;
  /** That line came or went. */
  onAfterLine?(): void;
  /** The chat that waits for the command that ended last here (sameChat.ts). */
  tellOf?(id: string): Tell | null;
  /** Open (or close) the list of the errors of the last command. */
  onListErrors?(): void;
  /** Living seams (labs): a paste from the clipboard (not a drop, a snippet or a history entry) reached this session's shell. */
  onPasted?(text: string, id: string): void;
}

export interface LiveOptions {
  dark: boolean;
  settings: TermSettings;
  os: OsKind;
  hooks: LiveHooks;
  /** Theme of this session when its profile picks one (themes/registry.ts), else the setting's. */
  scheme?: string;
  /** The folder the session started in, until the shell reports one (OSC 7). */
  cwd?: string;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* sandboxed iframes may refuse: fall back to a user-gesture copy */ }
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.appendChild(ta);
  const prev = document.activeElement as HTMLElement | null;
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove(); prev?.focus?.();
  return ok;
}

/** Trailing-edge debounce with a ceiling, so a long drag-resize still refits every `maxWait` ms. */
export function debounce(fn: () => void, wait: number, maxWait = wait * 4) {
  let t: ReturnType<typeof setTimeout> | null = null;
  let first = 0;
  const run = () => { if (t) clearTimeout(t); t = null; first = 0; fn(); };
  const call = () => {
    const now = Date.now();
    if (!first) first = now;
    if (t) clearTimeout(t);
    t = setTimeout(run, Math.max(0, Math.min(wait, first + maxWait - now)));
  };
  call.cancel = () => { if (t) clearTimeout(t); t = null; first = 0; };
  call.flush = () => { if (t) run(); };
  return call;
}

/** The last `n` lines of a buffer as text, reading only what is needed (not the whole scrollback). `joined`: a line that is longer than the terminal is wide is one line, as it was printed. */
export function bufferTail(buf: { length: number; getLine(i: number): { isWrapped?: boolean; translateToString(trim?: boolean): string } | undefined }, n: number, joined = false): string {
  let end = buf.length;
  while (end > 0 && !(buf.getLine(end - 1)?.translateToString(true) ?? "").length) end--;
  let start = Math.max(0, end - n);
  while (joined && start > 0 && buf.getLine(start)?.isWrapped) start--;
  const out: string[] = [];
  for (let i = start; i < end; i++) {
    const row = buf.getLine(i), text = row?.translateToString(!(joined && i + 1 < end && buf.getLine(i + 1)?.isWrapped)) ?? "";
    if (joined && row?.isWrapped && out.length) out[out.length - 1] += text; else out.push(text);
  }
  return lastLines(out.join("\n"), n);
}

/** A web address in the output: the web-links addon's own pattern, and with it a pair of brackets inside the address (`/wiki/Rust_(language)`), where the addon stops. The star of bold Markdown after it is not of it. */
const WEB_ADDRESS = /(?:https?|HTTPS?):\/\/(?:[^\s"'!*(){}|\\^<>`]|\([^\s"'!*(){}|\\^<>`]*\))*(?:[^\s"':,.!?*{}|\\^~[\]`()<>]|\([^\s"'!*(){}|\\^<>`]*\))/;

let webglMod: Promise<typeof import("@xterm/addon-webgl")> | null = null;
const loadWebgl = () => (webglMod ??= import("@xterm/addon-webgl"));
let searchMod: Promise<typeof import("@xterm/addon-search")> | null = null;
const loadSearch = () => (searchMod ??= import("@xterm/addon-search"));

/** The line after a failure (Labs): loaded with its switch, and in the tests from the start, which look right after a command. */
let afterFailMod: typeof import("./afterFailBar") | null = null;
const loadAfterFail = async () => { afterFailMod ??= await import("./afterFailBar"); };
if ((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test") void loadAfterFail();
let afterPullMod: typeof import("./afterPullBar") | null = null;

const realDeps: RendererDeps = {
  probe: (() => { let v: GlProbe | null = null; return () => (v ??= probeGl()); })(),
  createAddon: async () => { const { WebglAddon } = await loadWebgl(); return new WebglAddon(); },
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Can this webview give a 2D canvas? xterm's ruler throws without one (a test's DOM has none). */
let draws: boolean | null = null;
const canDraw = (): boolean => {
  if (draws === null) { try { draws = !!document.createElement("canvas").getContext("2d"); } catch { draws = false; } }
  return draws;
};

/** Reattach backoff: first retry after 250 ms, doubling up to a 4 s cap. */
export const RETRY_FIRST_MS = 250;
export const RETRY_MAX_MS = 4000;
/** An attempt that has neither opened nor closed by now is given up on and counted as a failure. */
export const ATTEMPT_TIMEOUT_MS = 10_000;
/** A reattached link that has delivered no data this long after opening has nothing to replay. */
export const REPLAY_GRACE_MS = 250;
/** Keys typed before the first socket is open are held up to these limits; past either one, none of them is sent. */
export const TYPE_AHEAD_MAX_BYTES = 64 * 1024;
export const TYPE_AHEAD_MAX_FRAMES = 1024;
const utf8 = new TextEncoder();

export interface ReconnectHooks {
  /** A new link to the same session (not yet open). */
  open(): PtyLink;
  /** Whether the host still lists the session. Rejects when the host cannot be asked (unreachable). */
  exists(): Promise<boolean>;
  /** The connection to a live link was lost; waiting to retry. */
  lost(): void;
  /** A new link has opened: swap it in. */
  attach(link: PtyLink): void;
  /** The host answered and the session is no longer there: stop for good. */
  gone(): void;
}

/**
 * Keeps one session's connection alive: when the live link is lost (not ended) it opens a replacement, one attempt at a
 * time, backing off between failures. A browser WebSocket cannot read the status of a refused upgrade, so after a failed
 * attempt it asks the host's session list: listed means "retry", absent means "gone", unanswered means "unreachable".
 */
export class Reconnector {
  private delay = RETRY_FIRST_MS;
  private stopped = false;
  private current: PtyLink | null = null;
  private offClose: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private abandon: ReturnType<typeof setTimeout> | null = null;
  private attempt: PtyLink | null = null;
  private checking = false;
  private checkTimer: ReturnType<typeof setTimeout> | null = null;
  /** Access taken back (accessTaken.ts): no retry and no attempt until `resume`. */
  private paused = false;

  constructor(private readonly h: ReconnectHooks) {}

  /** Watch the live link; a loss that is not an exit starts the retries. */
  watch(link: PtyLink): void {
    this.offClose?.();
    this.current = link;
    this.offClose = link.onClose((reason: CloseReason) => {
      if (this.stopped || this.current !== link || reason === "exit") return;
      this.offClose?.(); this.offClose = null; this.current = null;
      // A link that carried traffic was a real connection: the next loss starts over from the short delay.
      if (link.messages > 0) this.delay = RETRY_FIRST_MS;
      this.h.lost();
      this.schedule();
    });
  }

  stop(): void {
    this.stopped = true;
    this.offClose?.(); this.offClose = null; this.current = null;
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    if (this.abandon !== null) { clearTimeout(this.abandon); this.abandon = null; }
    if (this.checkTimer !== null) { clearTimeout(this.checkTimer); this.checkTimer = null; }
    const a = this.attempt; this.attempt = null;
    if (a) { try { a.close(); } catch { /* ignore */ } }
  }

  /**
   * The person took the Terminal's shells back: stop watching the live link (it is about to be closed on purpose), drop any
   * retry or attempt in flight, and open nothing until `resume`. Unlike `stop`, the session is not given up on.
   */
  pause(): void {
    if (this.stopped || this.paused) return;
    this.paused = true;
    this.offClose?.(); this.offClose = null; this.current = null;
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    if (this.abandon !== null) { clearTimeout(this.abandon); this.abandon = null; }
    const a = this.attempt; this.attempt = null;
    if (a) { try { a.close(); } catch { /* ignore */ } }
  }

  /** Access came back: reconnect to the same session from the short delay (the host sends what it printed meanwhile). */
  resume(): void {
    if (this.stopped || !this.paused) return;
    this.paused = false;
    this.delay = RETRY_FIRST_MS;
    this.h.lost();
    this.schedule();
  }

  private schedule(): void {
    if (this.stopped || this.paused || this.timer !== null || this.attempt || this.checking) return;
    const wait = this.delay;
    this.delay = Math.min(wait * 2, RETRY_MAX_MS);
    this.timer = setTimeout(() => { this.timer = null; this.try(); }, wait);
  }

  private try(): void {
    if (this.stopped || this.paused || this.attempt) return;
    const link = this.h.open();
    this.attempt = link;
    let settled = false;
    const finish = (): boolean => {
      if (settled) return false;
      settled = true;
      if (this.abandon !== null) { clearTimeout(this.abandon); this.abandon = null; }
      if (this.attempt === link) this.attempt = null;
      return true;
    };
    const failed = (): void => { if (finish() && !this.stopped && !this.paused) void this.check(); };
    const off = link.onClose(failed);
    this.abandon = setTimeout(() => { this.abandon = null; if (!settled) { failed(); try { link.close(); } catch { /* ignore */ } } }, ATTEMPT_TIMEOUT_MS);
    link.ready.then(() => {
      if (!finish()) return;
      off();
      if (this.stopped || this.paused) { try { link.close(); } catch { /* ignore */ } return; }
      this.h.attach(link);
      this.watch(link);
    }, failed);
  }

  private async check(): Promise<void> {
    this.checking = true;
    let listed = true;
    try {
      listed = await Promise.race([
        this.h.exists(),
        new Promise<boolean>((res) => { this.checkTimer = setTimeout(() => res(true), ATTEMPT_TIMEOUT_MS); }),
      ]);
    } catch { listed = true; }
    if (this.checkTimer !== null) { clearTimeout(this.checkTimer); this.checkTimer = null; }
    this.checking = false;
    if (this.stopped || this.paused) return;
    if (!listed) { this.stop(); this.h.gone(); return; }
    this.schedule();
  }
}

/**
 * What xterm says back by itself when a program asks it something: where the cursor is, what it is, a colour, a mode, a setting, and
 * that it got or lost the keyboard. All of it, and nothing a person types but Shift+F3, which reads as a cursor's place.
 */
// eslint-disable-next-line no-control-regex
const ANSWERS = /^(?:\x1b\[[?>=]?[\d;]*(?:\$y|[cnRtu])|\x1b\[[IO]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;

/** How far up and down the rows of one line are read for a file's place. */
const LINK_ROWS = 10;

/** Where the pointer is, for a program that asked to be told: a place in this pane and in no other. */
// eslint-disable-next-line no-control-regex
const POINTER = /^(?:\x1b\[<\d+;\d+;\d+[Mm])+$/;
// eslint-disable-next-line no-control-regex
const PASTED = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;

/** Hears what the terminal receives, for a recording (replay/). Never what is typed. */
export interface OutputTap { output(bytes: Uint8Array): void; wipe(): void; resized(cols: number, rows: number): void; over(why: "ended" | "closed"): void }

export class LiveSession {
  readonly term: Terminal;
  /** While this session is recorded. */
  tap: OutputTap | null = null;
  readonly fit = new FitAddon();
  search: SearchAddon | null = null;
  readonly el: HTMLDivElement;
  readonly renderer: RendererHandle;
  id = "";
  conn: PtyLink | null = null;
  /** The shell stopped. The host's list may say so before its last output is here (App.tsx). */
  ended = false;
  /** ... and the screen says it (`finish`). */
  private over = false;
  exitCode: number | null = null;
  private disposed = false;
  private searchReady: Promise<SearchAddon | null> | null = null;
  private findGeneration = 0;
  /** The look for matches in new output that waits for the end of a drag. */
  private lookLater: (() => void) | null = null;
  private offs: (() => void)[] = [];
  /** Stream position handed to xterm so far (`null`: nothing yet, or the host gives no positions). It belongs to the session, not to a link. */
  private at: number | null = null;
  /** Where a replacement link should ask the host to continue from. */
  get resumeAt(): number | null { return this.at; }
  /** Listeners on the current link only; replaced when the session reattaches. */
  private connOffs: (() => void)[] = [];
  private reconnector: Reconnector | null = null;
  private offline = false;
  /** The host lost this session while the link to it was down (Mini started again): the screen is all that is left of it. */
  private lostAway = false;
  /** No link to the session now, or none ever again. */
  get away(): boolean { return this.offline || this.lostAway; }
  /** The host does not know the session any more. What it printed stays on screen. */
  overWhileAway(): void { this.lostAway = true; this.finish(null, "This session ended while disconnected."); }
  /** The reattached link whose replay is still being waited for; the only link that may end the offline state. */
  private settling: { link: PtyLink; grace: ReturnType<typeof setTimeout> | null } | null = null;
  private notice: HTMLDivElement | null = null;
  /**
   * What the person typed before the first socket opened (the pane takes the keyboard before `bind`, and a socket takes a
   * moment to open). `null` once that socket has opened or failed: from then on keys are sent as typed, or dropped while
   * disconnected. `frames` is `null` once too much was typed; the rest is dropped as well, so no part of a line is sent.
   */
  private ahead: { frames: (string | Uint8Array)[] | null; bytes: number } | null = { frames: [], bytes: 0 };
  private settings: TermSettings;
  private visible = false;
  private dark: boolean;
  /** Its profile's theme; none when it goes along with the setting. */
  private scheme: string | undefined;
  private tracker = new LineTracker();
  /** Shell integration state: prompt marks (lines follow scrollback trimming), exit codes, the folder. */
  readonly marks = new CommandMarks();
  private prompts: IMarker[] = [];
  /** Where the running or last finished command's output starts (OSC 133 C) and ends (D); they follow scrollback trimming. */
  private outStart: IMarker | null = null;
  private outEnd: IMarker | null = null;
  /** The column the output ended in: the next prompt is drawn from there. */
  private outEndCol = 0;
  cwd: string;
  /** Where the shell went to another folder, and the one it left. Oldest first. */
  private moves: { mark: IMarker; from: string }[] = [];
  readonly scheduleFit: ReturnType<typeof debounce>;
  /** Labs, Co-pilot terminal: what the overlay shows now (null: nothing), and the overlay itself. */
  private copilot: CopilotView | null = null;
  private copilotUi: CopilotOverlay;
  private askPill: AskPill;
  private dragging = false;
  /** Nothing but spaces is selected, or the find bar made the selection: neither is worth asking the agent about. */
  private blankSelection = false;
  private foundSelection = false;
  /** That selection is a match of what is in the find box now (not the last one found before "No results"). */
  private litMatch = false;
  /** The document is listening for the end of a drag. */
  private upHeard = false;
  /** Labs, Drop files to paste paths: the cue shown while something is dragged over the pane. */
  private dropCue: HTMLDivElement | null = null;
  /** The way back to the newest output while the pane is scrolled back (latest.ts). */
  private latest: LatestPill;

  /** Labs: this session's commands (sessionLog.ts) and the pinned one (stickyCommand.tsx). Null while no lab needs them. */
  log: SessionLog | null = null;
  private sticky: StickyCommand | null = null;
  /** The last command, for Run the last command again and Ask the Agent about it. Always there: it adds no mark of its own. */
  readonly last: LastCommand;
  private readonly promptLine = new PromptLine();
  /** Labs, What to do after a command fails: the line at the foot of the pane. */
  private afterFail: AfterFail | null = null;
  /** Labs, What came in after a pull: the same place, when nothing failed. */
  private afterPull: AfterPull | null = null;
  /** The errors of the command that keeps running (serverErrors.ts), as servers.tsx tells them. */
  errorsNow: ServerNow | null = null;
  serverSaid(now: ServerNow | null): void { this.errorsNow = now; this.afterFail?.server(now); }
  /** The person's highlights on this screen (highlights/runtime.ts puts them there), and the colours they are made from. */
  highlights: HighlightLayer | null = null;
  get colours() { return xtermTheme(this.themeId, this.dark); }
  /** Labs, Cover secrets on screen: the blocks (coverSecrets.ts), and whether the person switched them off in this session. */
  private covers: SecretCovers | null = null;
  private uncovered = false;
  /** Pictures in the terminal (pictures/session.ts), and the filter for a replay that starts in the middle of one. */
  pictures: TermPictures | null = null;
  private readonly cut = new CutStart();
  /** xterm is reading what this session printed before. The questions in it were for another day: an answer would be typed at the prompt. */
  private rereading = false;

  constructor(host: HTMLElement, private o: LiveOptions) {
    this.settings = o.settings;
    this.dark = o.dark;
    this.scheme = o.scheme;
    this.cwd = o.cwd ?? "";
    this.el = document.createElement("div");
    // Laid out but invisible while xterm measures its cells; `hide()` later takes it out of rendering altogether.
    this.el.className = "pane-term boot";
    host.appendChild(this.el);
    this.paintGround();
    this.term = new Terminal({
      ...xtermOptions(o.settings, o.os),
      theme: this.theme(),
      allowProposedApi: true,
      rightClickSelectsWord: false,
      allowTransparency: false,
      // A link whose words a program chose (OSC 8). xterm's own way asks in a system box and opens a window past Mini, on a plain press.
      // The words can say anything, so the address is said under the pointer.
      linkHandler: {
        activate: (e, uri) => { if (o.os === "mac" ? e.metaKey : e.ctrlKey) o.hooks.onLink(uri); },
        hover: (_e, uri) => { this.el.title = uri; },
        leave: () => { this.el.title = ""; },
      },
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = "11";
    this.term.loadAddon(new WebLinksAddon((e, uri) => { if (o.os === "mac" ? e.metaKey : e.ctrlKey) o.hooks.onLink(uri); }, { urlRegex: WEB_ADDRESS }));
    this.term.open(this.el);
    // Tab goes to the shell, so the way out is said where a screen reader reads the terminal's own field.
    this.term.textarea?.setAttribute("aria-description", `Tab goes to the shell. ${shortcutLabel("leave", o.os)} leaves the terminal.`);
    // The strip the scroll bar already has: with a width set, xterm draws the find matches and failed commands on it.
    if (canDraw()) this.term.options.overviewRuler = { width: 14 };
    this.copilotUi = new CopilotOverlay(this.el);
    this.askPill = new AskPill(this.el, () => o.hooks.onAskAgent());
    this.latest = new LatestPill(this.el, this.term, () => { if (this.id) this.o.hooks.onFocus?.(this.id); this.term.focus(); });
    this.last = new LastCommand(this.term, () => this.cwd);
    this.shellIntegration();
    this.syncCommandLabs();
    this.syncCovers();
    this.syncPictures();
    this.syncAfterFail();
    this.syncAfterPull();
    this.renderer = attachRenderer(this.term, o.settings.renderer, realDeps, { suspended: true }); // the GL context is taken in show()
    this.renderer.onChange((k, why) => { this.el.dataset.renderer = k; o.hooks.onRenderer?.(k, why); });
    this.term.attachCustomKeyEventHandler((e) => this.key(e));
    const input = this.term.onData((data) => {
      // For the program in this pane alone: not typed by anyone, so not for the other panes of the tab, nor for the history.
      if (ANSWERS.test(data) || POINTER.test(data)) { if (!this.rereading && !this.offline && !this.ended) this.conn?.send(data); return; }
      this.input(data);
    });
    const binary = this.term.onBinary((data) => this.input(Uint8Array.from(data, (c) => c.charCodeAt(0))));
    this.offs.push(() => input.dispose(), () => binary.dispose());
    const sel = this.term.onSelectionChange(() => { const text = this.term.getSelection(); this.blankSelection = !text.trim(); o.hooks.onSelection(text); this.refreshAskPill(); });
    const pillOffs = [this.term.onScroll(() => this.refreshAskPill()), this.term.onResize(() => this.refreshAskPill())];
    this.offs.push(() => sel.dispose(), () => pillOffs.forEach((d) => { d.dispose(); }));
    // The co-pilot follows the screen: the shell's echo (a parsed write), the cursor, scrolling and resizing.
    const cp = () => this.refreshCopilot();
    const cpOffs = [this.term.onWriteParsed(cp), this.term.onCursorMove(cp), this.term.onScroll(cp), this.term.onResize(cp)];
    this.offs.push(() => cpOffs.forEach((d) => { d.dispose(); }));
    // The last output before a quiet moment (a first prompt, a command's last line) gets the second draw too: see `repaint`.
    const settled = debounce(() => this.repaint(), 80);
    const quiet = this.term.onWriteParsed(() => { if (this.visible && this.renderer.kind === "webgl") settled(); });
    this.offs.push(() => quiet.dispose(), () => settled.cancel());
    this.scheduleFit = debounce(() => this.safeFit(), 60, 250);
    this.el.addEventListener("contextmenu", this.ctx);
    this.el.addEventListener("paste", this.onPaste, true);
    this.el.addEventListener("mousedown", this.onDown);
    this.el.addEventListener("focusin", this.saySize);
    // Capture, so xterm's hidden textarea never takes a dropped text as typed input.
    this.el.addEventListener("dragenter", this.onDragOver, true);
    this.el.addEventListener("dragover", this.onDragOver, true);
    this.el.addEventListener("dragleave", this.onDragLeave, true);
    this.el.addEventListener("drop", this.onDrop, true);
    this.el.classList.remove("boot");
    this.el.classList.add("hidden");
  }

  private onDown = (e: MouseEvent) => {
    // Only a left press starts a selection drag; the release may land outside the pane, so it is heard on the document.
    if (e.button === 0) {
      this.dragging = true;
      this.setFound(false);
      this.upHeard = true;
      document.addEventListener("mouseup", this.onMouseUp, true);
    }
    if (this.id) this.o.hooks.onFocus?.(this.id);
  };

  /** The "Ask the agent" pill follows the selection, and waits for the drag to end before it appears. */
  refreshAskPill(): void {
    const g = this.cellGeometry();
    const show = !this.dragging && !this.disposed && this.visible && g && !this.blankSelection && !this.foundSelection && this.term.hasSelection() && (this.o.hooks.askAvailable?.() ?? true);
    const sel = show ? this.term.getSelectionPosition() : undefined;
    this.askPill.render(show && g ? pillPlace(sel, { ...g, cols: this.term.cols, viewportY: this.term.buffer.active.viewportY }) : null);
  }

  /** Make or drop the command log and the pinned line, as the Labs settings say. Off, neither exists and no mark is kept. */
  private syncCommandLabs(): void {
    const { labsCommandList, labsStickyCommand, labsOpenErrors, labsLocalSite, labsOutputFilter, labsSetups, labsSayIt, labsSessionNote, labsAtWork } = this.settings;
    if (!(labsCommandList || labsStickyCommand || labsOpenErrors || labsLocalSite || labsOutputFilter || labsSetups || labsSayIt || labsSessionNote || labsAtWork)) {
      this.sticky?.dispose(); this.sticky = null;
      this.log?.dispose(); this.log = null;
      return;
    }
    this.log ??= new SessionLog(this.term, { cwd: () => this.cwd, changed: () => { this.sticky?.schedule(); this.o.hooks.onLogChange?.(this.id); } });
    const log = this.log;
    log.errors = labsOpenErrors;
    log.localSites = labsLocalSite || labsAtWork;
    if (labsStickyCommand) this.sticky ??= new StickyCommand(this.el, this.term, log, () => { if (this.id) this.o.hooks.onFocus?.(this.id); this.term.focus(); }, () => this.covering);
    else { this.sticky?.dispose(); this.sticky = null; }
    this.o.hooks.onLogChange?.();
  }

  private syncAfterFail(): void {
    if (!this.settings.labsAfterFail) { this.afterFail?.dispose(); this.afterFail = null; return; }
    // The switch may have gone off, or the pane, by the time the code is here.
    if (!afterFailMod) { void loadAfterFail().then(() => { if (!this.disposed) this.syncAfterFail(); }, () => { /* asked for again with the next session or setting */ }); return; }
    const h = this.o.hooks;
    this.afterFail ??= new afterFailMod.AfterFail(this.el, this.term, this.last, {
      covering: () => this.covering,
      canAsk: () => h.askAvailable?.() ?? true,
      went: () => h.onFocus?.(this.id),
      open: (link, cwd) => h.onFileLink?.(link, cwd, this.id),
      ask: () => h.onAskLast?.(this.id),
      tell: () => h.tellOf?.(this.id) ?? null,
      again: () => h.onRunAgain?.(this.id),
      openedFor: (command) => h.openedFor?.(this.id, command) ?? false,
      only: (command, cwd) => h.onRunOnly?.(this.id, command, cwd),
      put: (command, cwd) => h.onPutNext?.(this.id, command, cwd),
      list: () => (this.settings.labsOpenErrors && h.onListErrors ? () => h.onListErrors?.() : null),
      moved: () => { this.refreshCopilot(); this.refreshAskPill(); },
      start: () => h.onShowLast?.(this.id),
      other: () => this.afterPull?.says ?? false,
      session: () => this.id,
      shown: () => { h.onLogChange?.(); h.onAfterLine?.(); },
    });
    if (this.errorsNow) this.afterFail.server(this.errorsNow);
    this.afterFail.schedule();
  }
  private syncAfterPull(): void {
    if (!this.settings.labsAfterPull) { this.afterPull?.dispose(); this.afterPull = null; return; }
    if (!afterPullMod) { void import("./afterPullBar").then((m) => { afterPullMod = m; if (!this.disposed) this.syncAfterPull(); }, () => { /* asked for again with the next session or setting */ }); return; }
    const h = this.o.hooks;
    this.afterPull ??= new afterPullMod.AfterPull(this.el, this.term, this.last, {
      shell: () => h.shellOf?.(this.id) ?? (this.o.os === "win" ? "powershell" : "posix"),
      went: () => h.onFocus?.(this.id),
      put: (command, cwd) => h.onPutNext?.(this.id, command, cwd),
      failed: () => this.afterFail?.saysFailed ?? false,
      first: () => this.afterFail?.clear(),
      moved: () => { this.refreshCopilot(); this.refreshAskPill(); },
    });
  }
  /** The line after a failure is on screen and says that it failed. */
  get failureInLine(): boolean { return this.afterFail?.saysFailed ?? false; }
  /** The line after a failure offers its errors, so the tab bar does not count them a second time. */
  get errorsInLine(): boolean { return this.afterFail?.offersErrors ?? false; }

  private syncCovers(): void {
    if (!this.settings.labsCoverSecrets) this.uncovered = false; // turned on again, it covers again
    if (this.settings.labsCoverSecrets && !this.uncovered) this.covers ??= new SecretCovers(this.el, this.term);
    else { this.covers?.dispose(); this.covers = null; }
    this.sticky?.schedule();
    this.afterFail?.schedule();
  }
  private syncPictures(): void {
    if (!this.settings.pictures) { this.pictures?.dispose(); this.pictures = null; return; }
    this.pictures ??= new TermPictures(this.el, this.term, {
      open: (n) => this.o.hooks.onPicture?.(this.id, n),
      menu: (n, x, y) => this.o.hooks.onPicture?.(this.id, n, { x, y }),
    });
  }
  /** Are secrets covered in this session now? */
  get covering(): boolean { return this.covers !== null; }
  /** Cover them, or stop, in this session until it closes. */
  coverSecrets(on: boolean): void { this.uncovered = !on; this.syncCovers(); }

  /** OSC 133 marks, OSC 7 folders, titles, bells and `path:line` links. */
  private shellIntegration(): void {
    const t = this.term, h = this.o.hooks;
    const osc133 = t.parser.registerOscHandler(133, (data) => {
      const m = parseOsc133(data);
      if (!m) return false;
      const buf = t.buffer.active;
      const line = buf.baseY + buf.cursorY;
      if (m.kind === "promptStart" && this.settings.commandMarks) {
        const mk = t.registerMarker(0);
        if (mk) { this.prompts.push(mk); mk.onDispose(() => { this.prompts = this.prompts.filter((x) => x !== mk); }); }
        if (this.prompts.length > 1000) this.prompts.shift()?.dispose();
      }
      const done = this.marks.feed(m, line);
      if (m.kind === "commandExecuted") {
        this.outStart?.dispose(); this.outEnd?.dispose();
        this.outStart = t.registerMarker(0) ?? null; this.outEnd = null;
        // A replayed screen (reattach) repeats old marks: they say nothing about when a command ran.
        if (!this.settling) h.onCommandStart?.(this.id, this.last.late);
      }
      if (done && this.outStart && !this.outEnd) { this.outEnd = t.registerMarker(0) ?? null; this.outEndCol = t.buffer.active.cursorX; }
      if (m.kind === "promptStart") this.promptLine.prompt();
      this.last.mark(m, m.kind === "commandExecuted" ? this.outStart : this.outEnd);
      this.afterFail?.changed();
      this.afterPull?.changed();
      if (done) {
        h.onCommandDone?.(done.exitCode, this.id, this.last.late);
        if (this.settings.commandMarks && done.exitCode !== null && done.exitCode !== 0) this.flagFailure();
      }
      return true;
    });
    const named = t.parser.registerOscHandler(7771, (data) => { this.last.told(data); return false; });
    const osc7 = t.parser.registerOscHandler(7, (data) => {
      const cwd = parseOsc7(data);
      if (cwd) {
        const mark = cwd !== this.cwd && this.cwd ? t.registerMarker(0) : undefined;
        if (mark) this.moves = [...this.moves.filter((m) => !m.mark.isDisposed), { mark, from: this.cwd }].slice(-200);
        this.cwd = cwd; h.onCwd?.(cwd, this.id);
      }
      return false; // the host tracks it too
    });
    const title = t.onTitleChange((x) => h.onTitle?.(x, this.id));
    const bell = t.onBell(() => { h.onBell?.(this.id); this.el.classList.add("bell"); setTimeout(() => this.el.classList.remove("bell"), 400); });
    const links = t.registerLinkProvider({
      provideLinks: (y, cb) => {
        if (!this.settings.fileLinks) { cb(undefined); return; }
        const buf = t.buffer.active, row = y - 1;
        // A long path goes on in the next row, most of all in a split: the rows of one line are read as one.
        let top = row;
        while (top > Math.max(0, row - LINK_ROWS) && buf.getLine(top)?.isWrapped) top--;
        const { text, starts } = readLine(buf, top, Math.min(buf.length, row + LINK_ROWS + 1));
        const cwd = this.cwdAt(top), at = row - top, from = starts[at] ?? 0, to = starts[at + 1] ?? text.length;
        const found = findFileLinks(text, { windows: this.o.os === "win", cwd }).filter((f) => f.start < to && f.end > from);
        if (!found.length) { cb(undefined); return; }
        /** The column a letter of the line is in, and its row. A wide letter before it fills two columns. */
        const place = (i: number): { row: number; cols: readonly [number, number] } => {
          let k = starts.length - 1;
          while (k > 0 && (starts[k] ?? 0) > i) k--;
          const x = i - (starts[k] ?? 0);
          return { row: top + k, cols: columns(buf, top + k, x, x + 1, t.cols) ?? [x, x + 1] };
        };
        cb(found.map((f) => {
          const a = place(f.start), z = place(f.end - 1);
          return {
            range: { start: { x: a.cols[0] + 1, y: a.row + 1 }, end: { x: z.cols[1], y: z.row + 1 } },
            text: text.slice(f.start, f.end),
            decorations: { pointerCursor: true, underline: true },
            activate: (e: MouseEvent) => { if (this.o.os === "mac" ? e.metaKey : e.ctrlKey) h.onFileLink?.(f, cwd, this.id); },
          };
        }));
      },
    });
    this.offs.push(() => osc133.dispose(), () => named.dispose(), () => osc7.dispose(), () => title.dispose(), () => bell.dispose(), () => links.dispose());
  }

  /** A red mark in the overview ruler and the left margin at the prompt of the command that just failed. */
  private flagFailure(): void {
    const mk = this.prompts[this.prompts.length - 1];
    if (!mk || mk.isDisposed) return;
    const d = this.term.registerDecoration({ marker: mk, width: 1, overviewRulerOptions: { color: "#ff5f57", position: "left" } });
    d?.onRender((el) => el.classList.add("cmd-fail"));
  }

  /** Scroll to the previous (-1) or next (1) prompt. False when there is none that way. */
  jumpPrompt(dir: 1 | -1): boolean {
    const buf = this.term.buffer.active;
    const target = jumpTarget(this.prompts.filter((m) => !m.isDisposed).map((m) => m.line), buf.viewportY, dir);
    if (target === null) { if (dir === 1) this.term.scrollToBottom(); return false; }
    this.term.scrollToLine(target);
    return true;
  }

  /** Scroll to where the running or last command's output starts (the line before it is the command itself). */
  showLastCommand(): boolean {
    const a = this.outStart;
    if (!a || a.isDisposed || a.line < 0) return false;
    this.term.scrollToLine(Math.max(0, a.line - 1));
    return true;
  }

  /** The folder the shell was in when a row of the buffer was printed: a path in it is meant from there, wherever the shell went since. */
  cwdAt(row: number): string { return this.moves.find((m) => !m.mark.isDisposed && m.mark.line > row)?.from ?? this.cwd; }
  /** ... and the same for what is selected. */
  get cwdOfSelection(): string { const p = this.term.getSelectionPosition(); return p ? this.cwdAt(p.start.y) : this.cwd; }

  /** Has the shell sent OSC 133 marks (so prompt jumps work)? */
  get integrated(): boolean { return this.prompts.length > 0; }

  /** Position the pane inside the screen (fractions of it) and show whether it has the keyboard. */
  place(r: Rect | null, focused: boolean, gap = 0): void {
    const st = this.el.style;
    if (!r) { st.left = st.top = st.width = st.height = ""; this.el.classList.remove("split", "focused"); return; }
    const whole = r.x === 0 && r.y === 0 && r.w === 1 && r.h === 1;
    this.el.classList.toggle("split", !whole);
    this.el.classList.toggle("focused", focused && !whole);
    st.left = `calc(${r.x * 100}% + ${r.x > 0 ? gap : 0}px)`;
    st.top = `calc(${r.y * 100}% + ${r.y > 0 ? gap : 0}px)`;
    st.width = `calc(${r.w * 100}% - ${r.x > 0 ? gap : 0}px)`;
    st.height = `calc(${r.h * 100}% - ${r.y > 0 ? gap : 0}px)`;
    st.right = st.bottom = "auto";
  }

  /** The theme this session shows now: its profile's, the setting's, or the one being tried. */
  get themeId(): string { return shownTheme(this.scheme, this.dark); }

  /** Write raw input as if typed (broadcast from another pane, snippets). */
  type(data: string): void { if (this.ended || this.offline || !data) return; if (this.first) { this.first.keep(data, false); return; } this.touchPrompt(); if (this.conn?.send(data)) this.sent++; }

  /** What was typed or pasted in another pane of a tab whose panes type together. False: a paste of several lines that this one would run as they come. */
  along(data: string): boolean {
    const pasted = PASTED.exec(data)?.[1];
    if (pasted === undefined) { this.type(data); return true; }
    const bracketed = this.term.modes.bracketedPasteMode;
    if (needsPasteConfirm(pasted, { guard: this.settings.pasteGuard, bracketed })) return false;
    this.type(bracketed ? data : pasted);
    return true;
  }

  // ---- The last command (lastCommand.ts, rerun.ts)

  /** The cursor's row as it reads now, with the cursor's place in it. */
  private promptRow(): string {
    const buf = this.term.buffer.active;
    return buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? "";
  }
  private touchPrompt(): void { if (this.marks && !this.marks.running) this.promptLine.touch(this.promptRow()); }
  private ranAgain: { n: number; at: number } | null = null;

  /** How the pane stands for Run the last command again. */
  rerunNow(agent: boolean): RerunNow {
    return { ...this.callTypeNow(agent), typed: this.promptLine.typed(this.tracker.current, this.promptRow()), heard: this.integrated || this.last.log.heard, integration: this.settings.shellIntegration };
  }

  /** Type the last command and press Enter, in this session only. False when the same press was just made: the shell has not started it yet. */
  runAgain(command: string): boolean {
    const n = this.last.entry?.n ?? 0, now = Date.now();
    if (this.ranAgain?.n === n && now - this.ranAgain.at < 2000) return false;
    this.ranAgain = { n, at: now };
    this.type(`${command}\r`);
    return true;
  }

  // ---- Living seams (labs; seams.ts). A paste into this shell can be taken back out with Backspace on the person's press.

  /** How many times input went to the shell through any path; a seam landing is unchanged only while this is. */
  private sent = 0;

  /** How this session stands, for a seam landing (seams.ts `ShellNow`, without `front`, which the app knows). */
  /** The text the last finished command printed, or null when there is none or it has scrolled out of the buffer. */
  lastOutput(): string | null {
    const a = this.outStart, b = this.outEnd;
    if (!a || !b || a.isDisposed || b.isDisposed || a.line < 0 || b.line < a.line) return null;
    const buf = this.term.buffer.active, lines: string[] = [];
    for (let i = a.line; i <= b.line; i++) {
      const l = buf.getLine(i);
      if (!l) continue;
      // Its last row stops where the output did: the prompt after it is no output. Else keep the full width when the line wraps on.
      const text = i === b.line ? l.translateToString(false, 0, this.outEndCol) : l.translateToString(!buf.getLine(i + 1)?.isWrapped);
      if (l.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    const text = outputText(lines);
    return text ? text : null;
  }

  seamNow(): { accepting: boolean; fullscreen: boolean; running: boolean; secret: boolean; sent: number; link: unknown } {
    const buf = this.term.buffer.active;
    const prompt = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? "";
    return {
      accepting: this.accepting, fullscreen: buf.type === "alternate", running: this.marks.running || !!this.first,
      secret: isSecretPrompt(prompt), sent: this.sent, link: this.conn,
    };
  }

  /** Send keys to this shell only (never broadcast), followed like typing; returns whether they went. */
  seamKeys(data: string): boolean {
    if (!this.accepting || !data || this.first) return false;
    this.touchPrompt();
    if (!this.conn?.send(data)) return false;
    this.sent++;
    this.tracker.feed(data);
    return true;
  }

  /** Put one line at this shell's prompt as a paste (bracketed when the shell asked for it), never with Enter. */
  seamPaste(text: string): boolean {
    const clean = sanitizePaste(text);
    if (!clean || /[\r\n]/.test(clean)) return false;
    return this.seamKeys(this.term.modes.bracketedPasteMode ? `\x1b[200~${clean}\x1b[201~` : clean);
  }

  /** All of the scrollback as plain text (for export), each line as it was printed: not cut where the pane's edge was. Under a full-screen program it is still there. */
  fullText(): string { const buf = this.term.buffer.normal; return bufferTail(buf, buf.length, true); }

  private ctx = (e: MouseEvent) => { e.preventDefault(); this.o.hooks.onContextMenu(e.clientX, e.clientY); };

  private stopListeningForUp(): void {
    if (!this.upHeard) return;
    this.upHeard = false;
    document.removeEventListener("mouseup", this.onMouseUp, true);
  }

  private onMouseUp = () => {
    this.stopListeningForUp();
    this.dragging = false;
    const look = this.lookLater;
    this.lookLater = null;
    look?.();
    this.refreshAskPill();
    if (this.settings.copyOnSelect && this.term.hasSelection()) void this.copy(true);
  };

  /** Every paste (Cmd+V, the context menu, middle click) goes through here. */
  private onPaste = (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    e.preventDefault(); e.stopPropagation();
    void this.pasteText(text, this.pasteScope(), true);
  };

  // ---- Labs: Drop files to paste paths (drop.ts). The drop is read here and handed to the app, which pastes through `pasteText`.

  private onDragOver = (e: DragEvent) => {
    if (!this.settings.labsTermDrop || this.disposed) return;
    const label = dragLabel(e.dataTransfer);
    if (!label) return;
    e.preventDefault(); e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    this.showDropCue(label);
  };

  private onDragLeave = (e: DragEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && this.el.contains(to)) return;
    this.hideDropCue();
  };

  private onDrop = (e: DragEvent) => {
    this.hideDropCue();
    if (!this.settings.labsTermDrop || this.disposed || !dragLabel(e.dataTransfer)) return;
    e.preventDefault(); e.stopPropagation();
    this.o.hooks.onDropped?.(readDropped(e.dataTransfer), this.id);
  };

  private showDropCue(label: string): void {
    if (!this.dropCue) {
      const cue = document.createElement("div");
      cue.className = "drop-cue";
      cue.setAttribute("aria-hidden", "true");
      this.el.appendChild(cue);
      this.dropCue = cue;
    }
    if (this.dropCue.textContent !== label) this.dropCue.textContent = label;
  }

  private hideDropCue(): void { if (this.dropCue) leaveGhost(this.dropCue); this.dropCue?.remove(); this.dropCue = null; }

  /** Is the drop cue showing (tests)? */
  get dropCueLabel(): string | null { return this.dropCue?.textContent ?? null; }

  /** Can a paste reach the shell now (bound, connected and running)? */
  get accepting(): boolean { return Boolean(this.conn) && !this.disposed && !this.ended && !this.offline; }

  private pasteScope(): () => boolean {
    const currentPane = this.o.hooks.capturePasteScope?.(this.id);
    const conn = this.conn;
    return () => (currentPane?.() ?? true) && this.conn === conn && !this.disposed && !this.ended && !this.offline;
  }

  async pasteFromClipboard(read = () => navigator.clipboard.readText()): Promise<boolean> {
    const valid = this.pasteScope();
    return valid() && this.pasteText(await read(), valid, true);
  }

  /** `clipboard`: a paste from the clipboard, which Living seams reports (`onPasted`); a drop or a snippet is not one. */
  async pasteText(raw: string, valid = this.pasteScope(), clipboard = false): Promise<boolean> {
    if (!valid()) return false;
    const text = sanitizePaste(raw);
    if (!text) return false;
    const bracketed = this.term.modes.bracketedPasteMode;
    if (needsPasteConfirm(text, { guard: this.settings.pasteGuard, bracketed }) && !(await this.o.hooks.onConfirmPaste(text, valid))) return false;
    if (!valid()) return false;
    this.term.paste(text);
    if (clipboard) this.o.hooks.onPasted?.(text, this.id);
    return true;
  }

  private key(e: KeyboardEvent): boolean {
    if (pasteChord(e, this.o.os)) return false; // the webview's own paste follows, and `onPaste` takes it
    const sc = shortcutFor(e, this.o.os, this.term.hasSelection(), this.settings.labsCommandList, this.settings.labsSayIt, this.settings.labsScripts, this.settings.labsAtWork);
    if (!sc) return true;
    e.preventDefault();
    const h = this.o.hooks;
    switch (sc) {
      case "copy":
        void this.copy();
        // Plain Ctrl+C (Windows): the next one must reach the program, so the selection goes once it is copied.
        if (!e.shiftKey && this.o.os === "win") this.term.clearSelection();
        break;
      case "paste": void this.pasteFromClipboard().catch(() => {}); break;
      case "find": h.onFind(); break;
      case "findNext": h.onFindStep(1); break;
      case "findPrev": h.onFindStep(-1); break;
      case "clear": this.clear(); break;
      case "zoomIn": h.onZoom(1); break;
      case "zoomOut": h.onZoom(-1); break;
      case "zoomReset": h.onZoom(0); break;
      case "askAgent": h.onAskAgent(); break;
      case "history": h.onHistory?.(); break;
      // Held down, it would run the command again and again.
      case "runAgain": if (!e.repeat) h.onRunAgain?.(this.id); break;
      default: h.onShortcut?.(sc); break;
    }
    return false;
  }

  /**
   * Follow what is typed so submitted lines can be offered again (the history picker). Nothing is reported from a full-screen
   * program (vim, less: keys there are not commands) or when the cursor sits on an echo-off prompt such as "Password:".
   */
  private track(data: string): void {
    const lines = this.tracker.feed(data);
    if (!lines.length || !this.o.hooks.onCommand) return;
    const buf = this.term.buffer.active;
    if (buf.type === "alternate") return;
    const prompt = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? "";
    if (isSecretPrompt(prompt)) return;
    const atPrompt = this.integrated && !this.marks.running;
    for (const l of lines) this.o.hooks.onCommand(l, this.id, atPrompt);
  }

  /**
   * Insert a single-line history entry at the terminal cursor without submitting it. The shell reports its commands in its output, so
   * any program can report one: like a paste, it goes in without control characters, which could start it or end the paste early.
   */
  insert(text: string): void {
    const clean = sanitizePaste(text);
    if (this.ended || !clean) return;
    this.term.paste(clean);
    this.term.focus();
  }

  /** What the person has typed at the prompt, null when it can't be followed (setupsLab.tsx). */
  get typedNow(): string | null { return this.tracker.current; }

  /**
   * Copy as call (callType.ts): what this pane is doing now, for a `mini call` line Mini offers to type here. `agent` is the
   * view's word (it follows the host's agent recognition). Reads only; types nothing.
   */
  callTypeNow(agent: boolean): PaneNow {
    const buf = this.term.buffer.active;
    const prompt = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? "";
    const typed = this.tracker.current;
    return {
      exists: true,
      accepting: this.accepting,
      fullscreen: buf.type === "alternate",
      running: this.marks.running || !!this.first,
      agent,
      secret: isSecretPrompt(prompt),
      typed: typed === null || typed.length > 0,
    };
  }

  async copy(quiet = false): Promise<void> {
    const t = this.term.getSelection();
    if (!t) return;
    const ok = await copyToClipboard(t);
    if (!quiet || !ok) this.o.hooks.onCopied(ok);
  }

  /** Clear the screen and the scrollback, keeping the current prompt line. */
  clear(): void {
    // vim, less and top own the whole screen and don't draw it again by themselves: it would stay blank.
    if (this.term.buffer.active.type === "alternate") return;
    this.term.clear(); this.search?.clearDecorations(); if (this.log) this.o.hooks.onLogChange?.();
  }

  // ---- Labs: Co-pilot terminal (copilot.ts). Only reads the screen and the keys already typed; it never sends anything itself.

  /** What the co-pilot shows for this pane now, or null. */
  get copilotState(): CopilotView | null { return this.copilot; }

  /** Work out the view again from the screen and the followed line, and draw it. */
  refreshCopilot(): void {
    const v = this.computeCopilot();
    this.copilot = v;
    this.copilotUi.render(v, v ? this.cellGeometry() : null);
  }

  /** The text → would fill in now, checked against the screen at this moment; null when there is no ghost. */
  private copilotGhost(): string | null {
    const v = this.computeCopilot();
    return v?.ghost ? v.ghost : null;
  }

  private computeCopilot(): CopilotView | null {
    if (!this.settings.labsCopilot || !this.visible || this.disposed || this.ended || this.offline || this.ahead || !this.conn) return null;
    const typed = this.tracker.current;
    if (!typed?.trim()) return null; // nothing typed (or not followable): no need to read the screen, even during a flood of output
    const buf = this.term.buffer.active;
    // Not inside a full-screen program, and not while scrolled back.
    if (buf.type === "alternate" || buf.viewportY !== buf.baseY) return null;
    const row = buf.getLine(buf.baseY + buf.cursorY);
    if (!row) return null;
    const x = Math.min(buf.cursorX, this.term.cols);
    const before = row.translateToString(false, 0, x);
    // Never at an echo-off prompt ("Password:"): what is typed there is not a command.
    if (isSecretPrompt(before.slice(0, Math.max(0, before.length - typed.length)))) return null;
    const after = row.translateToString(false, x);
    const view = copilotView(typed, this.o.hooks.copilotHistory?.() ?? [], { before, after, room: this.term.cols - x }, this.o.os);
    // The grey text lies beside the covers, not under them: with secrets covered, a suggestion that would show one is not made.
    return this.covering && view?.ghost && maskedText(typed + view.ghost) !== typed + view.ghost ? null : view;
  }

  private cellGeometry(): CellGeometry | null {
    const screen = this.el.querySelector<HTMLElement>(".xterm-screen");
    if (!screen) return null;
    const a = screen.getBoundingClientRect(), b = this.el.getBoundingClientRect();
    const buf = this.term.buffer.active;
    const opts = this.term.options;
    return {
      left: a.left - b.left, top: a.top - b.top,
      cellW: this.term.cols ? a.width / this.term.cols : 0, cellH: this.term.rows ? a.height / this.term.rows : 0,
      cursorX: buf.cursorX, cursorY: buf.cursorY, rows: this.term.rows,
      fontFamily: String(opts.fontFamily ?? "monospace"), fontSize: Number(opts.fontSize ?? 13),
    };
  }

  /** Something the person typed: held until the first socket opens, dropped while disconnected, otherwise sent now. */
  private input(data: string | Uint8Array): void {
    // Co-pilot: → with a ghost showing fills in the suggestion (as if typed; never Enter). Without one, → is the shell's.
    if (typeof data === "string" && (data === "\x1b[C" || data === "\x1bOC")) {
      const ghost = this.copilotGhost();
      if (ghost) data = ghost;
    }
    const q = this.ahead;
    if (q) {
      if (!q.frames) return;
      q.bytes += typeof data === "string" ? utf8.encode(data).length : data.length;
      if (q.frames.length >= TYPE_AHEAD_MAX_FRAMES || q.bytes > TYPE_AHEAD_MAX_BYTES) q.frames = null;
      else q.frames.push(data);
      return;
    }
    if (this.offline || this.ended) return;
    if (this.first && !isAnswer(data)) this.first.keep(data, true); else this.accept(data);
  }

  /** A line of Mini's goes to this new shell before any key does (desk/vars.ts). Null: keys go as they are typed. */
  first: FirstLine | null = null;
  /** The shell waits for a command at a prompt of its own, whether or not keys wait here. */
  get atFirstPrompt(): boolean {
    const now = this.callTypeNow(false);
    return now.accepting && !now.fullscreen && !this.marks.running && !now.secret && (this.marks.promptLine !== null || this.term.modes.bracketedPasteMode);
  }
  /** That line is there, or will not come: what was typed meanwhile goes now, in order. */
  letGo(): void {
    const f = this.first;
    this.first = null;
    for (const k of f?.take() ?? []) if (k.typed) this.input(k.data); else if (typeof k.data === "string") this.type(k.data);
  }

  /** Send input to the shell. Typed text also feeds the command history and the tab's other panes (broadcast). */
  private accept(data: string | Uint8Array): void {
    this.touchPrompt();
    if (!this.conn?.send(data)) return;
    this.sent++;
    if (typeof data === "string") { this.track(data); this.o.hooks.onInput?.(data, this.id); this.o.hooks.onActivity?.(this.id); }
  }

  /** Send what was typed ahead once this link's socket is open. If it closes first, none of it is sent, to any link. */
  private sendAhead(q: NonNullable<LiveSession["ahead"]>, conn: PtyLink): void {
    const drop = (): void => { if (this.ahead === q) this.ahead = null; };
    this.connOffs.push(conn.onClose(drop));
    conn.ready.then(() => {
      if (this.ahead !== q) return;
      this.ahead = null;
      if (this.conn !== conn || this.offline || this.ended || this.disposed) return;
      for (const f of q.frames ?? []) this.input(f);
    }, drop);
  }

  /**
   * Connect the output/input streams. The host replays scrollback to a new connection, so this works for reattach too.
   * With `recover`, a connection that is lost (as opposed to ended) is reopened by itself until the session is closed.
   * `born`: its shell was started just now, so what the first link sends first is new, and its questions wait for an answer.
   */
  bind(id: string, conn: PtyLink, recover?: { open(): PtyLink; exists(): Promise<boolean> }, born = false): void {
    const ahead = this.conn ? null : this.ahead; // only the pane's first link is sent what was typed ahead
    this.id = id;
    const r = this.term.onResize(({ cols, rows }) => { this.conn?.resize(cols, rows); this.tap?.resized(cols, rows); });
    this.offs.push(() => r.dispose());
    this.wire(conn, false, born);
    if (ahead) this.sendAhead(ahead, conn); else this.ahead = null;
    if (recover) {
      this.reconnector = new Reconnector({
        open: recover.open,
        exists: recover.exists,
        lost: () => { this.cancelSettling(); this.offline = true; this.copilotUi?.clear(); this.showNotice("Reconnecting…"); },
        attach: (link) => this.reattach(link),
        gone: () => this.overWhileAway(),
      });
      this.reconnector.watch(conn);
    }
  }

  /** The person took the Terminal's shells back (accessTaken.ts): see `hold`. */
  private held = false;
  get holding(): boolean { return this.held; }

  /**
   * Access taken back (`true`) or put back (`false`). Taken: nothing more is sent to the shell (keys, pastes, resizes, what was
   * typed ahead), this pane's socket is closed and no other is opened, and the screen with its scrollback stays exactly as it
   * is. The shell itself is not ended: the host keeps it running. Put back: the pane reconnects to the same session, and the
   * host sends what it printed meanwhile (or says it ended). It never starts a shell.
   */
  hold(on: boolean): void {
    if (this.disposed || this.held === on) return;
    this.held = on;
    if (on) {
      this.ahead = null;
      this.first?.drop();
      this.cancelSettling();
      this.copilotUi?.clear();
      this.showNotice(null);
      if (this.ended) return;
      this.offline = true;
      // Without a reconnector a closed link could never come back, so such a pane keeps its link and only stops sending.
      if (!this.reconnector) return;
      this.reconnector.pause();
      this.conn?.close();
      return;
    }
    if (this.ended) return;
    if (this.reconnector) this.reconnector.resume();
    else this.offline = false;
  }

  /**
   * Swap in a new link to the same session. A host with stream positions sends only what followed `resumeAt` and the
   * screen is kept; otherwise it replays the scrollback and the screen is replaced by the replay.
   */
  reattach(link: PtyLink): void {
    const old = this.conn;
    this.wire(link, true);
    if (old && old !== link) old.close();
  }

  private wire(conn: PtyLink, replaced: boolean, born = false): void {
    this.connOffs.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.connOffs = [];
    this.conn = conn;
    let replay = replaced;
    // The first message of a new link ends the "Reconnecting…" state once it has been applied (so the person sees the
    // replayed screen before the notice goes and before keys are sent again). A live session with no scrollback sends
    // no data frame at all (ws.rs sends only the flow `hello`, which this class cannot see), so after `REPLAY_GRACE_MS`
    // with nothing received the link counts as settled; an `exit` inside that window is "ended while disconnected".
    let fresh = replaced; // nothing but possibly a hello has arrived: an exit now is the first message
    this.cancelSettling();
    if (replaced) {
      this.ahead = null; // a replacement link is never sent what was typed for the first one
      this.first?.drop();
      const st: NonNullable<LiveSession["settling"]> = { link: conn, grace: null };
      st.grace = setTimeout(() => { st.grace = null; fresh = false; this.settle(conn); }, REPLAY_GRACE_MS);
      this.settling = st;
    }
    // xterm queues writes and parses them in time slices; the callback fires once a chunk is parsed, which is when the
    // host may send more (conn.processed → ack). Nothing else runs per chunk.
    this.connOffs.push(conn.onData((bytes, info) => {
      // Only once a replay really arrives is the old screen dropped, so a person keeps it while disconnected. A host
      // without positions replays everything on a new link; one with positions says when a chunk is a snapshot, and
      // that replaces the screen only if this session has already shown output.
      const wipe = info.end === null ? replay : info.fresh && this.at !== null;
      replay = false;
      if (wipe) {
        this.tap?.wipe();
        // In its turn: xterm may still hold output from before it, which would be drawn on the new screen a second time. The CAN ends a
        // title or colour that was cut off there, which would swallow the start of the new screen.
        this.term.write("\x18", () => { if (this.disposed) return; this.pictures?.wipe(); this.term.reset(); this.search?.clearDecorations(); this.log?.wipe(); this.last?.wipe(); });
      }
      fresh = false;
      this.o.hooks.onActivity?.(this.id);
      // Data is arriving: the grace period (for an empty replay) is over, and only the parsed write ends the notice.
      if (this.settling?.link === conn && this.settling.grace !== null) { clearTimeout(this.settling.grace); this.settling.grace = null; }
      // A continuation that starts before the position the screen reached repeats bytes already written: skip them.
      // The whole chunk is still acknowledged, so the host's count of what this link has processed stays right.
      const repeated = info.end !== null && !info.fresh && this.at !== null ? Math.max(0, this.at - (info.end - bytes.length)) : 0;
      const done = () => { conn.processed(bytes.length); this.settle(conn); };
      if (repeated >= bytes.length) { done(); return; }
      this.at = info.end;
      // The host keeps the end of what was printed: a replay from there can start inside a picture, whose letters are left out.
      if (info.end === null ? wipe || conn.received === bytes.length : info.fresh && info.end > bytes.length) this.cut.begin();
      const from = Math.max(repeated, this.cut.skip(bytes));
      this.tap?.output(from ? bytes.subarray(from) : bytes);
      const log = this.log;
      // What a link sends first, and what follows a lost connection, was printed earlier: its marks do not say when.
      const late = info.fresh || conn.received === bytes.length || this.settling?.link === conn;
      log?.chunk(late);
      this.last?.chunk(late);
      this.highlights?.chunk(late);
      // The host's own copy of the screen, not what followed: a link that goes on where the last one stopped brings unread questions.
      const again = info.end === null ? wipe || (!born && conn.received === bytes.length) : info.fresh && !(born && conn.received === bytes.length);
      if (again) this.rereading = true;
      this.term.write(from ? bytes.subarray(from) : bytes, () => { if (again) this.rereading = false; log?.parsed(); this.last?.parsed(); this.highlights?.parsed(late); done(); });
    }));
    this.connOffs.push(conn.onExit((code) => {
      this.finish(code, fresh ? "This session ended while disconnected." : null);
    }));
    conn.ready.then(() => { this.safeFit(); if (this.visible) conn.resize(this.term.cols, this.term.rows); }).catch(() => {});
  }

  /** Drop the wait for a replay (its timer too); used when its link is lost, replaced or the session is over. */
  private cancelSettling(): void {
    if (this.settling?.grace != null) clearTimeout(this.settling.grace);
    this.settling = null;
  }

  /** The one place that ends "Reconnecting…" and accepts keys again, and only for the link still being waited on. */
  private settle(link: PtyLink): void {
    if (this.settling?.link !== link || this.conn !== link) return;
    this.cancelSettling();
    this.offline = false;
    this.showNotice(null);
  }

  /** The shell is over: a notice in the screen's own text, and the tab is told. */
  private finish(code: number | null, message: string | null): void {
    this.cancelSettling();
    this.ahead = null;
    this.reconnector?.stop();
    this.showNotice(null);
    this.offline = false;
    this.copilotUi?.clear();
    if (this.over) return;
    this.over = this.ended = true; this.exitCode = code;
    this.tap?.over("ended");
    // xterm may still have the last output to parse, which can hold the end mark of the last command.
    if (this.last) this.term.write("", () => { this.log?.ended(); this.last.over(); this.afterFail?.clear(); this.afterPull?.clear(); });
    const text = message ?? `process exited${code !== null ? ` with code ${code}` : ""}`;
    // A program that filled the screen went with its shell and left it so: what the shell printed before was out of reach, and a drag
    // still went to the program instead of selecting. Only asked once the last output is read: it may have left by itself.
    this.term.write("", () => {
      if (this.disposed) return;
      const left = this.term.buffer.active.type === "alternate" ? "\x1b[?1049l" : "";
      this.term.write(`${left}\x1b[?9;1000;1002;1003;1004l\x1b[0m\r\n\x1b[2m[${text}]\x1b[0m\r\n\x1b[?25l`); // no cursor: nothing can be typed here any more
    });
    this.o.hooks.onExit(code, this.id);
  }

  /** One line over the bottom of the screen; its text is set as text, never as markup. `null` removes it. */
  private showNotice(text: string | null): void {
    if (text === null) { this.notice?.remove(); this.notice = null; return; }
    if (!this.notice) {
      const n = document.createElement("div");
      n.className = "reconnect-notice";
      n.setAttribute("role", "status");
      this.el.appendChild(n);
      this.notice = n;
    }
    this.notice.textContent = text;
  }

  /**
   * The shell's lines are as wide as this pane. Two Terminals can show one shell, each at its own size, and the shell has the size that
   * was said last: so the one the person looks at says it again, and one out of sight says none.
   */
  private saySize = (): void => { if (this.visible && !this.offline && !this.ended) this.conn?.resize(this.term.cols, this.term.rows); };

  safeFit(): void {
    if (!this.visible || !this.el.clientWidth || !this.el.clientHeight) return;
    const { cols, rows } = this.term;
    try { this.fit.fit(); } catch { /* not laid out yet */ }
    if (cols !== this.term.cols || rows !== this.term.rows) this.repaint();
  }

  /**
   * Draw once more, a frame after a change of colours, size or text. WebKit can keep showing a WebGL canvas's previous frame
   * until the next draw, and a pane without the keyboard has no blinking cursor to bring one: it stayed light in dark, or blank.
   */
  private repaint(): void {
    if (this.renderer.kind !== "webgl") return;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (this.visible && !this.disposed) this.term.refresh(0, this.term.rows - 1); }));
  }

  show(focus = true): void {
    const was = this.visible;
    this.visible = true;
    this.el.classList.remove("hidden");
    if (!was) { this.renderer.resume(); this.el.dataset.renderer = this.renderer.kind; }
    requestAnimationFrame(() => { if (!this.visible) return; this.safeFit(); if (!was) this.saySize(); this.term.refresh(0, this.term.rows - 1); this.refreshCopilot(); this.afterFail?.schedule(); this.afterPull?.schedule(); if (focus) this.focus(); });
  }
  get shown(): boolean { return this.visible; }
  hide(): void {
    this.hideDropCue();
    if (!this.visible && this.el.classList.contains("hidden")) return;
    this.visible = false;
    this.refreshCopilot();
    this.scheduleFit.cancel();
    this.el.classList.add("hidden");
    this.renderer.suspend();
  }
  focus(): void { focusOrFirstKey(this.term.textarea, () => this.term.focus()); }
  /** The scheme's colours. A match the find bar selected keeps its match colour: the grey of a selection without the keyboard hid which one is current. */
  private theme() {
    const t = xtermTheme(this.themeId, this.dark);
    return this.litMatch ? { ...t, selectionInactiveBackground: this.findColors().activeMatchBackground } : t;
  }
  private setFound(on: boolean, lit = on): void {
    this.foundSelection = on;
    if (this.litMatch === lit) return;
    this.litMatch = lit;
    this.term.options.theme = this.theme();
  }
  /** The air round the text is the pane's: in the theme's own ground too. Mini's colours are the screen's behind it already. */
  private paintGround(): void { this.el.style.backgroundColor = this.themeId === "mini" ? "" : xtermTheme(this.themeId, this.dark).background ?? ""; }
  /** Read the colour tokens again: a theme pack rewrites `--term-bg`/`--term-ink` on the root without a theme change. */
  refreshTheme(): void { this.setTheme(this.dark); }
  setTheme(dark: boolean): void { this.dark = dark; this.term.options.theme = this.theme(); this.paintGround(); this.highlights?.refresh(); this.renderer.refresh(); this.repaint(); }

  /** Apply changed settings to the live terminal. */
  apply(s: TermSettings, os: OsKind = this.o.os): void {
    const next = xtermOptions(s, os);
    const o = this.term.options as unknown as Record<string, unknown>;
    let metrics = false;
    for (const [k, v] of Object.entries(next)) {
      if (o[k] === v) continue;
      o[k] = v;
      if (k === "fontFamily" || k === "fontSize" || k === "lineHeight" || k === "letterSpacing") metrics = true;
    }
    this.settings = s;
    if (!s.labsTermDrop) this.hideDropCue();
    this.syncCommandLabs();
    this.syncCovers();
    this.syncPictures();
    this.syncAfterFail();
    this.syncAfterPull();
    this.refreshCopilot();
    this.renderer.prefer(s.renderer);
    if (metrics) { this.renderer.refresh(); this.scheduleFit(); }
  }

  /** The screen's device pixel ratio changed (moved to another display, or the display's scale changed). */
  dprChanged(): void {
    this.renderer.refresh();
    this.scheduleFit.flush();
    this.scheduleFit();
  }

  // ---- find (search addon is lazy-loaded on first Cmd+F)
  private ensureSearch(): Promise<SearchAddon | null> {
    if (this.search) return Promise.resolve(this.search);
    if (this.disposed) return Promise.resolve(null);
    if (!this.searchReady) {
      this.searchReady = loadSearch().then(({ SearchAddon }) => {
        if (this.disposed) return null;
        if (this.search) return this.search;
        const addon = new SearchAddon({ highlightLimit: 2000 });
        this.term.loadAddon(addon);
        const res = addon.onDidChangeResults((r) => this.o.hooks.onFindResults?.(r.resultIndex, r.resultCount, this.id));
        this.offs.push(() => res.dispose());
        // New output has the addon look again, by itself (`noScroll`), and it selects the match it finds: over what the person had selected
        // meanwhile, which was then not what Copy copied. So theirs is put back, and nothing is looked for while they drag.
        type Inner = { noScroll: boolean };
        const look = addon.findPrevious.bind(addon) as (q: string, so?: ISearchOptions, inner?: Inner) => boolean;
        const previous = (q: string, so?: ISearchOptions, inner?: Inner): boolean => {
          if (!inner?.noScroll) return look(q, so, inner);
          if (this.dragging) { this.lookLater = () => { previous(q, so, inner); }; return false; }
          const own = this.foundSelection ? undefined : this.term.getSelectionPosition();
          const hit = look(q, so, inner);
          if (own) this.term.select(own.start.x, own.start.y, (own.end.y - own.start.y) * this.term.cols + own.end.x - own.start.x);
          return hit;
        };
        addon.findPrevious = previous;
        this.search = addon;
        return addon;
      }, () => { this.searchReady = null; return null; });
    }
    return this.searchReady;
  }
  preloadFind(): void { void this.ensureSearch(); }
  async find(term: string, opts: { caseSensitive: boolean; regex: boolean }, dir: 1 | -1 = 1, incremental = false): Promise<boolean> {
    const generation = ++this.findGeneration;
    this.lookLater = null;
    if (!term || invalidFindRegex(opts.regex, term)) { this.search?.clearDecorations(); this.highlights?.finding(false); return false; }
    const addon = this.search ?? await this.ensureSearch();
    if (!addon || this.disposed || generation !== this.findGeneration) return false;
    const so: ISearchOptions = { caseSensitive: opts.caseSensitive, regex: opts.regex, incremental, decorations: this.findColors() };
    this.foundSelection = true;
    this.highlights?.finding(true);
    // A new search begins at what is on screen, not at the top of everything that was ever printed: from the last line in sight and up.
    if (dir === -1 && incremental && !this.term.hasSelection()) {
      const { viewportY, baseY } = this.term.buffer.active;
      if (viewportY < baseY) this.term.select(0, viewportY + this.term.rows, 1);
    }
    let hit = false;
    try { hit = dir === 1 ? addon.findNext(term, so) : addon.findPrevious(term, so); } catch { /* counted as no match */ }
    this.setFound(true, hit);
    return hit;
  }
  clearFind(): void { this.findGeneration++; this.lookLater = null; this.highlights?.finding(false); this.setFound(false); this.search?.clearDecorations(); this.term.clearSelection(); }

  /** The colours that mark something found, readable in this session's scheme. */
  findColors(): ReturnType<typeof findColors> { return findColors(themeIsDark(this.themeId, this.dark)); }

  /** Visible text plus recent scrollback, as plain text. */
  text(lines = 200, joined = false): string { return bufferTail(this.term.buffer.active, lines, joined); }

  dispose(): void {
    this.tap?.over("closed");
    this.disposed = true;
    this.ahead = null;
    this.visible = false;
    this.el.removeEventListener("contextmenu", this.ctx);
    this.el.removeEventListener("paste", this.onPaste, true);
    this.el.removeEventListener("mousedown", this.onDown);
    this.el.removeEventListener("focusin", this.saySize);
    this.stopListeningForUp();
    this.askPill?.clear();
    this.el.removeEventListener("dragenter", this.onDragOver, true);
    this.el.removeEventListener("dragover", this.onDragOver, true);
    this.el.removeEventListener("dragleave", this.onDragLeave, true);
    this.el.removeEventListener("drop", this.onDrop, true);
    this.hideDropCue();
    this.scheduleFit.cancel();
    this.copilotUi?.clear();
    this.latest.dispose();
    this.sticky?.dispose(); this.sticky = null;
    this.log?.dispose(); this.log = null;
    this.afterFail?.dispose(); this.afterFail = null;
    this.afterPull?.dispose(); this.afterPull = null;
    this.covers?.dispose(); this.covers = null;
    this.highlights?.dispose(); this.highlights = null;
    this.pictures?.dispose(); this.pictures = null;
    this.offs.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.offs = [];
    this.cancelSettling();
    this.reconnector?.stop();
    this.connOffs.forEach((f) => { try { f(); } catch { /* ignore */ } });
    this.connOffs = [];
    this.conn?.close();
    this.renderer.dispose();
    this.term.dispose();
    this.el.remove();
  }
}
