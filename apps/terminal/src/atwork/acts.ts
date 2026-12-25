// Labs: Sessions by what they are doing. What the overview does with a terminal that is here: find words in it, go to a line, and stop
// a command before it is run again. Every wait ends by itself.
import type { LiveSession } from "../live";
import type { SessionView } from "../sessions";
import { findInRows, rowsOf, type Going, type Hit, type Hits } from "./find";
import type { Kind } from "./know";
import type { Again } from "./Overview";

const LOOK_MS = 60, OPEN_MS = 6000, STOP_MS = 5000;
/** How long a line that was gone to stays marked. */
const LIT_MS = 2600;
/** What may be stopped to be started again: it keeps nothing of the person's. An editor, a console and an agent do. */
const STARTS_OVER: ReadonlySet<Kind> = new Set(["server", "tests", "check", "build", "log"]);

const pause = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

export function againOf(v: SessionView, l: LiveSession | undefined): Again {
  if (v.ended || v.agent) return null;
  const e = l?.last.entry, command = e ? e.command : v.work?.command ?? null;
  if (!command) return null;
  const running = e ? e.running : v.work?.state === "running" || v.work?.state === "up";
  return running ? (v.work && STARTS_OVER.has(v.work.kind) ? { do: "stop", command } : null) : { do: "run", command };
}

/**
 * Wait for the prompt, after Ctrl+C to the command that was to be stopped. Null when the last command can be run again, else why
 * not. Only what the person was shown is ever stopped: something else may have been started there since.
 */
export async function stopFirst(live: () => LiveSession | undefined, plan: NonNullable<Again>): Promise<string | null> {
  let until = Date.now() + OPEN_MS, stopped = false;
  for (let ready = 0; Date.now() < until;) {
    const s = live(), e = s?.last.entry;
    if (s?.ended) return "This session has ended. Nothing was run";
    if (e?.running && (plan.do !== "stop" || e.command !== plan.command)) return "Something else is running there now. Nothing was stopped or run";
    if (s && e?.running && !stopped) { stopped = true; until = Date.now() + STOP_MS; s.type("\x03"); }
    // The mark that a command ended comes just before the prompt is drawn.
    ready = s && e && !e.running ? ready + 1 : 0;
    if (ready > 2) return null;
    await pause(LOOK_MS);
  }
  return stopped ? "It did not stop, so it was not run again" : "Terminal can't see the commands in this session yet";
}

/** By how many rows a terminal has moved since it was searched, as long as the search is still looked at. */
const started = new WeakMap<Hits, () => number>();
/** The row a line is on now, or null when only its words can find it. Asked before the search goes. */
export const rowNow = (hit: Hit, hits: Hits): number | null => (hit.row === null ? null : hit.row - (started.get(hits)?.() ?? 0));

export async function findHere(l: LiveSession, words: string, cover: ((line: string) => string) | null, going: Going): Promise<Hits> {
  const b = l.term.buffer, mark = b.active.type === "alternate" ? undefined : l.term.registerMarker(0), at = mark?.line ?? 0;
  const moved = () => (!mark ? 0 : mark.line < 0 ? b.normal.length : at - mark.line);
  const hits = await findInRows(b.normal, words, cover, going, moved);
  if (mark && hits.hits.length && !going.stopped) { started.set(hits, moved); going.ends.push(() => mark.dispose()); } else mark?.dispose();
  return hits;
}

/** Bring a line on screen and mark it for a moment. Null, or why it could not be done. */
export async function goToLine(live: () => LiveSession | undefined, hit: Hit, guess: number | null): Promise<string | null> {
  const until = Date.now() + OPEN_MS;
  // A terminal that was only just opened is still taking in what the host kept: look once that is quiet.
  for (let seen = -1, still = 0; Date.now() < until;) {
    const s = live(), length = s ? s.term.buffer.normal.length : -1;
    still = s && length === seen ? still + 1 : 0;
    seen = length;
    if (s && (guess !== null || still > 3)) {
      const b = s.term.buffer, r = rowsOf(b.normal, hit, guess);
      if (r && b.active.type === "alternate") return "That line is behind the program that fills this terminal. Close the program to see it";
      if (r) {
        s.term.scrollToLine(Math.max(0, r.first - Math.floor(s.term.rows / 3)));
        s.log?.light(r.first, r.last - r.first + 1, s.findColors().activeMatchBackground);
        setTimeout(() => s.log?.unlight(), LIT_MS);
        return null;
      }
      if (guess !== null) break;
    }
    await pause(LOOK_MS);
  }
  return "That line is no longer in the terminal";
}
