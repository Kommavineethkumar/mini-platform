// A chat that was saved from here as a web page or as Markdown, read back for "Import chats". Both come from outside: only words are
// taken, as text, and they go through the same reader as any other export (chats-import.ts). Pure.
import { DATA_ID } from "./page";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : undefined);

/** The chat kept in a page Mini saved, or undefined when the page is not one. */
export function chatInPage(html: string): Rec | undefined {
  const open = new RegExp(`<script type="application/json" id="${DATA_ID}">`).exec(html);
  if (!open) return undefined;
  const from = open.index + open[0].length, to = html.indexOf("</script>", from);
  if (to < 0) return undefined;
  try {
    const chat = rec(JSON.parse(html.slice(from, to)));
    return chat?.mini === 1 && Array.isArray(chat.chat_messages) ? chat : undefined;
  } catch { return undefined; }
}

const DETAILS = /<details><summary>\d+ (?:actions?|steps?)<\/summary>\n\n[\s\S]*?\n\n<\/details>\n*/g;
const THEM = new Set(["agent", "chatgpt", "claude"]);

/**
 * The chat in a Markdown file Mini saved: its name, then each message under who said it. An answer has headings of its own, so only a
 * name that opens a message counts: "You", "Agent", another assistant's, the chat's own (a bot's), or the one the file starts with.
 */
export function chatInMarkdown(md: string): Rec | undefined {
  const text = md.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), title = /^\s*# (.+)\n/.exec(text)?.[1]?.trim();
  if (!title) return undefined;
  const lines = text.split("\n"), first = lines.find((l) => l.trim() && !l.startsWith("# ") && !/^_[^_]+_$/.test(l.trim()));
  const opens = /^## (.{1,200})$/.exec(first ?? "")?.[1]?.trim();
  if (!opens) return undefined;
  const isThem = (name: string): boolean => THEM.has(name.toLowerCase()) || name === title;
  const names = new Set(["You", "Agent", "ChatGPT", "Claude", title, opens]);
  const said: { sender: "human" | "assistant"; text: string }[] = [];
  let who: string | undefined, body: string[] = [], fence = "";
  const end = () => {
    const words = body.join("\n").replace(DETAILS, "").replace(/\n*_Attached: [^\n]*_\s*$/, "").trim();
    if (who !== undefined && words) said.push({ sender: isThem(who) ? "assistant" : "human", text: words });
    body = [];
  };
  for (const line of lines) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = !fence ? mark : line.trim().startsWith(fence) ? "" : fence;
    const name = fence || mark ? undefined : /^## (.{1,200})$/.exec(line)?.[1]?.trim();
    if (name && names.has(name)) { end(); who = name; } else body.push(line);
  }
  end();
  // Notes and documents are Markdown too: a chat has someone's own name or both sides in it.
  return said.length && (opens === "You" || isThem(opens) || said.some((s) => s.sender === "assistant")) ? { mini: 1, name: title, chat_messages: said } : undefined;
}
