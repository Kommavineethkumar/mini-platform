// "Latest": while a pane is scrolled back, a small pill over its foot takes the person down to the newest output again, as the pill in the
// chats does, and says when more was printed there meanwhile. It is drawn over the terminal, so the grid never changes size, and a
// program that has the whole screen (an editor, a pager) has nothing above it and never shows one.
import { leaveGhost } from "@mini/kit";
import type { Terminal } from "@xterm/xterm";

/** How many rows above the end count as reading back: one flick of the wheel by accident is not it. */
export const AWAY_ROWS = 3;

/** Pure: is this far enough above the end to offer the way down? */
export const readingBack = (b: { type: string; baseY: number; viewportY: number }): boolean => b.type === "normal" && b.baseY - b.viewportY >= AWAY_ROWS;

export class LatestPill {
  private pill: HTMLButtonElement | null = null;
  private word: HTMLSpanElement | null = null;
  private frame = 0;
  private offs: { dispose(): void }[];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal, private readonly went: () => void) {
    const again = () => this.schedule();
    this.offs = [term.onScroll(again), term.onResize(again), term.buffer.onBufferChange(again), term.onWriteParsed(() => { if (this.pill) this.say("New output"); })];
  }

  /** What the pill says now, or null while there is none (tests). */
  get said(): string | null { return this.word?.textContent ?? null; }

  /** Look again on the next frame: a flood of output or a flick of the wheel asks many times. */
  private schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; if (readingBack(this.term.buffer.active)) this.show(); else this.clear(); });
  }

  private show(): void {
    if (this.pill) return;
    const pill = document.createElement("button"), word = document.createElement("span");
    pill.type = "button";
    pill.className = "latest-pill";
    pill.title = "Go to the newest output";
    pill.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    pill.appendChild(word);
    // A press keeps what is selected, and is not the start of a new selection in the terminal below.
    pill.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    pill.addEventListener("click", (e) => { e.stopPropagation(); this.term.scrollToBottom(); this.clear(); this.went(); });
    // The wheel over the pill still scrolls the terminal under it.
    pill.addEventListener("wheel", (e) => { const n = Math.round(e.deltaMode === 1 ? e.deltaY : e.deltaY / 16) || Math.sign(e.deltaY); if (n) this.term.scrollLines(n); }, { passive: true });
    this.pill = pill;
    this.word = word;
    this.say("Latest");
    this.host.appendChild(pill);
  }

  private say(words: string): void { if (this.word && this.word.textContent !== words) this.word.textContent = words; }

  private clear(): void {
    const pill = this.pill;
    if (!pill) return;
    this.pill = this.word = null;
    const held = document.activeElement === pill;
    leaveGhost(pill);
    pill.remove();
    // It went away under the keyboard, which goes back to the terminal and not to the page.
    if (held) this.term.focus();
  }

  dispose(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const o of this.offs) o.dispose();
    this.offs = [];
    this.pill?.remove();
    this.pill = this.word = null;
  }
}
