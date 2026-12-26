// The shared recipe or result on screen, told to Mini (`mini.shared`), which then shows who else has it open, its discussion and "Hand to a
// teammate". Only one the team can open is ever named, by the title the team sees; anything else on screen is none.
import { mini } from "@mini/sdk";
import { mineId } from "@mini/sdk/linked";
import { SHARED_PARAM } from "@mini/types/sharedItem";
import { useEffect, useRef, useState } from "preact/hooks";
import { isAskKey } from "../teamAsks";
import { isResultKey } from "../teamResults";
import { openAnother } from "./drafts";
import type { Team } from "./useTeam";

/** Mini's discussion of what is on screen; absent where there is none to have. */
export interface Discuss { count: number; open: () => void }

export interface OnScreen { key: string; title: string; waiting?: true }

export function useSharedItem(item: OnScreen | undefined): Discuss | undefined {
  const [looking, setLooking] = useState(true);
  useEffect(() => mini.onActive(setLooking), []);
  // One still on this device alone can be opened by nobody else. New changes on their way to the team do not hide one that is there.
  const there = useRef("");
  if (!item?.waiting) there.current = item?.key ?? "";
  const named = item && looking && there.current === item.key ? item : undefined;
  const key = named?.key, title = named?.title;
  useEffect(() => { mini.shared?.show(key && title ? { key, title } : null); }, [key, title]);
  useEffect(() => () => mini.shared?.show(null), []);
  const [info, setInfo] = useState(() => mini.shared?.info());
  useEffect(() => mini.shared?.onInfo(setInfo), []);
  return named && info?.available ? { count: info.comments, open: () => mini.shared?.discuss() } : undefined;
}

/** What is on screen, for "Linked items": seen by this person alone, so their own recipes and routines have them too. */
export function useLinkable(item: OnScreen | undefined): void {
  const key = item?.waiting ? undefined : item?.key, title = item?.title;
  useEffect(() => { mini.shared?.linkable?.(key && title ? { key, title } : null); }, [key, title]);
  useEffect(() => () => mini.shared?.linkable?.(null), []);
}

/** What a key names, in a word. */
const wordFor = (key: string): string => (isResultKey(key) ? "result" : isAskKey(key) ? "question" : "recipe");

/** A link to a shared recipe, a result or a question, or to something of the person's own (`onMine`). A shared one can come before the room or the recipes have loaded, so it waits for both. */
export function useSharedOpen({ team, ready, held, onWait, onOpen, onMine }: {
  team: Team | null; ready: boolean;
  /** Does this view hold unsaved work? Then the recipe opens in another one. */
  held: () => boolean;
  /** Show the shared recipes meanwhile. */
  onWait: () => void; onOpen: (key: string) => void; onMine: (id: string) => void;
}): void {
  const [wanted, setWanted] = useState<string | null>(null);
  const holds = useRef(held);
  holds.current = held;
  const mine = useRef(onMine);
  mine.current = onMine;
  useEffect(() => mini.shared?.onOpen((key) => { if (holds.current()) { openAnother({ [SHARED_PARAM]: key }); return; } const id = mineId(key); if (id) mine.current(id); else setWanted(key); }), []);
  useEffect(() => {
    if (!wanted) return;
    if (team) { onWait(); return; }
    setWanted(null);
    mini.ui.toastError(`That ${wordFor(wanted)} is shared with a team. Switch to that workspace, then open it again.`);
  }, [wanted, !team]);
  useEffect(() => {
    if (!wanted || !ready || team?.phase !== "open") return;
    setWanted(null);
    if (held()) return; // something was started meanwhile
    const what = wordFor(wanted);
    if ([...team.items, ...team.results, ...team.asks].some((t) => t.key === wanted)) onOpen(wanted);
    else mini.ui.toastError(team.offline ? `That ${what} is not on this device yet. Open it again once you are back online.` : isAskKey(wanted) ? "That question is closed now." : `That ${what} is not shared any more.`);
  }, [wanted, ready, team]);
}
