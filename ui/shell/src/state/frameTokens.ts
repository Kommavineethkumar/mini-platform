// A host that came back as a new process has forgotten the tokens it gave the open apps, as it has forgotten the window's own
// (`renewSession`, api/client.ts). Each app frame registers how it gets a new one (frame/AppFrame.tsx), and the shell asks them
// all once it has its own, before it tells the apps they are connected again: what they then read or save is let through.
const renewers = new Set<() => Promise<unknown>>();

export function onRenewTokens(fn: () => Promise<unknown>): () => void {
  renewers.add(fn);
  return () => { renewers.delete(fn); };
}

/** Resolves once every open app has its new token or could not get one. */
export const renewFrameTokens = (): Promise<unknown> => Promise.allSettled([...renewers].map((fn) => fn()));
