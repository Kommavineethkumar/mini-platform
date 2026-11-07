// Short facts about what happened on a tab while the agent was driving it (a dialog was answered, a file request was cancelled),
// handed to the agent in the `notes` of its next result. A leaf module so pages.ts and the actions can both use it.

const MAX = 6;
const notes = new Map<string, string[]>();

export function noteForAgent(tabId: string, text: string) {
  const list = notes.get(tabId) ?? [];
  list.push(text.slice(0, 300));
  notes.set(tabId, list.slice(-MAX));
}

/** Everything noted since the last call, oldest first; the list is cleared. */
export function takeNotes(tabId: string): string[] {
  const list = notes.get(tabId) ?? [];
  notes.delete(tabId);
  return list;
}
export const forgetNotes = (tabId: string) => { notes.delete(tabId); };
