// The menu rows that hand a file or folder of Files to the Editor, a terminal or the Agent (sends.ts), and what is said after.
import { mini } from "@mini/sdk";
import type { Preview } from "../core";
import type { MoreRow } from "../MoreMenu";
import { askSend, canAsk, editorSend, opensAsText, terminalSend, type Sent } from "./sends";

/** Send it. A refusal was already said by the shell; only a lost answer is said here. */
async function send(sent: Sent, lost: string, opened?: string): Promise<void> {
  try {
    const answer = await mini.intents.send(sent);
    if (answer.ok && opened) mini.ui.toast(opened);
  } catch { mini.ui.toastError(lost); }
}

export const terminalRow = (path: string, kind: string): MoreRow => ({
  key: "open-terminal", label: "Open a terminal here", icon: "term",
  onSelect: () => void send(terminalSend(path, kind), "Files could not open a terminal here. Try again."),
});

/** `line` is asked at the press. `unsaved`: the file has edits here that the Editor will not see. Nothing for a picture, a program or a key. */
export function editorRow(path: string, preview?: Preview | null, line?: () => number | undefined, unsaved?: () => boolean): MoreRow[] {
  return opensAsText(path, preview) ? [{
    key: "open-editor", label: "Open in Editor", icon: "code",
    onSelect: () => void send(editorSend(path, line?.()), "Files could not open the file in the Editor. Try again.",
      unsaved?.() ? "The Editor opened the saved file. Your edits here are not saved yet." : undefined),
  }] : [];
}

/** `text` is what is on screen at the press. */
export function askRow(path: string, text: () => string | undefined, unsaved?: () => boolean): MoreRow[] {
  return canAsk(path, text()) ? [{
    key: "ask-agent", label: "Ask the Agent about this file", icon: "agent", agent: true,
    onSelect: () => { const sent = askSend(path, text(), unsaved?.()); if (sent) void send(sent, "Files could not hand the file to the Agent. Try again."); },
  }] : [];
}
