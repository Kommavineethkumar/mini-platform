import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventAsks, gather, isFullName, missingWords, namedAt, nothingWords, noteQueries, partsOf, restOf, whenWords, type Answer, type Sources } from "../src/core/together";
import type { Contact } from "../src/types";
import { ASHA, board, event, note, NOW, person, schedule, task } from "./togetherPeople";

const ok = (value: unknown): Answer => ({ ok: true, value });
const from = (c: Contact, s: { events?: unknown[]; notes?: unknown[]; tasks?: unknown[]; assigned?: unknown[] }, more: Partial<Sources> = {}) =>
  gather(c, { events: [ok(schedule(...(s.events ?? [])))], notes: [ok({ notes: s.notes ?? [] })], tasks: ok(board(...(s.tasks ?? []))), assigned: s.assigned ? [ok(board(...s.assigned))] : [], ...more }, NOW);
const ids = (g: { rows: { id: string }[] }) => g.rows.map((r) => r.id.replace(/@.*/, ""));
const DAY = 86_400_000;

describe("who a row is about", () => {
  const named = (text: string, c = ASHA) => from(c, { notes: [note("n", `Plan\n${text}`)] }).rows.length === 1;

  it("takes the full name as whole words, however it is spaced or cased", () => {
    for (const t of ["Call Asha Rao.", "asha rao said yes", "ASHA  RAO", "Asha Rao's draft", "(Asha Rao)", "- [ ] **Asha Rao** to reply"]) expect(named(t), t).toBe(true);
    for (const t of ["Asha Raonar called", "Natasha Rao called", "Asha called", "Rao called", "Asha and Rao", "Asha Rao-Menon"]) expect(named(t), t).toBe(false);
  });

  it("does not find a short name inside a longer word", () => {
    const ann = person("Ann Lee");
    expect(named("Annual Leeds review", ann)).toBe(false);
    expect(named("Mary-Ann Lee", ann)).toBe(false);
    expect(named("Joann Lee", ann)).toBe(false);
    expect(named("Ann Lee, 10:30", ann)).toBe(true);
  });

  it("never goes by a first name alone", () => {
    const ann = person("Ann", { nickname: "Annie" });
    expect(noteQueries(ann)).toEqual([]);
    const g = from(ann, { events: [event("e", "2026-06-11T10:00", { title: "Lunch with Ann", people: ["Ann", "Ann Lee"] })], notes: [note("n", "Ann")], tasks: [task("t", "Ask Ann", { assignee: "Ann" })] });
    expect(g.rows).toEqual([]);
    expect(from(ASHA, { events: [event("e", "2026-06-11T10:00", { people: ["Asha Menon", "Asha"] })] }).rows).toEqual([]);
  });

  it("takes an address whole, not as part of a longer one", () => {
    const c = person("Asha", { email: "Asha@Example.com" });
    for (const t of ["asha@example.com", "Mail asha@example.com.", "<asha@example.com>", "[Mail](mailto:asha@example.com)"]) expect(named(t, c), t).toBe(true);
    for (const t of ["natasha@example.com", "x.asha@example.com", "work+asha@example.com", "asha@example.com.au", "asha@example.community", "asha@example.com-old"]) expect(named(t, c), t).toBe(false);
  });

  it("knows full names in scripts without spaces, and accents", () => {
    expect([isFullName("山田太郎"), isFullName("王芳"), isFullName("김민준"), isFullName("芳"), isFullName("Ли Анна"), isFullName("Cher")]).toEqual([true, true, true, false, true, false]);
    expect(named("山田太郎さんに電話", person("山田太郎"))).toBe(true);
    expect(named("王芳芳来了", person("王芳"))).toBe(false);
    expect(named("Анна Лис и Анна Ли", person("Анна Ли"))).toBe(true);
    expect(named("Анна Лис", person("Анна Ли"))).toBe(false);
    expect(named("Jose\u0301 Peña", person("José Peña"))).toBe(true);
  });

  it("also goes by a nickname of two words, and copes with signs in a name", () => {
    expect(named("Call Auntie Bo", person("Beatrice Holm", { nickname: "Auntie Bo" }))).toBe(true);
    expect(named("Call Bo", person("Beatrice Holm", { nickname: "Bo" }))).toBe(false);
    expect(named("J. (Jo) O'Neil+", person("J. (Jo) O'Neil+"))).toBe(true);
  });
});

describe("meetings", () => {
  it("asks for 60 days ahead and 90 back, in stretches of at most 31, today first", () => {
    const asks = eventAsks(NOW);
    expect(asks[0]).toEqual({ from: "2026-06-10", to: "2026-07-10", limit: 100 });
    const days = asks.flatMap((a) => { const out: string[] = []; for (let d = new Date(`${a.from}T12:00Z`); d <= new Date(`${a.to}T12:00Z`); d = new Date(+d + DAY)) out.push(d.toISOString().slice(0, 10)); expect(out.length).toBeLessThanOrEqual(31); return out; }).sort();
    expect([days[0], days.at(-1), days.length, new Set(days).size]).toEqual(["2026-03-12", "2026-08-09", 151, 151]);
  });

  it("goes on from the day an answer stopped on, and stops when it cannot", () => {
    const ask = { from: "2026-06-10", to: "2026-07-10", limit: 100 };
    expect(restOf(ask, { ...schedule(event("a", "2026-06-20T10:00")), truncated: true })).toEqual({ ...ask, from: "2026-06-20" });
    expect(restOf(ask, { ...schedule(event("a", "2026-06-10T10:00")), truncated: true })).toBeNull();
    expect(restOf(ask, schedule(event("a", "2026-06-20T10:00")))).toBeNull();
  });

  it("matches the address or name of someone invited or hosting, then the title, and says which", () => {
    const g = from(ASHA, { events: [
      event("mail", "2026-06-11T10:00", { people: ["asha@example.com"] }), event("name", "2026-06-12T10:00", { people: ["asha rao"], answers: { coming: [], maybe: [], cannot: ["Asha Rao"], noAnswer: [] } }),
      event("host", "2026-06-13T10:00", { host: "Asha Rao" }), event("title", "2026-06-14T10:00", { title: "Asha Rao: review" }), event("other", "2026-06-15T10:00", { people: ["Asha Raonar"], title: "Asha" }),
    ] });
    const { next, later } = partsOf(g.rows, NOW);
    expect([next, ...later].map((r) => r?.why)).toEqual(["Invited", "Invited, cannot come", "Hosted by them", "Named in the title"]);
    expect(next?.open).toEqual({ app: "dev.mini.schedule", view: "main", params: { day: "2026-06-11" } });
  });

  it("shows a repeating meeting twice at most: the next time and the last", () => {
    const g = from(ASHA, { events: ["2026-05-27", "2026-06-03", "2026-06-17", "2026-06-24"].map((d) => event("s", `${d}T10:00`, { people: ["Asha Rao"], repeats: "weekly" })) });
    expect(g.rows.map((r) => [new Date(r.at ?? 0).getDate(), r.why])).toEqual([[17, "Invited, every week"], [3, "Invited, every week"]]);
  });

  it("never shows a private event, and counts it once", () => {
    const busy = { title: "A private event", start: "2026-06-11T10:00", end: "2026-06-11T11:00", day: "2026-06-11", busy: true };
    const g = from(ASHA, {}, { events: [ok(schedule(busy)), ok(schedule(busy))] });
    expect([g.rows, g.hidden]).toEqual([[], 1]);
  });

  it("does not show one event twice when two answers hold it", () => {
    const e = event("e", "2026-06-11T10:00", { people: ["Asha Rao"] });
    expect(from(ASHA, {}, { events: [ok(schedule(e)), ok(schedule(e))] }).rows).toHaveLength(1);
  });
});

describe("notes", () => {
  it("gives the line that names them, as written, and not the title again", () => {
    const g = from(ASHA, { notes: [note("a", "# Kitchen\nTiles\n- [ ] Ask **Asha Rao** about tiles"), note("b", "Asha Rao\nLikes tea", NOW - 2 * DAY), note("c", "Mail\nasha@example.com", NOW - 3 * DAY)] });
    expect(g.rows.map((r) => [r.title, r.why, r.line])).toEqual([["Kitchen", "Names Asha Rao", "Ask Asha Rao about tiles"], ["Asha Rao", "Named in the title", undefined], ["Mail", "Has asha@example.com", "asha@example.com"]]);
    expect(g.rows[0]?.open).toEqual({ app: "dev.mini.notes", view: "main", params: { noteId: "a" } });
  });

  it("cuts a long line around the name", () => {
    const line = from(ASHA, { notes: [note("a", `T\n${"before ".repeat(60)}Asha Rao ${"after ".repeat(60)}`)] }).rows[0]?.line ?? "";
    expect(line).toMatch(/^…before .*Asha Rao after.*after…$/);
    expect(line.length).toBeLessThanOrEqual(142);
    const at = namedAt(line, ASHA);
    expect(at && line.slice(at.from, at.to)).toBe("Asha Rao");
    const faces = from(ASHA, { notes: [note("a", `T\nx${"😀".repeat(200)}Asha Rao${"😀".repeat(200)}`)] }).rows[0]?.line ?? "";
    expect(faces).toContain("Asha Rao");
    expect(faces).not.toMatch(/\p{Cs}/u);
  });

  it("shows a note once when two searches find it", () => {
    const n = note("a", "T\nAsha Rao, asha@example.com");
    expect(from(ASHA, {}, { notes: [ok({ notes: [n] }), ok({ notes: [n] })] }).rows).toHaveLength(1);
  });
});

describe("tasks", () => {
  it("takes what is assigned to them or names them, open by due day, done from the last 30 days", () => {
    const done = { column: "Done", columnId: "done" };
    const g = from(ASHA, { tasks: [
      task("none", "Paint", { assignee: "Asha Rao" }), task("late", "Quote from Asha Rao", { due: "2026-06-20" }), task("soon", "Order", { due: "2026-06-11", notes: "Ring Asha Rao first" }),
      task("done", "Measure", { assignee: "Asha Rao", ...done }), task("old", "Old", { assignee: "Asha Rao", ...done, updatedAt: NOW - 31 * DAY }), task("other", "Asha", { assignee: "Asha Raonar" }), task("mail", "Bill", { assignee: "A. R." }),
    ], assigned: [task("mail", "Bill", { assignee: "A. R." })] });
    expect(g.rows.map((r) => [r.id, r.why])).toEqual([["soon", "Names Asha Rao"], ["late", "Named in the title"], ["none", "Assigned to Asha Rao"], ["mail", "Assigned to them"], ["done", "Assigned to Asha Rao"]]);
    expect(g.rows.at(-1)).toMatchObject({ done: true, at: NOW - 3 * DAY, open: { app: "dev.mini.teamboard", view: "main", params: { task: "done" } } });
    expect(g.rows[0]?.line).toBe("Ring Asha Rao first");
  });
});

describe("together", () => {
  it("puts the next meeting first, open tasks after it, then the rest newest first", () => {
    const g = from(ASHA, {
      events: [event("past", "2026-06-05T10:00", { people: ["Asha Rao"] }), event("next", "2026-06-11T10:00", { people: ["Asha Rao"] }), event("later", "2026-06-18T10:00", { people: ["Asha Rao"] })],
      notes: [note("new", "T\nAsha Rao", NOW - DAY), note("older", "T\nAsha Rao", NOW - 20 * DAY)], tasks: [task("open", "Ask Asha Rao")],
    });
    expect(ids(g)).toEqual(["next", "open", "later", "new", "past", "older"]);
    const p = partsOf(g.rows, NOW);
    expect([p.next && ids({ rows: [p.next] }), ids({ rows: p.later }), ids({ rows: p.open }), ids({ rows: p.earlier })]).toEqual([["next"], ["later"], ["open"], ["new", "past", "older"]]);
    // Once the meeting is over it is one of the earlier ones.
    expect(ids({ rows: partsOf(g.rows, new Date(2026, 5, 12).getTime()).earlier })[0]).toBe("next");
  });

  it("counts what it leaves out", () => {
    const g = from(ASHA, { notes: Array.from({ length: 75 }, (_, i) => note(`n${i}`, "T\nAsha Rao", NOW - i)) });
    expect([g.rows.length, g.more]).toEqual([60, 15]);
  });

  it("names an app that did not answer, and keeps what one answer of it gave", () => {
    const no = (why: "absent" | "refused" | "failed"): Answer => ({ ok: false, why });
    const g = from(ASHA, {}, { events: [no("absent")], notes: [no("refused")], tasks: no("failed") });
    expect(g.missing).toEqual([{ app: "Schedule", why: "absent" }, { app: "Notes", why: "refused" }, { app: "Board", why: "failed" }]);
    const some = from(ASHA, {}, { events: [ok(schedule(event("e", "2026-06-11T10:00", { people: ["Asha Rao"] }))), no("failed")] });
    expect([some.missing, some.partial, some.rows.length]).toEqual([[], true, 1]);
    expect(from(ASHA, {}, { events: [ok({ events: [], problem: "Mini is locked." })] }).missing).toEqual([{ app: "Schedule", why: "failed" }]);
  });

  it("copes with answers that are not what they should be", () => {
    const g = gather(ASHA, { events: [ok(null), ok({ events: [null, 3, { id: "x", start: "soon" }] })], notes: [ok({ notes: "no" })], tasks: ok([]), assigned: [ok({ tasks: [{}] })] }, NOW);
    expect([g.rows, g.missing]).toEqual([[], []]);
  });
});

describe("words", () => {
  const locale = Date.prototype.toLocaleTimeString, day = Date.prototype.toLocaleDateString;
  beforeEach(() => {
    vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date) { return locale.call(this, "en-GB", { hour: "2-digit", minute: "2-digit" }); });
    vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (this: Date, _l?: unknown, o?: Intl.DateTimeFormatOptions) { return day.call(this, "en-US", o); });
  });
  afterEach(() => { vi.restoreAllMocks(); });
  const met = (at: Date, until: Date) => ({ kind: "meeting" as const, id: "m", title: "", why: "", open: { app: "", view: "" }, at: at.getTime(), until: until.getTime() });
  const due = (at: Date | undefined) => ({ kind: "task" as const, id: "t", title: "", why: "", open: { app: "", view: "" }, ...(at ? { at: at.getTime() } : {}) });

  it("says when in words", () => {
    const hour = (d: number, h: number) => new Date(2026, 5, d, h, 30);
    expect(whenWords(met(hour(11, 10), hour(11, 11)), NOW)).toBe("Tomorrow, 10:30");
    expect(whenWords(met(hour(12, 10), hour(12, 11)), NOW)).toBe("Friday, 10:30");
    expect(whenWords(met(hour(20, 10), hour(20, 11)), NOW)).toBe("Jun 20, 10:30");
    expect(whenWords(met(hour(10, 8), hour(10, 11)), NOW)).toBe("Now, until 11:30");
    expect(whenWords(met(hour(9, 8), hour(9, 11)), NOW)).toBe("Yesterday");
    expect(whenWords(met(new Date(2025, 11, 3), new Date(2025, 11, 3)), NOW)).toBe("Dec 3, 2025");
    expect(whenWords(met(new Date(2027, 0, 2), new Date(2027, 0, 2)), new Date(2026, 11, 24).getTime())).toBe("Jan 2, 00:00");
    expect([due(new Date(2026, 5, 11)), due(new Date(2026, 5, 12)), due(new Date(2026, 5, 9)), due(new Date(2026, 5, 2)), due(undefined)].map((t) => whenWords(t, NOW)))
      .toEqual(["Due tomorrow", "Due Friday", "Was due yesterday", "Was due Jun 2", ""]);
  });

  it("says in one line what could not be read, and names only what was", () => {
    expect(missingWords([{ app: "Schedule", why: "absent" }, { app: "Board", why: "absent" }, { app: "Notes", why: "refused" }])).toBe("Schedule and Board are not installed. People is not allowed to read Notes.");
    expect(nothingWords("Asha Rao", [])).toBe("Nothing with Asha Rao in Schedule, Notes or Board yet.");
    expect(nothingWords("Asha Rao", [{ app: "Schedule", why: "absent" }, { app: "Notes", why: "failed" }])).toBe("Nothing with Asha Rao in Board yet.");
    expect(nothingWords("Asha Rao", (["Schedule", "Notes", "Board"] as const).map((app) => ({ app, why: "absent" as const })))).toBe("");
  });
});
