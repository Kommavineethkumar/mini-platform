// "The bar knows the pane", filled in from the pane (CONTRACT § 5, "Filled in from the pane"): with the command bar open over
// Terminal, "Type into a terminal session" and "Read terminal output" asked for a session id the person cannot see. Terminal
// now answers the bar's ask with the session that has the keyboard in this pane, named as its tab is. The id only goes into
// the bar's form, where the person sees it and can change it; nothing is typed, read or stored for it.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { SessionView } from "./sessions";

/** An ask as the SDK hands it over (`mini.bar.onFill`). */
export interface FillAsk { action: string; fields: readonly string[] }
/** What the view holds when the bar asks. */
export interface FillContext { sessions: readonly SessionView[] | null; activeId: string | null }
export type FillAnswer = Record<string, { value: string; label?: string }>;

/** The actions whose `sessionId` this pane's session fills. `terminal.run.v1` sends commands out, so the bar never asks for it. */
const SESSION_ACTIONS = new Set(["terminal.input.v1", "terminal.output.v1", "terminal.run.v1"]);
const NAME_MAX = 40;
const LABEL_MAX = 80;
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * The session id for `ask`, from the session that has the keyboard here, or null: an action Terminal does not fill, no
 * session field asked, no session open, or one that has ended (nothing could be typed into it).
 */
export function terminalFill(ask: FillAsk, ctx: FillContext): FillAnswer | null {
  if (!SESSION_ACTIONS.has(ask.action) || !ask.fields.includes("sessionId")) return null;
  const s = ctx.activeId ? ctx.sessions?.find((x) => x.id === ctx.activeId) : undefined;
  if (!s || s.ended) return null;
  const name = `“${short(s.customName || s.title || "Terminal", NAME_MAX)}”`;
  const label = s.running ? `${name}, which is running a command` : `${name}, the session in this pane`;
  return { sessionId: { value: s.id, label: short(label, LABEL_MAX) } };
}

/** The part of `mini.bar` this uses; absent with an older SDK, and then nothing is filled. */
export interface FillBarLike { onFill?: (h: (req: FillAsk) => FillAnswer | null) => () => void }

/** Answer the bar's fills from what the view holds when it asks (`read` gives it). */
export function useBarFill(read: () => FillContext, bar: FillBarLike | undefined = (mini as { bar?: FillBarLike }).bar): void {
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onFill) return;
    return bar.onFill((req) => terminalFill(req, held.current()));
  }, [bar]);
}
