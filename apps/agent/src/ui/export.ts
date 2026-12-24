// A chat or one run as Markdown, and the two ways out of the app: the clipboard and a `.md` file.
import { chatMarkdown, exportFileName, type ExportOptions } from "../core/chat-export";
import { chatLink } from "../core/chatLink";
import type { Conversation, Run } from "../core/types";
import { toast, toastError } from "./common";
import type { Controller } from "./controller";
import { copyText } from "./copy";

export { chatMarkdown, exportFileName, runMarkdown, type ExportOptions } from "../core/chat-export";

/** Hand the person a text file to save. False when this frame cannot. */
export function downloadText(name: string, text: string, type = "text/markdown;charset=utf-8"): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** What an export did, in words for the composer's info or error line. */
export interface ExportOutcome { ok: boolean; message: string }

export async function copyMarkdown(md: string, what: string): Promise<ExportOutcome> {
  if (!md) return { ok: false, message: "There is nothing to export yet." };
  const ok = await copyText(md);
  return ok ? { ok, message: `Copied ${what} as Markdown.` } : { ok, message: `Could not copy ${what} to the clipboard.` };
}

export function downloadMarkdown(md: string, name: string, what: string): ExportOutcome {
  if (!md) return { ok: false, message: "There is nothing to export yet." };
  const ok = downloadText(name, md);
  return ok ? { ok, message: `Saved ${what} as ${name}.` } : { ok, message: `Could not save ${what} as a file here.` };
}

/** What the file export reads: the open chat as the view holds it, and storage for the rest. */
export interface ChatFileSource {
  state: { conv?: Conversation | undefined; runs: Readonly<Record<string, Run | undefined>> };
  store: { getConversation(id: string): Promise<Conversation | undefined>; getRun(id: string, o?: { readOnly?: boolean }): Promise<Run | undefined> };
}

/**
 * A chat as the Markdown file a person saves: its title and day, each turn under who said it, what each run did as one
 * short line per action, and the names of what was attached. The open chat by default, or any chat by id. Every answer is
 * in it: a run the view does not hold (a long thread shows only its latest part) is read from storage. Only reads.
 * `o` leaves the actions and attached names out for a chat that is sent to another app (sendTo.ts).
 */
export async function chatFile(c: ChatFileSource, id?: string, o: ExportOptions = { steps: true, date: true }): Promise<{ title: string; name: string; markdown: string } | undefined> {
  const open = c.state.conv;
  const conv = !id || open?.id === id ? open : await c.store.getConversation(id);
  if (!conv) return undefined;
  const runs: Record<string, Run | undefined> = {};
  for (const it of conv.items) {
    if (it.kind !== "run" || runs[it.runId]) continue;
    runs[it.runId] = c.state.runs[it.runId] ?? (await c.store.getRun(it.runId, { readOnly: true }).catch(() => undefined));
  }
  const has = !!conv.brought?.turns.length || conv.items.some((it) => it.kind === "user" || (it.kind === "run" && !!runs[it.runId]));
  return { title: conv.title, name: exportFileName(conv.title), markdown: has ? chatMarkdown(conv, runs, o) : "" };
}

/** The chat's menu's "Export as Markdown": any chat of the list, open or not, into a `.md` file. Says how it went in a toast. */
export async function exportChatFromList(c: ChatFileSource & Pick<Controller, "mini">, cv: { id: string; title: string }): Promise<void> {
  const name = `“${cv.title}”`;
  const file = await chatFile(c, cv.id).catch(() => undefined);
  if (!file) return toastError(c, `Could not read ${name} to export it.`);
  if (!file.markdown) return toastError(c, `${name} has no messages to export yet.`);
  if (downloadText(file.name, file.markdown)) toast(c, `Saved ${name} as ${file.name}`);
  else toastError(c, `Could not save ${name} as a file here. Use “Copy this chat as Markdown” in Search instead.`);
}

/** "Copy link": the chat's own address (core/chatLink.ts) on the clipboard. It opens the chat for a person who has it, and says nothing of what is in it. */
export async function copyChatLink(c: Pick<Controller, "mini">, id: string): Promise<void> {
  const link = chatLink(id, c.mini.context?.workspace);
  if (link && (await copyText(link))) toast(c, "Link copied. It opens this chat for you in Mini.");
  else toastError(c, "Could not copy a link to this chat.");
}
