// The person's own last check-in, for the Labs cards above the form that start from it. Asks who is signed in only while one is on.
import { useEffect, useRef, useState } from "preact/hooks";
import { personal, type Context, type Update } from "./core";
import { signedIn, type Client } from "./service";
import { localDay } from "./days";
import { lastOwn } from "./leftOff";

/** The signed-in person's id in a shared project. Asked for only while an experiment needs it, and again with each reading of the list. */
function useMe(on: boolean, ctx: Context, client: Client, feed: Update[] | null): string | "only-me" | null {
  const [me, setMe] = useState<{ ctx: Context; id: string } | null>(null);
  const shared = !personal(ctx) && !!ctx.project;
  const ask = on && shared && !!feed?.length;
  useEffect(() => {
    if (!ask) { setMe(null); return; }
    let live = true;
    signedIn(client).then(id => { if (live) setMe(id ? { ctx, id } : null); }, () => { if (live) setMe(null); });
    return () => { live = false; };
  }, [ask, client, ctx, feed]);
  if (!on) return null;
  return shared ? (me?.ctx === ctx ? me.id : null) : "only-me";
}

export interface LastOwn {
  update: Update | null;
  /** It was posted from this view today, so it is not offered back yet. */
  justPosted: boolean;
  /** Which check-in it is, and where; "" while it is not known. */
  key: string;
  posted(id: string): void;
}

export function useLastOwn(on: boolean, ctx: Context, client: Client, feed: Update[] | null): LastOwn {
  const me = useMe(on, ctx, client, feed);
  const postedHere = useRef(new Set<string>());
  const update = on && feed ? lastOwn(feed, me) : null;
  return {
    update,
    justPosted: !!update && postedHere.current.has(update.id) && localDay(update.createdAt) === localDay(Date.now()),
    key: update ? JSON.stringify([ctx.account, ctx.org, ctx.workspace, ctx.project, update.id]) : "",
    posted: id => { postedHere.current.add(id); },
  };
}
