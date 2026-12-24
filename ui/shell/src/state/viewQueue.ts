// What is on its way to a view, in order. A view reads the params it was opened with once and hears of later ones as `view.params`;
// while its page is still starting it hears nothing, so of three things sent in that time only the last one arrived. Each view has a
// line here: its page starts with the first, and the next one is given when the page has taken the one before it.
//
// Two kinds stand in a line. Something sent (an intent, a page to save, a question for the Agent) is never left out or passed by
// another. A place to go to is only the latest: a second one behind it takes its place, as it does on screen.
import { withoutHandoff } from "./agentHandoff";

/** Sent things one view may keep waiting. The one after that is refused, and the person is told. */
export const MOST_WAITING = 20;
/** How long the next one waits for the view to say it took the last. The SDK keeps what comes before the app listens, in order, so going on loses nothing. */
export const TAKE_MS = 3000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Something was handed over in these params, not only a place to show. */
export const isSent = (appId: string, params: unknown): boolean =>
  isRecord(params) && (typeof params.intent === "string" || isRecord(params.capture) || withoutHandoff(appId, params) !== params);

interface Waiting { params: unknown; sent: boolean }
interface Line { wait: Waiting[]; /** Given, and not answered yet. */ out?: Waiting }

export interface ViewQueueIo {
  /** The view's page is there and got its first params. */
  ready(id: string): boolean;
  /** Give them, with nothing to wait for. */
  tell(id: string, params: unknown): void;
  /** Give them, and say when the view took them, or did not within `ms`; `closed`: its page went first. */
  give(id: string, params: unknown, ms: number): Promise<"taken" | "silent" | "closed">;
  /** The view has them now (state/agentHandoff.ts lets go of what is used once). */
  given(id: string, params: unknown): void;
}

export class ViewQueue {
  private readonly lines = new Map<string, Line>();
  constructor(private readonly io: ViewQueueIo) {}

  private line(id: string): Line {
    let l = this.lines.get(id);
    if (!l) this.lines.set(id, (l = { wait: [] }));
    return l;
  }

  /** A new view opens with these: its page starts with them, also when more comes before it does. */
  opened(id: string, params: unknown, sent: boolean): void { this.lines.set(id, { wait: [{ params, sent }] }); }

  /** Hand `params` to view `id`, now or in its turn. False when too much waits there already: nothing was kept. */
  hand(id: string, params: unknown, sent: boolean): boolean {
    const l = this.lines.get(id), ready = this.io.ready(id);
    if (ready && !sent && !l?.out && !l?.wait.length) { this.io.tell(id, params); this.io.given(id, params); return true; }
    const line = l ?? this.line(id), last = line.wait.at(-1);
    if (sent && line.wait.filter((w) => w.sent).length >= MOST_WAITING) return false;
    if (last && !last.sent && !sent) last.params = params;
    else line.wait.push({ params, sent });
    if (ready) this.next(id);
    return true;
  }

  /** What a new page of view `id` starts with. `latest`: its params as the layout has them, for a view nothing waits for. */
  start(id: string, latest: unknown): unknown {
    const l = this.lines.get(id);
    if (!l) return latest;
    // The page before this one had it and never said so.
    if (l.out) { l.wait.unshift(l.out); l.out = undefined; }
    if (!l.wait.some((w) => w.sent)) { this.lines.delete(id); return latest; }
    return l.wait.shift()?.params;
  }

  /** The page has what it started with, or answered: the next one, when there is one and it is its turn. */
  next(id: string): void {
    const l = this.lines.get(id);
    if (!l || l.out || !this.io.ready(id)) return;
    const one = l.wait.shift();
    if (!one) { this.lines.delete(id); return; }
    l.out = one;
    void this.io.give(id, one.params, TAKE_MS).then((r) => {
      // Another page started meanwhile and has it (`start`).
      if (l.out !== one || this.lines.get(id) !== l) return;
      l.out = undefined;
      if (r === "closed" || (r === "silent" && !this.io.ready(id))) l.wait.unshift(one);
      else this.next(id);
    });
    this.io.given(id, one.params);
  }

  /** The view is gone. How many sent things it never took. */
  gone(id: string): number {
    const l = this.lines.get(id);
    this.lines.delete(id);
    return l ? [l.out, ...l.wait].filter((w) => w?.sent).length : 0;
  }
}

export const notTaken = (app: string, n: number): string =>
  n === 1 ? `${app} was closed before it took what you sent. Send it again.` : `${app} was closed before it took ${n} things you sent. Send them again.`;
export const tooMany = (app: string): string => `${app} has not taken what you sent before yet, so this one was not sent. Try again in a moment.`;
