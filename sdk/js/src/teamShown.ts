// Which shared record the person has open in an app made in Builder, told to Mini as one of the team's items (CONTRACT § 5, "Shared
// items"): teammates then see who has it open, it can be handed to one of them, kept on the team shelf and linked to, and Mini opens
// the app at that record again (docs/design/builder-team-data.md, "A record is one of the team's items").
//
// Only a record that is shared now is named. What the app's own code says is on show is looked up in the shared records first, so a
// private one never leaves the page. Mini's places are the whole workspace's: where not everybody may see the records, a record is called
// what it is there, and not its name. Pure: no DOM.
import { recordKeyOf } from "@mini/types/recordLinks";
import { parseSharedInfo, parseSharedItem, type SharedAsk, type SharedTo, type ShownItem } from "@mini/types/sharedItem";
import type { TeamRecords } from "./teamRecords";
import { everyoneSees } from "./teamRoles";

export interface RecordAt { table: string; id: string }
/** Who says it: the line above the app (its comments), Mini's own window of a record, or the app's own page of one. The first of these counts. */
export type ShownBy = "line" | "sheet" | "page";
const ORDER: readonly ShownBy[] = ["line", "sheet", "page"];

/** How long a press on "Hand to a teammate" waits for Mini to know the record. */
const ASK_MS = 4000;
const NOT_HERE = "This Mini cannot do that yet. Update Mini and try again.";

/** The key Mini knows a record by. Mini gives it back to open it (installedRuntime.ts reads it). */
export const recordKey = recordKeyOf;

export interface TeamShown {
  /** This place shows that record now, or none. */
  at(by: ShownBy, on: RecordAt | null): void;
  /** The records or who may see them changed: what Mini was told may not hold any more. */
  look(): void;
  /** Whether this person can hand this record to somebody now. */
  can(on: RecordAt): boolean;
  /** Opens Mini's "Hand to a teammate" for it. Who gets it is chosen there; `to` is chosen already and `note` stands there, and both can be changed. */
  hand(on: RecordAt, to?: SharedTo, note?: string): void;
  /** Something else of Mini's for it: its task on the Board, asking a teammate to approve it, the place where that is answered, when this person hears that it is due, or hearing in the inbox what is new on it. */
  ask(on: RecordAt, act: "board" | "approve" | "answer" | "remind" | "follow"): void;
  /** This person handed one of the records on, by any of Mini's ways (`to`: the teammate's id), or took it back (null). */
  onHanded(cb: (on: RecordAt, to: string | null) => void): void;
}

export function teamShown(
  mini: { post(type: string, payload: Record<string, unknown>): void; on(type: string, cb: (m: Record<string, unknown>) => void): void },
  team: Pick<TeamRecords, "state" | "records" | "say" | "roles">,
  /** What the team calls this record; without a value, what any of its table is called: "A request". */
  titleOf: (table: string, value: Record<string, unknown> | null) => string,
): TeamShown {
  const places = new Map<ShownBy, RecordAt>();
  let sent: ShownItem | null = null, asked: { on: RecordAt; act: SharedAsk; to?: SharedTo; note?: string; key: string; timer: ReturnType<typeof setTimeout> } | null = null;
  const itemOf = (on: RecordAt | undefined): ShownItem | null => {
    if (!on || team.state().using !== "team") return null;
    const r = team.records().find((x) => x.table === on.table && x.id === on.id);
    const item = r ? parseSharedItem({ key: recordKey(on), title: titleOf(on.table, everyoneSees(team.roles()) ? r.value : null) }) : null;
    // The app has its own comments on a record: Mini offers handing it over, and no second place to talk about it.
    return item && { ...item, discussion: "handOver" };
  };
  const look = () => {
    const place = ORDER.find((p) => places.has(p)), item = itemOf(asked?.on ?? (place && places.get(place)));
    if (item?.key === sent?.key && item?.title === sent?.title) return;
    sent = item;
    mini.post("shared.show", { item });
  };
  const settle = () => { if (asked) clearTimeout(asked.timer); asked = null; look(); };
  mini.on("shared.info", (m) => {
    if (!asked || m.key !== asked.key) return;
    const info = parseSharedInfo(m), { act, to, note } = asked;
    if (act === "handOver" ? !info.available : !info.asks?.includes(act)) {
      // Mini first says that it knows nothing of a record yet, and then what it has: only the second is a no.
      if (info.available) { settle(); team.say(NOT_HERE); }
      return;
    }
    mini.post("shared.ask", { act, ...(to ? { to } : {}), ...(note ? { note } : {}) });
    settle();
  });
  const can = (on: RecordAt) => { const s = team.state(); return !s.readOnly && !s.offline && !s.opening && !!itemOf(on); };
  const open = (on: RecordAt, act: SharedAsk, to?: SharedTo, note?: string) => {
    if (asked) clearTimeout(asked.timer);
    asked = { on, act, ...(to ? { to } : {}), ...(note ? { note } : {}), key: recordKey(on), timer: setTimeout(() => { settle(); team.say("Mini did not answer. Try again."); }, ASK_MS) };
    // Mini says what it knows of an item once, when it comes on show: it is shown anew to hear it now.
    if (sent?.key === asked.key) { mini.post("shared.show", { item: null }); sent = null; }
    look();
  };
  const hands = new Set<(on: RecordAt, to: string | null) => void>();
  mini.on("shared.handed", (m) => {
    const r = team.state().using === "team" ? team.records().find((x) => recordKey(x) === m.key) : undefined;
    if (r && (m.to === null || typeof m.to === "string")) for (const cb of hands) cb({ table: r.table, id: r.id }, m.to);
  });
  return {
    onHanded(cb) { hands.add(cb); },
    look,
    can,
    ask(on, act) {
      const s = team.state();
      if (s.offline) { team.say("You are offline. Try again when you are connected."); return; }
      if (itemOf(on) && !s.opening) open(on, act);
    },
    at(by, on) { if (on) places.set(by, on); else places.delete(by); look(); },
    hand(on, to, note) {
      if (!can(on)) { if (team.state().offline) team.say("You are offline. It can be handed over when you are connected again."); return; }
      open(on, "handOver", to, note);
    },
  };
}
