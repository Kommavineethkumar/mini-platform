// Who was away on the days the calendar shows, as Schedule says it. useDaysAway.ts asks for the days around today, which is what the
// rest of the page waits for; the calendar also goes back. See away.ts for what counts. No answer: nobody is away as far as this says.
import { useEffect, useMemo, useState } from "preact/hooks";
import { daysAway, NOBODY_AWAY, readSaid, type DaysAway, type Said } from "./away";
import type { Context, Update } from "./core";
import { LIST_EVENTS } from "./meet";
import type { Client } from "./service";
import type { Member } from "./whosin";

const NONE: Said[] = [], AGAIN_MS = 5 * 60_000;
/** `from` to `to`: 31 days at most, which is what Schedule gives. */
export function useCalendarAway({ on, ctx, client, feed, people, me, from, to }: { on: boolean; ctx: Context; client: Client; feed: readonly Update[]; people: readonly Member[] | null | undefined; me: string; from: string; to: string }): DaysAway {
  const [read, setRead] = useState<{ ctx: Context; page: string; said: Said[] } | null>(null), page = `${from}/${to}`;
  useEffect(() => {
    if (!on) return;
    let live = true;
    const put = (said: Said[]) => { if (live) setRead({ ctx, page, said }); };
    const look = () => void client.invoke<unknown>(LIST_EVENTS, { from, to, limit: 1 }).then(out => put(readSaid(out)), () => put(NONE));
    look();
    const timer = setInterval(look, AGAIN_MS);
    return () => { live = false; clearInterval(timer); };
  }, [on, ctx, client, page]);
  const said = on && read?.ctx === ctx && read.page === page ? read.said : NONE;
  return useMemo(() => said.length ? daysAway(said, people, feed, me) : NOBODY_AWAY, [said, people, feed, me]);
}
