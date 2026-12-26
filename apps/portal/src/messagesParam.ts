// The Portal view's params for Messages (`{ section: "messages", conversation, message }` from the shell's inbox, `{ section: "messages",
// to }` from its launcher): a conversation to open, whom to start a direct message to, or the messages that wait to go out. Pure.

const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

/** What Messages opens on, as its own nav params, or none. Untrusted: a conversation is only looked up, and a new message is never sent from here. */
export function messagesParam(params: unknown): Record<string, string> | undefined {
  const p = params as { section?: unknown; conversation?: unknown; message?: unknown; to?: unknown; waiting?: unknown } | null | undefined;
  if (!p || typeof p !== "object" || p.section !== "messages") return undefined;
  if (typeof p.conversation === "string" && ID.test(p.conversation)) return { conversation: p.conversation, ...(typeof p.message === "string" && ID.test(p.message) ? { message: p.message } : {}) };
  // What of theirs waits to go out, for one that could not.
  if (p.waiting === "1") return { waiting: "1", at: String(Date.now()) };
  const to = typeof p.to === "string" ? p.to.trim() : "";
  return to && to.length <= 200 && !/\p{Cc}/u.test(to) ? { to } : undefined;
}
