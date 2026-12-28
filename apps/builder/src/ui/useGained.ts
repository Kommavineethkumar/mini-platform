// What the ready-made app that this one began as has gained since (core/ready/since.ts), offered with the ideas for the app. Today's
// copy of it is only written out for an app that began ready-made, and nothing of this holds the page up.
import { useEffect, useState } from "preact/hooks";
import type { AppDraft } from "../core/types";
import { makeReady, readyFrom } from "../core/ready";
import { type Gained, gainedSince } from "../core/ready/since";

export function useGained(app: AppDraft | undefined, passed: readonly string[] | undefined): Gained | null {
  const [found, setFound] = useState<{ of: string; gained: Gained | null } | null>(null);
  const html = app?.html, ready = app && readyFrom(app.turns);
  useEffect(() => {
    if (!ready || html === undefined || found?.of === html) return;
    let on = true;
    makeReady(ready.id).then(
      (now) => { if (on) setFound({ of: html, gained: gainedSince(html, now.html, ready.name, Object.values(app?.snapshots ?? {})) }); },
      () => undefined, // Its file could not be loaded: nothing is offered this time.
    );
    return () => { on = false; };
  }, [html, ready?.id]);
  const gained = found && found.of === html ? found.gained : null;
  return gained && !passed?.includes(gained.idea.key) ? gained : null;
}
