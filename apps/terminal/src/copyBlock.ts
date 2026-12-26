// "Copy command and output": what ran and what it printed as one Markdown code block, to paste into a chat, an issue or a note.
// The output is the same text that Copy output gives. The command is new beside it, so a value in it that looks like a secret is
// covered (sendTo.ts), and a command whose text was not kept (cmdLog.ts `untold`) has no such copy.
import { sendBlock } from "@mini/sdk/sendTo";
import { lineCount } from "./paste";
import { coverText } from "./sendTo";

/** The block, and what to say once it is on the clipboard. The first line of the command stands after "$", each further one after ">". */
export function commandAndOutput(command: string, out: { text: string; cut: boolean }): { text: string; said: string } {
  // Marked first, covered after: a line that starts with a name would be read as a setting, whose value is all the rest.
  const typed = coverText(command.split("\n").map((l, i) => `${i ? ">" : "$"} ${l}`).join("\n"));
  const n = lineCount(out.text);
  const said = [
    n ? `Copied the command and ${n} ${n === 1 ? "line" : "lines"}` : "Copied the command. It printed nothing",
    ...(out.cut ? ["The rest had scrolled out of the terminal"] : []),
    ...(typed.covered ? ["What looked like a secret in the command is covered"] : []),
  ].join(". ");
  return { text: sendBlock(n ? `${typed.text}\n${out.text}` : typed.text), said };
}
