// A teammate changed the same part of the task while its sheet was open, so the Portal took nothing of this save. What the sheet says then:
// what it is on the board now, and the ways on. The edits stay in the sheet until one is chosen. On a person's own board it was a bot,
// another app or another window of theirs.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Banner, Button } from "@mini/kit";
import { cutTo, type BoardData, type FieldDef, type Milestone } from "./core";
import { FIELD, valueSaid } from "./OfflineNotes";

export interface Clash { field: string; /** What the board has now. */ theirs: unknown }

/** The part a teammate changed first, when that is why a save was refused. */
export function clashOf(e: unknown): Clash | null {
  const d = (e as { detail?: { reason?: unknown; field?: unknown; current?: unknown } } | null)?.detail;
  return d?.reason === "field_conflict" && typeof d.field === "string" ? { field: d.field, theirs: d.current ?? null } : null;
}
/** Words are compared side by side; anything else is one value or the other. */
export const isText = (c: Clash): boolean => c.field === "title" || c.field === "notes";

/** The most of a title or of notes that is shown beside the buttons. */
const SHOWN = 300;

export function ClashNote({ clash, own = false, edited, agent, data, milestones, defs, busy, onCompare, onMine, onTheirs }: {
  clash: Clash; /** The person's own board. */ own?: boolean; /** The custom fields changed here: only what is on the board for these is said. */ edited: readonly string[]; /** An agent named in plain words has the task: the Portal sends no address for one. */ agent?: string | undefined;
  data: Pick<BoardData, "board" | "people">; milestones: readonly Milestone[]; defs: readonly FieldDef[]; busy: boolean;
  /** Absent where this Portal can't show both. */ onCompare?: (() => void) | undefined; onMine: () => void; onTheirs?: (() => void) | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }); }, [clash]);
  const what = clash.field === "fields" ? "the same detail" : clash.field === "column" ? "the status" : FIELD[clash.field] ?? "a detail";
  const now = clash.field === "fields" ? Object.fromEntries(edited.map((id) => [id, (clash.theirs as Record<string, unknown> | null)?.[id] ?? null])) : clash.theirs;
  const words = isText(clash) && !own, there = valueSaid(clash.field, now, data, milestones, defs, agent);
  return (
    <div ref={box} class="ts-clash">
      <Banner tone="warn" role="alert" icon={own ? "warn" : "users"} title={own ? `${what[0]?.toUpperCase()}${what.slice(1)} changed somewhere else too` : `A teammate changed ${what} too`} action={words
        ? onCompare && <Button size="sm" disabled={busy} onClick={onCompare}>Compare both</Button>
        : <>{onTheirs && <Button size="sm" disabled={busy} onClick={onTheirs}>{own ? "Use what is there" : "Use theirs"}</Button>}<Button size="sm" disabled={busy} onClick={onMine}>Save yours</Button></>}>
        {words ? "Nothing is saved yet. Your words are still here." : `On the board now: ${there.length > SHOWN ? `${cutTo(there, SHOWN)}…` : there}${/[.…]$/.test(there) ? "" : "."} Nothing is saved yet.`}
      </Banner>
    </div>
  );
}
