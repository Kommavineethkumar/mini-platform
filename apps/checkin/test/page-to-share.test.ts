// @vitest-environment happy-dom
import { expect, it } from "vitest";
import type { Update } from "../src/core";
import { goalId, goalsOf, saidId, type GoalEntry, type GoalValue, type SaidValue } from "../src/goals";
import type { Moment } from "../src/highlights";
import { fileName, LINES_FIRST, lineKey, NEW, pageOf, pageText, periods, periodTitle, readDraft, type Draft } from "../src/pageToShare";
import { paperFile, paperOf, paperPaste } from "../src/sharePaper";
import { summaryOf } from "../src/weekSummary";

const at = (m: number, d: number, h = 12) => new Date(2026, m - 1, d, h).getTime(), NOW = at(12, 26), DAY = 86_400_000;
const body = (done: string, next = "", way = "") => `## Completed\n${done || "None"}\n\n## Up next\n${next || "None"}\n\n## Blockers\n${way || "None"}`;
const post = (id: string, who: string, when: number, text: string, health: Update["health"] = "on_track"): Update => ({ id, createdAt: when, health, body: text, author: { id: who, name: who[0]!.toUpperCase() + who.slice(1) } as Update["author"] });
const feed = [post("3", "asha", at(12, 24), body("- Shipped the importer\n- Wrote <b>help</b>", "- Plan the call", "- No keys"), "at_risk"), post("2", "ben", at(12, 22), body("- Ran interviews")), post("1", "asha", at(11, 3), body("- Drew the screens"))];
const goal = (id: string, more: Partial<GoalValue> = {}): GoalEntry => ({ id: goalId(id), by: "asha", at: 1, seq: 1, value: { kind: "goal", title: "Finish the sign-up", done: "", who: { id: "asha", name: "Asha" }, measure: { type: "percent", start: 40, target: 60 }, from: "2026-10-01", to: "2026-12-31", born: at(10, 1), name: "Asha", ...more } });
const says = (id: string, when: number, value: number, sure: SaidValue["sure"] = "likely"): GoalEntry => ({ id: saidId(id, `s${when}`, "ben"), by: "ben", at: when, seq: 1, value: { kind: "said", goal: id, at: when, value, sure, note: "", lines: [], blockers: [], name: "Ben" } });
const goals = goalsOf([goal("a"), says("a", at(11, 2), 45), says("a", at(12, 23), 55, "maybe"), goal("later", { from: "2027-01-01", to: "2027-03-31", title: "Later" }), goal("over", { title: "Over", end: { how: "stopped", note: "", at: at(10, 20), name: "Asha" } })], { feed: null, me: "asha", shared: true, nameOf: () => undefined });
const good = [{ said: at(12, 24), line: "Shipped the importer", words: "shipped the importer", marks: [{}], thanks: [], who: { id: "asha", name: "Asha" } }] as unknown as Moment[];
const make = (id: ReturnType<typeof periods>[number]["id"], draft: Draft = NEW, list: Update[] = feed) => {
  const period = periods(NOW).find(p => p.id === id)!;
  return pageOf({ sum: summaryOf({ feed: list, back: 0, days: period, now: NOW, me: "asha", people: null, entries: [], nameOf: () => undefined, good }), period, goals, feed: list, place: "Launch", now: NOW, draft });
};
const part = (p: ReturnType<typeof make>, id: string) => p.parts.find(x => x.id === id);

it("offers weeks, months and quarters, across a new year too", () => {
  expect(periods(NOW).map(p => periodTitle(p, NOW))).toEqual([expect.stringMatching(/^(21 Dec|Dec 21) to (27 Dec|Dec 27), so far$/), expect.stringMatching(/^(14 Dec|Dec 14) to (20 Dec|Dec 20)$/), "December, so far", "November", "October to December, so far", "July to September"]);
  expect(periods(new Date(2027, 0, 5).getTime()).find(p => p.id === "lastQuarter")).toMatchObject({ start: at(10, 1, 0), end: new Date(2027, 0, 1).getTime() });
});

it("puts together what the check-ins, the goals and the highlights of those days say, without names", () => {
  const p = make("week");
  expect([p.title, p.health, p.said?.text]).toEqual(["Launch", "at_risk", "Of 2 people, 1 said at risk in their latest check-in."]);
  expect(part(p, "goals")?.goals).toEqual([expect.objectContaining({ title: "Finish the sign-up", now: "55%", aim: "of 60%", moved: "Was 45% before", sure: "maybe", share: .75, who: "" })]);
  expect(p.parts.map(x => [x.title, x.lines.map(l => l.text)])).toEqual([["Goals", []], ["Highlights", ["Shipped the importer"]], ["Also finished", ["Wrote <b>help</b>", "Ran interviews"]], ["In the way", ["No keys"]], ["Up next", ["Plan the call"]]]);
  expect(pageText(p, "At risk")).not.toMatch(/Asha|Ben/);
  // A goal is told as it stood at the end of the days that were chosen.
  expect(part(make("lastMonth"), "goals")?.goals[0]).toMatchObject({ now: "45%", moved: "Was 40% before", sure: "likely" });
  expect(part(make("month", { ...NEW, names: true }), "done")?.lines[0]?.note).toBe("Asha");
});

it("keeps what was changed by the line, leaves out what was taken off, and says what it does not show", () => {
  const draft: Draft = { ...NEW, title: "Launch news", opening: " We are close. ", health: "on_track", off: ["blockers"], lines: { [lineKey("done", "ran interviews")]: "Spoke with ten customers", [lineKey("next", "Plan the call")]: null, "health:said": null } }, p = make("week", draft);
  expect([p.title, p.opening, p.health, p.said]).toEqual(["Launch news", "We are close.", "on_track", null]);
  expect(part(p, "done")?.lines.map(l => [l.text, l.changed])).toEqual([["Wrote <b>help</b>", false], ["Spoke with ten customers", true]]);
  expect([part(p, "blockers"), p.has.includes("blockers"), part(p, "next")?.out.length]).toEqual([undefined, true, 1]);
  const text = pageText(p, "On track");
  expect(text).toContain("Launch news\n");
  expect(text).not.toMatch(/No keys|Plan the call|Up next/);
  const many = [post("m", "ben", at(12, 22), body(Array.from({ length: 20 }, (_, i) => `- Thing ${i}`).join("\n")))];
  expect(part(make("week", NEW, many), "done")).toMatchObject({ hidden: 20 - LINES_FIRST });
  expect(part(make("week", { ...NEW, all: ["done"] }, many), "done")?.lines).toHaveLength(20);
  expect(fileName({ ...p, title: "A/B: what?" })).toMatch(/^A B what , .*\.html$/);
});

it("reads back only what it wrote", () => {
  expect(readDraft({ lines: { a: "x", b: null, c: 3 }, off: ["goals", "odd"], names: "yes", health: "fine", title: 4 })).toEqual({ lines: { a: "x", b: null }, off: ["goals"], all: [], names: false });
  for (const odd of [null, "x", 3]) expect(readDraft(odd)).toEqual(NEW);
});

it("sends the page without what is there to change it, and what people wrote stays words", () => {
  const el = document.createElement("article");
  el.className = "sp";
  el.innerHTML = `<h1><button type="button" class="share-press" title="Name" onclick="x()">Launch</button></h1><p data-only-here=""><button>Add words</button></p><section data-part="done"><ul class="sp-lines"><li id="k"></li></ul></section><span class="sp-bar"><i style="width:50%"></i></span>`;
  el.querySelector("li")!.textContent = "<img src=x onerror=alert(1)>";
  const paper = paperOf(el), file = paperFile({ ...make("week"), title: "</title><script>" }, paper, "en");
  expect(paper).toBe('<article class="sp"><h1><span>Launch</span></h1><section data-part="done"><ul class="sp-lines"><li>&lt;img src=x onerror=alert(1)&gt;</li></ul></section><span class="sp-bar"><i style="width:50%"></i></span></article>');
  expect(file).toContain("&lt;/title&gt;&lt;script&gt;");
  expect(file).not.toMatch(/<script|<img|https?:/);
  expect(file).toContain("default-src 'none'");
  expect(paperPaste(paper)).toBe("<article><h1><span>Launch</span></h1><section><ul><li>&lt;img src=x onerror=alert(1)&gt;</li></ul></section></article>");
  expect(el.querySelector("button")).not.toBeNull();
});
