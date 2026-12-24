// Is something typed at this session's prompt? Run the last command again must not add its command to a half typed line. Pure.
//
// The line tracker (linetrack.ts) follows the keys, which is not enough: it also saw the q that closed a pager, and it gives up
// after Tab or an arrow. So the prompt's row is remembered as it was before the first key at this prompt, and compared.
export class PromptLine {
  private before: string | null = null;

  /** The shell shows a new prompt. */
  prompt(): void { this.before = null; }

  /** Input is about to go to the shell at its prompt; `row` is the cursor's row now. */
  touch(row: string): void { this.before ??= row; }

  /** `current`: what the tracker holds, null when it cannot follow. `row`: the cursor's row now, up to its last character. */
  typed(current: string | null, row: string): boolean {
    if (current === "") return false;
    if (this.before !== null) return row !== this.before;
    // No key at this prompt yet: what the tracker holds was for a program, unless the shell shows it (typed ahead).
    return current !== null && row.includes(current);
  }
}
