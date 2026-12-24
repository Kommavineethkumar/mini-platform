// The line at the foot of a pane: after a failure (afterFailBar.tsx) and after a pull (afterPullBar.tsx). It is drawn over the
// terminal, so the grid keeps its size and the shell redraws nothing. Where it would cover the prompt, the drawn terminal moves up
// behind it by just that much (a transform: rows and columns are the same). It never takes the keyboard. One of them at a time.
import type { Terminal } from "@xterm/xterm";
import { render, type ComponentChildren } from "preact";
import "./afterFail.css";

export interface FootDeps {
  draw(): void;
  /** Esc in the line: what was open over it closes. False when nothing was, and the keyboard goes to the terminal. */
  back(): boolean;
  /** The drawn terminal moved. */
  moved(): void;
}

export class FootBox {
  el: HTMLDivElement | null = null;
  private shift = 0;
  private frame = 0;
  private readonly offs: { dispose(): void }[];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal, private readonly d: FootDeps) {
    const again = () => this.schedule();
    this.offs = [term.onWriteParsed(again), term.onCursorMove(again), term.onScroll(again), term.onResize(again)];
  }

  show(what: ComponentChildren): void {
    if (!this.el) {
      const box = document.createElement("div");
      box.className = "after-box";
      // A press keeps the selection and the keyboard where they are, and is not the start of a selection in the terminal.
      box.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      box.addEventListener("click", (e) => e.stopPropagation());
      // Esc closes the open list first, then goes back to the terminal; the line stays.
      box.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault(); e.stopPropagation();
        if (!this.d.back()) this.term.focus();
      });
      // Before the terminal, whose own field keeps Tab for the shell: this way the line is reached from the tabs.
      this.host.prepend(box);
      this.el = box;
    }
    this.host.classList.add("has-after");
    render(what, this.el);
    this.fit();
  }

  /** Look again on the next frame: something was printed or typed, or the pane has another size. */
  schedule(): void {
    if (!this.el || this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.d.draw(); });
  }

  /** Move the drawn terminal up by as much as the line would cover of what is written there. */
  private fit(): void {
    const screen = this.host.querySelector<HTMLElement>(".xterm-screen"), b = this.term.buffer.active, { rows } = this.term;
    if (!this.el || !screen || !rows) return;
    // Scrolled back, the last rows are not the prompt's: nothing moves while the person reads.
    if (b.viewportY !== b.baseY) return;
    let row = rows - 1;
    while (row > b.cursorY && !b.getLine(b.baseY + row)?.translateToString(true)) row--;
    const at = screen.getBoundingClientRect(), pane = this.host.getBoundingClientRect();
    const written = at.top - pane.top + this.shift + ((row + 1) * at.height) / rows;
    const high = [...this.el.querySelectorAll<HTMLElement>(".after-line, .after-since")].reduce((n, el) => n + el.offsetHeight, 0); // the open list lies over the output, the prompt stays in sight
    this.move(Math.ceil(Math.min(high, Math.max(0, written - (pane.height - high)))));
  }

  private move(px: number): void {
    if (px === this.shift) return;
    this.shift = px;
    if (px) this.host.style.setProperty("--after-shift", `${-px}px`); else this.host.style.removeProperty("--after-shift");
    this.d.moved();
  }

  clear(): void {
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    if (!this.el) return;
    const held = this.el.contains(document.activeElement);
    render(null, this.el);
    this.el.remove();
    this.el = null;
    this.host.classList.remove("has-after");
    this.move(0);
    // It went away under the keyboard: that goes to the terminal, not to the page.
    if (held) this.term.focus();
  }

  dispose(): void { for (const o of this.offs) o.dispose(); this.clear(); }
}
