// Rebuilds the line a person is typing from the keystrokes sent to the shell (pure: no DOM, no SDK).
//
// The terminal never sees "the command": it only forwards keys. This follows the simple cases exactly (typing, Backspace,
// Ctrl+U, Ctrl+W, a paste) and gives up on the rest: once an arrow key, Tab completion, Ctrl+R or any other editing key is
// pressed, the shell's line no longer matches ours, so that line is marked unreliable and is not reported when Enter is
// pressed. A wrong command in the history would be worse than a missing one.
//
// Limits, honestly: a lone Escape waits for the next key to decide what it was (and taints the line either way), and text
// the shell inserts itself (history expansion, completion) is never seen here.

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
// eslint-disable-next-line no-control-regex
const CSI = /^\x1b\[[0-9;?]*[ -/]*[@-~]/;
// eslint-disable-next-line no-control-regex
const CSI_PARTIAL = /^\x1b(?:\[[0-9;?]*[ -/]*)?$/;

export class LineTracker {
  private line = "";
  private tainted = false;
  /** The start of an escape sequence whose end has not arrived yet. */
  private pending = "";
  /** Between the marks of a bracketed paste: a line break there is text, and the shell waits for an Enter that is typed. */
  private pasting = false;
  /** The lines of such a paste above the one the cursor is in. */
  private above: string[] = [];

  /** Feed one chunk of keystrokes; returns the lines that chunk submitted (Enter), oldest first. */
  feed(data: string): string[] {
    const out: string[] = [];
    const s = this.pending + data;
    this.pending = "";
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === "\x1b") {
        const rest = s.slice(i);
        if (CSI_PARTIAL.test(rest) || rest === "\x1bO") { this.pending = rest; break; }
        const m = CSI.exec(rest);
        if (m) {
          if (m[0] === PASTE_START || m[0] === PASTE_END) this.pasting = m[0] === PASTE_START; else this.tainted = true;
          i += m[0].length;
          continue;
        }
        // SS3 (application cursor keys: ESC O A) or Alt+key (ESC then the key).
        this.tainted = true;
        i += rest.startsWith("\x1bO") ? 3 : 2;
        continue;
      }
      i++;
      if (this.pasting && (c === "\r" || c === "\n")) { this.above.push(this.line); this.line = ""; }
      else if (c === "\r" || c === "\n") {
        if (!this.tainted) out.push(...[...this.above, this.line].filter((l) => l.trim()));
        this.reset();
      } else if (c === "\x7f" || c === "\b") this.line = this.line || !this.above.length ? Array.from(this.line).slice(0, -1).join("") : this.above.pop() ?? "";
      else if (c === "\x15" && this.above.length) this.tainted = true; // shells differ: this line of the paste, or all of it
      else if (c === "\x15" || c === "\x03") this.reset(); // Ctrl+U kills the line, Ctrl+C abandons it
      else if (c === "\x04" && !this.line) this.reset(); // Ctrl+D on an empty line: end of input
      else if (c === "\x17") this.line = this.line.replace(/\S+\s*$/, ""); // Ctrl+W
      else if (c < " ") this.tainted = true; // Tab, Ctrl+A, Ctrl+R, …: the shell edits the line in ways we cannot follow
      else this.line += c;
    }
    return out;
  }

  /** The line typed so far, or null when it no longer matches the shell's (an edit it cannot follow, an escape half-sent) or is several lines. */
  get current(): string | null { return this.tainted || this.pending || this.above.length ? null : this.line; }

  private reset(): void { this.line = ""; this.above = []; this.tainted = false; }
}
