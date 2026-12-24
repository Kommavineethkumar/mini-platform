// Who is away, as Schedule says it, while Check-ins shows a shared project. See away.ts for what counts. No Schedule, an older one or
// a refusal: nobody is away as far as this app says, and it waits for everyone as before.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { daysAsked, daysAway, NOBODY_AWAY, readSaid, todayHere, type DaysAway, type Said } from "./away";
import type { Context, Update } from "./core";
import { LIST_EVENTS } from "./meet";
import type { Client } from "./service";
import { usePeople } from "./usePeople";

const AGAIN_MS = 5 * 60_000, NONE: Said[] = [];

/** `need`: something on the page waits for people; else Schedule is asked once somebody is about to be asked (`want`). `seen`: the page is on screen. It is asked for again when it comes back there, and every few minutes. */
export function useDaysAway({ on, need, seen, ctx, client, feed, me }: { on: boolean; need: boolean; seen: boolean; ctx: Context; client: Client; feed: Update[] | null; me: string }): DaysAway {
  const [read, setRead] = useState<{ ctx: Context; said: Said[] } | null>(null);
  const [wanted, setWanted] = useState<Context | null>(null), want = useCallback(() => setWanted(ctx), [ctx]), asks = on && seen && (need || wanted === ctx);
  useEffect(() => {
    if (!asks) return;
    let live = true;
    const put = (said: Said[]) => { if (live) setRead(r => r?.ctx === ctx && JSON.stringify(r.said) === JSON.stringify(said) ? r : { ctx, said }); };
    const look = () => void client.invoke<unknown>(LIST_EVENTS, daysAsked(todayHere())).then(out => put(readSaid(out)), () => put(NONE));
    look();
    const timer = setInterval(look, AGAIN_MS);
    return () => { live = false; clearInterval(timer); };
  }, [asks, ctx, client]);
  const said = on && read?.ctx === ctx ? read.said : NONE;
  const people = usePeople(ctx, client, feed, said.length > 0);
  return useMemo(() => ({ ...(said.length ? daysAway(said, people, feed ?? [], me) : NOBODY_AWAY), want }), [said, people, feed, me, want]);
}
