// "More" beside "Give a task…" in "Between you two": getting ready to talk with this teammate, as an agenda in the reader's own notes
// or a new event in Schedule (../pairDigest.ts). The sheet has read the tasks; what teams discuss is asked for when the agenda is
// chosen, and only where it was not read in the last minute.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, Popover } from "@mini/kit";
import { pairEvent, pairItems, pairNote, type PairInput } from "../pairDigest";
import { pairPlaces, type BetweenRow } from "../personWork";
import { isoDay } from "../projects";
import { useSession } from "../session";
import { TEAM_PLACES, placesOf } from "../teamItems";
import type { Person } from "../types";
import { useSendOut } from "./sendOut";
import { teamTalk } from "./TeamItems";

const WIDTH = 260;

export function TalkMenu({ person, rows, stale }: { person: Person; /** Undefined when the tasks could not be read. */ rows: readonly BetweenRow[] | undefined; stale: boolean }) {
  const s = useSession(), send = useSendOut();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const all = pairPlaces(placesOf(s.org.workspaces), person), places = all.slice(0, TEAM_PLACES);
  const me = s.me.user, talk = teamTalk(s, places);
  // An agenda with nothing on it helps nobody.
  const agenda = !!rows?.length || pairItems(talk.known, me.id, person.userId).length > 0;
  const input = async (): Promise<PairInput> => ({
    me, them: { id: person.userId, name: person.name }, rows: rows ?? null, stale,
    talk: { ...await talk.read(() => live.current), part: all.length > places.length }, today: isoDay(),
  });
  const pick = (go: () => Promise<void>) => () => { setAt(null); void go(); };
  const label = `More for ${person.name}`;
  return <>
    <IconButton icon="more" label={label} haspopup="menu" expanded={at !== null}
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right - WIDTH, y: r.bottom + 4 }); }} />
    {at && <Popover x={Math.max(8, at.x)} y={at.y} width={WIDTH} label={label} onClose={() => setAt(null)}>
      {agenda && <MenuItem icon="note" sub="Only you see this note" onClick={pick(() => send("note", async () => pairNote(await input())))}>Agenda in Notes</MenuItem>}
      <MenuItem icon="cal" sub="You choose the time there" onClick={pick(() => send("event", () => pairEvent({ me, them: { id: person.userId, name: person.name } })))}>Plan a talk in Schedule</MenuItem>
    </Popover>}
  </>;
}
