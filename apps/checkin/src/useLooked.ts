// What the widget cannot know by itself, left on this device while the project's shared rooms are up to date here (waits.ts): when
// that was, whether this person may write, and which round they have dealt with. When something that waits is answered or comes
// here, the widget is drawn again at once, so it does not go on asking for what was just done.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "./core";
import { key, type Client } from "./service";
import { LOOKED, type Looked } from "./waits";

const AGAIN_MS = 10 * 60_000, SOON_MS = 800;
const WIDGET = "checkin.widget.latest.v1";

/** `live`: the rooms are up to date. `waiting`: what waits now, as one text that changes with it. */
export function useLooked({ live, seen, ctx, client, waiting, is }: { live: boolean; seen: boolean; ctx: Context; client: Client; waiting: string; is: Omit<Looked, "at"> }): void {
  const now = useRef(is), what = JSON.stringify(is);
  now.current = is;
  useEffect(() => {
    if (!live || !seen) return;
    const note = () => void client.set(key(ctx, LOOKED), { ...now.current, at: Date.now() } satisfies Looked).catch(() => { /* the widget says less */ });
    note();
    const timer = setInterval(note, AGAIN_MS);
    return () => clearInterval(timer);
  }, [live, seen, ctx, client, what]);

  const last = useRef<{ ctx: Context; waiting: string } | null>(null);
  useEffect(() => {
    if (!live) return;
    const before = last.current;
    last.current = { ctx, waiting };
    if (!before || before.ctx !== ctx || before.waiting === waiting || !mini.widgets?.update) return;
    const timer = setTimeout(() => { void mini.call(WIDGET, {}).then(data => mini.widgets.update("latest", data as never)).catch(() => { /* it reads again by itself */ }); }, SOON_MS);
    return () => clearTimeout(timer);
  }, [live, ctx, waiting]);
}
