// Team today: the shared room behind the card and the person's own draft. Made only while the card shows (ui/TeamToday.tsx), so
// hidden, in a personal workspace or on a parked Dashboard no room is open and nobody sees this person here.
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { signal } from "@preact/signals";
import { BRIEFING_SOURCES, SCHEDULE_APP } from "./core/briefing";
import { LINE_MAX, TEAM_ROOM, dayEnd, lineOf, lineProblem, linesNow, newLine, plain, type TeamLine } from "./core/teamToday";
import { CHECKIN_APP } from "./core/closeDay";
import { dayOf } from "./core/days";
import { awayToday, dayText } from "./core/duties";
import { HANDOVERS } from "./core/handedOver";
import { mondayOf } from "./core/teamWeek";
import type { Store } from "./store";
import { codeOf, collab } from "./teamRoom";

type Room = CollabRoom<TeamLine, never>;
/** While the card shows, Schedule is asked again after this long, at the Dashboard's next minute tick. */
const READ_AGAIN_MS = 5 * 60_000;
/** The turn now and the next one, by two weeks each; Schedule gives a month at most. */
const AHEAD_DAYS = 30;

export const VIEW_ONLY = "You can view this. Only members can add a line.";
function whyNot(e: unknown): string {
  switch (codeOf(e)) {
    case "collab_forbidden": return "You can no longer add a line here, so it was not saved.";
    case "collab_offline": return "Mini couldn't keep your line while offline. Try again when you are back online.";
    default: return "Your line was not saved. Try again.";
  }
}

export class TeamToday {
  readonly room = signal<Room | null>(null);
  /** Where the lines are read and written, as the shell says it before the room is open. Null: not a team's. */
  readonly scope = signal<CollabScope | null>(null);
  readonly failed = signal(false);
  /** What the person is typing; null while they are not. */
  readonly draft = signal<string | null>(null);
  readonly busy = signal(false);
  readonly problem = signal("");
  /** What Schedule answered last, as it came: of today, and (`ahead`) of who is away in the days a duty's turns can reach. */
  readonly schedule = signal<{ out: unknown; ahead: unknown; privacy?: string } | null>(null);
  /** What those who are away today handed over, as Check-ins answers it. Asked only when Schedule names somebody. */
  readonly handed = signal<unknown>(null);
  /** The same of this week and the next one, asked only while the card shows a week. `out` is null when Schedule gave no answer. */
  readonly week = signal<{ monday: number; out: unknown; privacy?: string } | null>(null);
  private weekAt = -Infinity;
  private opening: Promise<Room | null> = Promise.resolve(null);
  private gen = 0;
  private saving = 0;
  private offs: (() => void)[] = [];
  private offScope: (() => void) | undefined;
  private pruned = -1;
  private readAt = -Infinity;
  private readAhead = false;
  private hello: ReturnType<typeof setTimeout> | undefined;

  constructor(private store: Store, private now: () => number = Date.now) {
    this.offScope = collab()?.onScope((s) => {
      const r = this.room.peek();
      if (s.key !== this.scope.peek()?.key || r?.status === "closed") this.open();
      else this.scope.value = s;
    });
    this.open();
  }

  /** Open the room of the team on screen. Another team's draft never follows the person there. */
  open(): void {
    const gen = ++this.gen, api = collab();
    let scope: CollabScope | null = null;
    try { const s = api?.scope(); if (s && s.kind !== "personal") scope = s; } catch { /* not hosted */ }
    if (scope?.key !== this.scope.peek()?.key) { this.draft.value = null; this.problem.value = ""; }
    this.release();
    this.scope.value = scope; this.failed.value = false; this.busy.value = false; this.schedule.value = null; this.readAt = -Infinity; this.week.value = null; this.weekAt = -Infinity;
    if (!api || !scope) { this.opening = Promise.resolve(null); return; }
    this.opening = api.room<TeamLine, never>(TEAM_ROOM, { validate: lineProblem }).then((r) => {
      if (gen !== this.gen || r.scope.kind === "personal") { r.close(); return null; }
      this.offs = [
        r.subscribe("conflict", ({ id, mine }) => { if (id === r.scope.self?.id && !this.saving) this.giveBack(mine, "Your line changed somewhere else, so this one was not sent. Save it to use it."); }),
        r.subscribe("unsent", () => this.takeUnsent(r)),
        // Someone just opened theirs: say once that I am here, or they would not know until my next heartbeat (20 seconds).
        // A moment at random keeps a large team from answering all at once.
        r.subscribe("presence", ({ joined }) => { if (joined.length) this.hello ??= setTimeout(() => { this.hello = undefined; r.setPresence({}); }, 200 + Math.random() * 800); }),
      ];
      this.scope.value = r.scope;
      this.room.value = r;
      this.takeUnsent(r);
      return r;
    }, () => { if (gen === this.gen) this.failed.value = true; return null; });
  }

  /** Open it again after a failure; settles once it is open or has failed again. */
  async retry(): Promise<void> { this.open(); await this.opening; }

  private release(): void {
    for (const off of this.offs) off();
    this.offs = [];
    clearTimeout(this.hello); this.hello = undefined;
    this.room.peek()?.close();
    this.room.value = null;
  }

  /** Words the team never got go back in the box, unless the person is typing or the line's day is over. */
  private giveBack(value: unknown, why: string): void {
    const now = this.now(), line = lineOf({ id: "me", by: "me", value, at: now }, now);
    if (!line || this.draft.peek() !== null) return;
    this.draft.value = line.text; this.problem.value = why;
  }
  private takeUnsent(r: Room): void {
    const kept = r.unsent(), me = r.scope.self?.id;
    if (!kept.length) return;
    const last = kept.filter((w) => w.id === me && w.op === "set").at(-1);
    if (last && !linesNow(r.entries(), me, this.now()).mine) this.giveBack(last.value, "Your line did not reach your team. Save it again.");
    void r.discardUnsent().catch(() => {});
  }

  /** Save what is typed as today's line; nothing typed takes the line away. True once the line on screen is what was typed. */
  async save(): Promise<boolean> {
    if (this.busy.peek()) return false;
    const words = plain(this.draft.peek() ?? "", LINE_MAX), gen = this.gen;
    this.problem.value = "";
    let room = this.room.peek();
    if (!room) {
      this.busy.value = true;
      room = await this.opening;
      if (gen !== this.gen) return false;
      this.busy.value = false;
      if (!room) return false;
    }
    const self = room.scope.self;
    if (!self || room.readOnly) { this.problem.value = whyNot({ collabCode: "collab_forbidden" }); return false; }
    const was = linesNow(room.entries(), self.id, this.now()).mine;
    this.draft.value = null;
    if ((was?.text ?? "") === words) return true;
    const place = this.place();
    const write = async (r: Room) => { if (!words) { await r.remove(self.id); return r.status === "offline"; } return (await r.update(self.id, newLine(words, self.name, this.now()))).pending === true; };
    this.saving++;
    try {
      // My other window may have written since: the words typed last are the ones to keep.
      const waits = await write(room).catch((e) => { if (codeOf(e) === "collab_conflict" && gen === this.gen && room) return write(room); throw e; });
      this.store.announce.value = !words ? `Your line is removed.${waits ? " It is sent when Mini is back online." : ""}` : waits ? "Saved. It is sent when Mini is back online." : `Saved. Everyone in ${place} can see it.`;
      return true;
    } catch (e) {
      if (gen !== this.gen) { this.store.say("The workspace changed, so your line may not have been saved there.", "warn"); return false; }
      if (this.draft.peek() === null) this.draft.value = words;
      this.problem.value = whyNot(e);
      return false;
    } finally { this.saving--; }
  }
  async remove(): Promise<boolean> { this.draft.value = ""; return this.save(); }
  cancel(): void { this.draft.value = null; this.problem.value = ""; }

  /** The team or project whose people see the lines. */
  place(): string { const l = this.scope.peek()?.label; return l?.project || l?.workspace || "this workspace"; }

  /** Take my own entry away once its day is over (or when it is not a line at all). Nobody else's is touched. */
  prune(): void {
    const r = this.room.peek(), me = r?.scope.self?.id;
    if (!r || !me || r.readOnly || r.status !== "live" || this.saving) return;
    const e = r.get(me);
    if (!e || e.pending || e.seq === this.pruned || lineOf(e, this.now())) return;
    this.pruned = e.seq;
    void r.remove(me, { ifSeq: e.seq }).catch(() => {});
  }

  /** What Schedule says of today, when it is installed and due to be asked. A refusal leaves the part out. */
  async readSchedule(ahead = false): Promise<void> {
    const store = this.store, now = this.now(), gen = this.gen;
    const kept = this.schedule.peek();
    if (store.hidden || (now - this.readAt < READ_AGAIN_MS && now < dayEnd(this.readAt) && (this.readAhead || !ahead))) return;
    const d = store.decls.peek().find((w) => w.appId === SCHEDULE_APP && w.id === BRIEFING_SOURCES.meetings.widget);
    if (!d) { if (kept) this.schedule.value = null; return; }
    this.readAt = now; this.readAhead = ahead;
    const day = dayOf(now), t = new Date(now), ask = (to: string, limit: number) => store.readOther("schedule.events.list.v1", { from: day, to, limit }).catch(() => null);
    // The second one is for who is away, so it asks for as few events as it may.
    const [out, later] = await Promise.all([ask(day, 100), ahead ? ask(dayOf(new Date(t.getFullYear(), t.getMonth(), t.getDate() + AHEAD_DAYS, 12).getTime()), 1) : null]);
    if (gen !== this.gen || this.readAt !== now) return;
    this.schedule.value = { out, ahead: later, ...(d.privacy ? { privacy: d.privacy } : {}) };
    const work = awayToday(out, now).length && store.decls.peek().some((w) => w.appId === CHECKIN_APP) ? await store.readOther(HANDOVERS, {}).catch(() => null) : null;
    if (gen === this.gen && this.readAt === now) this.handed.value = work;
  }

  /** Whether Schedule is here to be asked at all. */
  hasSchedule(): boolean { return this.store.decls.value.some((w) => w.appId === SCHEDULE_APP && w.id === BRIEFING_SOURCES.meetings.widget); }
  /** What Schedule says of this week and the next one, in one question, in place of those of today. */
  async readWeek(): Promise<void> {
    const store = this.store, now = this.now(), gen = this.gen, monday = mondayOf(now), kept = this.week.peek();
    const d = store.decls.peek().find((w) => w.appId === SCHEDULE_APP && w.id === BRIEFING_SOURCES.meetings.widget);
    if (!d) { if (kept) this.week.value = null; this.weekAt = -Infinity; return; }
    if (store.hidden || (now - this.weekAt < READ_AGAIN_MS && now < dayEnd(this.weekAt))) return;
    this.weekAt = now;
    const out = await store.readOther("schedule.events.list.v1", { from: dayText(monday), to: dayText(monday + 13), limit: 100 }).catch(() => null);
    if (gen === this.gen && this.weekAt === now) this.week.value = { monday, out, ...(d.privacy ? { privacy: d.privacy } : {}) };
  }

  dispose(): void { this.gen++; this.offScope?.(); this.release(); }
}
