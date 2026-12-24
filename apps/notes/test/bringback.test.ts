// Bring a note back later (labs): the days themselves, a day read from plain words, and what stands where.
import { describe, expect, it } from "vitest";
import { addMonths, awayWords, backLine, backOf, backToday, below, cleanWhy, comingBack, daysBetween, onDay, quickDays, shortDay, untilTomorrow, type Back } from "../src/bringback/model";
import { readWhen } from "../src/bringback/when";
import type { NoteView } from "../src/core";
import { backKey } from "../src/bringback/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const THU = "2026-12-24", GB = ["en-GB"], US = ["en-US"];
const at = (text: string, today = THU, locales = GB) => { const w = readWhen(text, today, locales); return w.day ?? w.why; };
const back = (id: string, day: string, setAt = 1): Back => ({ id, day, setAt });

describe("a day in plain words", () => {
  it.each([
    ["tomorrow", "2026-12-25"], ["Friday", "2026-12-25"], ["fri", "2026-12-25"], ["on Monday", "2026-12-28"], ["thursday", "2026-12-31"], ["next friday", "2027-01-01"], ["next monday", "2026-12-28"], ["this sunday", "2026-12-27"],
    ["next week", "2026-12-28"], ["in a week", "2026-12-31"], ["two weeks", "2027-01-07"], ["in 3 weeks", "2027-01-14"], ["in 10 days", "2027-01-03"], ["a month", "2027-01-24"], ["next month", "2027-01-24"], ["in a year", "2027-12-24"], ["end of the month", "2026-12-31"], ["weekend", "2026-12-26"], ["day after tomorrow", "2026-12-26"], ["the day after tomorrow", "2026-12-26"],
    ["12 march", "2027-03-12"], ["March 12", "2027-03-12"], ["12th of", "unknown"], ["the 14th", "2027-01-14"], ["28", "2026-12-28"], ["31 dec", "2026-12-31"], ["12 March 2028", "2028-03-12"], ["2027-02-03", "2027-02-03"], ["Friday 12 March", "2027-03-12"], ["  Friday,  ", "2026-12-25"], ["29 feb", "2028-02-29"],
  ])("%s", (text, day) => { expect(at(text)).toBe(day); });

  it("reads 3/2 the way it is written where the person is", () => {
    expect(at("3/2")).toBe("2027-02-03");
    expect(at("3/2", THU, US)).toBe("2027-03-02");
    expect(at("25/12", THU, US)).toBe("2026-12-25");
    expect(at("3.2.", THU, ["de-DE"])).toBe("2027-02-03");
  });

  it("reads the person's own language", () => {
    for (const [text, locale, day] of [["morgen", "de-DE", "2026-12-25"], ["übermorgen", "de-DE", "2026-12-26"], ["Freitag", "de-DE", "2026-12-25"], ["in 3 Tagen", "de-DE", "2026-12-27"], ["mañana", "es-ES", "2026-12-25"], ["12 mars", "fr-FR", "2027-03-12"], ["lundi", "fr-FR", "2026-12-28"], ["明日", "ja-JP", "2026-12-25"], ["3月12日", "ja-JP", "2027-03-12"]] as const) expect([text, at(text, THU, [locale])]).toEqual([text, day]);
  });

  it("says why when it is not a day to come back on", () => {
    expect(at("")).toBe("empty"); expect(at("   ")).toBe("empty");
    expect(at("today")).toBe("today"); expect(at("24 December 2026")).toBe("today");
    expect(at("1 March 2020")).toBe("past"); expect(at("0 days")).toBe("today");
    expect(at("12 March 2206")).toBe("far"); expect(at("9999 years")).toBe("far"); expect(at("in 999 months")).toBe("far");
    for (const text of ["soon", "31 February 2027", "31 feb", "99", "0", "blue week", "12/13/14/15", "x".repeat(500), "in -3 days", "[[12 march]]"]) expect([text, at(text)]).toEqual([text, "unknown"]);
  });
});

describe("the four choices", () => {
  it("each have their own day, whatever today is", () => {
    for (let i = 0; i < 400; i++) {
      const today = new Date(2026, 0, 1 + i, 12), key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const days = quickDays(key).map((q) => q.day);
      expect(new Set(days).size).toBe(4);
      expect(days.every((d) => d > key)).toBe(true);
    }
  });
  it("name Monday, or Friday when Monday is already there", () => {
    expect(quickDays(THU, "en-GB").map((q) => `${q.label} ${q.day}`)).toEqual(["Tomorrow 2026-12-25", "Monday 2026-12-28", "In a week 2026-12-31", "In a month 2027-01-24"]);
    expect(quickDays("2026-12-27", "en-GB")[1]).toMatchObject({ label: "Friday", day: "2027-01-01" });
    expect(quickDays("2026-12-28", "en-GB")[1]).toMatchObject({ label: "Friday", day: "2027-01-01" });
  });
  it("a month from the 31st is that month's last day", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28"); expect(addMonths("2028-01-31", 1)).toBe("2028-02-29"); expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
  });
});

describe("local days", () => {
  it("count days, not hours, over a clock change", () => {
    const was = process.env.TZ;
    try {
      for (const [zone, day, next] of [["Europe/London", "2026-03-29", "2026-03-30"], ["America/New_York", "2026-11-01", "2026-11-02"], ["America/Santiago", "2026-09-06", "2026-09-07"], ["Pacific/Auckland", "2026-09-27", "2026-09-28"]] as const) {
        process.env.TZ = zone;
        expect([zone, quickDays(day)[0]?.day, daysBetween(day, next)]).toEqual([zone, next, 1]);
        const [y = 0, m = 1, d = 1] = day.split("-").map(Number), late = new Date(y, m - 1, d, 23, 59, 30);
        expect(untilTomorrow(late)).toBe(30_000);
      }
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
});

describe("what is kept", () => {
  it("is read back safely", () => {
    expect(backOf({ id: "n_1", day: "2027-01-04", why: " ask  about\nthe price ", setAt: 5 })).toEqual({ id: "n_1", day: "2027-01-04", why: "ask about the price", setAt: 5 });
    for (const bad of [null, "x", {}, { id: "n_1" }, { id: "", day: "2027-01-04" }, { id: "n_1", day: "2027-02-31" }, { id: "n_1", day: "soon" }, { id: 4, day: "2027-01-04" }]) expect(backOf(bad)).toBeNull();
    expect(backOf({ id: "n_1", day: "2027-01-04", why: 7 })).toEqual({ id: "n_1", day: "2027-01-04", setAt: 0 });
  });
  it("keeps a why to one short line and never half a character", () => {
    expect([...cleanWhy("🧾".repeat(300))]).toHaveLength(120);
    expect(cleanWhy(" \n ")).toBe("");
  });
});

describe("words", () => {
  it("say the day", () => {
    expect(backLine({ day: "2027-01-04" }, THU, "en-GB")).toBe("Back on Monday 4 January");
    expect(backLine({ day: "2026-12-25" }, THU)).toBe("Back tomorrow");
    expect(backLine({ day: THU }, THU)).toBe("Back today");
    expect(backLine({ day: "2026-12-23" }, THU)).toBe("Back since yesterday");
    expect(backLine({ day: "2026-12-21" }, THU, "en-GB")).toBe("Back since Monday 21 December");
    expect(onDay("2028-01-04", THU, "en-GB")).toMatch(/^on Tuesday,? 4 January 2028$/);
    expect(shortDay("2027-01-04", THU, "en-GB")).toMatch(/^Mon,? 4 Jan$/);
    expect([awayWords("2027-01-07", THU), awayWords("2027-01-08", THU)]).toEqual(["in 2 weeks", "in 15 days"]);
    expect(["2026-12-25", "2027-01-01", "2027-01-21", "2027-03-24", "2029-12-24"].map((d) => awayWords(d, THU))).toEqual(["tomorrow", "in 8 days", "in 4 weeks", "in 3 months", "in 3 years"]);
  });
});

describe("where a note stands", () => {
  const all = [back("a", "2026-12-24", 1), back("b", "2026-12-01"), back("c", "2027-01-04"), back("d", "2026-12-24", 2), back("e", "2026-12-25")];
  it("today's first, older ones after, the rest by day", () => {
    expect(backToday(all, THU).map((b) => b.id)).toEqual(["d", "a", "b"]);
    expect(comingBack(all, THU).map((b) => b.id)).toEqual(["e", "c"]);
    expect(backToday(all, "2026-12-25").map((b) => b.id)).toEqual(["e", "d", "a", "b"]);
  });
  it("is in the list once, and the rest has a name", () => {
    const n = (id: string) => ({ id }) as NoteView, sections = [{ label: "Pinned", items: [n("a")] }, { label: "", items: [n("b"), n("c")] }];
    expect(below(sections, new Set(["a", "c"]))).toEqual([{ label: "Notes", items: [n("b")] }]);
    expect(below(sections, new Set())).toBe(sections);
  });
});

it("a note deleted for good takes its day with it; Trash, a restore and an edit keep it", async () => {
  const f = fakeCtx(), run = worker as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<{ id: string }>>;
  const call = (action: string, input: unknown) => (run[action] as (input: unknown, ctx: unknown) => Promise<{ id: string }>)(input, f.ctx);
  const { id } = await call("notes.create.v1", { text: "Rent" }), kept = back(id, THU);
  f.store.set(backKey(id), kept);
  await call("notes.update.v1", { id, text: "Rent, again" });
  await call("notes.delete.v1", { id }); await call("notes.restore.v1", { id }); await call("notes.delete.v1", { id });
  expect(f.store.get(backKey(id))).toEqual(kept);
  await call("notes.delete.v1", { id, permanent: true });
  expect(f.store.has(backKey(id))).toBe(false);
});
