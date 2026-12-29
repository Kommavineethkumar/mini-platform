// What the ready-made app that this one began as has gained since (core/ready/since.ts), offered with the ideas for the app. A copy that
// draws its page in a way of its own is offered today's app joined with it (core/ready/renew.ts), and looks at it before it says yes. Today's
// copy of it is only written out for an app that began ready-made, and nothing of this holds the page up.
import { useEffect, useState } from "preact/hooks";
import type { AppDraft } from "../core/types";
import { makeReady, readyFrom } from "../core/ready";
import { type Gained, gainedSince } from "../core/ready/since";
import type { Renewed } from "../core/ready/renew";

/** The page as the app was taken, and the versions that brought in what was new and were taken back. */
async function renewed(app: AppDraft, today: Awaited<ReturnType<typeof makeReady>>, name: string): Promise<Renewed | null> {
  const first = app.turns[0], base = first && app.snapshots[first.sha];
  if (!first || base === undefined) return null;
  const { renewal, renewAsk } = await import("../core/ready/renew");
  const back = [...app.turns.slice(app.head + 1), ...(app.past ?? [])].filter((t) => t.ask === renewAsk(name)).flatMap((t) => app.snapshots[t.sha] ?? []);
  const got = renewal({ base: { html: base, header: first.header ?? app.header }, mine: { html: app.html, header: app.header }, today, name, had: back });
  return "no" in got ? null : got;
}

export type Offer = Gained | Renewed;
export const isRenewed = (o: Offer | null): o is Renewed => o?.idea.id === "renewed";

export function useGained(app: AppDraft | undefined, passed: readonly string[] | undefined): Offer | null {
  const [found, setFound] = useState<{ of: string; gained: Offer | null } | null>(null);
  const html = app?.html, ready = app && readyFrom(app.turns);
  useEffect(() => {
    if (!app || !ready || html === undefined || found?.of === html) return;
    let on = true;
    makeReady(ready.id).then(async (now) => {
      const gained = gainedSince(html, now.html, ready.name, Object.values(app.snapshots)) ?? await renewed(app, now, ready.name);
      if (on) setFound({ of: html, gained });
    }).catch(() => undefined); // Its file could not be loaded: nothing is offered this time.
    return () => { on = false; };
  }, [html, ready?.id]);
  const gained = found && found.of === html ? found.gained : null;
  return gained && !passed?.includes(gained.idea.key) ? gained : null;
}
