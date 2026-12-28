// In a person's own copy of an app that others have too (core/ownCopy.ts), for the App: what they asked for waits here while there is
// something to know first, and goes on by itself once what the others added is in.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Apart, Around } from "../core/ownCopy";
import { splitPointed } from "../core/point";
import type { Draft } from "../core/types";
import type { ApartView } from "./ApartFirst";

const load = () => import("../core/ownCopy");
type Mod = Awaited<ReturnType<typeof load>>;

/** An ask that waits, in the app it was typed for. */
export interface HeldAsk { ask: string; project: string | undefined; apart: Apart }

export interface OwnCopyHost {
  draft: Draft;
  /** The app and those that the others have; undefined where there are no others, or nothing is known of them now (offline, still opening). */
  around?: Around;
  held: HeldAsk | null;
  setHeld: (h: HeldAsk | null) => void;
  busy: boolean;
  /** Puts what the others added into this app. False: something has to be chosen first, and that is on the screen now. */
  bringIn: () => Promise<boolean>;
  see: (at: NonNullable<Apart["see"]>) => void;
  send: (ask: string) => void;
  /** The words go back in the box. */
  toBox: (words: string) => void;
  /** The ask will not be made now, so what stands in line behind it waits. */
  onLeft: () => void;
}
export interface OwnCopyUi {
  /** Keeps the ask back when there is something to know first. True: it waits. */
  hold: (ask: string) => boolean;
  /** Ready to answer that, also right after an app was opened. */
  ready: () => Promise<unknown>;
  /** What waits now, for the chat. */
  view?: ApartView;
  /** Whose app a change that is being made changes, where it still is the same as the others'. */
  only?: string;
  /** The newest version is the first that this copy has of its own. */
  firstOwn: boolean;
}

const wrong = (e: unknown) => (e instanceof Error ? e.message : "That didn't work. Try again in a moment.");

export function useOwnCopy(host: OwnCopyHost): OwnCopyUi {
  const { draft, around, held: any, setHeld, busy } = host, shared = Boolean(draft.build || draft.fromTeam);
  const [mod, setMod] = useState<Mod | null>(null), [working, setWorking] = useState(false), [problem, setProblem] = useState<string>();
  const now = useRef({ host, mod });
  now.current = { host, mod };
  // What was answered in each app, for as long as Builder is open.
  const answered = useRef(new Map<string | undefined, Set<string>>());
  const told = (project = draft.projectId) => { const s = answered.current.get(project) ?? new Set<string>(); answered.current.set(project, s); return s; };
  useEffect(() => { if (shared && !mod) void load().then((m) => { setMod(() => m); }, () => {}); }, [shared, mod]);
  const held = any && any.project === draft.projectId ? any : null;

  const hold = (ask: string): boolean => {
    const { host: h, mod: m } = now.current, project = h.draft.projectId;
    if (!m || !h.around) return false;
    const apart = m.apartBefore(ask, h.around, told(project));
    if (!apart) return false;
    // One waits at a time. The words of the one before are not lost: they are in the box.
    if (h.held && h.held.project === project && h.held.ask !== ask) h.toBox(splitPointed(h.held.ask).said);
    setProblem(undefined);
    h.setHeld({ ask, project, apart });
    return true;
  };
  const goOn = (h: HeldAsk) => { setHeld(null); if (!hold(h.ask)) host.send(h.ask); };
  const leave = () => { setHeld(null); host.onLeft(); };

  // Somebody can add one more while this waits: then that is what is said.
  const newest = held?.apart.is === "newer" && mod && around ? mod.apartBefore(held.ask, around) : undefined, apart = newest?.is === "newer" ? newest : held?.apart;
  // Brought in, from here or anywhere else on the screen: what was asked for goes on, unless it may be there by now.
  const there = Boolean(held && !busy && !working && held.apart.is === "newer" && around && (around.built ? !around.built.standing.behind.some((v) => !v.mine) : !around.copy.newer));
  useEffect(() => {
    if (!there || !held) return;
    if (held.apart.maybeThere) { leave(); host.toBox(splitPointed(held.ask).said); } else goOn(held);
  }, [there]);

  const see = apart?.see;
  const view: ApartView | undefined = held && apart ? {
    ask: held.ask, say: apart.say, more: apart.more, busy: busy || working, ...(problem ? { problem } : {}),
    ...(apart.is === "newer" ? { act: {
      label: apart.maybeThere ? "Bring it in" : "Bring it in first",
      onAct: () => { setWorking(true); setProblem(undefined); void host.bringIn().catch((e: unknown) => setProblem(wrong(e))).then(() => setWorking(false)); },
    } } : see ? { act: { label: "See it", onAct: () => { told().add(apart.id); leave(); host.toBox(splitPointed(held.ask).said); host.see(see); } } } : {}),
    anyway: apart.is === "newer" ? "Change mine without it" : "Make mine too",
    onAnyway: () => { told().add(apart.id); goOn(held); },
    onNotNow: leave,
  } : undefined;
  const only = busy && mod && around ? mod.onlyHere(draft.app, around) : undefined;
  return { hold, ready: async () => { if (shared && !now.current.mod) { const m = await load().catch(() => null); if (m) { now.current.mod = m; setMod(() => m); } } }, ...(view ? { view } : {}), ...(only ? { only } : {}), firstOwn: Boolean(mod && draft.fromTeam && mod.firstOwn(draft.app)) };
}
