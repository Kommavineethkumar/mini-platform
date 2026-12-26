// Being told that a highlight matched in a terminal the person is not looking at. Pure: which lines are new, and how often one may be told.
import { isSecretLine } from "../history";
import { keyRow, maskedText } from "../secretCover";

interface Mark { readonly line: number; readonly isDisposed: boolean; dispose(): void }
export interface Rows { readonly type: string; readonly baseY: number; readonly cursorY: number; readonly length: number; getLine(i: number): { readonly isWrapped: boolean; translateToString(trim?: boolean): string } | undefined }

/** Rows read at once; of a flood, the newest. */
const READ_MAX = 4000;
export interface NewLine { text: string; /** Its first letters that were there before. */ old: number }

function* lines(b: Rows, from: number): Generator<string> {
  for (let i = from; i < b.length;) {
    let text = "", wraps = true;
    while (wraps && i < b.length) { wraps = !!b.getLine(i + 1)?.isWrapped; text += b.getLine(i)?.translateToString(!wraps) ?? ""; i++; }
    if (text.trim()) yield text.trimEnd();
  }
}

/**
 * The lines a terminal printed since the last look. Programs also draw over what they printed, so it is not enough to go on from the last
 * row: everything from the top of the screen at the last look is read again, and as many of each line as were there then are left out.
 */
export class NewLines {
  private mark: Mark | null = null;
  private had = new Map<string, number>();
  /** The line the cursor was in: it may go on. */
  private begun = "";
  constructor(private readonly at: (row: number) => Mark | null) {}

  /** From here on. */
  baseline(b: Rows): void {
    if (b.type === "alternate") return;
    this.mark?.dispose();
    this.mark = this.at(b.baseY);
    this.had.clear();
    for (const l of lines(b, b.baseY)) this.had.set(l, (this.had.get(l) ?? 0) + 1);
    this.begun = b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? "";
  }

  /** What came since. A full-screen program's rows are a picture, not lines that were printed. */
  take(b: Rows): NewLine[] {
    if (b.type === "alternate") return [];
    if (!this.mark) { this.baseline(b); return []; }
    // Its row is gone when so much was printed, or the screen was cleared: then all that is there is new, or was there.
    const from = this.mark.isDisposed || this.mark.line < 0 ? 0 : this.mark.line, out: NewLine[] = [];
    for (const text of lines(b, Math.max(from, b.length - READ_MAX))) {
      const n = this.had.get(text) ?? 0;
      if (n) { this.had.set(text, n - 1); continue; }
      out.push({ text, old: out.length ? 0 : alike(this.begun, text) });
    }
    this.baseline(b);
    return out;
  }
  dispose(): void { this.mark?.dispose(); this.mark = null; }
}
const alike = (a: string, b: string): number => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };

export interface Alert { rule: string; name: string; session: string; line: string }
/** Two alerts are this far apart: the host leaves out one that comes sooner (`minIntervalSec` in the manifest), */
export const GAP_MS = 31_000;
/** and there are no more than this many in this time. */
export const MOST = 6, MOST_IN_MS = 600_000;
/** One that had to wait longer than this is not told any more. */
const OLD_MS = 300_000, WAITING_MAX = 5;

/** Once for each rule and terminal until the person looks at that terminal, and never a flood. */
export class Gate {
  private readonly told = new Set<string>();
  private sent: number[] = [];
  private waiting: { alert: Alert; at: number }[] = [];

  isTold(rule: string, session: string): boolean { return this.told.has(`${session}\n${rule}`); }
  add(alert: Alert, now: number): void {
    if (this.isTold(alert.rule, alert.session)) return;
    this.told.add(`${alert.session}\n${alert.rule}`);
    if (this.waiting.length < WAITING_MAX) this.waiting.push({ alert, at: now });
  }
  /** The next one to send now, or how long until one may go. */
  next(now: number): { send: Alert | null; wait: number | null } {
    this.sent = this.sent.filter((t) => now - t < MOST_IN_MS);
    this.waiting = this.waiting.filter((w) => now - w.at < OLD_MS);
    if (!this.waiting.length) return { send: null, wait: null };
    const last = this.sent.at(-1), wait = Math.max(last === undefined ? 0 : last + GAP_MS - now, this.sent.length >= MOST ? this.sent[0]! + MOST_IN_MS - now : 0);
    if (wait > 0) return { send: null, wait };
    this.sent.push(now);
    return { send: this.waiting.shift()!.alert, wait: this.waiting.length ? GAP_MS : null };
  }
  /** The person looks at it, or it is gone. */
  looked(session: string): void {
    for (const k of this.told) if (k.startsWith(`${session}\n`)) this.told.delete(k);
    this.waiting = this.waiting.filter((w) => w.alert.session !== session);
  }
  /** A rule that was changed may be told of again. */
  forget(rule: string): void {
    for (const k of this.told) if (k.endsWith(`\n${rule}`)) this.told.delete(k);
    this.waiting = this.waiting.filter((w) => w.alert.rule !== rule);
  }
}

const SAID_MAX = 160, KEY_ROW_MIN = 32;
export const LEFT_OUT = "The line is not shown here because it may hold a password or key.";
/** The line as an alert may show it: what looks like a secret in it is covered, and a line that is one is left out. */
export function shownLine(line: string): string {
  const s = line.trim().replace(/\s+/g, " ");
  // Masked whole and then cut, so a value at the cut is not shown in part.
  // A row of a private key is one long run of letters: a single short word looks like one to `keyRow` too.
  if ((s.length >= KEY_ROW_MIN && keyRow(s)) || (isSecretLine(s) && maskedText(s) === s)) return LEFT_OUT;
  const masked = maskedText(s);
  return masked.length > SAID_MAX ? `${masked.slice(0, SAID_MAX - 1).trimEnd()}…` : masked;
}
/** What the host is told (manifest `highlight-matched`). */
export const alertOf = (a: Alert, title: string) => {
  const session = title.slice(0, 60);
  return { name: "highlight.matched", data: { rule: a.name, session, sessionId: a.session, line: a.line }, fallback: { title: `${a.name} in ${session}`, priority: "normal" as const } };
};
