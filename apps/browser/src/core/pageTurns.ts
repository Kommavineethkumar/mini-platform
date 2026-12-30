// Questions to a page (read its text, take its picture, find a word) are answered by the page itself, so a page that hangs keeps each
// one waiting until the host gives up, 20 seconds later. Each wait holds one of the few connections that all of Mini's window shares,
// apps included: six questions to one hung page, asked as its tab is left, were enough to stop everything in Mini. So only some are on
// their way at a time, for one page and for all; the others wait here, where waiting costs nothing.

export const TURNS_PER_PAGE = 2;
export const TURNS_IN_ALL = 4;
/** As long as the host waits for a page (crates/mini-desktop/src/cap.rs `Timeouts::script`). */
export const TURN_WAIT_MS = 20_000;

export function createPageTurns(late: () => Error, perPage = TURNS_PER_PAGE, inAll = TURNS_IN_ALL) {
  interface Waiting { page: string; go: () => void }
  const busy = new Map<string, number>();
  let all = 0;
  let line: Waiting[] = [];
  const free = (page: string) => all < inAll && (busy.get(page) ?? 0) < perPage;
  const take = (page: string) => { all++; busy.set(page, (busy.get(page) ?? 0) + 1); };
  const leave = (page: string) => {
    all--;
    const left = (busy.get(page) ?? 1) - 1;
    if (left) busy.set(page, left); else busy.delete(page);
    // First come, first served, but one page's line never holds up another's.
    const next = line.find((w) => free(w.page));
    next?.go();
  };
  return async function turn<T>(page: string, ask: () => Promise<T>): Promise<T> {
    if (!free(page)) {
      await new Promise<void>((resolve, reject) => {
        const me: Waiting = { page, go: () => { clearTimeout(timer); line = line.filter((w) => w !== me); take(page); resolve(); } };
        const timer = setTimeout(() => { line = line.filter((w) => w !== me); reject(late()); }, TURN_WAIT_MS);
        line.push(me);
      });
    } else take(page);
    try { return await ask(); } finally { leave(page); }
  };
}
