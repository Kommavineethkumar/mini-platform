// What other apps hand to "Add to a task" by an intent (taskLinks.ts), as this view gets it: with its first params, or while it is
// open. There is no id or time in an intent, so nothing here can tell an old one from a new one. Mini does: once a view has such a
// hand-off, the shell takes it off the pane, and it leaves it out of a layout it restores (ui/shell/src/state/agentHandoff.ts).
// What is left for this side is the same window: Board opens anew, with the same view params, for each project shown in it.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { APPS_PATH, rec } from "./linkedWork";
import { appNames } from "./privateWork";
import type { AppNames } from "./privateWork";
import { readTaskLink, taskLinkParams } from "./taskLinks";
import type { TaskLinkRead } from "./taskLinks";

/** The params this window has dealt with. */
const dealtWith = new WeakSet<object>();

/** The view's first params, unless an earlier document of this view already had them (a window of its own that was reloaded). */
function firstParams(): Record<string, unknown> | null {
  const view = mini.view as { params?: unknown; resume?: boolean };
  return view.resume === true ? null : taskLinkParams(view.params);
}

/** `arrive` hears each hand-off once, as soon as the board is there. */
export function useTaskLinks(ready: boolean, arrive: (read: TaskLinkRead) => void): void {
  const want = useRef<Record<string, unknown> | null | undefined>(undefined);
  if (want.current === undefined) want.current = firstParams();
  const [tick, setTick] = useState(0);
  const tell = useRef(arrive); tell.current = arrive;
  useEffect(() => mini.on("command", (c) => {
    if (c.name !== "view.params") return;
    const sent = taskLinkParams(rec(c.args)?.params);
    if (sent) { want.current = sent; setTick((n) => n + 1); }
  }), []);
  useEffect(() => {
    const sent = want.current;
    if (!ready || !sent) return;
    want.current = null;
    if (dealtWith.has(sent)) return;
    dealtWith.add(sent);
    tell.current(readTaskLink(sent));
  }, [ready, tick]);
}

const NO_NAMES: AppNames = new Map();
/** What the installed apps are called now, asked for each time links come on screen. Without an answer the names Board knows stand. */
export function useAppNames(on: boolean): AppNames {
  const [names, setNames] = useState<AppNames>(NO_NAMES);
  useEffect(() => {
    if (!on) return;
    let live = true;
    Promise.resolve(mini.request("GET", APPS_PATH)).then((rows) => { if (live) setNames(appNames(rows)); }, () => {});
    return () => { live = false; };
  }, [on]);
  return names;
}
