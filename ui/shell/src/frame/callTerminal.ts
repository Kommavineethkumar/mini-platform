// "Copy as call" into a terminal (Labs: `labs.copycall`, design hub frontier.html#copy-as-call: "click one and its line lands in
// a terminal ... where it runs the same way"). While a Terminal view is on screen, a control's call chip and the note that a line
// was copied offer "Type in Terminal": a press sends the line to that Terminal (`calls.type {line}`, apps/terminal/src/callType.ts),
// which types it at the prompt of the session with the keyboard and gives that pane the keyboard. Enter is never pressed: the
// person reads the line in their shell, fills in any placeholder and runs it with their own key, so the call runs the way any
// terminal call does, and Activity shows it as a Terminal call.
//
// Only a press here sends it. The shell sends nothing unless all of these hold:
// - the lab is on, and the text reads as one `mini call` line Mini could run (a line Mini refuses is never typed);
// - a Terminal frame is on screen (drawn, not hidden or inert), and ready;
// - no other line was sent in the last half second (a double press types once).
// The Terminal checks again and types nothing into a pane that is running a program or a coding agent, sits at a password
// prompt or already has something typed; the shell then says why in its own words.
import { labCopyCall } from "../state/labSignals";
import { appById, toast } from "../state/store";
import { callFrame, framesOf, type FrameCtx } from "./bridge";
import { setCallTyper } from "./callView";
import { MAX_CALL_LINE, parseCallLine } from "./palette/pasteCall";

/** The Terminal app. */
export const TERMINAL = "dev.mini.terminal";
/** The command the Terminal answers (the same name as `CALL_TYPE_COMMAND` in apps/terminal/src/callType.ts). */
export const TYPE_COMMAND = "calls.type";
/** How long to wait for the Terminal's answer. */
export const TYPE_REPLY_MS = 4000;
/** At most one line in this long. */
export const TYPE_GAP_MS = 500;

/** The iframe of `ctx` in this document, if any. Also used by pastedDash.ts. */
export function frameEl(ctx: Pick<FrameCtx, "itemId" | "win">, doc: Document): HTMLIFrameElement | null {
  for (const f of doc.querySelectorAll("iframe")) if (f.contentWindow === ctx.win || (!!ctx.itemId && f.dataset.item === ctx.itemId)) return f;
  return null;
}

/** Is `el` drawn on screen: in the page, not hidden, inert or set aside, and with a size? */
function drawn(el: Element): boolean {
  if (!el.isConnected || el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  const check = (el as HTMLElement & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  if (typeof check === "function" && !check.call(el, { visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

let shownCheck: (el: Element) => boolean = drawn;
/** Test hook: how a frame's iframe is judged on screen (happy-dom draws nothing). Null puts the real check back. */
export function setShownCheck(fn: ((el: Element) => boolean) | null): void { shownCheck = fn ?? drawn; }
/** Is a frame's iframe drawn on screen (the check above, so tests can stand in for it)? Also used by pastedDash.ts. */
export const frameShown = (el: Element): boolean => shownCheck(el);

/** The Terminal frame on screen to type into, with its iframe: the one with the keyboard, else the first drawn. Null when none. */
export function terminalOnScreen(doc: Document = document): { ctx: FrameCtx; el: HTMLIFrameElement } | null {
  if (!labCopyCall.peek() || typeof doc === "undefined") return null;
  if (!appById.peek().get(TERMINAL)?.enabled) return null;
  const shown: { ctx: FrameCtx; el: HTMLIFrameElement }[] = [];
  for (const ctx of framesOf(TERMINAL)) {
    if (!ctx.ready) continue;
    const el = frameEl(ctx, doc);
    if (el && shownCheck(el)) shown.push({ ctx, el });
  }
  return shown.find((s) => s.el === doc.activeElement) ?? shown[0] ?? null;
}

/** Why the Terminal typed nothing, as the Terminal said it (apps/terminal/src/callType.ts `TypeRefusal`). */
const REFUSALS: Record<string, string> = {
  hidden: "The Terminal is not on screen, so nothing was typed.",
  none: "The Terminal has no session open, so nothing was typed.",
  closed: "That Terminal session has ended or is not connected, so nothing was typed.",
  agent: "A coding agent is running in that Terminal session, so nothing was typed there.",
  fullscreen: "A program has the Terminal's screen, so nothing was typed.",
  running: "A command is still running in the Terminal, so nothing was typed.",
  secret: "The Terminal is asking for a password, so nothing was typed.",
  typed: "Something is already typed at the Terminal's prompt, so nothing was added. Clear it and try again.",
  line: "The Terminal takes only a single mini call line, so nothing was typed.",
};

/** What came of a press. "typed" is the only one that put anything in a terminal. */
export type TypeOutcome = "typed" | "off" | "not-a-line" | "no-terminal" | "too-soon" | "no-answer" | keyof typeof REFUSALS;

let lastAt = -Infinity;

/**
 * Send `line` to the Terminal on screen, on the person's press of "Type in Terminal". Says what happened in a toast and returns
 * it. `now` and `doc` are seams for tests.
 */
export async function typeInTerminal(line: string, opts: { now?: number; doc?: Document } = {}): Promise<TypeOutcome> {
  if (!labCopyCall.peek()) return "off";
  const text = line.trim();
  const parsed = text && text.length <= MAX_CALL_LINE && !/[\r\n]/.test(text) ? parseCallLine(text) : null;
  if (!parsed || parsed.error) { toast("Mini can only type a single mini call line into the Terminal.", { icon: "warn" }); return "not-a-line"; }
  const target = terminalOnScreen(opts.doc ?? document);
  if (!target) { toast("Open the Terminal to type the line there.", { icon: "warn" }); return "no-terminal"; }
  const now = opts.now ?? Date.now();
  if (now - lastAt < TYPE_GAP_MS) return "too-soon";
  lastAt = now;
  const reply = await callFrame(target.ctx, TYPE_COMMAND, { line: text }, TYPE_REPLY_MS);
  const out = reply.output as { typed?: unknown; reason?: unknown } | undefined;
  if (!reply.error && out?.typed === true) {
    // The person's next key is theirs to give: the Terminal's frame takes the keyboard, and its pane already has it.
    if (target.el.isConnected) target.el.focus();
    toast(/<[\w.|:-]*>/.test(text) ? "Typed in the Terminal. Fill in the placeholders, then press Enter there to run it." : "Typed in the Terminal. Press Enter there to run it.", { icon: "term" });
    return "typed";
  }
  const reason = typeof out?.reason === "string" && out.reason in REFUSALS ? out.reason : null;
  toast((reason ? REFUSALS[reason] : undefined) ?? "The Terminal did not take the line, so nothing was typed.", { icon: "warn" });
  return (reason as TypeOutcome | null) ?? "no-answer";
}

let wired = false;
/** Offer "Type in Terminal" beside Copy on the call chips and on the note that a line was copied. Idempotent. */
export function wireCallTerminal(): void {
  if (wired) return;
  wired = true;
  setCallTyper({ onScreen: () => !!terminalOnScreen(), type: (l) => { void typeInTerminal(l); } });
}

/** Test hook: forget the last press's time. */
export function resetCallTerminal(): void { lastAt = -Infinity; }
