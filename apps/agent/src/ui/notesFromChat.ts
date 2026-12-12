// "Notes from this chat" (a chat row's menu): opens Notes' "Kept about this" panel beside the Agent (Notes' view
// `about`, in the sidebar-panel slot), which lists the notes this chat's runs made and takes a jotted note that links
// back to the chat.
//
// The chat is named by its sidebar row id in `kinFrom` (CONTRACT § 3.4, Kin): Mini's shell stamps who sent it, so Notes
// knows it is one of the Agent's own chats without taking the Agent's word. Only the id and the chat's title go along.
import type { Controller } from "./controller";

export const NOTES_FROM_CHAT_LABEL = "Notes from this chat";
export const NOTES_APP = "dev.mini.notes";

/** The view to open for a chat: ids and its title, nothing of what was said in it. Pure. */
export function notesFromChatView(cv: { id: string; title: string }) {
  return { app: NOTES_APP, view: "about", slot: "sidebar-panel", params: { kinFrom: cv.id, title: cv.title.replace(/\s+/g, " ").trim().slice(0, 200) } } as const;
}

export function openNotesFromChat(c: Pick<Controller, "mini">, cv: { id: string; title: string }): void {
  try {
    c.mini.ui.openView(notesFromChatView(cv) as never);
  } catch {
    // outside the shell
  }
}
