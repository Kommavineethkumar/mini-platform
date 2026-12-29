// What a team's rules may say, when one fits, and how one is written (sdk/types/teamRules.ts, ruleDraft.ts).
import { describe, expect, it } from "vitest";
import { RUNS_MAX, RUNS_MS, cleanRule, fits, fitsMoment, daySince, freeTasks, lastTouched, stillNow, stillTasks, dayTasks, madeTitle, missingIn, needless, offFor, oldRuns, parseRule, ruleId, rulesOf, ruleValue, ruleWords, runId, runsOf, sameId, runValue, stepsFor, undoable, waitsFor, wholeSet, withNames, type RuleWords, type Run, type StepDone, type TaskDid } from "@mini/types/teamRules";
import { dayAfter, dayFor, eachWords, isDay, parseEach, spanWords, type Each } from "@mini/types/ruleDays";
import { appChoices, appsOf, askChoices, askDays, askWrong, choices, dayChoices, draftOf, eachDays, eventDay, hourChoices, ideas, labelChoices, labelsOf, listed, milestonesOf, newDraft, newStep, placeOf, ruleOf, sameDraft, setChoices, setOf, tableChoices, tablesOf, underChoices, withOn, withSet, type Place } from "./ruleDraft";
import { fromChoices, matchChoices, otherFields } from "./ruleOtherDraft";

const PRIYA = { id: "u_priya", name: "Priya" }, BEN = { id: "u_ben", name: "Ben" }, REVIEW = { id: "review", name: "Review" };
const entry = (id: string, value: unknown, by = "u_ben", at = 1000, seq = 1) => ({ id, value, by, at, seq });
const MON = { each: "week" as const, day: 1 };
const rule = (r: Partial<RuleWords> = {}): RuleWords => ({ when: { on: "done" }, does: [{ do: "shelf" }], ...r });
const LAUNCH = { id: "m1", name: "Launch" };
const NOTES = { id: "dev.mini.notes", name: "Notes" };
const place = { columns: [{ id: "todo", name: "To do" }, REVIEW, { id: "done", name: "Done" }], done: "done", people: [PRIYA, BEN] };

describe("a day that comes", () => {
  const TWO: Each = { each: "two", from: "2026-12-28" }, LAST: Each = { each: "month", day: 31 };
  it("knows its days", () => {
    expect(["2026-12-28", "2026-12-29", "2027-01-04"].map((d) => isDay(MON, d))).toEqual([true, false, true]);
    expect(["2026-12-14", "2026-12-28", "2027-01-04", "2027-01-11", "2027-03-22"].map((d) => isDay(TWO, d))).toEqual([false, true, false, true, true]);
    expect(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"].map((d) => isDay({ each: "workday" }, d))).toEqual([true, false, false, true]);
    expect(["2027-01-31", "2027-02-28", "2028-02-28", "2028-02-29"].map((d) => isDay(LAST, d))).toEqual([true, true, false, true]);
    expect(isDay({ each: "month", day: 30 }, "2027-02-28")).toBe(true);
  });
  it("finds the next one, and one that has just gone", () => {
    expect([dayAfter(MON, "2026-12-28"), dayAfter(TWO, "2026-12-01"), dayAfter(TWO, "2026-12-28"), dayAfter(LAST, "2027-01-31"), dayAfter({ each: "workday" }, "2027-01-01")]).toEqual(["2027-01-04", "2026-12-28", "2027-01-11", "2027-02-28", "2027-01-04"]);
    expect([dayFor(MON, "2026-12-28"), dayFor(MON, "2026-12-31"), dayFor(MON, "2027-01-01"), dayFor({ each: "workday" }, "2027-01-02"), dayFor({ each: "month", day: 1 }, "2027-01-05")]).toEqual(["2026-12-28", "2026-12-28", null, null, "2027-01-01"]);
  });
  it("is said in words, and a look back is about the time before it", () => {
    expect([{ each: "workday" } as Each, MON, TWO, LAST, { each: "month", day: 22 } as Each].map(eachWords)).toEqual(["every working day", "every Monday", "every other Monday, from Dec 28", "on the last day of each month", "on the 22nd of each month"]);
    expect([spanWords(MON, "2027-01-04"), spanWords(TWO, "2027-01-11"), spanWords({ each: "month", day: 1 }, "2027-01-01"), spanWords(LAST, "2027-01-31")]).toEqual(["The week to Jan 4", "The two weeks to Jan 11", "December", "January"]);
    expect(ruleWords({ when: { on: "time", ...MON }, does: [{ do: "note", title: "Plan" }, { do: "look" }] })).toBe("Every Monday, start a note “Plan” and start a look back");
  });
  it("takes no day that is none, and nothing about a task or whoever did it", () => {
    expect([{ each: "week", day: 7 }, { each: "month", day: 0 }, { each: "two", from: "2026-02-31" }, { each: "hour" }, null].map(parseEach)).toEqual([null, null, null, null, null]);
    const when = { on: "time", ...MON }, task = { do: "task", title: "Plan" };
    expect(cleanRule({ when, does: [{ ...task, to: "none" }] })).toEqual({ when, does: [{ ...task, to: "none" }] });
    expect([{ when, does: [{ ...task, to: "who" }] }, { when, does: [{ do: "say", text: "Hi" }] }, { when: { ...when, label: "x" }, does: [{ do: "look" }] }, { when: { ...when, app: NOTES }, does: [{ do: "look" }] }].map(cleanRule)).toEqual([null, null, null, null]);
  });
  it("is chosen in the form, and opens there as it was kept", () => {
    const d = withOn({ ...newDraft(), steps: [{ ...newStep(), title: "Plan", for: "who" }] }, "time"), today = "2026-12-24";
    expect(ruleOf(d, place)).toEqual({ when: { on: "time", ...MON }, does: [{ do: "task", title: "Plan", to: "none" }] });
    expect(eachDays(d, today).options.slice(0, 2).map((o) => o.label)).toEqual(["On Monday", "On Tuesday"]);
    expect(eachDays({ ...d, each: "two" }, today)).toMatchObject({ now: "2026-12-28", options: expect.arrayContaining([{ value: "2026-12-28", label: "On Monday, from Dec 28" }]) });
    expect(eachDays({ ...d, each: "month" }, today).options.map((o) => o.label).slice(-2)).toEqual(["On the 30th", "On the last day"]);
    for (const w of [MON, TWO, LAST, { each: "workday" } as Each]) { const r: RuleWords = { when: { on: "time", ...w }, does: [{ do: "look" }] }; expect(ruleOf(draftOf(r), place)).toEqual(r); }
    // One of every other week that began long ago shows the next one there is, which is in its list.
    const old = draftOf({ when: { on: "time", each: "two", from: "2026-11-30" }, does: [{ do: "look" }] }), days = eachDays(old, today);
    expect(days.now).toBe("2026-12-28"); expect(days.options.some((o) => o.value === days.now)).toBe(true);
  });
  it("can ask everybody a question, with answers that are not the same and a time it ends", () => {
    const ask = { do: "ask" as const, text: "How did this week go?", answers: ["Well", "So so"], days: 2 }, when = { on: "time" as const, ...MON };
    expect(ruleWords({ when, does: [ask] })).toBe("Every Monday, ask everybody “How did this week go?” and take answers for 2 days");
    expect(cleanRule({ when, does: [ask] })).toEqual({ when, does: [ask] });
    expect(cleanRule({ when: { on: "all", label: "Design" }, does: [ask] })).toBeTruthy();
    expect([{ ...ask, answers: ["Well"] }, { ...ask, answers: ["Well", "well"] }, { ...ask, text: " " }, { ...ask, days: 0 }, { ...ask, days: 15 }, { ...ask, answers: "Well" }].map((s) => cleanRule({ when, does: [s] }))).toEqual([null, null, null, null, null, null]);
    expect(cleanRule({ when: { on: "done" }, does: [ask] })).toBeNull();
    const d = draftOf({ when, does: [ask] }), typed = { ...newStep("ask"), text: "Lunch?", answers: ["Yes", "yes", ""] };
    expect(ruleOf(d, place)).toEqual({ when, does: [ask] });
    expect([askWrong(typed), askWrong(newStep("ask")), askDays(""), askDays("30"), askChoices("4").map((c) => c.value)]).toEqual(["Two answers are the same. Change one of them.", "", "2", "2", ["1", "2", "3", "4", "5", "7", "14"]]);
  });
  it("is a newer rule to a Mini that does not know it", () => {
    expect(parseRule(entry(ruleId("r"), { ...ruleValue({ when: { on: "time", ...MON }, does: [{ do: "look" }], on: true, by: BEN, pos: 1 }), when: { on: "time", each: "hour" } }))).toMatchObject({ newer: true, does: [] });
  });
});

describe("a goal that is reached and a poll that closes", () => {
  const does = [{ do: "task" as const, title: "Carry out", to: "who" as const }];
  it("starts what goes with it, for whoever asked, and nothing about an item", () => {
    expect([stepsFor("reached"), stepsFor("closed")]).toEqual([["look", "task", "ask", "note", "event", "record"], ["task", "note", "event", "record"]]);
    expect(ruleWords({ when: { on: "closed" }, does })).toBe("When a poll closes, add a task “Carry out” for whoever asked");
    expect(ruleWords({ when: { on: "reached" }, does: [{ do: "look" }] })).toBe("When a goal is reached, start a look back on it");
    expect(cleanRule({ when: { on: "closed" }, does })).toEqual({ when: { on: "closed" }, does });
    // Nobody is whoever did it when a team reaches a goal, and neither has a label or an app.
    expect([{ when: { on: "reached" }, does }, { when: { on: "reached" }, does: [{ do: "shelf" }] }, { when: { on: "closed" }, does: [{ do: "say", text: "Hi" }] }, { when: { on: "closed", label: "x" }, does }, { when: { on: "closed", app: NOTES }, does }].map(cleanRule)).toEqual([null, null, null, null, null]);
  });
  it("is chosen in the form, and opens there as it was kept", () => {
    const d = { ...newDraft(), app: NOTES.id, steps: [{ ...newStep(), title: "Carry out", for: "who" }] };
    expect(ruleOf(withOn(d, "closed"), place)).toEqual({ when: { on: "closed" }, does });
    expect(ruleOf(withOn(d, "reached"), place)).toEqual({ when: { on: "reached" }, does: [{ do: "task", title: "Carry out", to: "none" }] });
    const r: RuleWords = { when: { on: "reached" }, does: [{ do: "look" }] };
    expect(ruleOf(draftOf(r), place)).toEqual(r);
  });
  it("is kept with what the rule ran for, for as long as one that is over is seen to", () => {
    const now = 1e12, run = (day: "reached" | "closed", days: number, i: number) => entry(`run-${i}`, runValue({ rule: "r", words: "w", item: { app: "core", key: "goal:g", title: "Launch" }, steps: [], state: "done", day, who: BEN, at: now - days * 864e5 }), "u_ben", now - days * 864e5);
    expect(runsOf([run("reached", 0, 1), run("closed", 1, 2)]).map((r) => r.day)).toEqual(["reached", "closed"]);
    const busy = Array.from({ length: 2 * RUNS_MAX }, (_, i) => entry(`run-t${i}`, runValue({ rule: "r", words: "w", item: { app: "a", key: "t", title: "T" }, steps: [], state: "done", who: BEN, at: now - 2 * 864e5 }), "u_ben", now - 2 * 864e5));
    const goes = oldRuns([...busy, run("reached", 6, 1), run("closed", 12, 2)], now).map((e) => e.id);
    expect([goes.includes("run-1"), goes.includes("run-2")]).toEqual([false, true]);
  });
});

describe("somebody who joins", () => {
  const does = [{ do: "task" as const, title: "Read how we work", to: "who" as const }], r: RuleWords = { when: { on: "joined" }, does };
  it("starts first tasks, a note or a time, for them, and has no label or app", () => {
    expect(ruleWords(r)).toBe("When somebody joins, add a task “Read how we work” for whoever joined");
    expect(cleanRule(r)).toEqual(r);
    expect([{ when: { on: "joined" }, does: [{ do: "look" }] }, { when: { on: "joined", label: "x" }, does }, { when: { on: "joined", app: NOTES }, does }].map(cleanRule)).toEqual([null, null, null]);
    expect(ruleOf(draftOf(r), place)).toEqual(r);
    expect(ruleOf(withOn({ ...newDraft(), app: NOTES.id, steps: [{ ...newStep(), title: "Read how we work", for: "who" }] }, "joined"), place)).toEqual(r);
  });
  it("is remembered for longer than a look may be ago, also in a busy team", () => {
    const now = 1e12, run = (id: string, days: number, more: object) => entry(id, runValue({ rule: "r", words: "w", item: { app: "core", key: "member:u", title: "Zoe" }, steps: [], state: "done", who: BEN, at: now - days * 864e5, ...more }), "u_ben", now - days * 864e5);
    const all = [...Array.from({ length: 2 * RUNS_MAX }, (_, i) => run(`run-t${i}`, 2, {})), run("run-j", 20, { day: "joined" }), run("run-k", 30, { day: "joined" })];
    expect(runsOf([run("run-j", 0, { day: "joined" })])[0]?.day).toBe("joined");
    const goes = oldRuns(all, now).map((e) => e.id);
    expect([goes.includes("run-j"), goes.includes("run-k")]).toEqual([false, true]);
  });
});

describe("a row in a table", () => {
  const ORDERS = { id: "orders", name: "Orders" }, STATUS = { id: "c2", name: "Status" }, does = [{ do: "task" as const, title: "Pack it", to: "who" as const }];
  const any: RuleWords = { when: { on: "row", table: ORDERS }, does }, paid: RuleWords = { when: { on: "row", table: ORDERS, where: { ...STATUS, is: "Paid" } }, does };
  const here = { ...place, tables: [{ ...ORDERS, columns: [{ id: "c1", name: "Customer" }, STATUS] }] };
  it("starts a rule for each one, or for those that say something", () => {
    expect([any, paid].map((r) => ruleWords(r))).toEqual(["When a row is added to Orders, add a task “Pack it” for whoever wrote it", "When a row in Orders says “Paid” under Status, add a task “Pack it” for whoever wrote it"]);
    expect([any, paid].map(cleanRule)).toEqual([any, paid]);
    expect([any, paid].map((r) => ruleOf(draftOf(r), here))).toEqual([any, paid]);
  });
  it("is no rule without its table, nor without what the row has to say", () => {
    const bad = [{ on: "row" }, { on: "row", table: ORDERS, where: { ...STATUS, is: " " } }, { on: "row", table: ORDERS, where: "Paid" }, { on: "row", table: ORDERS, label: "x" }];
    expect(bad.map((when) => cleanRule({ when, does }))).toEqual([null, null, null, null]);
    expect(cleanRule({ when: any.when, does: [{ do: "shelf" }] })).toBeNull();
    expect(["", "c2"].map((under) => ruleOf({ ...draftOf(any), under, says: "" }, here))).toEqual([any, null]);
    expect(ruleOf({ ...draftOf(any), table: "" }, here)).toBeNull();
  });
  it("goes by the names tables and columns have now, and says when one is gone", () => {
    const now = { ...place, tables: [{ id: "orders", name: "Sales", columns: [{ id: "c1", name: "Customer" }, { id: "c2", name: "State" }] }] };
    expect(ruleWords(withNames(paid, now))).toMatch(/^When a row in Sales says “Paid” under State,/);
    expect([missingIn(paid, now), missingIn(paid, { ...place, tables: [] }), missingIn(paid, { ...place, tables: [{ ...ORDERS, columns: [{ id: "c1", name: "Customer" }] }] }), missingIn(paid, place)]).toEqual([null, "The table Orders is no longer shared here.", "The column Status is no longer in Orders.", null]);
    const left = choices({ ...place, tables: [] }, paid);
    expect([tableChoices(left), underChoices(left, "orders")]).toEqual([[{ value: "orders", label: "In Orders (gone)" }], [{ value: "", label: "Any new row" }, { value: "c2", label: "When it says something under Status" }]]);
    expect(ruleOf(draftOf(paid), left)).toEqual(paid);
  });
  it("reads the tables a place has, each as far as it can be read", () => {
    const T = (id: string, value: unknown) => entry(id, value);
    expect(tablesOf([T("t:orders", { name: "Orders", columns: [{ id: "c1", name: "" }, { id: "x", name: "No" }] }), T("t:bugs", { name: "Bugs", columns: [STATUS] }), T("t:NO", { name: "No", columns: [STATUS] }), T("t:none", { name: "", columns: [STATUS] }), T("t:empty", { name: "Empty" }), T("other", 3)]))
      .toEqual([{ id: "bugs", name: "Bugs", columns: [STATUS] }, { ...ORDERS, columns: [{ id: "c1", name: "Column 1" }] }]);
  });
  it("is remembered as far as a busy table allows", () => {
    const now = 1e12, all = Array.from({ length: 700 }, (_, i) => entry(`run-${i}`, runValue({ rule: "r", words: "w", item: { app: "a", key: "k", title: "T" }, steps: [], state: "done", day: "row", who: BEN, at: now - 2 * 864e5 - i * 1000 }), "u_ben", now - 2 * 864e5 - i * 1000));
    expect(runsOf(all)[0]?.day).toBe("row");
    expect(oldRuns(all, now).map((e) => Number(e.id.slice(4))).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => 660 + i));
    expect(oldRuns(all.slice(0, 600), now)).toEqual([]);
  });
});

describe("the first day of a rule for a day that comes", () => {
  const r: RuleWords = { when: { on: "time", ...MON }, does: [{ do: "look" }] }, value = (x: RuleWords) => ruleValue({ ...x, on: true, by: BEN, pos: 1 }, "2027-03-01");
  it("is the first one after it was set, and nothing else has one", () => {
    expect(parseRule(entry(ruleId("r"), value(r)))?.first).toBe("2027-03-08");
    expect(value(rule())).not.toHaveProperty("first");
    expect(parseRule(entry(ruleId("r"), { ...value(r), first: "soon" }))).not.toHaveProperty("first");
  });
});

describe("a set of tasks that was finished", () => {
  it("is remembered in a busy team, for a month", () => {
    const now = 1e12, run = (id: string, days: number, more: object) => entry(id, runValue({ rule: "r", words: "w", item: { app: "a", key: "t", title: "T" }, steps: [], state: "done", who: BEN, at: now - days * 864e5, ...more }), "u_ben", now - days * 864e5);
    const all = [...Array.from({ length: 2 * RUNS_MAX }, (_, i) => run(`run-t${i}`, 2, {})), run("run-s", 20, { set: true }), run("run-u", 31, { set: true })];
    expect(runsOf([run("run-s", 0, { set: true })])[0]?.set).toBe(true);
    const goes = oldRuns(all, now).map((e) => e.id);
    expect([goes.includes("run-s"), goes.includes("run-u")]).toEqual([false, true]);
  });
});

describe("in words", () => {
  it("says what starts a rule and each thing it does", () => {
    expect(ruleWords(rule())).toBe("When a task is finished, put it on the team shelf");
    expect(ruleWords({ when: { on: "moved", column: REVIEW }, does: [{ do: "say", text: "Please look", to: PRIYA }, { do: "give", to: PRIYA }] })).toBe("When a task is moved to Review, write “Please look” on it and tell Priya and give it to Priya");
    expect(ruleWords({ when: { on: "given", to: BEN }, does: [{ do: "task", title: "Say hello", to: "who", days: 1 }, { do: "move", column: REVIEW }, { do: "shelf" }] })).toBe("When a task is given to Ben, add a task “Say hello” for whoever did it, due the next day, move it to Review, and put it on the team shelf");
    expect(ruleWords({ when: { on: "added" }, does: [{ do: "task", title: "Tell the client", to: "none", days: 14 }] })).toBe("When a task is added, add a task “Tell the client”, due 2 weeks later");
  });
  it("says the same of any item: a note, a page, a file", () => {
    expect(ruleWords({ when: { on: "good" }, does: [{ do: "hand", to: PRIYA }, { do: "note", title: "Notes on" }] })).toBe("When somebody says that something looks good, hand it to Priya and start a note “Notes on”");
    expect(ruleWords({ when: { on: "handed", to: BEN }, does: [{ do: "event", title: "Look at it", days: 1, at: 600 }] })).toBe(`When something is handed to Ben, put “Look at it” on the Schedule the next day at ${new Date(2000, 0, 1, 10).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`);
  });
  it("says which tasks it is for, and who has a late one", () => {
    expect(ruleWords({ when: { on: "done", label: "Design" }, does: [{ do: "label", label: "Shipped" }] })).toBe("When a task labelled Design is finished, add the label Shipped");
    expect(ruleWords({ when: { on: "late" }, does: [{ do: "task", title: "Ask about it", to: "who" }] })).toBe("When a task is late, add a task “Ask about it” for whoever has it");
  });
  it("says which set of tasks has to be finished, and what is done then", () => {
    expect(ruleWords({ when: { on: "all", milestone: LAUNCH }, does: [{ do: "look" }, { do: "say", text: "Done" }] })).toBe("When all tasks in the milestone Launch are finished, start a look back and write “Done” on the last one");
    expect(ruleWords({ when: { on: "all", label: "Design" }, does: [{ do: "shelf" }] }).split(", ")[0]).toBe("When all tasks labelled Design are finished");
    expect(ruleWords({ when: { on: "added" }, does: [{ do: "due", days: 3 }] })).toBe("When a task is added, make it due 3 days later if it has no day yet");
    expect(ruleWords({ when: { on: "done" }, does: [{ do: "look" }] })).toBe("When a task is finished, start a look back on it");
  });
  it("says which app's items it is for, with the name the app has now", () => {
    const says = (when: RuleWords["when"]) => ruleWords({ when, does: [{ do: "shelf" }] }).split(", ")[0];
    expect([says({ on: "good", app: NOTES }), says({ on: "changes", app: NOTES }), says({ on: "decided", app: NOTES }), says({ on: "settled", app: NOTES }), says({ on: "handed", to: BEN, app: NOTES }), says({ on: "kept", app: NOTES }), says({ on: "soon", label: "Design" })]).toEqual([
      "When somebody says that something in Notes looks good", "When somebody asks for changes to something in Notes", "When a decision is made about something in Notes", "When a discussion about something in Notes is resolved", "When something in Notes is handed to Ben", "When something in Notes is put on the team shelf", "When a task labelled Design is due soon"]);
    expect(withNames({ when: { on: "good", app: { id: NOTES.id, name: "Old" } }, does: [{ do: "shelf" }] }, { columns: [], people: [], apps: [NOTES] }).when).toEqual({ on: "good", app: NOTES });
  });
  it("names the task a rule adds after the one it is about, cut at its end", () => {
    expect(madeTitle("Check it", "Launch page", 200)).toBe("Check it: Launch page");
    expect(madeTitle("Check it", "Launch page", 14)).toBe("Check it: Lau…");
  });
});

describe("what is kept", () => {
  it("reads a rule back as it was written, and refuses one with a part missing", () => {
    const r = { when: { on: "moved" as const, column: REVIEW }, does: [{ do: "task" as const, title: "Check it", to: PRIYA, days: 0 }] };
    expect(parseRule(entry(ruleId("abc"), ruleValue({ ...r, on: true, by: BEN, pos: 2 })))).toMatchObject({ ...r, id: "abc", on: true, by: BEN, changedBy: "u_ben", pos: 2, at: 1000 });
    for (const bad of [{ when: { on: "moved" }, does: r.does }, { when: r.when, does: [] }, { when: r.when, does: [{ do: "give" }] }, { when: r.when, does: [{ do: "say", text: "  " }] }, { when: r.when, does: [{ do: "task", title: "x", to: "none", days: 900 }, { do: "burn" }] }, { when: r.when, does: Array(4).fill({ do: "shelf" }) }, { when: { on: "given", to: { id: "" } }, does: r.does }]) expect(cleanRule(bad)).toBeNull();
  });
  it("is for one app only, never for all when that part cannot be read, and an older Mini leaves it", () => {
    const does = [{ do: "say" as const, text: "x" }], kept = ruleValue({ when: { on: "good", app: NOTES }, does, on: true, by: BEN, pos: 1 });
    expect([kept.v, parseRule(entry(ruleId("a"), kept))?.when]).toEqual([2, { on: "good", app: NOTES }]);
    for (const app of [5, {}, { id: "" }, { id: "a b" }, { id: "dev.mini.vault", name: "Vault" }]) expect(cleanRule({ when: { on: "good", app }, does }), JSON.stringify(app)).toBeNull();
    expect(cleanRule({ when: { on: "done", app: NOTES }, does })).toBeNull();
  });
  it("refuses to do to an item what only a task has, and what would do nothing", () => {
    for (const [when, step] of [["kept", { do: "move", column: REVIEW }], ["good", { do: "give", to: BEN }], ["kept", { do: "shelf" }], ["handed", { do: "hand", to: BEN }], ["settled", { do: "say", text: "x" }], ["done", { do: "hand", to: BEN }], ["done", { do: "event", title: "x", days: 0, at: 5 }]] as const) expect(cleanRule({ when: { on: when }, does: [step] }), `${when} ${step.do}`).toBeNull();
    const ok: RuleWords = { when: { on: "decided" }, does: [{ do: "task", title: "Carry out", to: "who" }, { do: "event", title: "Talk", days: 2, at: 870 }] };
    expect(cleanRule(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
  });
  it("shows a rule it does not know whole, and marks it so that it does not run", () => {
    const v = { v: 1, when: { on: "done" }, does: [{ do: "shelf" }, { do: "fly" }], on: true, by: BEN, pos: 1 };
    expect(parseRule(entry("rule-new", v))).toMatchObject({ newer: true, does: [], on: true });
    expect(parseRule(entry("rule-new", { ...v, does: [{ do: "shelf" }], v: 2 }))).toMatchObject({ newer: true });
    expect(rulesOf([entry("rule-x", "text"), entry("off-u_ben", { v: 1, off: true })])).toEqual([]);
  });
  it("is a newer rule to a Mini that would leave out which label it is for", () => {
    const when = { on: "done" as const, label: "Design" }, value = ruleValue({ ...rule({ when }), on: true, by: BEN, pos: 1 });
    expect([value.v, ruleValue({ ...rule(), on: true, by: BEN, pos: 1 }).v]).toEqual([2, 1]);
    expect(parseRule(entry("rule-a", value))).toMatchObject({ when });
    expect(parseRule(entry("rule-a", value))?.newer).toBeUndefined();
    expect([cleanRule({ when: { on: "done", label: " " }, does: [{ do: "shelf" }] }), cleanRule({ when: { on: "good", label: "Design" }, does: [{ do: "shelf" }] }), cleanRule(rule({ does: [{ do: "label", label: "" }] }))]).toEqual([null, null, null]);
    expect(cleanRule({ when: { on: "good" }, does: [{ do: "label", label: "Design" }] })).toBeNull();
  });
  it("waits for one set of tasks, by its label or its milestone, and never for all when that cannot be read", () => {
    const does = [{ do: "look" as const }], ok = (when: unknown, d: unknown = does) => cleanRule({ when, does: d });
    expect([ok({ on: "all", label: " Design " })?.when, ok({ on: "all", milestone: LAUNCH })?.when]).toEqual([{ on: "all", label: "Design" }, { on: "all", milestone: LAUNCH }]);
    for (const when of [{ on: "all" }, { on: "all", label: "" }, { on: "all", milestone: { name: "x" } }, { on: "all", label: "a", milestone: LAUNCH }, { on: "all", label: "a", app: NOTES }]) expect(ok(when), JSON.stringify(when)).toBeNull();
    for (const [on, step] of [["all", { do: "move", column: REVIEW }], ["all", { do: "due", days: 1 }], ["all", { do: "shelf" }], ["added", { do: "look" }], ["done", { do: "due", days: 1 }], ["late", { do: "due", days: 1 }], ["kept", { do: "due", days: 1 }], ["added", { do: "due" }]] as const)
      expect(ok(on === "all" ? { on, label: "a" } : { on }, [step]), `${on} ${step.do}`).toBeNull();
  });
  it("waits for days with nothing on a task in one column", () => {
    const ok = (when: object) => cleanRule({ when: { on: "still", ...when }, does: [{ do: "say", text: "Stuck?" }] });
    expect(ok({ column: REVIEW, days: 3, label: " Client " })?.when).toEqual({ on: "still", column: REVIEW, days: 3, label: "Client" });
    for (const when of [{}, { column: REVIEW }, { days: 3 }, { column: REVIEW, days: 0 }, { column: REVIEW, days: 15 }, { column: REVIEW, days: 1.5 }, { column: REVIEW, days: "3" }]) expect(ok(when), JSON.stringify(when)).toBeNull();
    const words = (days: number, label?: string) => ruleWords({ when: { on: "still", column: REVIEW, days, ...(label ? { label } : {}) }, does: [{ do: "say", text: "Stuck?" }] }).split(", ")[0];
    expect([words(1), words(3, "Client"), words(7), words(14)]).toEqual(["When nothing happens to a task in Review for a day", "When nothing happens to a task labelled Client in Review for 3 days", "When nothing happens to a task in Review for a week", "When nothing happens to a task in Review for 2 weeks"]);
    const free = (step: object) => cleanRule({ when: { on: "free", column: REVIEW, days: 2, label: "Printer" }, does: [step] });
    expect(ruleWords(free({ do: "give", to: PRIYA }) as RuleWords)).toBe("When nobody takes a task labelled Printer in Review for 2 days, give it to Priya");
    // There is nobody who has it.
    expect(free({ do: "task", title: "Ask", to: "who" })).toBeNull();
  });
  it("takes hidden characters and line breaks out of what is typed", () => {
    expect(cleanRule(rule({ does: [{ do: "say", text: " one\u202e\n two " }] }))?.does).toEqual([{ do: "say", text: "one two" }]);
  });
  it("lets only a person themselves switch rules off for what they do", () => {
    expect(offFor([entry("off-u_priya", { v: 1, off: true }, "u_ben")], "u_priya")).toBeUndefined();
    expect(offFor([entry("off-u_priya", { v: 1, off: true }, "u_priya")], "u_priya")).toBeTruthy();
  });
});

describe("what is gone", () => {
  it("says which column or person a rule still names", () => {
    expect(missingIn({ when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] }, place)).toBeNull();
    expect(missingIn({ when: { on: "moved", column: { id: "qa", name: "QA" } }, does: [{ do: "shelf" }] }, place)).toBe("QA is no longer on the board.");
    expect(missingIn(rule({ does: [{ do: "task", title: "x", to: { id: "u_z", name: "Zoe" } }] }), place)).toBe("Zoe is no longer here.");
  });
  it("says when a milestone is gone, unless they could not be read, and uses its name now", () => {
    const r: RuleWords = { when: { on: "all", milestone: LAUNCH }, does: [{ do: "look" }] };
    expect([missingIn(r, place), missingIn(r, { ...place, milestones: [LAUNCH] }), missingIn(r, { ...place, milestones: [] })]).toEqual([null, null, "The milestone Launch is no longer here."]);
    expect(withNames(r, { ...place, milestones: [{ id: "m1", name: "Spring" }] }).when).toEqual({ on: "all", milestone: { id: "m1", name: "Spring" } });
  });
  it("uses the names things have now", () => {
    const now = { ...place, columns: [{ id: "review", name: "Checking" }], people: [{ id: "u_priya", name: "Priya Rao" }] };
    expect(ruleWords(withNames({ when: { on: "moved", column: REVIEW }, does: [{ do: "give", to: PRIYA }] }, now))).toBe("When a task is moved to Checking, give it to Priya Rao");
  });
});

describe("does it fit", () => {
  const did = (d: Partial<Omit<TaskDid, "now">> = {}, now: Partial<TaskDid["now"]> = {}): TaskDid => ({ added: false, moved: false, given: false, ...d, now: { column: "todo", done: false, assignee: null, ...now } });
  it("goes by where the task came to rest", () => {
    expect(fits({ on: "done" }, did({ moved: true }, { column: "done", done: true }))).toBe(true);
    expect(fits({ on: "done" }, did({ moved: true }))).toBe(false);
    expect(fits({ on: "done" }, did({ given: true }, { done: true }))).toBe(false);
    expect(fits({ on: "moved", column: REVIEW }, did({ moved: true }, { column: "review" }))).toBe(true);
    expect(fits({ on: "moved", column: REVIEW }, did({ moved: true }, { column: "done" }))).toBe(false);
    expect(fits({ on: "added" }, did({ added: true }))).toBe(true);
    expect(fits({ on: "given" }, did({ given: true }))).toBe(false);
    expect(fits({ on: "given" }, did({ given: true }, { assignee: "u_ben" }))).toBe(true);
    expect(fits({ on: "given", to: PRIYA }, did({ given: true }, { assignee: "u_ben" }))).toBe(false);
  });
  it("is only for tasks with its label, however that is written", () => {
    const when = { on: "done" as const, label: "Design" }, done = (labels?: string[]) => fits(when, did({ moved: true }, { done: true, ...(labels ? { labels } : {}) }));
    expect([done(["design", "web"]), done(["web"]), done()]).toEqual([true, false, false]);
  });
  it("knows when a whole set is finished", () => {
    const at = (id: string, column: string, o: object = {}) => ({ id, column, labels: ["design"], milestoneId: "m1", ...o }), board = { columns: [{ id: "todo" }, { id: "done" }] };
    const whole = (when: Parameters<typeof wholeSet>[0], ...tasks: object[]) => wholeSet(when, { board, tasks });
    const label = { on: "all" as const, label: "Design" }, mark = { on: "all" as const, milestone: LAUNCH };
    expect(whole(label, at("b", "done"), at("a", "done"), at("c", "todo", { labels: ["web"] }))).toEqual(["a", "b"]);
    expect(whole(mark, at("a", "done"), at("c", "todo", { milestoneId: null }))).toEqual(["a"]);
    expect([whole(label, at("a", "done"), at("b", "todo")), whole(mark, at("a", "done"), at("b", "todo")), whole(mark), wholeSet(mark, null)]).toEqual([null, null, null, null]);
    expect(wholeSet(label, { board: { ...board, reviewWorkflow: { doneColumn: "todo" } }, tasks: [at("a", "todo")] })).toEqual(["a"]);
    const last = did({ moved: true }, { column: "done", done: true, milestone: "m1", labels: ["Design"] });
    expect([fits(mark, last), fits(label, last), fits({ on: "all", label: "Web" }, last), fits({ on: "all", milestone: { id: "m2", name: "x" } }, last), fits(mark, { ...last, moved: false })]).toEqual([true, true, false, false, false]);
  });
  it("goes by what was done about an item", () => {
    expect([fitsMoment({ on: "kept" }, { m: "kept" }, NOTES.id), fitsMoment({ on: "good" }, { m: "changes" }, NOTES.id), fitsMoment({ on: "handed" }, { m: "handed", to: BEN }, NOTES.id), fitsMoment({ on: "handed", to: PRIYA }, { m: "handed", to: BEN }, NOTES.id), fitsMoment({ on: "done" }, { m: "settled" }, NOTES.id)]).toEqual([true, false, true, false, false]);
    expect([NOTES.id, "dev.mini.canvas"].map((app) => fitsMoment({ on: "good", app: NOTES }, { m: "good" }, app))).toEqual([true, false]);
  });
  it("leaves out a step that would change nothing", () => {
    const now = { column: "review", done: false, assignee: "u_priya" };
    expect([needless({ do: "give", to: PRIYA }, now), needless({ do: "move", column: REVIEW }, now), needless({ do: "give", to: BEN }, now), needless({ do: "shelf" }, now), needless({ do: "hand", to: PRIYA }, now), needless({ do: "hand", to: PRIYA }, null), needless({ do: "label", label: "Web" }, { ...now, labels: ["web"] }), needless({ do: "label", label: "Web" }, now)]).toEqual([true, true, false, false, true, false, true, false]);
  });
  it("adds no task for one that a rule added", () => {
    const now = { column: "done", done: true, assignee: null, made: true };
    expect([needless({ do: "task", title: "Check it", to: "none" }, now), needless({ do: "task", title: "Check it", to: "none" }, { ...now, made: false }), needless({ do: "shelf" }, now)]).toEqual([true, false, false]);
  });
});

describe("standing still", () => {
  const now = new Date(2027, 2, 10, 9).getTime(), day = 864e5;
  it("is an open task nobody changed for a day, the newest first", () => {
    const at = (id: string, updatedAt: unknown, o: object = {}) => ({ id, column: "review", updatedAt, scope: { workspace: { id: "ws" }, project: null }, ...o });
    expect(stillTasks({ tasks: [at("a", now - 5 * day, { commentCount: 2 }), at("b", now - 2 * day), at("new", now - day / 2), at("done", now - 5 * day, { done: true }), at("odd", "x"), at("nowhere", now - 5 * day, { scope: {} })] }, now))
      .toEqual([{ id: "b", workspace: "ws", project: null, column: "review", at: now - 2 * day, comments: 0 }, { id: "a", workspace: "ws", project: null, column: "review", at: now - 5 * day, comments: 2 }]);
    expect(stillTasks(null, now)).toEqual([]);
  });
  it("is nobody's when no person, no bot and no name is on it", () => {
    const at = (id: string, o: object = {}) => ({ id, column: "todo", updatedAt: now - 5 * day, commentCount: 3, assignee: null, ...o });
    expect(freeTasks({ board: {}, tasks: [at("a"), at("ben", { assignee: "user:u_ben" }), at("bot", { assignee: "bot:b" }), at("name", { assigneeLabel: "The printer shop" })] }, { workspace: "ws", project: "p" }, now))
      .toEqual([{ id: "a", workspace: "ws", project: "p", column: "todo", at: now - 5 * day, comments: 0 }]);
  });
  it("is seen to from the hour the days are over, for a week", () => {
    expect([stillNow(now - 3 * day, 3, now), stillNow(now - 3 * day + 1, 3, now), stillNow(now - 9.9 * day, 3, now), stillNow(now - 10 * day, 3, now)]).toEqual([true, false, true, false]);
  });
  it("does not count what a rule did about it, but a move, a new person or an undo", () => {
    const run = (o: Partial<Run> = {}): Run => ({ id: "x", rule: "r", words: "", item: { app: "dev.mini.teamboard", key: "t1", title: "T" }, steps: [{ words: "", ok: true, back: { kind: "label", label: "Stuck" } }], state: "done", who: BEN, at: now, seq: 1, day: "still", since: now - 3 * day, ...o });
    const last = (r: Run, changed = now - 500) => lastTouched(changed, [r], "t1");
    expect(last(run())).toBe(now - 3 * day);
    expect([last(run(), now + 1), last(run(), now - 61_000), last(run({ state: "undone" })), last(run({ steps: [{ words: "", ok: true, back: { kind: "move", was: "a", to: "b" } }] })), last(run({ steps: [{ words: "", ok: true, back: { kind: "give", was: null, to: "u" } }] }))])
      .toEqual([now + 1, now - 61_000, now - 500, now - 500, now - 500]);
    expect(lastTouched(now - 500, [run()], "t2")).toBe(now - 500);
  });
});

describe("late", () => {
  const now = new Date(2027, 2, 10, 9).getTime(), at = { workspace: { id: "ws" }, project: null };
  const ids = (...tasks: object[]) => dayTasks("late", { tasks }, now).map((t) => t.id);
  it("is what was due before today and is not finished, for a week", () => {
    expect(ids({ id: "today", due: "2027-03-10", scope: at }, { id: "sunday", due: "2027-03-07", scope: at }, { id: "yesterday", due: "2027-03-09", scope: at }, { id: "done", due: "2027-03-09", done: true, scope: at }, { id: "old", due: "2027-03-02", scope: at }, { id: "none", due: null, scope: at }, { id: "nowhere", due: "2027-03-09" })).toEqual(["yesterday", "sunday"]);
    expect(daySince("late", "2027-02-28")).toBe(new Date(2027, 2, 1).getTime());
    expect(dayTasks("late", null, now)).toEqual([]);
  });
  it("is due soon from the day before until the end of that day", () => {
    const due = (d: string) => ({ id: d, due: `2027-03-${d}`, scope: at });
    expect(dayTasks("soon", { tasks: ["09", "10", "11", "12"].map(due) }, now).map((t) => t.id)).toEqual(["11", "10"]);
    expect(daySince("soon", "2027-03-01")).toBe(new Date(2027, 1, 28).getTime());
  });
});

describe("what rules did", () => {
  const run = (o: object = {}, steps: StepDone[] = [{ words: "Put it on the team shelf", ok: true, back: { kind: "shelf" } }]) => runValue({ rule: "r", words: "When…", item: { app: "dev.mini.teamboard", key: "t1", title: "Launch" }, steps, state: "done", who: BEN, at: 5, ...o });
  it("is one run for one thing done, whoever hears of it", () => {
    expect(runId("r", "a")).toBe(runId("r", "a"));
    expect(runId("r", "a")).not.toBe(runId("r", "b"));
  });
  it("cannot be put down to somebody else", () => {
    expect(runsOf([entry("run-1", run(), "u_ben")])).toHaveLength(1);
    expect(runsOf([entry("run-1", run(), "u_priya")])).toEqual([]);
  });
  it("can be taken back when it is done and something is left to take back", () => {
    const [a] = runsOf([entry("run-1", run())]), [b] = runsOf([entry("run-1", run({ state: "undone" }))]), [c] = runsOf([entry("run-1", run({}, [{ words: "Wrote “x” on it", ok: true }]))]);
    expect([a, b, c].map((r) => r && undoable(r))).toEqual([true, false, false]);
  });
  it("keeps the newest, for a month, and lets the rest go with the next one", () => {
    const now = 100 * RUNS_MS, all = Array.from({ length: RUNS_MAX }, (_, i) => entry(`run-${i}`, run(), "u_ben", now - i * 1000 - (i ? 2 * 864e5 : 0), i + 1));
    expect(oldRuns(all, now).map((e) => e.id)).toHaveLength(10);
    expect(oldRuns(all, now)).not.toContainEqual(expect.objectContaining({ id: "run-0" }));
    expect(oldRuns([entry("run-old", run(), "u_ben", now - RUNS_MS - 1), entry("junk", 5, "u_ben", now)], now).map((e) => e.id)).toEqual(["run-old", "junk"]);
  });
  it("gives a rule the same id whoever adds it", () => {
    expect(sameId(rule())).toBe(sameId(rule()));
    expect(sameId(rule())).not.toBe(sameId(rule({ when: { on: "added" } })));
  });
  it("remembers what it did in the last day, however much that is, for a Mini that sees to it later", () => {
    const now = 100 * RUNS_MS, all = Array.from({ length: 300 }, (_, i) => entry(`run-${i}`, run(), "u_ben", now - i * 60_000, i + 1));
    expect(oldRuns(all, now)).toEqual([]);
    expect(oldRuns(all, now + 24 * 3600_000).map((e) => e.id)).toContain("run-299");
  });
  it("ran when it ran, also after it was taken back, and never in the future", () => {
    const at = (o: object) => runsOf([entry("run-1", run(o), "u_ben", 100 * RUNS_MS)])[0]?.at;
    expect([at({ at: 100 * RUNS_MS - 5000 }), at({ state: "undone", at: 100 * RUNS_MS - 5000 }), at({ state: "undone", at: 100 * RUNS_MS + 1 }), at({ state: "undone", at: 5 })].map((t) => 100 * RUNS_MS - (t ?? 0))).toEqual([0, 5000, 0, 0]);
  });
  it("remembers what it did about a late task until that is past, or it would be done again", () => {
    const now = 100 * RUNS_MS, many = Array.from({ length: RUNS_MAX }, (_, i) => entry(`run-${i}`, run(), "u_ben", now - i * 1000, i + 1)), late = (days: number) => entry(`run-late${days}`, run({ day: "late" }), "u_ben", now - days * 864e5);
    expect(oldRuns([...many, late(6), late(9)], now).map((e) => e.id).filter((id) => /late/.test(id))).toEqual(["run-late9"]);
    expect(runsOf([late(1)])[0]?.day).toBe("late");
    const soon = (days: number) => entry(`run-soon${days}`, run({ day: "soon" }), "u_ben", now - days * 864e5);
    expect(oldRuns([...many, soon(2), soon(4)], now).map((e) => e.id).filter((id) => /soon/.test(id))).toEqual(["run-soon4"]);
    expect(runsOf([soon(1)])[0]?.day).toBe("soon");
    const still = (days: number) => entry(`run-still${days}`, run({ day: "still", since: 5 }), "u_ben", now - days * 864e5);
    expect(oldRuns([...many, still(21), still(23)], now).map((e) => e.id).filter((id) => /still/.test(id))).toEqual(["run-still23"]);
    expect(runsOf([still(1)])[0]).toMatchObject({ day: "still", since: 5 });
  });
});

describe("writing one", () => {
  it("makes a rule once nothing is missing, and opens it again as it was", () => {
    const d = newDraft();
    expect(ruleOf(d, place)).toBeNull();
    const full = { ...d, on: "moved" as const, column: "review", steps: [{ ...newStep("task"), title: "Check it", for: "u_priya", days: "1" }, { ...newStep("say"), text: "Ready", to: "" }] };
    const made = ruleOf(full, place);
    expect(made).toEqual({ when: { on: "moved", column: REVIEW }, does: [{ do: "task", title: "Check it", to: PRIYA, days: 1 }, { do: "say", text: "Ready" }] });
    expect(made && sameDraft(draftOf(made), full)).toBe(true);
    expect(ruleOf({ ...full, column: "gone" }, place)).toBeNull();
    expect(ruleOf({ ...full, steps: [{ ...newStep("say"), text: "Ready", to: "gone" }] }, place)).toBeNull();
  });
  it("keeps what was chosen while other starts are gone through", () => {
    const d = { ...newDraft(), on: "done" as const, steps: [{ ...newStep("label"), label: "Client" }, { ...newStep("give"), to: "u_ben" }, { ...newStep(), title: "Check it", for: "who" }] };
    const away = withOn(withOn(d, "kept"), "time");
    expect(away.steps.map((s) => [s.do, s.for])).toEqual([["task", "none"], ["task", "none"], ["task", "none"]]);
    expect(sameDraft(withOn(away, "done"), d)).toBe(true);
    expect(withOn(away, "kept").steps.map((s) => s.do)).toEqual(["task", "hand", "task"]);
  });
  it("knows what every new task has to have, where the board fills in nothing", () => {
    const f = (name: string, o: object = {}) => ({ id: name, name, type: "text", required: true, hidden: false, ...o }), at = (fields: unknown) => placeOf({ board: { columns: [], fields } });
    expect(at([f("Client"), f("Size", { default: "S" }), f("Old", { hidden: true }), f("Notes", { required: false }), f("Cost")]).needs).toEqual(["Client", "Cost"]);
    expect([at([]).needs, at(undefined).needs]).toEqual([undefined, undefined]);
    const needs = { ...place, needs: ["Client", "Cost"] };
    expect(missingIn(rule({ does: [{ do: "task", title: "x", to: "none" }] }), needs)).toBe("Every new task here needs Client and Cost, which a rule cannot fill in.");
    expect(missingIn(rule({ does: [{ do: "shelf" }] }), needs)).toBeNull();
  });
  it("still offers the column and person of a rule whose own are gone", () => {
    const was: RuleWords = { when: { on: "moved", column: { id: "qa", name: "QA" } }, does: [{ do: "give", to: { id: "u_z", name: "Zoe" } }] }, all = choices(place, was);
    expect([...all.columns, ...all.people].map((x) => listed(all, x)).filter((n) => n.includes("gone"))).toEqual(["QA (gone)", "Zoe (gone)"]);
    // The rule keeps the names themselves, however often it is saved.
    expect(ruleOf(draftOf(was), all)).toEqual(was);
    expect(dayChoices("5").at(-1)).toEqual({ value: "5", label: "5 days later" });
  });
  it("keeps what still fits when something else starts it", () => {
    const d = { ...newDraft(), on: "given" as const, steps: [{ ...newStep("give"), to: "u_ben" }, newStep("move"), newStep("shelf")] };
    expect(withOn(d, "kept").steps.map((s) => [s.do, s.to])).toEqual([["hand", "u_ben"], ["task", ""], ["task", ""]]);
    expect(withOn(withOn(d, "good"), "done").steps[0]?.do).toBe("give");
    expect(withOn(d, "handed").steps.map((s) => s.do)).toEqual(["task", "task", "shelf"]);
    for (const on of ["done", "kept", "settled"] as const) for (const s of withOn(d, on).steps) expect(stepsFor(on)).toContain(s.do);
  });
  it("offers the labels tasks have, the most used first, and the rule's own", () => {
    const labels = labelsOf({ tasks: [{ labels: ["web"] }, { labels: ["Design", "Web"] }, {}, null] });
    expect(labels).toEqual(["web", "Design"]);
    expect(labelChoices(labels, "Gone").map((o) => o.label)).toEqual(["With any label or none", "Labelled Gone", "Labelled web", "Labelled Design"]);
    expect(labelChoices(labels, "WEB").map((o) => o.value)).toEqual(["", "WEB", "Design"]);
    const made = ruleOf({ ...newDraft(), on: "late", label: "Design", steps: [{ ...newStep("label"), label: "Late" }] }, place);
    expect(made).toEqual({ when: { on: "late", label: "Design" }, does: [{ do: "label", label: "Late" }] });
    expect(made && ruleOf(draftOf(made), place)).toEqual(made);
    expect(ruleOf(withOn({ ...newDraft(), label: "Design", steps: [newStep("shelf")] }, "good"), place)).toEqual({ when: { on: "good" }, does: [{ do: "shelf" }] });
  });
  it("offers the milestones and the labels as sets of tasks, and the rule's own", () => {
    const milestones = milestonesOf({ milestones: [{ id: "m0", title: "Old", status: "done" }, { id: "m1", title: "Launch", status: "open" }, { id: "m2", title: " " }, null] }), here = { ...place, milestones };
    expect(milestones).toEqual([LAUNCH, { id: "m0", name: "Old" }]);
    expect(setChoices(here, ["Design"], "").map((o) => [o.value, o.label])).toEqual([["m m1", "In the milestone Launch"], ["m m0", "In the milestone Old"], ["l Design", "Labelled Design"]]);
    const d = { ...newDraft(), on: "all" as const, steps: [newStep("look")] };
    expect([ruleOf(d, here), ruleOf(withSet(d, "m m1"), here)?.when, ruleOf(withSet(withSet(d, "m m1"), "l Design"), here)?.when]).toEqual([null, { on: "all", milestone: LAUNCH }, { on: "all", label: "Design" }]);
    const was: RuleWords = { when: { on: "all", milestone: { id: "gone", name: "Beta" } }, does: [{ do: "look" }] }, all = choices(here, was);
    expect([setOf(draftOf(was)), setChoices(all, [], "").at(-1)?.label, setChoices(choices(place, was), [], "").at(-1)?.label]).toEqual(["m gone", "In the milestone Beta (gone)", "In the milestone Beta"]);
    expect(ruleOf(withOn(draftOf(was), "done"), all)?.when).toEqual({ on: "done" });
    const due = ruleOf({ ...newDraft(), on: "added", steps: [newStep("due")] }, here);
    expect(due).toEqual({ when: { on: "added" }, does: [{ do: "due", days: 1 }] });
    expect(due && ruleOf(draftOf(due), here)).toEqual(due);
  });
  it("offers the apps whose items a team shares, and the rule's own", () => {
    const apps = appsOf([{ id: "dev.mini.tables", name: "Tables" }, { id: "dev.mini.vault", name: "Vault" }, { id: "dev.mini.focus", name: "Focus" }, NOTES]), here = { ...place, apps };
    expect(appChoices(here).map((o) => o.label)).toEqual(["In any app", "In Notes", "In Tables"]);
    const was: RuleWords = { when: { on: "good", app: { id: "dev.mini.canvas", name: "Canvas" } }, does: [{ do: "shelf" }] };
    expect(appChoices(choices(here, was)).at(-1)).toEqual({ value: "dev.mini.canvas", label: "In Canvas" });
    expect(ruleOf(draftOf(was), choices(here, was))).toEqual(was);
    expect(ruleOf(draftOf(was), here)).toBeNull();
    expect(ruleOf(withOn(draftOf(was), "done"), here)?.when).toEqual({ on: "done" });
  });
  it("puts an event on a day to come, at any time a teammate chose", () => {
    const made = ruleOf({ ...newDraft(), steps: [{ ...newStep("event"), title: "Talk" }] }, place);
    expect(made?.does).toEqual([{ do: "event", title: "Talk", days: 1, at: 600 }]);
    expect([eventDay(""), eventDay("0"), eventDay("3")]).toEqual(["1", "1", "3"]);
    expect(hourChoices("615").map((o) => o.value)).toContain("615");
    expect(hourChoices("600")).toHaveLength(23);
  });
  it("starts from rules that suit the board, with only the team's own part left open", () => {
    expect(ideas(place).map((i) => i.sub)).toContain("When a task is moved to Review, tell a teammate");
    expect(ideas({ ...place, columns: [{ id: "a", name: "A" }] }).map((i) => i.title)).toContain("Have finished work checked");
    const here = { ...place, milestones: [LAUNCH] };
    expect([ideas(place), ideas(here)].map((l) => l.some((i) => i.title === "Learn from a milestone"))).toEqual([false, true]);
    for (const i of ideas(here)) {
      // What tells a teammate waits for the name of one, so nobody keeps a rule that tells no one.
      const steps = i.draft.steps.map((s) => (s.to === "?" ? { ...s, to: "u_1" } : s));
      expect(ruleOf(i.draft, here) === null, i.title).toBe(/\btell\b/.test(i.sub));
      expect(ruleOf({ ...i.draft, steps }, { ...here, people: [{ id: "u_1", name: "Asha" }] }), i.title).not.toBeNull();
    }
  });
  it("reads the board's columns, its finished one and its people, and nothing that is none", () => {
    expect(placeOf({ board: { columns: [{ id: "a", name: "A" }, { id: "b", name: "" }, null], reviewWorkflow: { doneColumn: "a" } }, people: [{ id: "u_1", name: "Asha" }, { name: "x" }] })).toEqual({ columns: [{ id: "a", name: "A" }, { id: "b", name: "A column" }], done: "a", people: [{ id: "u_1", name: "Asha" }] });
    expect(placeOf(null)).toEqual({ columns: [], done: null, people: [] });
  });
});

describe("a record of an app the team made", () => {
  const LEAD = { app: { id: "local.pipeline", name: "Pipeline" }, table: "leads", one: "lead" }, VISIT = { app: { id: "local.visits", name: "Visits" }, table: "visits", one: "visit" };
  const WON = { on: "record", ...LEAD, is: "becomes", field: "stage", words: "stage", value: "Won" } as const, TASK = { do: "task", title: "Send it", to: "none" } as const;
  const made = [{ appId: "local.pipeline", app: "Sales", table: "leads", one: "deal", many: "deals", title: "name", fields: [{ name: "name", words: "name", type: "text" }, { name: "stage", words: "status", type: "choice", options: ["New", "Won"] }, { name: "owner", words: "owner", type: "text" }] }];
  const place = { columns: [], people: [PRIYA], made };

  it("reads as people say it", () => {
    const say = (when: object, ...does: object[]) => { const r = cleanRule({ when, does }); return r && ruleWords(r); };
    expect(say(WON, TASK)).toBe("When a lead in Pipeline becomes Won, add a task “Send it”");
    expect(say({ ...WON, field: "source", words: "source", value: "Website" }, TASK)).toMatch(/^When the source of a lead in Pipeline becomes Website/);
    expect(say({ ...WON, field: "paid", words: "paid", value: false }, TASK)).toMatch(/^When “paid” is unticked on a lead in Pipeline/);
    expect(say({ on: "record", ...LEAD, one: "idea", is: "added" }, { do: "record", ...VISIT, fields: [] })).toBe("When an idea is added in Pipeline, add a visit in Visits");
    expect(say({ on: "done" }, { do: "set", ...LEAD, field: "call", words: "next call", value: { days: 7 } })).toBe("When a task is finished, set the next call of its lead in Pipeline to a week later");
  });
  it("is kept as a rule that an older Mini shows and does not run", () => {
    expect(ruleValue({ when: WON, does: [TASK], on: true, by: PRIYA, pos: 1 })).toMatchObject({ v: 2, when: WON });
    const kept = rulesOf([{ id: "rule-abcd", value: { v: 2, on: true, by: PRIYA, pos: 1, when: { ...WON, is: "leaves" }, does: [TASK] }, seq: 1, by: "u_priya", at: 1 }]);
    expect(kept).toMatchObject([{ newer: true, does: [] }]);
  });
  it("is refused with anything in it that a rule cannot say", () => {
    const bad: [object, object][] = [
      [{ ...WON, app: { id: "dev.mini.vault", name: "Vault" } }, TASK], [{ ...WON, table: "../x" }, TASK], [{ ...WON, field: "addedById" }, TASK], [{ ...WON, value: { days: 1 } }, TASK], [{ ...WON, one: "" }, TASK], [{ ...WON, label: "x" }, TASK], [WON, { do: "move", column: { id: "a", name: "A" } }],
      // It gives the record what it waited for, or another record than the one it is about.
      [WON, { do: "set", ...LEAD, field: "stage", words: "stage", value: "Lost" }], [WON, { do: "set", ...VISIT, field: "day", words: "day", value: { days: 1 } }],
      [WON, { do: "record", ...VISIT, fields: [{ field: "day", words: "day", value: { days: -1 } }] }], [WON, { do: "record", ...VISIT, fields: [{ field: "a", words: "a", value: "x" }, { field: "a", words: "a", value: "y" }] }], [WON, { do: "record", ...VISIT, fields: "all" }],
      // Nobody does anything when a day comes, and a record made then has no name of its own.
      [{ on: "time", each: "workday" }, { do: "record", ...VISIT, fields: [] }], [{ on: "time", each: "workday" }, { do: "record", ...VISIT, title: "Round", fields: [{ field: "host", words: "host", value: { who: "who" } }] }],
    ];
    for (const [when, does] of bad) expect(cleanRule({ when, does: [does] }), JSON.stringify([when, does])).toBeNull();
  });
  it("is told with the words the app has now, and says what is gone", () => {
    const r = (o: object, ...does: object[]) => cleanRule({ when: { ...WON, ...o }, does: does.length ? does : [TASK] }) as RuleWords;
    expect(ruleWords(withNames(r({}), place))).toBe("When a deal in Sales becomes Won, add a task “Send it”");
    expect(missingIn(r({}), place)).toBeNull();
    expect(missingIn(r({ value: "Signed" }), place)).toBe("“Signed” is no longer to choose for “status” in Sales.");
    expect(missingIn(r({ field: "paid", words: "paid", value: true }), place)).toBe("Sales no longer has “paid” in its deals.");
    expect(missingIn(r({}, { do: "set", ...LEAD, field: "owner", words: "owner", value: { who: { id: "u_gone", name: "Zoe" } } }), place)).toBe("Zoe is no longer here.");
    expect(missingIn(r({}, { do: "record", ...LEAD, fields: [] }), { ...place, made: made.map((t) => ({ ...t, required: ["name", "owner"] })) })).toBe("Every deal in Sales needs “owner”, and the rule does not give it.");
    expect(waitsFor(r({}, { do: "record", ...VISIT, fields: [] }), made)).toBe("Visits");
  });
  it("needs no link to the record that starts it, for a new one of the same app that must have one", () => {
    const NOTE = { app: LEAD.app, table: "notes", one: "note", many: "notes" }, note = (...links: object[]) => ({ appId: LEAD.app.id, app: "Sales", table: "notes", one: "note", many: "notes", team: "k3y9k3y9", title: "text", fields: [{ name: "text", words: "text", type: "long" }, ...links], required: ["text", "deal"] });
    const deal = { name: "deal", words: "deal", type: "link", to: "deal" }, says = (when: object, ...links: object[]) => missingIn(cleanRule({ when, does: [{ do: "record", ...NOTE, title: "Go", fields: [] }] }) as RuleWords, { ...place, made: [...made, note(...links)] } as never);
    expect(says(WON, deal)).toBeNull();
    // Two links to a deal: only a person knows which. And a rule that starts from something else has no deal to give.
    for (const [when, links] of [[WON, [deal, { ...deal, name: "other", words: "other" }]], [{ on: "time", each: "workday" }, [deal]], [WON, [{ ...deal, to: "visit" }]]] as [object, object[]][]) expect(says(when, ...links)).toBe("Every note in Sales needs “deal”, and the rule does not give it.");
  });
  it("opens in the form as it was", () => {
    const words = cleanRule({ when: WON, does: [{ do: "record", ...VISIT, title: "Go", fields: [{ field: "day", words: "day", value: { days: 2 } }, { field: "host", words: "host", value: { who: PRIYA } }, { field: "kind", words: "kind", value: "Short" }] }, { do: "set", ...LEAD, field: "paid", words: "paid", value: true }] }) as RuleWords;
    for (const p of [place, { ...place, made: undefined }]) expect(ruleOf(draftOf(words), choices({ ...p, done: null } as Place, words))).toMatchObject({ when: { is: "becomes", value: "Won" }, does: [{ title: "Go", fields: words.does[0]?.do === "record" ? words.does[0].fields : [] }, { value: true }] });
  });
});

describe("a record of one made app, and the one that goes with it in another", () => {
  const LINE = { app: { id: "local.orders", name: "Orders" }, table: "lines", one: "item" }, GOODS = { app: { id: "local.goods", name: "Shop stock" }, table: "goods", one: "item" };
  const added = { on: "record", ...LINE, is: "added" }, same = { field: "item", words: "item", from: "item", fromWords: "item" };
  const take = { do: "other", ...GOODS, match: same, field: "stock", words: "in stock", how: "down", by: { from: "amount", words: "amount" } }, low = { on: "record", ...GOODS, is: "under", field: "stock", words: "in stock", value: 5 };
  const words = (when: object, step: object) => { const r = cleanRule({ when, does: [step] }); return r && ruleWords(r); };
  it("says it as somebody would, also with a field whose name is no noun", () => {
    expect(words(added, take)).toBe("When an item is added in Orders, take its amount off “in stock” of the item in Shop stock with the same name");
    expect(words(added, { ...take, how: "up", by: 2, match: { ...same, field: "code", words: "code" } })).toBe("When an item is added in Orders, add 2 to “in stock” of the item in Shop stock whose code is its item");
    expect(words(added, { ...take, how: "to", by: undefined, field: "last", words: "last sold to", value: { from: "customer", words: "customer" } })).toBe("When an item is added in Orders, set the last sold to of the item in Shop stock with the same name to its customer");
    expect(words(low, { do: "task", title: "Order more", to: "none" })).toBe("When “in stock” of an item in Shop stock falls to 5 or less, add a task “Order more”");
  });
  it("goes by the record that was picked, before anything that only has the same name", () => {
    const F = (name: string, type: string, o = {}) => ({ name, words: name, type, ...o });
    const jobs = { appId: "local.jobs", app: "Jobs", table: "jobs", one: "job", many: "jobs", title: "what", fields: [F("what", "text"), F("customer", "text", { fixed: true }), F("hours", "number")] };
    const people = { appId: "local.clients", app: "Clients", table: "clients", one: "customer", many: "customers", title: "name", fields: [F("name", "text"), F("worked", "number"), F("last", "text"), F("from", "text", { fixed: true })] };
    expect(matchChoices(jobs, people)[0]).toMatchObject({ value: "name customer", label: "The one in its “customer”" });
    // What only the app itself can fill in is not offered, and its name can be given on.
    expect(otherFields(people, "name customer").map((f) => f.name)).toEqual(["worked", "last"]);
    expect(fromChoices(jobs, F("last", "text")).map((x) => x.value)).toContain("f customer");
  });
  it("is refused where it says too little, changes what it goes by or its own table, or could go round and round", () => {
    const bad: [object, object][] = [
      [added, { ...take, by: 0 }], [added, { ...take, by: -3 }], [added, { ...take, by: "5" }], [added, { ...take, how: "off" }], [added, { ...take, match: undefined }], [added, { ...take, match: { ...same, field: "stock" } }],
      [added, { ...take, ...LINE }], [low, { ...take, ...LINE }], [{ on: "done" }, take], [{ on: "row", table: { id: "t", name: "T" } }, take],
    ];
    expect(bad.map(([when, step]) => words(when, step))).toEqual(bad.map(() => null));
    expect([{ ...low, value: "5" }, { ...low, value: null }, { ...low, field: "" }].map((when) => words(when, { do: "task", title: "Order more", to: "none" }))).toEqual([null, null, null]);
  });
});
