// The bar's "New chat" (AK17). It listens before the view reads its chats: the SDK keeps no call for a handler that comes later, so a
// press while they were still being read got no answer, and half a minute later the person was told the Agent did not answer.

type Handle = (action: "agent.chat.new.v1", fn: () => Promise<{ started: true }>) => unknown;

/** Answers "New chat" from now on, and starts it once the returned function says that the view has its chats. */
export function answerNewChat(mini: { handle: Handle }, c: { newChat(): unknown }): () => void {
  let ready = (): void => undefined;
  const chatsRead = new Promise<void>((done) => { ready = done; });
  mini.handle("agent.chat.new.v1", async () => { await chatsRead; c.newChat(); return { started: true }; });
  return ready;
}
