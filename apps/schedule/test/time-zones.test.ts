// An event can name its time zone. The rules, pinned with fixed zones:
//  - an event without one reads exactly as it did before zones existed: a single event is an instant, and a series
//    keeps its clock time in the zone of whoever is looking (this device's zone);
//  - a series with a zone keeps its clock time in that zone, whoever looks and wherever from, through every change
//    of the clocks there; its days (`until`, `skipped`, an occurrence's `day`) are days in that zone;
//  - a clock time the zone skips is read the same distance later, and one that happens twice is the first of the two;
//  - a zone this device does not know is kept, and the event reads as if it had none.
import { describe, expect, it } from "vitest";
import { draftOf, eventOf, newDraft } from "../src/form";
import { sessionId } from "../src/live";
import { eventProblem, expandEvents, shiftSeries, skipDay, zoneSaid, type Person, type ScheduleEvent, type Stored } from "../src/model";

const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
const H = 3_600_000;
const rico: Person = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Standup", kind: "meeting", start: utc(2025, 3, 24, 8), end: utc(2025, 3, 24, 9), host: rico, attendees: [], ...o,
});
const stored = (value: ScheduleEvent): Stored => ({ id: "a", value, private: false, readOnly: false });
const starts = (value: ScheduleEvent, from: number, to: number) =>
  expandEvents([stored(value)], { start: from, end: to }).map((o) => o.value.start).sort((a, b) => a - b);
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
};
const VIEWERS = ["America/New_York", "Europe/Berlin", "Asia/Kolkata", "Australia/Lord_Howe", "UTC"];

describe("a repeating event with a time zone keeps its clock time there", () => {
  // 09:00 in Berlin every Monday, first on 24 March 2025 (winter time, 08:00 UTC).
  const berlin = event({ repeat: "weekly", zone: "Europe/Berlin" });

  it("moves an hour for everyone else when Berlin's clocks change, and stays 09:00 in Berlin", () => {
    for (const viewer of VIEWERS) inZone(viewer, () => {
      expect(starts(berlin, utc(2025, 3, 20), utc(2025, 4, 10))).toEqual([utc(2025, 3, 24, 8), utc(2025, 3, 31, 7), utc(2025, 4, 7, 7)]);
      expect(starts(berlin, utc(2025, 10, 19), utc(2025, 11, 5))).toEqual([utc(2025, 10, 20, 7), utc(2025, 10, 27, 8), utc(2025, 11, 3, 8)]);
    });
  });

  it("does not move when only the viewer's clocks change (New York changes on 9 March, Berlin does not)", () => {
    const early = event({ repeat: "weekly", zone: "Europe/Berlin", start: utc(2025, 3, 3, 8), end: utc(2025, 3, 3, 9) });
    inZone("America/New_York", () => {
      expect(starts(early, utc(2025, 3, 1), utc(2025, 3, 20))).toEqual([utc(2025, 3, 3, 8), utc(2025, 3, 10, 8), utc(2025, 3, 17, 8)]);
    });
  });

  it("without a zone it keeps the viewer's clock time instead, as it always did", () => {
    const floating = event({ repeat: "weekly", start: utc(2025, 3, 3, 8), end: utc(2025, 3, 3, 9) });
    // 03:00 in New York on 3 March (winter time); 03:00 summer time is 07:00 UTC.
    inZone("America/New_York", () => expect(starts(floating, utc(2025, 3, 1), utc(2025, 3, 20))).toEqual([utc(2025, 3, 3, 8), utc(2025, 3, 10, 7), utc(2025, 3, 17, 7)]));
    inZone("Asia/Kolkata", () => expect(starts(floating, utc(2025, 3, 1), utc(2025, 3, 20))).toEqual([utc(2025, 3, 3, 8), utc(2025, 3, 10, 8), utc(2025, 3, 17, 8)]));
  });

  it("reads the same with the viewer's own zone named as with none", () => {
    for (const zone of ["America/New_York", "Europe/Berlin", "Australia/Lord_Howe"]) inZone(zone, () => {
      const base = event({ repeat: "daily", start: new Date(2025, 2, 1, 2, 30).getTime(), end: new Date(2025, 2, 1, 3, 30).getTime() });
      const range = [utc(2025, 2, 25), utc(2025, 11, 10)] as const;
      expect(starts({ ...base, zone }, ...range)).toEqual(starts(base, ...range));
    });
  });

  it("follows Lord Howe's 30-minute change", () => {
    // 09:00 on Lord Howe every day from 3 October 2025; summer time starts on the 5th (+10:30 becomes +11).
    const daily = event({ repeat: "daily", zone: "Australia/Lord_Howe", start: utc(2025, 10, 2, 22, 30), end: utc(2025, 10, 2, 23, 30) });
    for (const viewer of VIEWERS) inZone(viewer, () => {
      expect(starts(daily, utc(2025, 10, 2, 12), utc(2025, 10, 6, 12))).toEqual([utc(2025, 10, 2, 22, 30), utc(2025, 10, 3, 22, 30), utc(2025, 10, 4, 22), utc(2025, 10, 5, 22)]);
    });
  });

  it("stays put where clocks never change (Kolkata), whatever the viewer's do", () => {
    const daily = event({ repeat: "daily", zone: "Asia/Kolkata", start: utc(2025, 3, 7, 3, 30), end: utc(2025, 3, 7, 4, 30) });
    inZone("America/New_York", () => {
      expect(starts(daily, utc(2025, 3, 7), utc(2025, 3, 11))).toEqual([utc(2025, 3, 7, 3, 30), utc(2025, 3, 8, 3, 30), utc(2025, 3, 9, 3, 30), utc(2025, 3, 10, 3, 30)]);
    });
  });

  it("reads a skipped clock time an hour later and a doubled one as the first (New York, 02:30 and 01:30)", () => {
    const gap = event({ repeat: "daily", zone: "America/New_York", start: utc(2025, 3, 8, 7, 30), end: utc(2025, 3, 8, 8) });
    const twice = event({ repeat: "daily", zone: "America/New_York", start: utc(2025, 11, 1, 5, 30), end: utc(2025, 11, 1, 6) });
    inZone("Europe/Berlin", () => {
      // 8 March 02:30 EST; 9 March 02:30 does not exist and is 03:30 EDT; 10 March 02:30 EDT.
      expect(starts(gap, utc(2025, 3, 8), utc(2025, 3, 11))).toEqual([utc(2025, 3, 8, 7, 30), utc(2025, 3, 9, 7, 30), utc(2025, 3, 10, 6, 30)]);
      // 1 November 01:30 EDT; 2 November the first 01:30 (EDT); 3 November 01:30 EST.
      expect(starts(twice, utc(2025, 11, 1), utc(2025, 11, 4))).toEqual([utc(2025, 11, 1, 5, 30), utc(2025, 11, 2, 5, 30), utc(2025, 11, 3, 6, 30)]);
    });
  });
});

describe("the days of a series with a zone are days in that zone", () => {
  // 01:00 on Tuesdays in Kolkata is Monday afternoon in New York. First on Tuesday 4 March 2025 (Monday 19:30 UTC).
  const kolkata = event({ repeat: "weekly", zone: "Asia/Kolkata", start: utc(2025, 3, 3, 19, 30), end: utc(2025, 3, 3, 20, 30) });

  it("names an occurrence by its day there, and deleting that day removes it for every viewer", () => {
    const seen = inZone("America/New_York", () => expandEvents([stored(kolkata)], { start: utc(2025, 3, 9), end: utc(2025, 3, 12) }));
    expect(seen.map((o) => [o.day, o.value.start])).toEqual([["2025-03-11", utc(2025, 3, 10, 19, 30)]]);
    const without = skipDay(kolkata, seen[0]?.day ?? "");
    if (!without) throw new Error("No room to skip a day");
    for (const viewer of VIEWERS) inZone(viewer, () => {
      expect(starts(without, utc(2025, 3, 1), utc(2025, 3, 20))).toEqual([utc(2025, 3, 3, 19, 30), utc(2025, 3, 17, 19, 30)]);
    });
  });

  it("ends on its last day there", () => {
    inZone("America/New_York", () => {
      expect(starts({ ...kolkata, until: "2025-03-11" }, utc(2025, 3, 1), utc(2025, 4, 1))).toEqual([utc(2025, 3, 3, 19, 30), utc(2025, 3, 10, 19, 30)]);
      expect(starts({ ...kolkata, count: 2 }, utc(2025, 3, 1), utc(2025, 4, 1))).toEqual([utc(2025, 3, 3, 19, 30), utc(2025, 3, 10, 19, 30)]);
    });
  });

  it("is a weekday series by the weekdays there", () => {
    // Monday 01:00 in Kolkata is Sunday in New York: still a weekday event. Saturday 01:00 there is not.
    const monday = event({ repeat: "weekdays", zone: "Asia/Kolkata", start: utc(2025, 3, 2, 19, 30), end: utc(2025, 3, 2, 20, 30) });
    inZone("America/New_York", () => {
      expect(eventProblem(monday)).toBeNull();
      expect(eventProblem({ ...monday, start: utc(2025, 3, 7, 19, 30), end: utc(2025, 3, 7, 20, 30) })).toBe("A weekday event has to start on a weekday.");
      expect(starts(monday, utc(2025, 3, 2), utc(2025, 3, 10))).toEqual([2, 3, 4, 5, 6, 9].map((d) => utc(2025, 3, d, 19, 30)));
    });
  });

  it("moves with a dragged occurrence by clock time in its zone", () => {
    inZone("America/New_York", () => {
      // The 10 March occurrence (19:30 UTC) dragged one hour later and one day on.
      const moved = shiftSeries(kolkata, { start: utc(2025, 3, 10, 19, 30), end: utc(2025, 3, 10, 20, 30) }, { start: utc(2025, 3, 11, 20, 30), end: utc(2025, 3, 11, 21, 30) });
      expect([moved.start, moved.end, moved.zone]).toEqual([utc(2025, 3, 4, 20, 30), utc(2025, 3, 4, 21, 30), "Asia/Kolkata"]);
    });
  });

  it("gives each occurrence one live session, the same for every viewer", () => {
    const ids = VIEWERS.map((viewer) => inZone(viewer, () => sessionId("standup", true, utc(2025, 3, 10, 19, 30), "Asia/Kolkata")));
    expect(new Set(ids)).toEqual(new Set(["standup.20250311"]));
  });
});

describe("what is kept and what is refused", () => {
  it("takes any name shaped like a zone, and refuses what is not one", () => {
    expect(eventProblem(event({ zone: "Europe/Berlin" }))).toBeNull();
    expect(eventProblem(event({ zone: "Mars/Olympus" }))).toBeNull();
    expect(eventProblem({ ...event(), zone: 5 })).toBe("The time zone is not valid.");
    expect(eventProblem(event({ zone: "Europe/Berlin\r\nX-EVIL:1" }))).toBe("The time zone is not valid.");
    expect(eventProblem(event({ zone: "" }))).toBe("The time zone is not valid.");
  });

  it("reads an event whose zone this device does not know as if it had none", () => {
    const base = event({ repeat: "weekly", start: utc(2025, 3, 3, 8), end: utc(2025, 3, 3, 9) });
    inZone("America/New_York", () => {
      expect(starts({ ...base, zone: "Mars/Olympus" }, utc(2025, 3, 1), utc(2025, 3, 20))).toEqual(starts(base, utc(2025, 3, 1), utc(2025, 3, 20)));
      expect(zoneSaid({ ...base, zone: "Mars/Olympus" }, true)).toBeNull();
    });
  });
});

describe("the original zone is named when it differs from the viewer's", () => {
  const single = event({ zone: "Europe/Berlin", start: utc(2025, 6, 10, 7), end: utc(2025, 6, 10, 8) });
  it("says the time there, with the day when that differs too", () => {
    inZone("America/New_York", () => expect(zoneSaid(single, true)).toBe("9 – 10 AM in Berlin (GMT+2)"));
    inZone("America/New_York", () => expect(zoneSaid(single, false)).toBe("09:00 – 10:00 in Berlin (GMT+2)"));
    const late = event({ zone: "Asia/Kolkata", start: utc(2025, 3, 3, 19, 30), end: utc(2025, 3, 3, 20, 30) });
    inZone("America/New_York", () => expect(zoneSaid(late, true)).toBe("Tue 1 – 2 AM in Kolkata (GMT+5:30)"));
    inZone("Australia/Lord_Howe", () => expect(zoneSaid({ ...single, zone: "America/New_York" }, true)).toBe("3 – 4 AM in New York (GMT-4)"));
  });
  it("says nothing when the clocks read the same, or there is no zone", () => {
    inZone("Europe/Berlin", () => expect(zoneSaid(single, true)).toBeNull());
    inZone("Europe/Paris", () => expect(zoneSaid(single, true)).toBeNull());
    inZone("America/New_York", () => expect(zoneSaid(event(), true)).toBeNull());
  });
});

describe("the event form", () => {
  it("gives a new event this device's zone", () => {
    inZone("Europe/Berlin", () => {
      const draft = newDraft(new Date(2025, 5, 10, 8, 10).getTime());
      expect(draft.zone).toBe("Europe/Berlin");
      expect(eventOf({ ...draft, title: "Plan" }, rico, [])).toMatchObject({ start: utc(2025, 6, 10, 6, 30), end: utc(2025, 6, 10, 7, 30), zone: "Europe/Berlin" });
    });
  });

  it("shows an event in its own zone's clock time and saves it back to the same instants", () => {
    const berlin = event({ zone: "Europe/Berlin", start: utc(2025, 6, 10, 22, 30), end: utc(2025, 6, 10, 23, 30) });
    inZone("America/New_York", () => {
      const draft = draftOf(berlin);
      expect([draft.date, draft.start, draft.end, draft.zone]).toEqual(["2025-06-11", "00:30", "01:30", "Europe/Berlin"]);
      expect(eventOf(draft, rico, [], berlin)).toEqual(berlin);
      // The same clock time in another zone is another instant.
      expect(eventOf({ ...draft, zone: "Asia/Kolkata" }, rico, [], berlin)).toMatchObject({ start: utc(2025, 6, 10, 19), end: utc(2025, 6, 10, 20), zone: "Asia/Kolkata" });
    });
  });

  it("leaves an event without a zone without one, read in this device's time as before", () => {
    inZone("America/New_York", () => {
      const old = event({ start: utc(2025, 6, 10, 13), end: utc(2025, 6, 10, 14) });
      const draft = draftOf(old);
      expect([draft.date, draft.start, draft.end, draft.zone]).toEqual(["2025-06-10", "09:00", "10:00", ""]);
      const saved = eventOf(draft, rico, [], old);
      expect(saved).toEqual(old);
      expect(saved && "zone" in saved).toBe(false);
    });
  });

  it("keeps a zone this device does not know when the event is saved again", () => {
    inZone("America/New_York", () => {
      const odd = event({ zone: "Mars/Olympus", start: utc(2025, 6, 10, 13), end: utc(2025, 6, 10, 14) });
      const draft = draftOf(odd);
      expect([draft.start, draft.zone]).toEqual(["09:00", "Mars/Olympus"]);
      expect(eventOf(draft, rico, [], odd)).toEqual(odd);
    });
  });
});

describe("a long series far from its start", () => {
  it("is found without walking every day, and still lands on the right instant", () => {
    const daily = event({ repeat: "daily", zone: "Europe/Berlin", start: utc(2000, 1, 3, 8), end: utc(2000, 1, 3, 9) });
    inZone("Asia/Kolkata", () => expect(starts(daily, utc(2025, 7, 1), utc(2025, 7, 3))).toEqual([utc(2025, 7, 1, 7), utc(2025, 7, 2, 7)]));
    expect(H).toBe(3_600_000);
  });
});
