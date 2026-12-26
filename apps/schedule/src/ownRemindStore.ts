// The person's own reminders (ownRemind.ts) in `storage.kv` of this device, for the screen. Several windows can be open: every change is
// made on what is stored at that moment, one after the other, and a window reads again when it comes back on screen. Nothing of it is
// ever written to a schedule that others see.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { localeHour12 } from "./locale";
import { LAST_KEY, MINDS_KEY, NO_MINDS, choseAny, readMinds, storeMinds, withOwn, type Minds, type Own, type Usual } from "./ownRemind";

const listeners = new Set<(m: Minds) => void>();
let line: Promise<unknown> = Promise.resolve();
const read = async (): Promise<Minds> => readMinds((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: MINDS_KEY }))?.value);

export const NOT_KEPT = "This device could not keep the reminder just now. Try again.";
function change(fn: (m: Minds) => Minds): Promise<Minds> {
  const work = line.catch(() => {}).then(async () => {
    try {
      const was = await read(), next = { ...fn(was), hour12: localeHour12() };
      // The first choice counts from now on: an old mark would have the check tell what was long past.
      if (!choseAny(was)) await mini.cap("storage.kv", "set", { key: LAST_KEY, value: Date.now() });
      await mini.cap("storage.kv", "set", { key: MINDS_KEY, value: storeMinds(next) });
      for (const hear of listeners) hear(next);
      return next;
    } catch { throw new Error(NOT_KEPT); }
  });
  line = work.catch(() => {});
  return work;
}
/** What the person chose for these events; `undefined` takes one back to the usual. */
export const keepOwn = (chosen: readonly (readonly [string, Own | undefined])[]): Promise<Minds> => change((m) => withOwn(m, chosen));
export const keepUsual = (usual: Usual): Promise<Minds> => change((m) => ({ ...m, usual }));

/** `place`: the schedule on screen. Another workspace has storage of its own. */
export function useMinds(place: string | null): Minds | null {
  const [held, setHeld] = useState<{ place: string | null; minds: Minds } | null>(null);
  useEffect(() => {
    if (place === null) return;
    let alive = true;
    const hear = (minds: Minds) => { if (alive) setHeld({ place, minds }); };
    // After what is being written, so an old answer never takes its place.
    const look = () => { void line.catch(() => {}).then(read).then(hear, () => hear(NO_MINDS)); };
    const back = () => { if (document.visibilityState === "visible") look(); };
    listeners.add(hear);
    look();
    document.addEventListener("visibilitychange", back);
    return () => { alive = false; listeners.delete(hear); document.removeEventListener("visibilitychange", back); };
  }, [place]);
  return useMemo(() => (held && held.place === place ? held.minds : null), [held, place]);
}
