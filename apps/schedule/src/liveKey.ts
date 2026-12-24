// Where the time of lastLive.ts is kept, and how it is read. Pure: the worker reads it without the screen's code.

/** `scopeKey` is the shared schedule's own key, which the worker works out from the workspace it runs in. */
export const liveKey = (scopeKey: string): string => `schedule.live.v1/${scopeKey}`;
/** The time kept, or null when there is none that can be one. */
export const readLive = (v: unknown, now: number): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= now ? v : null);
