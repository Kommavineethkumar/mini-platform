// The command a selection in the text is, for "Put in Terminal": one line, whole or a part of it, that can wait at a prompt. Pure.
import { commandOf, isShell } from "@mini/kit/src/shellLines";

/** What a state offers that this needs (so it is read without a view). */
export interface Selected {
  doc: { lines: number; line(n: number): { text: string }; lineAt(pos: number): { number: number; from: number }; sliceString(from: number, to: number): string };
  selection: { ranges: readonly unknown[]; main: { from: number; to: number; empty: boolean } };
}
export interface SelectedCommand {
  command: string;
  /** It stands where commands are written (a shell script, a shell block of a Markdown page, after a `$ ` prompt), so it is offered at once. Elsewhere it may be anything: More has it. */
  sure: boolean;
}

/** Longer than this is no line to send, and need not be read. */
const MAX_READ = 4000;
/** How far above the selection the start of a Markdown block is looked for. */
const MAX_ABOVE = 400;

/** Whether line `n` of a Markdown page is inside a block marked as a shell's. */
function inShellBlock(doc: Selected["doc"], n: number): boolean {
  for (let i = n - 1; i >= 1 && i >= n - MAX_ABOVE; i--) {
    const fence = /^\s*(?:`{3,}|~{3,})\s*(\S*)/.exec(doc.line(i).text);
    if (fence) return isShell(fence[1]);
  }
  return false;
}

export function selectedCommand(state: Selected, kind: "shell" | "markdown" | "other"): SelectedCommand | null {
  const { from, to, empty } = state.selection.main;
  if (empty || to - from > MAX_READ || state.selection.ranges.length > 1) return null;
  const text = state.doc.sliceString(from, to), command = commandOf(text);
  if (!command) return null;
  return { command, sure: kind === "shell" || /^\s*\$ /.test(text) || (kind === "markdown" && inShellBlock(state.doc, state.doc.lineAt(from).number)) };
}
