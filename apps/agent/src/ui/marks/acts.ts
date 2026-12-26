// What a press does with highlights: into the message box, onto the clipboard, to Notes and to Flashcards, by the ways Mini's apps
// already take words. Nothing is kept or sent anywhere before the person presses the button there.
import { sendTextRequest } from "@mini/sdk/sendTo";
import { chatsMarkdown, flashcardsPrompt, type Mark, type MarkedChat } from "../../core/marks";
import { copyText } from "../copy";
import { quoteText } from "../MessageMenu";
import { toast, toastError } from "../common";
import type { Controller } from "../controller";
import { chatBack } from "../sendTo";

export const plural = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
export const said = (c: Controller, e: unknown): void => toastError(c, e instanceof Error ? e.message : String(e));
/** Runs a change and says what went wrong with it. True when it was made. */
export async function tried(c: Controller, work: Promise<unknown>): Promise<boolean> {
  try { await work; return true; } catch (e) { said(c, e); return false; }
}

/** The passage as a quote in the message box, to ask about just that part. Nothing is sent. */
export function askAbout(c: Controller, text: string): void {
  c.set({ prefill: { text: quoteText(text), n: (c.state.prefill?.n ?? 0) + 1 } });
}
export async function copyMarks(c: Controller, chats: readonly MarkedChat[]): Promise<void> {
  const n = chats.reduce((x, y) => x + y.marks.length, 0);
  if (await copyText(chatsMarkdown(chats)).catch(() => false)) toast(c, n === 1 ? "Highlight copied" : `${plural(n, "highlight")} copied`);
  else toastError(c, "Could not copy: the clipboard is not available here.");
}

const back = (chats: readonly MarkedChat[]) => { const [one] = chats; return chats.length === 1 && one ? chatBack(one.chat, one.marks.length === 1 ? one.marks[0]?.item : undefined) : undefined; };
async function hand(c: Controller, to: string, app: string, text: string, title: string, chats: readonly MarkedChat[]): Promise<void> {
  const way = back(chats), req = sendTextRequest({ text, title, ...(way ? { back: way } : {}) });
  if (!req) return;
  try {
    const r = await c.mini.intents.send({ ...req, choose: false, to });
    if (r.ok || r.handler || r.status === "cancelled" || r.status === "pending") return;
    toastError(c, r.status === "none" ? `${app} is not here. Add it from the Library, then try again.` : `Could not open ${app}. Try again.`);
  } catch { toastError(c, `Could not open ${app}. Try again.`); }
}
/** Notes opens its own sheet with them; the note is made when the person saves it there. */
export function marksToNotes(c: Controller, chats: readonly MarkedChat[]): Promise<void> {
  const title = chats.length === 1 ? `Highlights: ${chats[0]?.title ?? "Agent chat"}` : "Highlights from Agent";
  return hand(c, "dev.mini.notes", "Notes", chatsMarkdown(chats), title, chats);
}
/** One passage goes to Flashcards' own form, to write its question. Several go to the Agent, which writes the cards when the person sends it. */
export function marksToCards(c: Controller, chats: readonly MarkedChat[]): void {
  const only = chats.length === 1 && chats[0]?.marks.length === 1 ? (chats[0].marks[0] as Mark) : undefined;
  if (only) { void hand(c, "dev.mini.flashcards", "Flashcards", only.note ? `${only.text}\n\n${only.note}` : only.text, chats[0]?.title ?? "Agent chat", chats); return; }
  c.newChat();
  c.usePrompt(flashcardsPrompt(chats));
}
