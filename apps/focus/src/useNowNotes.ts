// Notes that can't wait, for the person who focuses (focusNotes.ts, `upNow`): the ones that come up while their block runs, the word to
// their writer that they did, and one entry in the island while the person is not looking at Focus. The page follows the room only while
// Focus is open, on screen or put aside by Mini. With Focus closed a note waits, and its writer is never told that it came up.
import { mini, type CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { upNow, type Note } from "./focusNotes";
import type { FocusNotes } from "./useFocusNotes";
import type { InFocus } from "./useInFocus";
import { useKept } from "./useKept";

export const NOTE_ACTIVITY = "note";
interface Block { began: string; ends: number; paused: boolean }
/** The block as it is stored: the timer on the page is not read again while Mini has put the page aside, and one can be started from the menu bar. */
const BLOCK = {
  key: "focus.session",
  parse: (v: unknown): Block | null => {
    const s = v as { startedAt?: unknown; endsAt?: unknown; status?: unknown } | null | undefined;
    return typeof s?.startedAt === "string" && typeof s.endsAt === "string" && (s.status === "active" || s.status === "paused") ? { began: s.startedAt, ends: Date.parse(s.endsAt), paused: s.status === "paused" } : null;
  },
  pack: (v: Block | null): unknown => v,
};

const ids = (list: readonly Note[]) => list.map((n) => n.id).join("\n");
const onScreen = () => mini.visible !== false && !document.hidden;
/** `shown`: Focus is on screen. `looking`: and the keyboard is in it. */
function useLooking(): { shown: boolean; looking: boolean } {
  const read = () => ({ shown: onScreen(), looking: onScreen() && document.hasFocus() });
  const [at, setAt] = useState(read);
  useEffect(() => {
    const look = () => setAt((was) => { const now = read(); return was.shown === now.shown && was.looking === now.looking ? was : now; });
    look();
    const off = mini.on("visibility", look);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look); window.addEventListener("blur", look);
    return () => { off(); document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", look); window.removeEventListener("blur", look); };
  }, []);
  return at;
}

/** It names nobody and says nothing of the note: the island is also seen while Mini is locked. `high`: with Mini in the background the
 *  computer's own notification may say it too, if the person turned those on, and never during Do Not Disturb. */
export const noteCall = (many: boolean, now: number, ends: number) => ({
  id: NOTE_ACTIVITY, kind: "generic" as const, priority: "high" as const, icon: "note", startedAt: now, ...(ends > now ? { staleAt: ends } : {}),
  title: many ? "Notes for you can’t wait" : "A note for you can’t wait", subtitle: "Open Focus to read it and answer",
});

export interface NowNotes {
  list: Note[];
  /** True once it is so. The writer sees it. */
  answer: (n: Note, say: "after" | "coming") => Promise<boolean>;
}

/** `drawn`: the page shows the running block, and these notes under it. */
export function useNowNotes(team: CollabScope | undefined, inFocus: InFocus | undefined, notes: FocusNotes | undefined, drawn: boolean): NowNotes {
  const chosen = inFocus?.reach(undefined) ?? [];
  // Someone who may only look here could not answer, so nothing comes up for them.
  const maybe = !!notes?.mayWrite && notes.got.some((n) => n.now && chosen.includes(n.with));
  const block = useKept(maybe, team?.workspaceId, BLOCK).value;
  const on = maybe && block && (block.paused || block.ends > Date.now()) ? block : null;
  const list = on && notes && inFocus ? upNow(notes.got, inFocus.reach(on.began), Date.parse(on.began)) : [];
  const { shown, looking } = useLooking();
  const answer = async (n: Note, say: "after" | "coming") => {
    const done = !!await notes?.answer(n, say);
    if (done && say === "after" && on) inFocus?.later(on.began, n.with);
    return done;
  };

  // Told once for each note, and only when it is really there to read.
  const told = useRef(new Set<string>());
  const fresh = drawn && shown ? list.filter((n) => !n.answer && !told.current.has(n.id)) : [];
  useEffect(() => { for (const n of fresh) { told.current.add(n.id); void notes?.answer(n, "seen").then((ok) => { if (!ok) told.current.delete(n.id); }); } }, [ids(fresh)]);

  // One that came up and was taken back again was one all the same: until the block ends its writer waits like everyone else, or taking
  // back and leaving another would come up again and again. The choice is shared, so their Focus does not offer it either.
  const came = useRef<{ at: string; began: string; who: Map<string, string> }>();
  const at = inFocus?.at, there = notes?.mayWrite ? notes.got.map((n) => n.id).join("\n") : undefined;
  useEffect(() => {
    const was = came.current;
    if (was && there !== undefined && was.at === at) for (const [id, who] of was.who) if (!notes?.got.some((n) => n.id === id)) { was.who.delete(id); inFocus?.later(was.began, who); }
    if (!on || !at) return;
    const now = was?.at === at && was.began === on.began ? was : { at, began: on.began, who: new Map<string, string>() };
    for (const n of list) now.who.set(n.id, n.with);
    came.current = now;
  }, [ids(list), there, at, on?.began]);

  // One entry for all of them. A look at Focus takes it away, and it does not come back for a note it was already there for.
  const up = useRef(false), said = useRef(new Set<string>());
  useEffect(() => {
    const away = () => { if (up.current) { up.current = false; void Promise.resolve(mini.activities?.end(NOTE_ACTIVITY, { dismissAfterMs: 0 })).catch(() => {}); } };
    const news = list.filter((n) => !said.current.has(n.id));
    for (const n of news) said.current.add(n.id);
    if (!list.length || looking) away();
    else if (news.length && on) {
      up.current = true;
      void Promise.resolve(mini.activities?.start(noteCall(list.length > 1, Date.now(), on.ends))).catch(() => {});
    }
  }, [ids(list), looking]);
  useEffect(() => () => { if (up.current) void Promise.resolve(mini.activities?.end(NOTE_ACTIVITY, { dismissAfterMs: 0 })).catch(() => {}); }, []);
  return { list, answer };
}
