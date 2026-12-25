// The keys of a new terminal wait while a line of Mini's own is on its way to its first prompt (Labs: `labs.projectdesk`; vars.ts), so that
// line never lands in the middle of what the person types, and what they typed comes after it, whole and in order. Pure: no DOM, no SDK.

/** What may wait. Past it none of it is sent, as with keys typed before the shell is connected (live.ts). */
export const MAX_KEPT = 64 * 1024;
type Keys = string | Uint8Array;

/**
 * What a terminal answers its shell by itself (its kind, where the cursor is, its colours, that it has the focus) comes the way keys do. A shell
 * that asks waits for the answer before it draws its prompt, so those go at once.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences start with ESC
const ANSWER = /^\x1b(?:\[[?>=]?[\d;:]*(?:[cRnt]|\$y)|\[\?\d+u|\[[IO]$|[\]P].)/s;
export const isAnswer = (data: Keys): boolean => typeof data === "string" && ANSWER.test(data);

export class FirstLine {
  private keys: { data: Keys; typed: boolean }[] | null = [];
  private size = 0;
  /** When the first key came that waits, in unix ms. */
  since: number | null = null;
  /** Ctrl+C or Ctrl+D: the person wants the shell as it is, now. */
  stop = false;

  /** `typed`: in this pane; else it came from another one (broadcast) or a snippet, and goes to this shell alone. */
  keep(data: Keys, typed: boolean): void {
    this.since ??= Date.now();
    if (data === "\x03" || data === "\x04") this.stop = true;
    this.size += data.length;
    if (this.size > MAX_KEPT) this.keys = null;
    this.keys?.push({ data, typed });
  }
  /** The connection was lost meanwhile: a part of a line is worse than none. */
  drop(): void { this.keys = null; }
  take(): readonly { data: Keys; typed: boolean }[] { const all = this.keys ?? []; this.keys = null; return all; }
}
