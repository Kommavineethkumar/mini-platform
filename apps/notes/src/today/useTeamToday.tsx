// A team note for today (labs, setting `labsTeamToday`): in a team workspace or project, Today opens the day's one shared note,
// for a short written stand-up. Everyone lands in the same note, and "Write my line" puts "- Name: " at its end, ready to type.
// With the switch off it draws nothing and reads nothing. A personal copy of the team's notes is nobody's stand-up: not there.
//
// One note a day. Its id is made from the date (team.ts `teamDayId`), and it is written with `ifSeq: 0`, "only if there is no
// such note now". The portal settles the order: the first press makes the note, and a second one, however close, is refused and
// opens the first, so a press can never write over words already there. Two people then typing in it are laid together as in any
// shared note (noteSync.ts, mergeNotes.ts); lines both add in one place are both kept.
//
// Which day it is: the reader's own date. When it is already Friday for one teammate and still Thursday for another, each opens
// their own date's note, as each would write that date on paper. The arrows lead from one to the other, and the other's note
// reads "Tomorrow" here.
//
// Offline: a day's note that is on this device opens as any shared note does. One that is not is not made here. A teammate may
// have started it, and words typed into a stand-in would have to be laid together with theirs later, or put to the person to
// choose between if Mini was closed meanwhile. So it says so, and an ordinary note is one press away.
//
// Deleted: a team's notes have no Trash. After someone deletes today's note, the next press starts an empty one.
//
// To-dos left open in the last day's note stay there. Bringing them over would write two shared notes with no way to do both or
// neither, and a copy would be a second box for one job: ticked here, still open there, counted twice by To-dos. So the strip
// says how many are open and opens the note they are in, where ticking one is ticking it for everyone.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError } from "@mini/sdk";
import { Button } from "@mini/kit";
import { explain } from "../api";
import { useLocalDay } from "../bringback/useLocalDay";
import type { NotesRoom } from "../collab";
import { extractActionItemLines, type Note, type NoteView } from "../core";
import { applyEdit } from "../insert/textEdit";
import { useLabSwitch } from "../labSwitch";
import { showSpot } from "../placeView";
import type { Announce, NotesRefs, Sel } from "../ui/types";
import { DayRow, DayStrip } from "./DayParts";
import { dayName, dayOf, dayTitle, dayWord, daysBetween } from "./model";
import { lineName, myLineEnd, newLine, teamDayId, teamDays } from "./team";
import type { Today } from "./useToday";

export const TEAM_TODAY_LAB = "labsTeamToday";

const NOT_YET = "No note for today yet. It opens here once a teammate starts it.";
const OFFLINE = "You are offline, and today's note isn't on this device. Press Today again when you are back online.";

/** The note of `day` in `room`, made if there is none. "offline": there is none here and the room can't be asked. */
export async function startTeamDay(room: NotesRoom, day: string): Promise<{ id: string; made: boolean } | "offline"> {
  const id = teamDayId(day);
  if (room.get(id)) return { id, made: false };
  if (room.status !== "live") return "offline";
  const now = Date.now();
  const note: Note = { id, text: `${dayTitle(day)}\n\n`, pinned: false, createdAt: now, updatedAt: now };
  try { await room.update(id, note, { ifSeq: 0 }); return { id, made: true }; }
  catch (e) {
    // A teammate was first. The refusal carried their note, so it is here now.
    if (e instanceof CollabConflictError && room.get(id)) return { id, made: false };
    throw e;
  }
}

export function useTeamToday(
  { selRef, draftRef, taRef, previewRef, navigation, readOnlyRef, conflictRef }: NotesRefs,
  { sel, notes, room, draft, flush, openNote, toWrite, announce, setError }: {
    sel: Sel; notes: NoteView[] | null; draft: string;
    /** The team's own room; null in a personal workspace, a personal copy, or while it opens. */
    room: NotesRoom | null;
    flush: () => Promise<boolean>; openNote: (id: string, byId?: boolean) => Promise<boolean>;
    /** Leave Preview, where nothing can be typed. */
    toWrite: () => void;
    announce: Announce; setError: (e: string | null) => void;
  },
): Today {
  const lab = useLabSwitch(TEAM_TODAY_LAB);
  const on = lab && !!room;
  const [said, setSaid] = useState<string | null>(null);
  const working = useRef(false);
  const strip = useRef<HTMLElement>(null);
  const roomNow = useRef(room); roomNow.current = room;
  const selId = sel.kind === "note" ? sel.id : null;
  const today = useLocalDay(on);
  const days = useMemo(() => (on && notes ? teamDays(notes) : []), [on, notes]);
  const at = days.findIndex((d) => d.id === selId), mine = days[at];
  const before = at > 0 ? days[at - 1] : undefined, after = at >= 0 ? days[at + 1] : undefined;
  const started = days.some((d) => d.day === today);
  // What was said about a missing note stops being true once there is one, or something else is opened.
  useEffect(() => { setSaid(null); }, [on, room, selId, started]);

  const openToday = async () => {
    const r = room;
    if (!r || working.current) return;
    working.current = true;
    setSaid(null);
    const say = (words: string) => { setSaid(words); announce(words); };
    try {
      const day = dayOf(new Date()), id = teamDayId(day);
      if (!r.get(id) && readOnlyRef.current) { say(r.status === "live" ? NOT_YET : OFFLINE); return; }
      if (!await flush() || r !== roomNow.current) return;
      const nav = navigation.current;
      const found = await startTeamDay(r, day);
      if (r !== roomNow.current || nav !== navigation.current) return;
      if (found === "offline") { say(OFFLINE); return; }
      const shown = selRef.current.kind === "note" && selRef.current.id === id;
      if (!shown && !await openNote(id, true)) return;
      // Ready to write only while there is nothing but the title: later on, the end of the note is a teammate's line.
      if (!r.get(id)?.value.text.trim().includes("\n") && !readOnlyRef.current) setTimeout(() => toSpot(id, draftRef.current.length), 0);
    } catch (e) { if (r === roomNow.current) setError(explain(e)); }
    finally { working.current = false; }
  };
  const toSpot = (id: string, pos: number) => {
    if (selRef.current.kind === "note" && selRef.current.id === id) showSpot(draftRef.current, pos, pos, taRef.current, previewRef.current);
  };

  const me = lineName(room?.scope.self?.name);
  const has = mine?.day === today && myLineEnd(draft, me) >= 0;
  const writeMine = () => {
    const id = selId;
    if (!id || !me || readOnlyRef.current || conflictRef.current) return;
    const write = () => {
      const ta = taRef.current;
      if (!ta || ta.disabled || ta.readOnly || selRef.current.kind !== "note" || selRef.current.id !== id) return;
      // Read now, not when it was drawn: a teammate's words may have come in.
      const text = draftRef.current, end = myLineEnd(text, me);
      if (end < 0) {
        const { from, insert } = newLine(text, me), to = from + insert.length;
        applyEdit(ta, { from, to: text.length, insert, selFrom: to, selTo: to });
        toSpot(id, to);
      } else toSpot(id, end);
    };
    // At once, so the next key pressed is already in the note; from Preview, after the text box is there.
    if (taRef.current?.isConnected) write();
    else { toWrite(); setTimeout(write, 0); }
  };

  // What the last day's note before today left open. Only counted while today's note is the one shown.
  const left = useMemo(() => {
    const n = mine?.day === today && before ? notes?.find((x) => x.id === before.id) : undefined;
    return before && n?.text.includes("[ ]") ? extractActionItemLines(n.text).length : 0;
  }, [mine, before, notes, today]);

  if (!on) return { row: null, strip: null };
  const writes = mine?.day === today && !!me && !room.readOnly;
  const since = before ? `${daysBetween(before.day, today) === 1 ? "" : "on "}${dayName(before.day, today)}` : "";
  return {
    row: notes && <DayRow today={today} current={mine?.day === today} title="Open the team's note for today" said={said} onPress={() => void openToday()} />,
    strip: mine && (before || after || writes) && (
      <DayStrip box={strip} before={before} after={after} open={(id) => openNote(id, true)}
        words={left ? `${left} ${left === 1 ? "to-do" : "to-dos"} left open ${since}` : dayWord(mine.day, today)}>
        {(writes || left > 0) && <>
          {left > 0 && before && <Button size="sm" kind="ghost" onClick={() => void openNote(before.id, true)}>Open that note</Button>}
          {writes && <Button size="sm" class="day-act" disabled={!!conflictRef.current} onClick={writeMine}>{has ? "Go to my line" : "Write my line"}</Button>}
        </>}
      </DayStrip>
    ),
  };
}
