// The menu rows that hand a file or folder of Files to the Editor, a terminal or the Agent (sends.ts), and what is said after.
import { mini } from "@mini/sdk";
import type { Preview } from "../core";
import { WORKSPACE } from "../policy";
import type { MoreRow } from "../MoreMenu";
import { askSend, canAsk, contactsSend, contactsType, editorSend, MAX_SENT_BASE64, opensAsText, terminalSend, type Sent } from "./sends";

/** Send it. A refusal was already said by the shell; only a lost answer is said here. */
async function send(sent: Sent, lost: string, opened?: string): Promise<void> {
  try {
    const answer = await mini.intents.send(sent);
    if (answer.ok && opened) mini.ui.toast(opened);
  } catch { mini.ui.toastError(lost); }
}

/** A command of a page's shell block at a prompt in its folder; `steps` keeps the next ones in the same terminal. False when it was not taken, which was said. */
export async function putCommandIn(folder: string, command: string, steps: string): Promise<boolean> {
  try { return (await mini.intents.send({ intent: "open.terminal", data: { ...terminalSend(folder, "dir").data, command, steps } })).ok; }
  catch { mini.ui.toastError("Files could not put the command in Terminal. Try again."); return false; }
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

/**
 * A contacts file or a table (.vcf, .csv) goes with what is in it, since the app that takes it may not read the workspace. Mini
 * shows where it can go before anything leaves. Nothing for any other file.
 */
export function contactsRow(path: string, unsaved?: () => boolean): MoreRow[] {
  const failed = "Files could not send the file. Try again.";
  const go = async () => {
    const from = mini.context?.workspace;
    let base64: string;
    try { base64 = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" }); }
    catch (e) { mini.ui.toastError(/larger than/i.test((e as { message?: string } | null)?.message ?? "") ? TOO_LARGE : failed); return; }
    if (from !== mini.context?.workspace) { mini.ui.toastError("The workspace changed, so the file was not sent."); return; }
    if (!base64) { mini.ui.toastError("The file is empty, so there is nothing to send."); return; }
    if (base64.length > MAX_SENT_BASE64) { mini.ui.toastError(TOO_LARGE); return; }
    await send(contactsSend(path, base64), failed, unsaved?.() ? "The saved file was sent. Your edits here are not saved yet." : undefined);
  };
  return contactsType(path) ? [{ key: "send-file", label: "Send to another app…", icon: "send", onSelect: () => void go() }] : [];
}
const TOO_LARGE = "The file is larger than 2 MB, so it cannot be sent to another app.";
