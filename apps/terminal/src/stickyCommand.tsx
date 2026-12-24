// Labs: Keep the command in sight. While a pane is scrolled back inside a command's output, one line over the top row says which
// command it is and how it ended; pressing it goes to the start of that command. It is drawn over the terminal, so the grid never
// changes size, and it sits under the find bar. cmdLog.ts `reading` decides when there is something to say.
import { Icon } from "@mini/kit";
import type { Terminal } from "@xterm/xterm";
import { render } from "preact";
import { ending, endingLine, shortCommand, untoldReason, type CmdEntry } from "./cmdLog";
import { maskedText } from "./secretCover";
import type { SessionLog } from "./sessionLog";
import "./stickyCommand.css";

function StickyLine({ entry: e, cover, onGo }: { entry: CmdEntry; /** Cover secrets on screen counts here too. */ cover: boolean; onGo(): void }) {
  const entry = cover && e.command !== null ? { ...e, command: maskedText(e.command) } : e;
  const { kind, icon } = ending(entry);
  const name = shortCommand(entry), how = endingLine(entry), [word = how, took] = how.split(" · ");
  return (
    <button type="button" class="sticky-cmd" title={entry.command ?? untoldReason(entry)} aria-label={`Go to the start of ${entry.command === null ? "this command" : name}. ${how}`}
      // A press keeps the selection, and is not the start of a new one in the terminal below.
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={(e) => { e.stopPropagation(); onGo(); }}>
      <Icon name="up" size={12} />
      <code data-told={entry.command === null ? undefined : ""}>{name}</code>
      <span class="sticky-how" data-kind={kind}><Icon name={icon} size={12} />{word}{took && <span class="sticky-took"> · {took}</span>}</span>
    </button>
  );
}

export class StickyCommand {
  private box: HTMLDivElement | null = null;
  private frame = 0;
  private offs: { dispose(): void }[];

  constructor(private readonly host: HTMLElement, private readonly term: Terminal, private readonly log: SessionLog, private readonly went: () => void, private readonly covering: () => boolean = () => false) {
    const again = () => this.schedule();
    this.offs = [term.onScroll(again), term.onResize(again), term.buffer.onBufferChange(again)];
    host.classList.add("has-sticky");
    this.schedule();
  }

  /** Look again on the next frame: a flood of output or a flick of the wheel asks many times. */
  schedule(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private draw(): void {
    const entry = this.log.reading();
    if (!entry) { this.clear(); return; }
    if (!this.box) {
      this.box = document.createElement("div");
      this.box.className = "sticky-box";
      // The wheel over the line still scrolls the terminal under it.
      this.box.addEventListener("wheel", this.wheel, { passive: true });
      this.host.appendChild(this.box);
    }
    const screen = this.host.querySelector<HTMLElement>(".xterm-screen");
    const cell = screen && this.term.rows ? screen.getBoundingClientRect().height / this.term.rows : 0;
    if (cell > 0) this.box.style.setProperty("--sticky-row", `${cell}px`);
    render(<StickyLine entry={entry} cover={this.covering()} onGo={() => { this.log.goTo(entry); this.went(); }} />, this.box);
  }

  private wheel = (e: WheelEvent) => {
    const rows = e.deltaMode === 1 ? e.deltaY : e.deltaY / 16;
    const n = Math.abs(rows) < 1 ? Math.sign(rows) : Math.round(rows);
    if (n) this.term.scrollLines(n);
  };

  private clear(): void {
    if (!this.box) return;
    const held = this.box.contains(document.activeElement);
    render(null, this.box);
    this.box.remove();
    this.box = null;
    // The line went away under the keyboard: it goes back to the terminal, not to the page.
    if (held) this.term.focus();
  }

  dispose(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const o of this.offs) o.dispose();
    this.offs = [];
    this.clear();
    this.host.classList.remove("has-sticky");
  }
}
