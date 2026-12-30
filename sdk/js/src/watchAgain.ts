/** Mini gave no answer at all (it restarts, or the network is away), so asking again can help. */
export const unanswered = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "network_error";
/** The wait before try `n` (from 0) to start a watch again: 1, 2, 4 … 30 seconds. */
export const againIn = (n: number): number => Math.min(30_000, 1000 * 2 ** n);
