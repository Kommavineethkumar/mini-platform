// "Copy as call" from a line an app shows (Labs: `labs.copycall`, design hub frontier.html#copy-as-call: "paste a line into
// Mini and it performs it ... asking that one card"; "a line someone sent you is shown, not run in the dark"). The Agent shows
// `mini call` lines: under an opened tool step, and in a code block of a message (one it wrote, or one the person pasted). Its
// "Open in the bar" button sends the line here (`calls.open {line}`), and the shell puts it in ⌘K's bar exactly as if the
// person had pasted it there, so the palette's own path does the rest: the line's row, the action's form with the line's
// values, and the confirm step whose own press is the only thing that runs it (palette/pasteCall.ts).
//
// Nothing here runs anything. The shell opens the bar only when all of these hold, else it does nothing:
// - the lab is on;
// - the line comes from an app that may send it (the Agent, or the Terminal, whose "Open in Mini's bar" sends a `mini call`
//   line the person selected in its output, with values that read as secrets already turned into placeholders);
// - that app's frame has the keyboard, so the line follows the person's own press in it (a frame in the background, or a
//   timer, never opens the bar over what the person is doing);
// - the text reads as a `mini call` line (a line Mini cannot use still opens, so the bar can say why nothing runs);
// - and no other line was opened in the last second.
// The palette then says where the line came from ("From a line in the Agent", "From a line in the Terminal"), since it did not
// come from the person's paste.
import { effect, signal } from "@preact/signals";
import { labCopyCall } from "../state/labSignals";
import { appById, openWorkspaceSearch, paletteOpen } from "../state/store";
import type { FrameCtx } from "./bridge";
import { MAX_CALL_LINE, parseCallLine } from "./palette/pasteCall";

/** Apps whose frames may put a line in the bar. */
export const CALL_OPENERS: ReadonlySet<string> = new Set(["dev.mini.agent", "dev.mini.terminal"]);
/** At most one line a second. */
export const OPEN_GAP_MS = 1000;

/** The last line an app put in the bar, and which app: the palette names it while its field still holds that line. */
export const openedLine = signal<{ line: string; app: string; appName: string } | null>(null);

let lastAt = -Infinity;

/** Does the frame of `ctx` have the keyboard (the shell's focused element is that frame's iframe)? */
export function frameHasFocus(ctx: Pick<FrameCtx, "itemId" | "win">, doc: Document = document): boolean {
  const el = doc.activeElement;
  if (el?.tagName !== "IFRAME") return false;
  const f = el as HTMLIFrameElement;
  return f.contentWindow === ctx.win || (!!ctx.itemId && f.dataset.item === ctx.itemId);
}

/** Why a line was not put in the bar, or null when it was. For tests and the debug log only; the person sees nothing. */
export type OpenRefusal = "off" | "app" | "focus" | "not-a-line" | "too-soon";

/**
 * Put `line`, sent by the frame `ctx`, in ⌘K's bar, as if pasted. Returns null when the bar opened with it, else why not.
 * `hasFocus` and `now` are seams for tests.
 */
export function openCallLine(
  ctx: Pick<FrameCtx, "itemId" | "appId" | "win">,
  line: string,
  opts: { hasFocus?: (ctx: Pick<FrameCtx, "itemId" | "win">) => boolean; now?: number } = {},
): OpenRefusal | null {
  if (!labCopyCall.peek()) return "off";
  if (!CALL_OPENERS.has(ctx.appId)) return "app";
  if (!(opts.hasFocus ?? frameHasFocus)(ctx)) return "focus";
  const text = line.trim();
  if (!text || text.length > MAX_CALL_LINE || !parseCallLine(text)) return "not-a-line";
  const now = opts.now ?? Date.now();
  if (now - lastAt < OPEN_GAP_MS) return "too-soon";
  lastAt = now;
  openedLine.value = { line: text, app: ctx.appId, appName: appById.peek().get(ctx.appId)?.manifest.name ?? "an app" };
  openWorkspaceSearch(text);
  return null;
}

/** The app a line in the bar came from, when the bar's text is still the line it put there; else null (the person's paste). */
export function openedFrom(q: string): string | null {
  const o = openedLine.value;
  return o && o.line === q.trim() ? o.appName : null;
}

let wired = false;
/** Forget the line's origin when the bar closes, so a later paste of the same text reads as the person's own. Idempotent. */
export function wireCallOpen(): void {
  if (wired) return;
  wired = true;
  effect(() => { if (!paletteOpen.value && openedLine.peek()) openedLine.value = null; });
}

/** Test hook: forget the last line and its time. */
export function resetCallOpen(): void {
  lastAt = -Infinity;
  openedLine.value = null;
}
