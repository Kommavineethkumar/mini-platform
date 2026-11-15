// Worker runtimes have no `performance`; `Date.now` is coarser but always there.
export const now = (): number => (typeof performance === "undefined" ? Date.now() : performance.now());
