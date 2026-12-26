// One session's running command, read for the server it starts (serving.ts has the words). It reads what is in the terminal already,
// from the marks `LastCommand` keeps for everyone, a few times a second at most and only while a command prints; and once more when
// a command failed, for the port that was taken. Nothing is kept but one address or one port, and nothing looks at the network.
//
// While somebody wants the errors of what keeps running (`wants`), the lines read here go on to serverErrors.ts, each once: no line
// is read a second time for it, but for what stood there when they were first asked for.
import type { Terminal } from "@xterm/xterm";
import { readLines, type CmdEntry, type LineMark } from "./cmdLog";
import type { LastCommand } from "./lastCommand";
import type { ServerErrors, ServerSaid } from "./serverErrors";
import { mayServe, servingIn, takenIn, type Serving, type Taken } from "./serving";

/** The words of a server come within moments; once they were read, later lines can only say that it stopped. */
const LOOK_MS = 200, CALM_MS = 1000;
/** An address the cursor still touches may not be all there yet ("http://localhost:51"). */
const SETTLE_MS = 400;
const ROWS = 1000, FAILED_ROWS = 200;
/** Rows read again above the new ones: an address may stand on a line of its own under its words. */
const ABOVE = 4;
/** Errors that are gone are said to be only after this: a server that starts again often fails in the same way at once. */
const GONE_MS = 700;
const CRASHED = /^\[nodemon\] app crashed\b/;

export interface LiveWants {
  /** Null while nobody wants the errors, or their reader is still loading (it asks for `look` once it is here). */
  reader(): typeof ServerErrors | null;
  /** They are others now, more, or none. */
  tell(said: ServerSaid | null): void;
}
export interface WatchedPane { readonly term: Terminal; readonly last: LastCommand; readonly ended: boolean }

export class ServerWatch {
  private n = 0;
  private serving: Serving | null = null;
  private taken: Taken | null = null;
  private to: LineMark | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private settling = false;

  private errors: ServerErrors | null = null;
  private said: ServerSaid | null = null;
  /** It said an address while this command ran. */
  private served = false;
  private going: ReturnType<typeof setTimeout> | null = null;
  /** The command wiped the whole terminal (ESC c, as `node --watch` does at each start): the marks there are of rows that are no more. */
  private wiped = false;
  private readonly reset: { dispose(): void };

  constructor(private readonly pane: WatchedPane, private readonly agent: () => boolean, private readonly changed: () => void, private readonly live?: LiveWants) {
    this.reset = pane.term.parser.registerEscHandler({ final: "c" }, () => { this.to?.dispose(); this.to = null; this.wiped = !!this.entry?.running; return false; });
  }

  private get entry(): CmdEntry | null { return this.pane.last.entry; }

  /** Where the command that runs now serves, as it said itself. */
  get server(): Serving | null {
    const e = this.entry;
    return this.serving && e?.running && e.n === this.n && !this.pane.ended && !this.agent() ? this.serving : null;
  }
  /** The running or last command could not have its port. */
  get port(): Taken | null {
    const e = this.entry;
    return this.taken && e?.n === this.n && !this.pane.ended && !this.server ? this.taken : null;
  }

  private forget(): boolean {
    const had = !!(this.serving || this.taken);
    this.serving = this.taken = null;
    this.to?.dispose(); this.to = null;
    this.wiped = false;
    this.drop();
    return had;
  }
  private follow(e: CmdEntry): void { if (e.n !== this.n) { this.n = e.n; if (this.forget()) this.changed(); } }
  private stop(): void { if (this.timer !== null) clearTimeout(this.timer); this.timer = null; }

  started(): void { const e = this.entry; if (e?.running) { this.follow(e); this.printed(); } }

  /** Something was printed: read it soon. A flood asks many times and is read a few times a second. */
  printed(): void { this.soon(this.serving ? CALM_MS : LOOK_MS, false); }
  private soon(wait: number, settled: boolean): void {
    if (this.timer !== null) { if (!this.settling) return; this.stop(); }
    this.settling = settled;
    this.timer = setTimeout(() => { this.timer = null; this.settling = false; this.read(settled); }, wait);
  }

  private read(settled: boolean): void {
    const e = this.entry, { term, last } = this.pane, b = term.buffer.active;
    if (!e?.running) { if (this.serving) { this.serving = null; this.changed(); } return; } // back at the prompt
    this.follow(e);
    if (b.type === "alternate" || this.agent() || !mayServe(e.command)) return;
    const bottom = b.baseY + b.cursorY, span = this.wiped ? { from: 0, to: bottom, endCol: Number.POSITIVE_INFINITY, cut: true } : last.log.span(e, bottom);
    if (!span) return;
    // What is on screen is read again each time: a server that clears its screen prints over rows that were read before.
    const at = this.to && !this.to.isDisposed ? this.to.line : null, read = at !== null ? Math.min(at, b.baseY) - ABOVE : span.from;
    let from = Math.max(span.from, read, bottom - ROWS);
    while (from > span.from && b.getLine(from)?.isWrapped) from--;
    const Reader = this.live?.reader() ?? null;
    let lines: string[];
    if (!Reader) { this.drop(); lines = readLines(b, { ...span, from }); }
    else {
      // Where the rows begin that were not there the last time. A mark that is gone went with a screen that was cleared, or with rows that left the terminal.
      let fresh = !this.errors ? from : at === null ? (b.baseY < (term.options.scrollback ?? 0) ? b.baseY : from) : at > bottom ? b.baseY : at;
      fresh = Math.min(Math.max(fresh, from), bottom);
      while (fresh > from && b.getLine(fresh)?.isWrapped) fresh--;
      const known = fresh > from ? readLines(b, { ...span, from, to: fresh - 1 }) : [], news = readLines(b, { ...span, from: fresh });
      lines = [...known, ...news];
      this.errors ??= new Reader(e);
      this.errors.feed(news.slice(0, -1), Date.now()); // the cursor's own line may not be all there: it comes with the next ones
    }
    if (!settled && lines.at(-1)?.trim()) { lines.pop(); this.soon(SETTLE_MS, true); }
    this.to?.dispose();
    this.to = term.registerMarker(0) ?? null;
    // A watcher whose server fell over waits for the next save: what it said before is not so any more.
    const crash = lines.reduce((at, l, i) => (CRASHED.test(l) ? i : at), -1);
    // One that starts several keeps the first it named, so the button does not move from under the hand.
    const serving = (crash < 0 && this.serving) || servingIn(lines.slice(crash + 1)), taken = serving ? null : takenIn(lines, e.command) ?? this.taken;
    if (serving) this.served = true;
    this.tell(this.errors?.said(this.served) ?? null);
    if (serving?.url === this.serving?.url && taken?.port === this.taken?.port) return;
    this.serving = serving; this.taken = taken;
    this.changed();
  }

  private tell(next: ServerSaid | null, now = false): void {
    const was = this.said;
    if (next && this.going !== null) { clearTimeout(this.going); this.going = null; }
    if (next ? next.mark === was?.mark && next.times === was.times && next.server === was.server : !was) return;
    if (!next && !now) { this.going ??= setTimeout(() => { this.going = null; this.tell(null, true); }, GONE_MS); return; }
    this.said = next;
    this.live?.tell(next);
  }
  private drop(): void {
    if (this.going !== null) { clearTimeout(this.going); this.going = null; }
    this.errors = null; this.served = false;
    this.tell(null, true);
  }
  /** Somebody began to want the errors, or nobody does any more. */
  look(): void {
    if (!this.live?.reader()) { this.drop(); return; }
    if (this.said) { this.live.tell(this.said); return; }
    if (this.errors || !this.entry?.running) return;
    this.to?.dispose(); this.to = null; // what it printed until now counts too
    this.printed();
  }
  dismiss(): void { this.errors?.dismiss(); this.tell(null, true); }

  /** The command ended. A failure is read for a port that was taken; a screen that was replayed is not news. */
  over(exit: number | null): void {
    const e = this.entry;
    this.stop(); this.settling = false;
    const had = this.forget();
    if (e) this.n = e.n;
    if (e && !e.running && e.startedAt !== null && exit !== null && exit !== 0 && exit !== 130 && exit !== 143 && !this.agent() && mayServe(e.command)) this.taken = takenIn((this.pane.last.lines(e)?.lines ?? []).slice(-FAILED_ROWS), e.command);
    if (had || this.taken) this.changed();
  }

  close(): void { this.stop(); this.forget(); this.reset.dispose(); }
}
