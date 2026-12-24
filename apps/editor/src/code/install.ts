// Code help (Labs, `labsCode`): the line that installs a missing program, put at the prompt of a new Terminal session. It is typed
// and never run: the person reads it and presses Enter. Where that can't be done, it is copied instead.
import { mini } from "@mini/sdk";
import { copyText } from "../clipboard";

/** Time for a new shell to come to its prompt, so the line is not echoed twice. */
const PROMPT_MS = 700;

export async function putInTerminal(line: string, language: string): Promise<void> {
  try {
    try { mini.ui.openView({ app: "dev.mini.terminal", view: "main" }); } catch { /* the session still starts in a view that is open */ }
    const sessionId = (await mini.call<{ sessionId?: string } | null>("terminal.start.v1", { name: `Install for ${language}` }))?.sessionId;
    if (!sessionId) throw new Error("No session");
    await new Promise((r) => { setTimeout(r, PROMPT_MS); });
    await mini.call("terminal.input.v1", { sessionId, data: line, appendNewline: false });
    mini.ui.toast("The line is in Terminal. Press Enter there to run it.");
  } catch {
    if (await copyText(line)) mini.ui.toast("Copied the line. Paste it in a terminal and press Enter.");
    else mini.ui.toastError(`Terminal could not be opened. Run this line in one: ${line}`);
  }
}
