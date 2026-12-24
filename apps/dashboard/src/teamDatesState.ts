// Coming up for the team: the shared room behind the card (teamRoom.ts opens and keeps it), and the dates this person adds,
// changes and removes in it. ui/TeamDates.tsx draws it, ui/DateDialog.tsx writes one.
import type { CollabUnsentWrite } from "@mini/sdk";
import { signal } from "@preact/signals";
import {
  DATES_LAST_KEY, DATES_MAX, DATES_ROOM, FULL, dateId, datesNow, datesProblem, dayShown, longOver, newDate, sameDate,
  type DateFields, type DateValue, type TeamDate,
} from "./core/dates";
import { uid } from "./core/doc";
import type { RoomEntry } from "./core/teamLinks";
import type { Store } from "./store";
import { TeamRoom, codeOf, perStore, type Room, type Said } from "./teamRoom";

const GONE = "Someone removed this date while you were changing it. Press Add to put it back as it is here.";
const AFTER = "Someone changed this date after you, so it stays as it is.";
const MOVED = "The workspace changed, so the date was left as it is.";
/** Words that are not in the list yet: typed and left, or never taken by the Portal. */
export type DateDraft = Required<DateFields>;

export class TeamDates extends TeamRoom<DateValue> {
  /** What the room holds, as it came. Null: not read yet. Which of it shows depends on the day (`datesNow`). */
  readonly rows = signal<readonly RoomEntry[] | null>(null);
  readonly draft = signal<DateDraft | null>(null);

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: DATES_ROOM, lastKey: DATES_LAST_KEY, validate: datesProblem,
      words: {
        forbidden: "You can no longer change these dates, so nothing was saved.",
        shut: "The team's dates could not be opened, so nothing was saved. Try again.",
        personal: "Dates like these are kept in a team workspace.",
        moved: "The workspace changed, so your change to the team's dates may not have been saved there.",
      },
    }, now);
  }

  protected forget(): void { this.rows.value = null; this.draft.value = null; }
  protected known(): boolean { return this.rows.peek() !== null; }
  protected take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void {
    // Offline with nothing kept by the room itself: what is on screen is still the last that was known.
    if (from === "offline" && !entries.length && this.rows.peek()?.length) return;
    if (JSON.stringify(entries) !== JSON.stringify(this.rows.peek())) this.rows.value = entries;
  }

  time(): number { return this.now(); }
  /** The dates that show now. Read in a component, it draws again when they change. */
  list(now: number): TeamDate[] { return datesNow(this.rows.value ?? [], now); }
  full(now: number): boolean { return this.list(now).length >= DATES_MAX; }

  protected conflict(_id: string, theirs: RoomEntry | undefined): void {
    this.store.say(theirs ? "Someone else changed the same date while you were offline, so theirs was kept." : "Someone else removed a date you changed while you were offline.", "info");
  }
  /** Changes the Portal would not take after all: say so once. The words of a new date are kept. */
  protected unsent(r: Room<DateValue>, lost: readonly CollabUnsentWrite[]): void {
    const added = lost.flatMap((w) => (w.op === "set" && !r.get(w.id) && datesProblem(w.id, w.value) === null ? [w.value as DateValue] : [])).at(-1);
    if (added && !this.draft.peek()) this.draft.value = { title: added.title, day: added.day, url: added.url ?? "" };
    this.store.say(added ? `“${added.title}” did not reach your team. Its words are kept for when you add a date again.` : "Some of your changes to the team's dates did not reach your team. Check them and make them again.", "warn");
  }

  // ---------------------------------------------------------------- changing the list
  private later(e: { pending?: boolean }): string { return e.pending ? " It is sent when Mini is back online." : ""; }

  add(v: DateFields): Promise<Said> {
    return this.change(async (r, self) => {
      if (datesNow(r.entries(), this.now()).length >= DATES_MAX) return FULL;
      const e = await r.update(dateId(uid("d")), newDate(v, self.name), { ifSeq: 0 });
      this.draft.value = null;
      if (this.store.datesHidden.peek()) this.store.showDates(true); // hidden, it would seem to have gone nowhere
      this.store.say(e.pending ? `${v.title} is added.${this.later(e)}` : `${v.title} is added. Everyone in ${this.place()} sees it.`);
    });
  }

  /** `was`: the date as this person opened it. What somebody made of it since is not written over unseen. */
  edit(was: TeamDate, v: DateFields): Promise<Said> {
    return this.change(async (r, self) => {
      const id = dateId(was.key), e = r.get(id);
      if (!e) return GONE;
      if (sameDate(was, v)) return;
      const before = structuredClone(e.value), next = newDate(v, self.name, "changed");
      let now: { pending?: boolean };
      try { now = await r.update(id, next, e.pending ? undefined : { ifSeq: was.seq }); }
      catch (x) { if (codeOf(x) === "collab_conflict") return this.changedSince(r, was.key); throw x; }
      this.offerUndo(`${v.title} is changed for everyone.${this.later(now)}`, async (back, me) => {
        const cur = back.get(id);
        if (!cur || cur.by !== me.id || !sameDate(cur.value, next)) return AFTER;
        try { await back.update(id, newDate(before, me.name, "changed"), cur.pending ? undefined : { ifSeq: cur.seq }); }
        catch (x) { if (codeOf(x) === "collab_conflict") return AFTER; throw x; }
      }, `${before.title} is as it was.`, MOVED);
    });
  }
  private changedSince(r: Room<DateValue>, key: string): string {
    const d = datesNow(r.entries(), this.now()).find((x) => x.key === key);
    return d ? `${d.by === this.me() ? "You" : d.name || "Someone"} just changed it to “${d.title}”, ${dayShown(d.day, this.now())}. Save again to use yours.` : GONE;
  }

  remove(was: TeamDate): Promise<Said> {
    return this.change(async (r) => {
      const id = dateId(was.key), e = r.get(id);
      if (!e) return;
      const value = structuredClone(e.value);
      try { await r.remove(id, e.pending ? undefined : { ifSeq: was.seq }); }
      catch (x) {
        if (codeOf(x) !== "collab_conflict") throw x;
        if (r.get(id)) return `Someone just changed ${was.title}, so it was not removed.`;
        return; // someone else removed it first
      }
      this.offerUndo(`${was.title} is removed for everyone.${this.later({ pending: r.status === "offline" })}`, (back, me) => back.update(id, newDate(value, me.name, "back"), { ifSeq: 0 })
        .catch((x) => { if (codeOf(x) !== "collab_conflict") throw x; }), `${was.title} is back.`, "The workspace changed, so the date was not put back.");
    });
  }

  /** At a minute tick: clear dates that have been over for long, and try a room that would not open. */
  tick(): void {
    this.tryAgain();
    if (this.room && !this.busy) this.sweep(longOver(this.room.entries(), this.now()));
  }
}

/** The Dashboard's one list of the team's dates. Nothing opens until something holds it. */
export const teamDates = perStore((store) => new TeamDates(store));
