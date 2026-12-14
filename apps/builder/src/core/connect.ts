/**
 * Is `mini` there? Inside the shell the handshake has its own timeout and rejects, so wait for it however long it
 * takes: giving up early would leave the session with no storage, agent or settings. In a plain tab nothing answers,
 * so give up after `timeoutMs` and let the studio open on its own.
 */
export function connect(o: { ready: () => Promise<unknown>; framed: boolean; timeoutMs: number }): Promise<boolean> {
  const answer = o.ready().then(() => true, () => false);
  if (o.framed) return answer;
  return Promise.race([answer, new Promise<boolean>((r) => setTimeout(() => r(false), o.timeoutMs))]);
}
