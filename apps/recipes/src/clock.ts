/**
 * Did `at` happen less than `ms` ago? The clock can be put back (a trip, a computer whose time was wrong): a time that is still
 * to come then says nothing, or what waits for it to pass (a routine's rest between two runs) would wait for days. A minute
 * ahead still counts, for a clock that was only nudged.
 */
export const within = (at: number, now: number, ms: number): boolean => now - at < ms && at <= now + 60_000;
