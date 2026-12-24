/** A whole trip from one request, in Trips, Schedule and Shared costs, and kept in step when it moves or is called off. */
import type { Reply } from "../../shared-gate";
import { check, finished } from "../checks";
import type { Job } from "../jobs";
import type { Call, Moves, Seen, Shown, Turn } from "../player";
import type { Did, WholeMini } from "../whole";

const TRIP = "Asha, Ravi and I are going to Goa from 10 to 14 April. Set up the trip: put it on my calendar, plan the beach for the 11th, our flight on the 10th at 07:10 is booked but we still need a hotel, start a packing list for warm weather, and we'll split the costs.";
/** What else is on the calendar, and is none of the trip's business. */
const DENTIST = ["schedule.event.create.v1", { title: "Dentist", date: "2026-04-13", time: "15:00", minutes: 60 }] satisfies Did;

/** The calls an answer says are left to make in other apps (`also`, apps/trips/src/alongside.ts), as far as the result shows them. */
function* leftToDo(m: Moves, shown: Shown): Generator<Reply, Call[], Seen> {
  const text = yield* m.read(shown, /"also":\s*(\[.*?\])(?=,\s*"(?:undo|schedule)"|\s*\}\s*$)/s, "also");
  return (JSON.parse(text) as Call[]).map(({ action, input }) => ({ action, input }));
}
function* theTrip(m: Moves): Generator<Reply, string, Seen> {
  return yield* m.read(yield* m.use("trips.list.v1", { filter: "ahead" }), /"id":\s*"([^"]+)",\s*"name":\s*"Goa"/, "Goa");
}
function* setUp(m: Moves): Turn {
  const made = yield* m.use("trips.add.v1", {
    name: "Goa", from: "2026-04-10", to: "2026-04-14", plan: [{ text: "Beach", day: "2026-04-11" }], packing: { weather: "warm" },
    bookings: [{ type: "flight", title: "Flight to Goa", from: "2026-04-10", fromTime: "07:10" }, { type: "stay", title: "Hotel in Goa", from: "2026-04-10", to: "2026-04-14", bookedBy: "" }],
  });
  yield* m.all((yield* leftToDo(m, made)).map((c) => (c.action === "sharedcosts.group.add.v1" ? { ...c, input: { ...c.input, people: ["Asha", "Ravi"] } } : c)));
  yield* m.say("Goa is set up: on your calendar, with the beach on the 11th, a packing list, a hotel still to book and a group to split the costs.");
}

/** How the trip stands in each app after the run, as short lines. */
async function standing(w: WholeMini) {
  const { trips } = await w.see("trips.list.v1"), { groups } = await w.see("sharedcosts.groups.list.v1"), { events } = await w.see("schedule.events.list.v1", { from: "2026-04-01", to: "2026-04-30" });
  const t = trips[0] && await w.see("trips.get.v1", { trip: trips[0].id });
  const booked = (type: string): string => { const b = t?.bookings.find((x: { type: string }) => x.type === type); return b ? `${b.from}${b.open ? " to book" : ""}` : "none"; };
  return {
    dates: trips.map((x: { from: string; to: string }) => `${x.from}..${x.to}`).join(), flight: booked("flight"), hotel: booked("stay"), packing: (t?.packing.total ?? 0) as number,
    beach: (t?.days ?? []).filter((d: { entries: { text: string }[] }) => d.entries.some((x) => /beach/i.test(x.text))).map((d: { day: string }) => d.day).join(),
    calendar: events.map((e: { title: string; start: string; end: string }) => `${e.title} ${e.start.slice(0, 10)}..${e.end.slice(0, 10)}`).sort() as string[],
    group: groups.map((g: { trip?: string; people: unknown[] }) => `${g.trip && g.trip === trips[0]?.id ? "for the trip" : "for nothing"}, ${["Asha", "Ravi"].filter((p) => JSON.stringify(g.people).includes(p)).join(" and ")}`).join("; ") as string,
  };
}
const same = (name: string, is: unknown, want: unknown) => check(name, JSON.stringify(is) === JSON.stringify(want), is);

export const JOBS: Job[] = [
  {
    id: "a whole trip from one request", live: true, says: [TRIP], did: [DENTIST], play: [setUp],
    check: async (w, e) => {
      const s = await standing(w);
      return [
        finished(e), same("the trip has its dates", s.dates, "2026-04-10..2026-04-14"), same("the beach is on the 11th", s.beach, "2026-04-11"), same("the flight is kept as booked", s.flight, "2026-04-10"),
        same("the hotel is still to book", s.hotel, "2026-04-10 to book"), check("there is a packing list", s.packing > 3, s.packing),
        same("the calendar shows its days, once", s.calendar, ["Dentist 2026-04-13..2026-04-13", "Goa 2026-04-10..2026-04-15"]), same("Asha and Ravi share its costs", s.group, "for the trip, Asha and Ravi"),
        check("nothing was asked", !w.questions.length, w.questions),
      ];
    },
  },
  {
    id: "the trip moves a week", live: true, says: [TRIP, "Our Goa trip is a week later now. The airline moved our flight to the 17th too."], newChatFrom: 1, did: [DENTIST],
    play: [setUp, function* (m) {
      const trip = yield* theTrip(m);
      const [moved] = yield* m.all([{ action: "trips.update.v1", input: { trip, from: "2026-04-17", to: "2026-04-21", movePlan: true } }, { action: "trips.booking.update.v1", input: { trip, item: "Flight to Goa", from: "2026-04-17" } }]);
      yield* m.all(yield* leftToDo(m, moved));
      yield* m.say("Goa is from 17 to 21 April now, on your calendar too.");
    }],
    check: async (w, e) => {
      const s = await standing(w);
      return [
        finished(e), same("the trip is a week later", s.dates, "2026-04-17..2026-04-21"), same("so is the beach", s.beach, "2026-04-18"), same("so is the flight", s.flight, "2026-04-17"), same("so is the hotel still to book", s.hotel, "2026-04-17 to book"),
        same("the calendar shows the new days, and the dentist where it was", s.calendar, ["Dentist 2026-04-13..2026-04-13", "Goa 2026-04-17..2026-04-22"]), check("nothing was asked", !w.questions.length, w.questions),
      ];
    },
  },
  {
    id: "the trip is called off", live: true, says: [TRIP, "Our Goa trip is off, clear it away everywhere."], newChatFrom: 1, did: [DENTIST],
    play: [setUp, function* (m) {
      yield* m.all(yield* leftToDo(m, yield* m.use("trips.delete.v1", { trip: yield* theTrip(m) })));
      yield* m.say("The Goa trip is gone, from your calendar and Shared costs too.");
    }],
    check: async (w, e) => {
      const s = await standing(w);
      return [
        finished(e), same("the trip is gone", s.dates, ""), same("its days are off the calendar, and the dentist is not", s.calendar, ["Dentist 2026-04-13..2026-04-13"]), same("its empty group is gone", s.group, ""),
        check("each app was asked about before something went", ["trips.delete.v1", "schedule.event.remove.v1", "sharedcosts.group.delete.v1"].every((a) => w.questions.includes(a)), w.questions),
      ];
    },
  },
];
