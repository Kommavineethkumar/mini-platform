// "12 days in a row" over the list. In a workspace of one's own the list holds the newest 200 check-ins (service.ts), so a run of days that
// goes through all of them is read on from the earlier ones that were put away (pastOwn.ts). A shorter one reads nothing.
import { useEffect, useState } from "preact/hooks";
import { personal, type Context, type Update } from "./core";
import { dayString } from "./days";
import { pastOwn } from "./pastOwn";
import { streak } from "./recent";
import { isFull, type Client } from "./service";

export function useStreak(ctx: Context, client: Client, feed: readonly Update[] | null): number {
  const [past, setPast] = useState<{ ctx: Context; before: string; list: Update[] } | null>(null);
  const oldest = feed?.at(-1), near = feed ? streak(feed) : 0;
  // Every day there is a check-in on in the list is one of the run.
  const goesOn = !!feed && !!oldest && near > 0 && personal(ctx) && isFull(feed) && new Set(feed.map(u => dayString(u.createdAt))).size === near;
  const before = goesOn ? oldest.id : "";
  useEffect(() => {
    if (!before || !oldest) return;
    let live = true;
    void pastOwn(client, ctx, oldest).then(list => { if (live) setPast({ ctx, before, list }); }, () => { /* the days of the list are still true */ });
    return () => { live = false; };
  }, [ctx, client, before]);
  return feed && before && past?.ctx === ctx && past.before === before ? streak([...feed, ...past.list]) : near;
}
