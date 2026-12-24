// "Send to…" on an answer (its ⋯ menu) and on a whole chat (the chat's menu): the words go to an app the person picks, as clean
// Markdown, with the way back to this chat. An answer is sent as Copy reply copies it, and a chat as "Copy this chat as Markdown"
// writes it: never a step, what a tool returned, reasoning, or what was attached (core/chat-export.ts). What an answer read goes
// under it, as "Copy with sources" puts it there: `sources` already leaves out what came from a private tab (core/sources.ts).
import { readAloudView } from "@mini/sdk/readAloud";
import { type SendBack, selectedMarkdown, sendTextRequest, sendTitle, sendTo } from "@mini/sdk/sendTo";
import { closeOpenFence } from "../core/chat-export";
import type { Conversation, Source } from "../core/types";
import { toastError } from "./common";
import type { Controller } from "./controller";
import { type ChatFileSource, chatFile } from "./export";
import { selectionIn, withSources } from "./notesFromChat";
import { answerTitle } from "./slides";

/** The words selected in the answer's own text. Selected steps, output, cards or sources are not the answer: "" then. */
export function replySelection(item: Element | null | undefined, sel: Selection | null = item?.ownerDocument?.getSelection() ?? null): string {
  const picked = selectionIn(item, sel);
  if (!picked || !sel) return "";
  const at = sel.getRangeAt(0).commonAncestorContainer;
  return (at instanceof Element ? at : at.parentElement)?.closest(".msg-agent") ? picked : "";
}

/** What the person asked just before the answer in `itemId`. */
export function questionOf(conv: Pick<Conversation, "items"> | undefined, itemId: string): string | undefined {
  const items = conv?.items ?? [];
  for (let i = items.findIndex((x) => x.id === itemId) - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === "user") return it.text;
  }
}

/** The way back to the chat, at one answer when it is named (`seamItemOf`, chatPlace.ts reads it). */
export const chatBack = (conversationId: string, item?: string): SendBack =>
  ({ view: "main", params: { conversationId, ...(item ? { seamItem: item, seam: true } : {}) } });

export function answerRequest(chat: { id: string; title: string }, itemId: string, text: string, picked = "", question?: string, sources: readonly Source[] = [], named = true) {
  return sendTextRequest({
    text: withSources(closeOpenFence(picked ? selectedMarkdown(text, picked) : text).trim(), sources),
    title: named ? sendTitle(answerTitle(text), question, chat.title) : sendTitle(answerTitle(text), "Answer"), ...(named ? { back: chatBack(chat.id, itemId) } : {}),
  });
}

/** An answer, or the part of it that was selected, to an app the person picks. */
export async function sendAnswer(c: Pick<Controller, "mini" | "state">, chat: { id: string; title: string }, itemId: string, text: string, of: { picked?: string; sources?: readonly Source[]; /** Whether the chat may be named there; false after a private tab or in a Room. */ named?: boolean }, stay?: () => void): Promise<void> {
  const conv = c.state.conv?.id === chat.id ? c.state.conv : undefined;
  const req = answerRequest(chat, itemId, text, of.picked, questionOf(conv, itemId), of.sources, of.named);
  if (req) await sendTo(c.mini, req, stay);
}

/** An answer, or the part of it that was selected, read by Voice beside the chat. What it read is not said. */
export function readAnswer(c: Pick<Controller, "mini" | "state">, chat: { id: string; title: string }, itemId: string, text: string, picked = ""): void {
  const conv = c.state.conv?.id === chat.id ? c.state.conv : undefined;
  const req = answerRequest(chat, itemId, text, picked, questionOf(conv, itemId)), view = req && readAloudView("dev.mini.agent", req.data);
  if (view) c.mini.ui.openView(view as never);
}

/** A whole chat, open or not: what was asked and answered, as the copy of a chat has it. */
export async function sendChat(c: ChatFileSource & Pick<Controller, "mini">, cv: { id: string; title: string }): Promise<void> {
  const file = await chatFile(c, cv.id, { date: true }).catch(() => undefined);
  if (!file) return toastError(c, `Could not read “${cv.title}” to send it.`);
  const req = sendTextRequest({ text: file.markdown, title: sendTitle(file.title, "Chat"), back: chatBack(cv.id) });
  if (!req) return toastError(c, `“${cv.title}” has no messages to send yet.`);
  await sendTo(c.mini, req);
}
