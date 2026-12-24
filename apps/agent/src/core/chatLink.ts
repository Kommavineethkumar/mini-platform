// A link to one chat: `ai://chat/<chat id>?ws=<workspace>` (D92). It shows that chat to a person who has it and does nothing
// else: the shell (ui/shell/src/state/openLink.ts) hands the Agent only the two params below, so a link never writes in the
// message box, never sends and never starts a run. It carries ids only, never the chat's title or words.

/** The view params a link may carry. The shell keeps a checked copy (openLink.agent.test.ts there ties the two). */
export const CHAT_LINK_RULES: Readonly<Record<"conversationId" | "ws", RegExp>> = {
  conversationId: /^[A-Za-z0-9_-]{1,64}$/,
  ws: /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/,
};

/** The link to chat `id`, naming the workspace it is in when that can be written. Null for an id no link can carry. */
export function chatLink(id: string, workspace?: string | null): string | null {
  if (!CHAT_LINK_RULES.conversationId.test(id)) return null;
  return `ai://chat/${id}${workspace && CHAT_LINK_RULES.ws.test(workspace) ? `?ws=${workspace}` : ""}`;
}
