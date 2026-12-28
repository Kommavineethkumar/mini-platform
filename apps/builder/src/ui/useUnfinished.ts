// Keeps what Builder has of the turn that runs, and finds what an earlier one left (core/app/unfinished.ts, docs/design/builder-go-on.md).
import { useEffect, useRef, useState } from "preact/hooks";
import { type CutOff, type KeptWork, readKept, toKeep, type Unfinished } from "../core/app/unfinished";
import type { Store } from "../core/persist";
import type { Draft } from "../core/types";

/** A long reply is kept again this often while it is written: often enough that a closed Mini costs seconds. */
const KEEP_EVERY_MS = 3000;
/** How soon to look again at an app that another view is making. */
const LOOK_AGAIN_MS = 20_000;

/** The version a turn starts from. */
const baseOf = (d: Pick<Draft, "app">): string | undefined => d.app?.turns[d.app.head]?.sha;

export interface TurnKeep {
  onKeep: (work: KeptWork) => void;
  /** The turn is over. With a reason, what it had stays to go on with, if that is worth it, and is given back; without one it is let go. */
  end: (why?: CutOff, message?: string) => Unfinished | null;
}

export interface UseUnfinished {
  /** What was left of the app on screen, for the version on screen. Absent while a turn runs. */
  left?: Unfinished;
  begin: (d: Draft, ask: string, more: { answered?: string; from?: Unfinished }) => TurnKeep;
  /** Ends the turn that runs, if one does. */
  end: (why: CutOff) => void;
  /** What was left of another app, looked up before it opens. "elsewhere": another view has it, and is still at work as far as Mini knows. */
  look: (d: Draft) => Promise<Unfinished | "elsewhere" | null>;
  letGo: () => void;
}

export function useUnfinished(store: Pick<Store, "unfinished" | "keepUnfinished">, draft: Draft, running: boolean, elsewhere: (project: string) => Promise<boolean>): UseUnfinished {
  const [found, setFound] = useState<{ project: string; u: Unfinished } | null>(null);
  const live = useRef<TurnKeep | null>(null);
  const leave = useRef<() => void>(() => {});
  const project = draft.projectId, base = baseOf(draft);

  const begin: UseUnfinished["begin"] = (d, ask, { answered, from }) => {
    live.current?.end();
    const id = d.projectId, at = baseOf(d);
    let u: Unfinished = { ...(from ?? {}), ask, at: Date.now(), ...(at ? { base: at } : {}), ...(answered ? { answered } : {}) };
    delete u.why;
    delete u.message;
    let timer: ReturnType<typeof setTimeout> | undefined, open = true, wrote = from !== undefined;
    const put = (v: Unfinished | null) => { if (!id || (!v && !wrote)) return; wrote = v !== null; void store.keepUnfinished(id, v); };
    const save = () => { clearTimeout(timer); timer = undefined; if (open) put(toKeep(u)); };
    leave.current = () => { if (timer) save(); open = false; };
    // Something else is asked now: what an earlier turn left is of no more use.
    if (!from && found?.project === id && id) void store.keepUnfinished(id, null);
    setFound(null);
    const turn: TurnKeep = {
      onKeep: (work) => {
        if (!open) return;
        const more = work.version !== u.version || work.plan !== u.plan || work.whole !== u.whole;
        u = { ...u, ...work, at: Date.now() };
        // A step that is done is kept at once; a reply that grows, now and then.
        if (more) save(); else if (!timer) timer = setTimeout(save, KEEP_EVERY_MS);
      },
      end: (why, message) => {
        if (!open) return null;
        clearTimeout(timer);
        open = false;
        if (live.current === turn) live.current = null;
        const kept = why ? toKeep({ ...u, why, ...(message ? { message } : {}) }) : null;
        put(kept);
        if (kept && id) setFound({ project: id, u: kept });
        return kept;
      },
    };
    live.current = turn;
    // Gone on with: it runs again, so how it ended before no longer counts.
    if (from) save();
    return turn;
  };

  const look: UseUnfinished["look"] = async (d) => {
    const u = d.projectId ? readKept(await store.unfinished(d.projectId), baseOf(d), Date.now()) : null;
    // Another view of Builder may be making it right now.
    if (u && d.projectId && await elsewhere(d.projectId)) return "elsewhere";
    return u;
  };
  const looked = useRef(look);
  looked.current = look;
  const now = useRef(draft);
  now.current = draft;
  useEffect(() => {
    if (!project || running || (found?.project === project && found.u.base === base)) return;
    let on = true, again: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const u = await looked.current(now.current);
      if (!on || !u || live.current) return;
      // A view that went without a word still counts as at work for a while.
      if (u === "elsewhere") again = setTimeout(() => void ask(), LOOK_AGAIN_MS); else setFound({ project, u });
    };
    void ask();
    return () => { on = false; clearTimeout(again); };
  }, [project, base, running]);
  // Builder's view goes with the work still running: the last of it is kept, and what the turn says after that is not heard.
  useEffect(() => () => leave.current(), []);

  const left = !running && found && found.project === project && found.u.base === base ? found.u : undefined;
  return {
    ...(left ? { left } : {}),
    begin, look,
    end: (why) => { live.current?.end(why); },
    letGo: () => { if (project) void store.keepUnfinished(project, null); setFound(null); },
  };
}
