// Terminal settings: defaults per platform, validation of what the host stored, and the font stack.
// Pure but for the page's text size, so it is unit-tested; `mini.settings` feeds `readSettings`.
import { textScaleNow } from "@mini/kit/src/textScale";
import { KNOWN_IDS, SAME, YOURS } from "./themes/registry";

export type OsKind = "mac" | "win" | "linux";
export type CursorStyle = "block" | "bar" | "underline";
export type RendererPref = "auto" | "webgl" | "dom";

export interface TermSettings {
  /** Put the screen and new output where a screen reader can read them (xterm draws on a canvas, which it cannot). */
  screenReader: boolean;
  /** Extra font family tried before the platform defaults ("" = platform defaults only). */
  fontFamily: string;
  fontSize: number;
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  scrollback: number;
  smoothScroll: boolean;
  copyOnSelect: boolean;
  /** Ask before pasting several lines into a shell that has not turned on bracketed paste. */
  pasteGuard: boolean;
  /** WCAG contrast ratio xterm enforces for text colours (1 = off). */
  minContrast: number;
  renderer: RendererPref;
  /** Theme of terminals whose profile does not pick one (themes/registry.ts): one Mini has, or "yours" for one the person made. */
  scheme: string;
  /** The same while Mini is in dark mode; "same" goes along with `scheme`. */
  schemeDark: string;
  /** Keep command history across restarts (in this app's own storage; secret-looking lines are never kept). */
  persistHistory: boolean;
  /** Make `path:line` references in output clickable (opens the file). */
  fileLinks: boolean;
  /** Show the pictures that programs print (pictures/). */
  pictures: boolean;
  /** Mark each command's prompt (OSC 133) so you can jump between commands, and flag the ones that failed. */
  commandMarks: boolean;
  /** Labs: Co-pilot terminal. Ghost suggestions from your own history and a built-in list, a plain line of what a command does, and a warning on destructive ones. */
  labsCopilot: boolean;
  /** Labs: Drop files to paste paths. A file dropped on a terminal pastes its path at the prompt, quoted for the shell (never its contents, never Enter). */
  labsTermDrop: boolean;
  /** Labs: Commands in this session. A list of what was run here, to go back to, copy, or turn into a snippet or steps. In memory only. */
  labsCommandList: boolean;
  /** Labs: Keep the command in sight. A pinned line names the command whose output the pane is scrolled back in. */
  labsStickyCommand: boolean;
  /** Labs: Errors you can open. When a command fails, the files and lines its output names can be opened from a list. */
  labsOpenErrors: boolean;
  /** Labs: What to do after a command fails. A line at the foot of the pane: the errors it named, Ask the Agent, Run again. */
  labsAfterFail: boolean;
  /** Labs: What came in after a pull. The same line after a pull, a merge or a change of branch: what came in, and what is left to do. */
  labsAfterPull: boolean;
  /** Labs: Open what just started. A running command that prints a web address on this computer gets a button that opens it. */
  labsLocalSite: boolean;
  /** Labs: Only the lines that match. A command's output is read through a filter, without running it again. */
  labsOutputFilter: boolean;
  /** Labs: Cover secrets on screen. Values that look like keys, tokens or passwords are covered in the terminal until they are pressed. */
  labsCoverSecrets: boolean;
  /** Labs: Project set-ups (setups.ts, setupsLab.tsx). */
  labsSetups: boolean;
  /** Labs: Run a project's scripts (scriptsLab.tsx). */
  labsScripts: boolean;
  /** Labs: Work through a note's commands (steps/). */
  labsNoteSteps: boolean;
  /** Labs: Say what you want done, and what went wrong (sayit/). A command from plain words, and plain words for a failure; put at the prompt, never run. */
  labsSayIt: boolean;
  /** Labs, Sessions by what they are doing (atwork/). */
  labsAtWork: boolean;
  /** Labs: Time left, and a time to run it later (runtime/). */
  labsRunTime: boolean;
  /** Labs: A card for the last command (runcard/). The status pill opens what the run left behind and what to do with it. */
  labsRunCard: boolean;
  /** Labs: Run again when you save (repeatLab.tsx). */
  labsRepeat: boolean;
  /** Labs: Save a session as a note (sessionNote.ts, sessionNoteLab.tsx). The commands and output the person keeps go to Notes, which saves on a press there. */
  labsSessionNote: boolean;
  /** Ask the host to load its hooks into zsh, bash and fish, so commands (and coding agents) are noticed without prompt setup. */
  shellIntegration: boolean;
  /** Show coding agents running in sessions. Off: the host's `agent` is ignored everywhere. */
  agentDetect: boolean;
  /** Alert when an agent waits for the person. */
  agentNotifyWaiting: boolean;
  /** Alert when an agent finishes or fails. */
  agentNotifyDone: boolean;
  /** Do shells outlive Mini quitting: `off` ends them with it, `on` keeps them running, `ask` asks at each quit. */
  keepShells: "off" | "ask" | "on";
}

export const FONT_MIN = 9;
export const FONT_MAX = 32;
export const SCROLLBACK_MIN = 500;
export const SCROLLBACK_MAX = 100_000;
/** Line height as a multiple of the font size. Rows are snapped to whole device pixels by xterm. */
export const LINE_HEIGHT = 1.2;

export const DEFAULTS: TermSettings = {
  screenReader: false,
  fontFamily: "",
  fontSize: 13,
  cursorStyle: "block",
  cursorBlink: true,
  scrollback: 5000,
  smoothScroll: false,
  copyOnSelect: false,
  pasteGuard: true,
  minContrast: 4.5,
  renderer: "auto",
  scheme: "mini",
  schemeDark: SAME,
  persistHistory: false,
  fileLinks: true,
  pictures: true,
  commandMarks: true,
  labsCopilot: false,
  labsTermDrop: false,
  labsCommandList: false,
  labsStickyCommand: false,
  labsOpenErrors: false,
  labsAfterFail: false,
  labsAfterPull: false,
  labsLocalSite: false,
  labsOutputFilter: false,
  labsCoverSecrets: false,
  labsSetups: false,
  labsScripts: false,
  labsNoteSteps: false,
  labsSayIt: false,
  labsAtWork: false,
  labsRunTime: false,
  labsRunCard: false,
  labsRepeat: false,
  labsSessionNote: false,
  shellIntegration: true,
  agentDetect: true,
  agentNotifyWaiting: true,
  agentNotifyDone: true,
  keepShells: "off",
};

export function osOf(platform = "", userAgent = ""): OsKind {
  const s = `${platform} ${userAgent}`.toLowerCase();
  if (/mac|iphone|ipad/.test(s)) return "mac";
  // The start of a word: "darwin" is not Windows.
  if (/\bwin/.test(s)) return "win";
  return "linux";
}

/** The platform's good monospace fonts, best first. Every entry is a system font: nothing is downloaded. */
export function platformFonts(os: OsKind): string[] {
  switch (os) {
    case "mac": return ["ui-monospace", "SF Mono", "SFMono-Regular", "Menlo", "Monaco"];
    case "win": return ["Cascadia Mono", "Cascadia Code", "Consolas", "Lucida Console"];
    default: return ["DejaVu Sans Mono", "Ubuntu Mono", "Liberation Mono", "Noto Sans Mono", "Droid Sans Mono"];
  }
}

const GENERIC = new Set(["monospace", "serif", "sans-serif", "cursive", "fantasy", "system-ui", "ui-monospace", "ui-sans-serif", "ui-serif", "ui-rounded"]);

/** Quote a family name unless it is a generic keyword or already quoted. */
export function quoteFamily(name: string): string {
  const n = name.trim();
  if (!n) return "";
  if (/^(["']).*\1$/.test(n)) return n;
  if (GENERIC.has(n.toLowerCase())) return n;
  return `"${n.replace(/["\\]/g, "")}"`;
}

/** Split a user-typed list ("JetBrains Mono, Fira Code") into family names, keeping quoted names whole. */
export function splitFamilies(list: string): string[] {
  const out: string[] = [];
  const re = /\s*(?:"([^"]+)"|'([^']+)'|([^,]+))\s*(?:,|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(list)) && m[0] !== "") {
    const f = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (f) out.push(f);
  }
  return out;
}

/** Mini's own monospace (`--mono`), self-hosted by the kit, so the terminal matches code everywhere else in Mini. */
export const KIT_MONO = "Google Sans Code";

/** The CSS font-family value: the user's families first, then Mini's monospace, then the platform's, then `monospace`. */
export function fontStack(user: string, os: OsKind): string {
  const seen = new Set<string>();
  const fams: string[] = [];
  for (const f of [...splitFamilies(user), KIT_MONO, ...platformFonts(os), "monospace"]) {
    const k = f.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); fams.push(quoteFamily(f));
  }
  return fams.join(", ");
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Whole pixels only: a fractional font size makes glyph edges soft and cell widths fractional. */
export const clampFont = (n: number) => clamp(Math.round(n), FONT_MIN, FONT_MAX);

export function zoomFont(size: number, step: 1 | -1 | 0): number {
  return step === 0 ? DEFAULTS.fontSize : clampFont(size + step);
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Validate what the host holds for this app. Unknown or wrong values fall back to the default. */
export function readSettings(raw: Record<string, unknown> | undefined | null): TermSettings {
  const r = raw ?? {};
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : d);
  return {
    screenReader: typeof r.screenReader === "boolean" ? r.screenReader : DEFAULTS.screenReader,
    fontFamily: typeof r.fontFamily === "string" ? r.fontFamily.slice(0, 200) : DEFAULTS.fontFamily,
    fontSize: isNum(r.fontSize) ? clampFont(r.fontSize) : DEFAULTS.fontSize,
    cursorStyle: pick(r.cursorStyle, ["block", "bar", "underline"] as const, DEFAULTS.cursorStyle),
    cursorBlink: typeof r.cursorBlink === "boolean" ? r.cursorBlink : DEFAULTS.cursorBlink,
    scrollback: isNum(r.scrollback) ? clamp(Math.round(r.scrollback), SCROLLBACK_MIN, SCROLLBACK_MAX) : DEFAULTS.scrollback,
    smoothScroll: typeof r.smoothScroll === "boolean" ? r.smoothScroll : DEFAULTS.smoothScroll,
    copyOnSelect: typeof r.copyOnSelect === "boolean" ? r.copyOnSelect : DEFAULTS.copyOnSelect,
    pasteGuard: typeof r.pasteGuard === "boolean" ? r.pasteGuard : DEFAULTS.pasteGuard,
    minContrast: isNum(r.minContrast) ? clamp(r.minContrast, 1, 21) : DEFAULTS.minContrast,
    renderer: pick(r.renderer, ["auto", "webgl", "dom"] as const, DEFAULTS.renderer),
    scheme: pick(r.scheme, [...KNOWN_IDS, YOURS], DEFAULTS.scheme),
    schemeDark: pick(r.schemeDark, [SAME, ...KNOWN_IDS, YOURS], DEFAULTS.schemeDark),
    persistHistory: typeof r.persistHistory === "boolean" ? r.persistHistory : DEFAULTS.persistHistory,
    fileLinks: typeof r.fileLinks === "boolean" ? r.fileLinks : DEFAULTS.fileLinks,
    pictures: typeof r.pictures === "boolean" ? r.pictures : DEFAULTS.pictures,
    commandMarks: typeof r.commandMarks === "boolean" ? r.commandMarks : DEFAULTS.commandMarks,
    labsCopilot: typeof r.labsCopilot === "boolean" ? r.labsCopilot : DEFAULTS.labsCopilot,
    labsTermDrop: typeof r.labsTermDrop === "boolean" ? r.labsTermDrop : DEFAULTS.labsTermDrop,
    labsCommandList: typeof r.labsCommandList === "boolean" ? r.labsCommandList : DEFAULTS.labsCommandList,
    labsStickyCommand: typeof r.labsStickyCommand === "boolean" ? r.labsStickyCommand : DEFAULTS.labsStickyCommand,
    labsLocalSite: typeof r.labsLocalSite === "boolean" ? r.labsLocalSite : DEFAULTS.labsLocalSite,
    labsOutputFilter: typeof r.labsOutputFilter === "boolean" ? r.labsOutputFilter : DEFAULTS.labsOutputFilter,
    labsCoverSecrets: typeof r.labsCoverSecrets === "boolean" ? r.labsCoverSecrets : DEFAULTS.labsCoverSecrets,
    labsOpenErrors: typeof r.labsOpenErrors === "boolean" ? r.labsOpenErrors : DEFAULTS.labsOpenErrors,
    labsAfterFail: typeof r.labsAfterFail === "boolean" ? r.labsAfterFail : DEFAULTS.labsAfterFail,
    labsAfterPull: typeof r.labsAfterPull === "boolean" ? r.labsAfterPull : DEFAULTS.labsAfterPull,
    labsSetups: typeof r.labsSetups === "boolean" ? r.labsSetups : DEFAULTS.labsSetups,
    labsScripts: typeof r.labsScripts === "boolean" ? r.labsScripts : DEFAULTS.labsScripts,
    labsNoteSteps: typeof r.labsNoteSteps === "boolean" ? r.labsNoteSteps : DEFAULTS.labsNoteSteps,
    labsSayIt: typeof r.labsSayIt === "boolean" ? r.labsSayIt : DEFAULTS.labsSayIt,
    labsAtWork: typeof r.labsAtWork === "boolean" ? r.labsAtWork : DEFAULTS.labsAtWork,
    labsRunTime: typeof r.labsRunTime === "boolean" ? r.labsRunTime : DEFAULTS.labsRunTime,
    labsRunCard: typeof r.labsRunCard === "boolean" ? r.labsRunCard : DEFAULTS.labsRunCard,
    labsRepeat: typeof r.labsRepeat === "boolean" ? r.labsRepeat : DEFAULTS.labsRepeat,
    labsSessionNote: typeof r.labsSessionNote === "boolean" ? r.labsSessionNote : DEFAULTS.labsSessionNote,
    shellIntegration: typeof r.shellIntegration === "boolean" ? r.shellIntegration : DEFAULTS.shellIntegration,
    agentDetect: typeof r.agentDetect === "boolean" ? r.agentDetect : DEFAULTS.agentDetect,
    agentNotifyWaiting: typeof r.agentNotifyWaiting === "boolean" ? r.agentNotifyWaiting : DEFAULTS.agentNotifyWaiting,
    agentNotifyDone: typeof r.agentNotifyDone === "boolean" ? r.agentNotifyDone : DEFAULTS.agentNotifyDone,
    keepShells: pick(r.keepShells, ["off", "ask", "on"] as const, DEFAULTS.keepShells),
  };
}

/** The xterm options that follow from the settings (everything that can change on a live terminal). */
export function xtermOptions(s: TermSettings, os: OsKind) {
  return {
    screenReaderMode: s.screenReader,
    fontFamily: fontStack(s.fontFamily, os),
    // The size the person set, larger or smaller with Mini's own text.
    fontSize: clampFont(s.fontSize * textScaleNow()),
    lineHeight: LINE_HEIGHT,
    letterSpacing: 0,
    fontWeight: "400" as const,
    fontWeightBold: "700" as const,
    cursorStyle: s.cursorStyle,
    cursorBlink: s.cursorBlink,
    cursorInactiveStyle: "outline" as const,
    scrollback: s.scrollback,
    smoothScrollDuration: s.smoothScroll ? 120 : 0,
    minimumContrastRatio: s.minContrast,
    // The WebGL and DOM renderers draw box-drawing and block characters themselves, pixel-exact, whatever the font.
    customGlyphs: true,
    drawBoldTextInBrightColors: true,
    macOptionIsMeta: true,
    scrollOnUserInput: true,
  };
}
