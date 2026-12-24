// The messages client and what Home reads through it. Apart from the Messages page, so Home does not load that
// page's code to count.
import type { MiniMessages } from "@mini/sdk";
import type { Conversation } from "@mini/types";
import { mini } from "./host";
import type { Session } from "./session";
import { bare } from "./util";

/** The messages client aimed at the org this Portal shows (it may not be the shell's context org). */
export function messagesFor(s: Pick<Session, "account" | "org">): MiniMessages {
  const m = mini.messages;
  return typeof m.at === "function" ? m.at({ account: s.account, org: bare(s.org.id) }) : m;
}

/** The person's conversations, or none where messages are not to be had: Home says nothing about them then, and the Messages page says why. */
export async function conversationsForHome(s: Pick<Session, "account" | "org">): Promise<Conversation[]> {
  if (!(mini as { messages?: unknown }).messages) return [];
  try { return await messagesFor(s).conversations(); } catch { return []; }
}
