// What Files itself just did on disk because the person asked for it here: a file written, added, renamed, moved, put in Trash or
// taken out again. "What is new here" (Labs) listens, so that nobody's own work is called new to them. While that switch is off
// nobody listens and nothing is kept. What an agent or another app does is not told here, even when it goes through Files' worker:
// the worker's own list of recent files does not say who changed one, so it is not used for this.
export type Own = { did: "wrote"; path: string } | { did: "moved"; from: string; to: string } | { did: "gone"; path: string };

const listeners = new Set<(own: Own) => void>();
export const tellOwn = (own: Own): void => { for (const fn of listeners) fn(own); };
export const wrote = (path: string): void => tellOwn({ did: "wrote", path });
export const onOwn = (fn: (own: Own) => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
