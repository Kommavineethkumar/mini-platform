// "The bar knows the pane", a dry run in Terminal's pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar, which
// says to start with Notes and Terminal). While the command bar is open over Terminal and the person arrows onto one of
// Terminal's own actions, the shell asks Terminal to draw what it would do. Pure: worked out here from what the view already
// holds (its sessions, tabs and profiles); nothing is typed, spawned, cleared, stored or sent. Return in the bar runs the
// action as before, through the usual path.
import { enterWord } from "@mini/kit/src/platform";
import { MAX_PANES, panes, rects, split, type Rect, type Tab } from "./layout";
import { DEFAULT_PROFILE, type Profile } from "./profiles";
import type { SessionView } from "./sessions";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** What the view holds now, read when the shell asks. */
export interface DryContext {
  sessions: readonly SessionView[] | null;
  tabs: readonly Tab[];
  activeTab: string | null;
  /** The session that has the keyboard (the one `terminal.clear.v1` clears). */
  activeId: string | null;
  profiles: readonly Profile[];
  /** Lines with text that a clear would take away in a session open here, or null when unknown. */
  linesOf?: (id: string) => number | null;
  /** The folder of the project the person is in, where a new tab starts when nothing else says where (desk/model.ts). */
  home?: string;
}

/** One line as it would be typed: shown with its control keys spelled out, and whether Return follows it. */
export interface TypedLine { text: string; enter: boolean }

export type TermDryRun =
  | { kind: "input"; session: string; lines: TypedLine[]; more: number; runs: number; state: "ok" | "busy" | "ended" | "missing"; pane: Rect | null }
  | { kind: "clear"; session: string; lines: number | null; pane: Rect | null }
  | { kind: "start"; name: string | null; where: string; profile: string; place: "right" | "down" | "tab"; beside: string | null; note: string | null; pane: Rect | null };

/** The most typed lines a dry run shows; the rest are counted. */
export const DRY_LINES = 4;
/** The id the ghost of a new pane takes in a pretend layout. Never a host session id (those are `pty_…`). */
export const DRY_PANE = "\u0000dry";
const NAME_MAX = 40;
const LINE_MAX = 200;
const LABEL_MAX = 120;

const short = (s: string, n = NAME_MAX): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * Keystrokes as a person reads them: control keys in caret form (`^C`, `^[` for Escape), Tab as ⇥, and invisible format
 * characters (which can make a line read other than it is) as their code point, so the drawing never hides a keystroke.
 */
export function spellKeys(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "\t") out += "⇥";
    else if (c < 0x20) out += `^${String.fromCharCode(c + 64)}`;
    else if (c === 0x7f) out += "^?";
    else if ((c >= 0x80 && c <= 0x9f) || /\p{Cf}/u.test(ch)) out += `<U+${c.toString(16).toUpperCase().padStart(4, "0")}>`;
    else out += ch;
  }
  return out;
}

/**
 * `data` split where Return is pressed (`\r`, `\n` or `\r\n`, as a terminal sends them), with `appendNewline` pressing it
 * after the last line unless the text already ends in one (the same rule as `withEnter` in input.ts).
 */
export function typedLines(data: string, appendNewline: boolean): TypedLine[] {
  const parts = data.split(/\r\n|\r|\n/);
  const endsInEnter = parts.length > 1 && parts[parts.length - 1] === "";
  if (endsInEnter) parts.pop();
  return parts.map((p, i) => ({ text: spellKeys(p), enter: i < parts.length - 1 || endsInEnter || appendNewline }));
}

/** Lines with text in an xterm-style buffer, leaving out the line the cursor is on (a clear keeps that one). */
export function textLines(buf: { length: number; baseY?: number; cursorY?: number; getLine(i: number): { translateToString(trim?: boolean): string } | undefined } | null | undefined): number | null {
  if (!buf || typeof buf.length !== "number") return null;
  const cursor = typeof buf.baseY === "number" && typeof buf.cursorY === "number" ? buf.baseY + buf.cursorY : -1;
  let n = 0;
  for (let i = 0; i < buf.length; i++) if (i !== cursor && buf.getLine(i)?.translateToString(true).trim()) n++;
  return n;
}

const titleOf = (ctx: DryContext, id: string | null | undefined): string | null => {
  if (!id) return null;
  const s = ctx.sessions?.find((x) => x.id === id);
  return s ? short(s.title || "Terminal") : null;
};
/** Where `id` sits in the tab on screen, as fractions of the screen; null when it is in another tab. */
const paneRect = (ctx: DryContext, id: string | null): Rect | null => {
  const tab = ctx.tabs.find((t) => t.key === ctx.activeTab);
  return tab && id ? rects(tab.layout).get(id) ?? null : null;
};
/** The first of `tries` that fits in a label. */
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? short(tries[tries.length - 1], LABEL_MAX);

function inputRun(ask: DryAsk, ctx: DryContext): { run: TermDryRun; label: string } | null {
  const id = text(ask.input.sessionId);
  const data = typeof ask.input.data === "string" && ask.input.data ? ask.input.data : null;
  if (!id || !data || !ctx.sessions) return null;
  const all = typedLines(data, ask.input.appendNewline === true);
  const lines = all.slice(0, DRY_LINES).map((l) => ({ ...l, text: short(l.text, LINE_MAX) }));
  const runs = all.filter((l) => l.enter).length;
  const s = ctx.sessions.find((x) => x.id === id);
  const name = s ? short(s.title || "Terminal") : short(id);
  const state = !s ? "missing" : s.ended ? "ended" : s.running ? "busy" : "ok";
  const run: TermDryRun = { kind: "input", session: name, lines, more: all.length - lines.length, runs, state, pane: s ? paneRect(ctx, s.id) : null };
  if (state === "missing") return { run, label: fitLabel(`No open session has the id “${short(id)}”, so nothing would be typed`, "No open session has that id, so nothing would be typed") };
  if (state === "ended") return { run, label: fitLabel(`“${name}” has ended, so nothing would be typed`) };
  const one = all.length === 1 ? short(all[0].text, 48) : null;
  const label = one === "" ? fitLabel(`${enterWord()} would be pressed in “${name}”`)
    : one !== null
    ? runs ? fitLabel(`“${one}” would run in “${name}”`, `A command would run in “${name}”`) : fitLabel(`“${one}” would be typed into “${name}”, not run`, `Text would be typed into “${name}”, not run`)
    : runs === all.length ? fitLabel(`${plural(all.length, "line", "lines")} would run in “${name}”`)
      : runs ? fitLabel(`${plural(all.length, "line", "lines")} would be typed into “${name}”, ${runs} of them run`)
        : fitLabel(`${plural(all.length, "line", "lines")} would be typed into “${name}”, none run`);
  return { run, label };
}

function clearRun(ctx: DryContext): { run: TermDryRun; label: string } | null {
  const id = ctx.activeId;
  const name = titleOf(ctx, id);
  if (!id || !name) return null;
  const lines = ctx.linesOf?.(id) ?? null;
  const run: TermDryRun = { kind: "clear", session: name, lines, pane: paneRect(ctx, id) };
  const label = lines === null ? fitLabel(`“${name}” would be cleared; the shell keeps running`)
    : lines === 0 ? fitLabel(`“${name}” has nothing to clear but its prompt`)
      : fitLabel(`${plural(lines, "line", "lines")} would be cleared from “${name}”; the prompt stays`, `${plural(lines, "line", "lines")} would be cleared; the prompt stays`);
  return { run, label };
}

function startRun(ask: DryAsk, ctx: DryContext): { run: TermDryRun; label: string } {
  const asked = text(ask.input.profile);
  const prof = ctx.profiles.find((p) => p.id === asked) ?? DEFAULT_PROFILE;
  const cwd = text(ask.input.cwd);
  const where = cwd ? short(cwd, 60) : prof.cwd ? short(prof.cwd, 60) : ctx.home && !ask.input.split ? short(ctx.home, 60) : "the workspace folder";
  const name = text(ask.input.name) ? short(text(ask.input.name) as string) : null;
  const dir = ask.input.split === "right" || ask.input.split === "down" ? ask.input.split : null;
  const tab = ctx.tabs.find((t) => t.key === ctx.activeTab);
  let place: "right" | "down" | "tab" = "tab";
  let pane: Rect | null = null;
  let beside: string | null = null;
  const notes: string[] = [];
  if (asked && prof === DEFAULT_PROFILE && asked !== DEFAULT_PROFILE.id) notes.push(`There is no profile “${short(asked)}”, so the default shell would start.`);
  if (dir) {
    if (!tab) notes.push("No tab is open to split, so it would open in a new tab.");
    else if (panes(tab.layout).length >= MAX_PANES) notes.push(`This tab already holds ${MAX_PANES} panes, so it would open in a new tab.`);
    else {
      place = dir;
      beside = titleOf(ctx, tab.focus);
      pane = rects(split(tab.layout, tab.focus, DRY_PANE, dir === "down" ? "col" : "row")).get(DRY_PANE) ?? null;
    }
  }
  const run: TermDryRun = { kind: "start", name, where, profile: prof.name, place, beside, note: notes.join(" ") || null, pane };
  const what = name ? `A new session, “${name}”,` : "A new session";
  const at = place === "tab" ? "in a new tab" : `${place === "right" ? "beside" : "below"} ${beside ? `“${beside}”` : "this pane"}`;
  return { run, label: fitLabel(`${what} would open ${at} in ${where}`, `${what} would open ${at}`, `A new session would open ${at}`) };
}

/**
 * What Terminal would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Terminal does not dry-run, nothing typed yet, or no session to act on.
 */
export function terminalDryRun(ask: DryAsk, ctx: DryContext): { run: TermDryRun; label: string } | null {
  switch (ask.action) {
    case "terminal.input.v1": return inputRun(ask, ctx);
    case "terminal.clear.v1": return clearRun(ctx);
    case "terminal.start.v1": return startRun(ask, ctx);
    default: return null;
  }
}
