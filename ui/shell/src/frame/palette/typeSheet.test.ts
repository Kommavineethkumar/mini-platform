// @vitest-environment happy-dom
// Every sentence on "What you can type" is fed to the parsers that answer it when it is typed, with the actions the bundled
// apps really declare: an example that stops working, or an action that is renamed, fails here.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { calculate } from "../../state/calc";
import { readGlance } from "../../state/dayGlance";
import { readByTeam } from "../../state/byTeam";
import { readByTime, readingAt } from "../../state/byTime";
import { readLines } from "../../state/fileLines";
import { readPerson } from "../../state/people";
import { readPath } from "./pathWalk";
import { asksSheet, exampleOf, EXAMPLES, examplesNow, fittingExample, LEAD_ID, narrowed, placeSheet, showsSheet, SHEET_COMMAND, type SheetContext } from "./typeSheet";
import { findTools } from "./textToolRows";
import { placesNow, readPlace } from "./typedPlace";

const APPS = resolve(process.cwd(), "../../apps");
const ACTIONS = readdirSync(APPS).flatMap((dir): ActionInfo[] => {
  let m: { id: string; name: string; actions?: ActionInfo[] };
  try { m = JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")); } catch { return []; }
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }));
});
const MORNING = new Date(2026, 11, 24, 9, 5).getTime();
// Morning, evening, the last evening of a month: "at 5pm" and "tomorrow" have to work whenever the sheet is opened.
const TIMES = [new Date(MORNING), new Date(2026, 11, 31, 23, 50), new Date(2027, 2, 14, 17, 0)].map((d) => d.getTime());
const at = (now: number, over: Partial<SheetContext> = {}): SheetContext => ({ actions: ACTIONS, now, agent: true, open: true, team: true, undo: true, standalone: false, ...over });

describe("the examples", () => {
  it.each(EXAMPLES.map((e) => [e.text, e] as const))("“%s” is understood with the bundled apps", (_t, e) => {
    for (const now of TIMES) expect(e.works(e.text, at(now))).toBe(true);
  });
  it("are few enough to read, each with one short plain line, and stand together in at most seven groups", () => {
    expect(EXAMPLES.length).toBeGreaterThanOrEqual(20);
    expect(EXAMPLES.length).toBeLessThanOrEqual(24);
    expect(new Set(EXAMPLES.map((e) => e.id)).size).toBe(EXAMPLES.length);
    const groups = EXAMPLES.map((e) => e.group).filter((g, i, all) => g !== all[i - 1]);
    expect(groups).toEqual([...new Set(groups)]); expect(groups.length).toBeLessThanOrEqual(7);
    for (const e of EXAMPLES) { expect(e.says.length).toBeLessThanOrEqual(95); expect(e.says).toMatch(/^[A-Z].*\.$/); expect(e.says).not.toMatch(/[!–—]/); }
  });
  it("name nothing else that does not work: every other thing to type a line mentions is read too", () => {
    const says = EXAMPLES.map((e) => e.says).join(" "), now = MORNING;
    for (const t of ["tomorrow", "free tomorrow"]) { expect(says).toContain(t); expect(readGlance(t, { now, order: "dmy" })).not.toBeNull(); }
    for (const t of ["in files", "in tabs", "in chats"]) { expect(says).toContain(t); expect(readPlace(`${t} x`, placesNow(ACTIONS))).not.toBeNull(); }
    const team = { people: new Map([["u_ana", "Ana"]]), apps: [], me: undefined };
    for (const t of ["from Ana", "team decisions", "who do I ask about pricing"]) { expect(says).toContain(t); expect(readByTeam(t, readingAt(now), team)).not.toBeNull(); }
    expect(says).toContain("5 km in miles"); expect(calculate("5 km in miles")).not.toBeNull();
    expect(says).toContain("text tools"); expect(findTools("text tools").length).toBeGreaterThan(5);
    for (const t of ["files last 3 months", "tasks due friday"]) { expect(says).toContain(t); expect(readByTime(t, readingAt(now))?.span).toBeTruthy(); }
    for (const [t, want] of [["call Sam", "call"], ["tasks for Sam", "tasks"]] as const) { expect(says).toContain(t); expect(readPerson(t)).toMatchObject({ want, name: "Sam" }); }
    expect(says).toContain("/Reports/"); expect(readPath("/Reports/")?.folders).toEqual(["Reports"]);
    expect(says).toContain("in quotes"); expect(readLines("\"the budget\"")).toMatchObject({ quoted: true, phrase: "the budget" });
  });
  it("leave out what this Mini cannot do: no app for it, nothing open, no agent, the floating launcher", () => {
    const ids = (c: SheetContext) => examplesNow(c).map((e) => e.id);
    expect(ids(at(MORNING, { actions: [], agent: false, open: false, team: false, undo: false }))).toEqual(["go", "send", "needs", "setting", "sum", "case"]);
    expect(ids(at(MORNING, { standalone: true }))).not.toEqual(expect.arrayContaining(["open"]));
    expect(ids(at(MORNING, { standalone: true }))).not.toContain("send");
  });
});

describe("the sheet", () => {
  const all = examplesNow(at(MORNING));
  const other = { kind: "view" as const, key: "view", title: "Views", items: [{ id: `command:${SHEET_COMMAND}`, kind: "view" as const, title: "What you can type" }, { id: "command:x", kind: "view" as const, title: "Help me" }] };
  it("is asked for by ?, with words that narrow it, and by a plain question", () => {
    expect([" ? ", "? Date"].map(asksSheet)).toEqual([{ how: "sheet", words: "" }, { how: "sheet", words: "date" }]);
    for (const t of ["help", "Help", "what can I type", "What can I type here?", "how do I search", "how to use the command bar"]) expect(asksSheet(t), t).toEqual({ how: "row", words: "" });
    expect(asksSheet("help with search")).toEqual({ how: "row", words: "search" });
    expect(asksSheet("how do I search by date?")).toEqual({ how: "row", words: "date" });
    expect(["", "help desk notes", "why?", "helpful", "how do I get better at naming things?", "help me with my essay"].map(asksSheet)).toEqual([null, null, null, null, null, null]);
  });
  it("narrows to what the words are about", () => {
    const ids = (w: string) => narrowed(all, w).map((e) => e.id);
    expect(ids("")).toHaveLength(all.length);
    expect(ids("date")).toEqual(expect.arrayContaining(["when", "today", "event"])); expect(ids("date").length).toBeLessThan(10);
    expect(ids("dates")).toEqual(ids("date"));
    expect(ids("undo")).toEqual(["undo"]); expect(ids("folder")[0]).toBe("path"); expect(ids("your own word")).toEqual(["go"]); expect(ids("reminders")).toEqual(["reminders", "reminder"]);
    expect(ids("zorp")).toEqual([]); expect(showsSheet("? zorp", all)).toBe(false); expect(showsSheet("? date", all)).toBe(true); expect(showsSheet("help", all)).toBe(false);
  });
  it("stands alone for ?, in its groups, and leaves every other list as it is", () => {
    const alone = placeSheet([other], "?", all);
    expect(alone.map((g) => g.title)).toEqual(["Find and open", "Your day", "Make", "People", "Change and take back", "Numbers and text", "Ask"]);
    expect(alone.flatMap((g) => g.items).map((i) => exampleOf(i)?.text)).toEqual(EXAMPLES.map((e) => e.text));
    expect(placeSheet([other], "? undo", all).flatMap((g) => g.items).map((i) => i.title)).toEqual(["undo"]);
    const same = [other];
    for (const t of ["budget", "? zorp", "help with my zorp", "help with budget", "help for Sam"]) expect(placeSheet(same, t, all), t).toBe(same);
    expect(placeSheet(same, "?", [])).toBe(same);
  });
  it("is one row for a question, before what else was found, that puts ? and the subject in the field", () => {
    for (const [t, goes] of [["help", "?"], ["what can I type", "?"], ["help with search", "? search"]] as const) {
      const [lead, ...rest] = placeSheet([other], t, all);
      expect(lead?.items).toHaveLength(1);
      expect(exampleOf(lead?.items[0])).toMatchObject({ id: LEAD_ID, text: goes }); expect(showsSheet(goes, all)).toBe(true);
      expect(rest.flatMap((g) => g.items).map((i) => i.title)).toEqual(["Help me"]);
    }
  });
});

describe("the example for a search that found nothing", () => {
  const all = examplesNow(at(MORNING)), fits = (t: string) => fittingExample(t, all)?.id;
  it("is close to what was typed", () => {
    expect(fits("dentist thursdayy 3pm")).toBe("event");
    expect(fits("remember to phone zed")).toBe("reminder");
    expect(fits("why is zorp blue?")).toBe("ask");
    expect(fits("set zorp")).toBe("setting");
    expect(fits("zorp 44")).toBe("sum");
    expect(fits("zorpzorp")).toBe("notes");
  });
  it("is one that works here, or none", () => {
    expect(fittingExample("why?", all.filter((e) => e.id === "sum"))?.id).toBe("sum");
    expect(fittingExample("why?", [])).toBeNull();
  });
});
