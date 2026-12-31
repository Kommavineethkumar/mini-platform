// Which of Mini's open windows this one is, for what the host keeps by a name each window would otherwise share (which widgets are on
// screen). "" for the first, then "~2", "~3": a Web Lock holds the number, so it is free again the moment its window is gone, however
// it went, and the names never pile up in the host. Asked for only when something needs it. A leaf module.

/** Past this many windows the last number is shared. */
const MAX = 8;
/** The number that more than one window can have. */
export const LAST_SLOT = `~${MAX}`;
let slot: string | Promise<string> | undefined;

function take(locks: LockManager, n: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const name = n === 1 ? "" : `~${n}`;
    // Held until the window goes: the promise given to the lock never ends.
    locks.request(`mini.window.${n}`, { ifAvailable: true }, (lock) => {
      if (lock || n >= MAX) { resolve(name); return new Promise(() => undefined); }
      take(locks, n + 1).then(resolve, reject);
      return undefined;
    }).catch(reject);
  });
}

/** This window's own ending for a shared name; at once when it is known. Where a browser has no locks every window is the first. */
export function windowSlot(): string | Promise<string> {
  if (slot !== undefined) return slot;
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks as LockManager | undefined;
  slot = locks ? take(locks, 1).catch(() => "").then((s) => { slot = s; return s; }) : "";
  return slot;
}
