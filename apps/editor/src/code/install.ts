// Code help (Labs, `labsCode`): the line that installs a missing program, put at the prompt of a new Terminal tab in the workspace's
// folder. It goes as Mini's `open.terminal` (CONTRACT § 3.8), as "Open a terminal here" does, so Terminal comes to the front with
// the line typed and never run: the person reads it and presses Enter. Where no app takes it, the line is copied instead.
import { mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import { sentPath } from "../handOff";

export async function putInTerminal(line: string, language: string): Promise<void> {
  const went = await mini.intents.send({ intent: "open.terminal", data: { cwd: sentPath(""), command: line, name: `Install for ${language}` } }).catch(() => null);
  if (went?.ok || went?.status === "cancelled") return; // Terminal is in front with the line in it; or the person closed the choice
  if (await copyText(line)) mini.ui.toast("Copied the line. Paste it in a terminal and press Enter.");
  else mini.ui.toastError(`Terminal could not be opened. Run this line in one: ${line}`);
}
