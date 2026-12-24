// The people who can add to the shared project shown, for the lines that say who has checked in.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Context, Update } from "./core";
import { projectPeople, type Client } from "./service";
import type { Member } from "./whosin";

/** The people change rarely: they are read once, then again with a reading of the check-ins after this long, or after a failure. */
const FRESH = 10 * 60_000;

/** Undefined while the first answer is on its way, null when the people cannot be read. Nothing is asked for while `on` is false. */
export function usePeople(ctx: Context, client: Client, feed: readonly Update[] | null, on = true): Member[] | null | undefined {
  const [people, setPeople] = useState<{ ctx: Context; list: Member[] | null }>();
  const read = useRef<{ ctx: Context; at: number }>(), here = useRef<Context | null>(ctx);
  here.current = ctx;
  useEffect(() => () => { here.current = null; }, []);
  useEffect(() => {
    if (!on || !feed || (read.current?.ctx === ctx && Math.abs(Date.now() - read.current.at) < FRESH)) return;
    const mine = { ctx, at: Date.now() };
    read.current = mine;
    const settle = (list: Member[] | null) => {
      if (!list && read.current === mine) read.current = undefined;
      if (here.current === ctx) setPeople({ ctx, list });
    };
    projectPeople(client, ctx).then(settle, () => settle(null));
  }, [client, ctx, feed, on]);
  return people?.ctx === ctx ? people.list : undefined;
}
