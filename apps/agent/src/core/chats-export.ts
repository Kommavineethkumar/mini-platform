// All chats as one ZIP: a Markdown file for each, as "Export as Markdown" writes it, and conversations.json with the same words in
// the shape core/chats-import.ts reads, so what Mini gives out can be brought into another Mini. Pure.
import { dayStamp, fileTitle, uniqueNames } from "@mini/bring/text";
import { zipFile } from "@mini/bring/zip";
import { chatMarkdown, replyText } from "./chat-export";
import type { Conversation, Run } from "./types";

type Runs = Readonly<Record<string, Run | undefined>>;

/** What was said in a chat, in order, for the file Mini reads back. No steps, files or settings. */
function saidIn(conv: Conversation, runs: Runs): { sender: "human" | "assistant"; text: string; created_at?: string }[] {
  const out: { sender: "human" | "assistant"; text: string; created_at?: string }[] = [];
  const add = (sender: "human" | "assistant", text: string, at: number | undefined): void => {
    if (text.trim()) out.push({ sender, text, ...(at && Number.isFinite(at) ? { created_at: new Date(at).toISOString() } : {}) });
  };
  for (const t of conv.brought?.turns ?? []) add(t.who === "you" ? "human" : "assistant", t.text, t.at);
  for (const it of conv.items) {
    if (it.kind === "user") add("human", it.text, it.at);
    else if (it.kind === "run") {
      const run = runs[it.runId];
      if (run) add("assistant", replyText(run), it.at);
    }
  }
  return out;
}

export interface ChatsZip { bytes: Uint8Array<ArrayBuffer>; count: number; /** Chats with nothing said in them. */ empty: number }

/** `read` gives a chat with its runs, or undefined when it is gone. */
export async function chatsZip(ids: readonly string[], read: (id: string) => Promise<{ conv: Conversation; runs: Runs } | undefined>, tell?: (done: number) => void): Promise<ChatsZip> {
  const files: [string, string][] = [], data: unknown[] = [], name = uniqueNames();
  let empty = 0;
  for (const [i, id] of ids.entries()) {
    const chat = await read(id);
    if (chat) {
      const { conv, runs } = chat, said = saidIn(conv, runs), day = dayStamp(new Date(conv.updatedAt));
      if (!said.length) empty++;
      else {
        files.push([`${name(`${day} ${fileTitle(conv.title, "Chat")}`)}.md`, chatMarkdown(conv, runs, { steps: true, date: true })]);
        data.push({ mini: 1, uuid: conv.id, name: conv.title, created_at: new Date(conv.createdAt).toISOString(), updated_at: new Date(conv.updatedAt).toISOString(), chat_messages: said });
      }
    }
    if (i % 10 === 9) tell?.(i + 1);
  }
  return { bytes: zipFile([...files, ["conversations.json", `${JSON.stringify(data, null, 1)}\n`]]), count: files.length, empty };
}
