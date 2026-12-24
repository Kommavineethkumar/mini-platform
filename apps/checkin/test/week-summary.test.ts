// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { clearedId, helpId, wayKey, type WayEntry } from "../src/openBlockers";
import { postSummary } from "../src/postSummary";
import type { Client } from "../src/service";
import type { Update } from "../src/core";
import { summaryHealth, summaryNotes, summaryOf, summaryText, weeksBack, type SummaryInput } from "../src/weekSummary";
import { weekStart } from "../src/weeks";
import { isAutomatic } from "../src/checkinBody";
import { body, local, post, SHARED } from "./labsHarness";

// 14 December 2026 is a Monday.
const at = (d: number, h = 9) => local(2026, 12, d, h), NOW = at(17, 15);
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, cy = { id: "u3", name: "Cy" }, me = { id: "me1", name: "Me" };
const people = [asha, ben, cy, me, { id: "u4", name: "Dana" }, { id: "o1", name: "Operator", admin: true as const }];
const cleared = (who: string, words: string, when: number): WayEntry => ({ id: clearedId(wayKey(who, words)), value: { kind: "cleared", who, words, name: "" }, seq: 1, by: who, at: when });
const helps = (who: string, words: string, by: string, name: string, when: number): WayEntry => ({ id: helpId(wayKey(who, words), by), value: { kind: "help", who, words, name }, seq: 1, by, at: when });
const sum = (feed: Update[], o: Partial<SummaryInput> = {}) => summaryOf({ feed, back: 0, now: NOW, me: "me1", people, entries: [], nameOf: () => undefined, ...o });

it("puts the week together in the people’s own words, each line with its names, and says who has not checked in", () => {
  const feed = [
    post("c1", at(16), body("- Pricing copy\n- Login page", "- Launch mail", "- Budget"), cy),
    post("b1", at(15), body("- login page.", "- Search", "- API keys\n  - Dana has them\n- Legal"), ben),
    post("m1", at(14), body("- Plan", "", ""), me),
    post("a0", at(10), body("- Last week", "", "- Old thing"), asha),
  ];
  const s = sum(feed, { entries: [cleared("u2", "legal", at(16)), helps("u2", "api keys", "u3", "Cy", at(16)), helps("u2", "api keys", "me1", "Me", at(16, 10))] });
  expect(summaryText(s).split("\n").slice(1)).toEqual(["",
    "Completed", "- login page. (Ben and Cy)", "- Pricing copy (Cy)", "- Plan (Me)", "",
    "Up next", "- Search (Ben)", "- Launch mail (Cy)", "",
    "In the way", "- API keys (Ben). Cy and Me are helping", "  - Dana has them", "- Budget (Cy)", "",
    "Not checked in yet", "- Asha", "- Dana"]);
  expect(summaryText(s)).toMatch(/^Summary of the check-ins, .*2026, so far\n/);
  expect(summaryText(s)).not.toContain("Operator");
});

it("goes by each person’s latest check-in of the week for what is coming up and in the way", () => {
  const s = sum([post("b2", at(16), body("- Search", "- Docs", ""), ben), post("b1", at(14), body("", "- Search\n- Dropped", "- API keys"), ben)]);
  expect([s.done.map(l => l.text), s.next.map(l => l.text), s.blockers]).toEqual([["Search"], ["Docs"], []]);
});

it("sums up a week that is over, whoever has checked in since", () => {
  const feed = [post("a1", at(15), body("- New", "", ""), asha), post("b0", at(10), body("- Old", "", "- API keys"), ben)];
  const s = sum(feed, { back: 1, entries: [helps("u2", "api keys", "u3", "Cy", at(11))] });
  expect(summaryText(s)).toContain("- API keys (Ben). Cy is helping");
  expect(summaryText(s)).toContain("Did not check in\n- Asha\n- Cy\n- Dana\n- Me");
  expect(summaryText(s)).not.toContain("New");
  expect(weeksBack(weekStart(NOW, -3), NOW)).toBe(3);
});

it("does not wait for who was away all week", () => {
  const all = sum([post("b", at(15), body("- Demo", "", ""), ben)]).missing ?? [];
  expect(all).toContain("Asha");
  expect(sum([post("b", at(15), body("- Demo", "", ""), ben)], { off: new Set(["u1", "u2"]) }).missing).toEqual(all.filter(n => n !== "Asha"));
});

it("names nobody as missing while that is not certain, and says why", () => {
  const feed = [post("x", at(15), body("- Demo", "", "- API keys"), { name: "Someone" }), post("o", at(15), "Free words", ben)];
  const s = sum(feed);
  expect(s.missing).toBeNull();
  expect(summaryNotes(s, true, true)).toEqual(["It is not certain who has not checked in, so nobody is listed.", "1 update in another form is not in it."]);
  expect(sum([post("b", at(15), body("", "", "- API keys"), ben)], { people: null }).missing).toBeNull();
  expect(summaryNotes(sum([post("b", at(15), body("", "", "- API keys"), ben)]), false, true)).toEqual(["Who is helping and what was cleared could not be read."]);
});

it("starts from the least good health of people’s latest words, and never counts a summary as a check-in", () => {
  const old = { ...post("s", at(16), "Anything", asha, "off_track"), title: "Summary of the check-ins, 7 Dec to 13 Dec 2026" };
  const feed = [old, post("b2", at(16), body("- A", "", ""), ben, "on_track"), post("b1", at(14), body("- B", "", ""), ben, "off_track"), post("c", at(15), body("- C", "", ""), cy, "at_risk")];
  const s = sum(feed);
  expect(isAutomatic(old)).toBe(true);
  expect([summaryHealth(feed, s), s.others, s.missing]).toEqual(["at_risk", 0, ["Asha", "Dana", "Me"]]);
});

const what = { title: "Summary of the check-ins, x", body: " Words \n", health: "on_track" as const };
const there = { id: "p1", title: what.title, body: "Words", health: "on_track" as const, createdAt: NOW, author: me };
const clientWith = (request: Client["request"]) => ({ request: vi.fn(request) }) as unknown as Client & { request: ReturnType<typeof vi.fn> };

it("posts once: an answer that was lost is looked up, a refusal says why, and what is not known is said to be not known", async () => {
  const ok = clientWith(async <T,>() => ({ update: there }) as T);
  expect(await postSummary(ok, SHARED, "me1", what, NOW, false)).toEqual({ update: there });
  expect(ok.request).toHaveBeenCalledWith("POST", "projects/p1/updates", { health: "on_track", title: what.title, body: "Words", syncProjectHealth: false });

  const lost = clientWith(async <T,>(method: string) => { if (method === "POST") throw new Error("timeout"); return { updates: [there] } as T; });
  expect(await postSummary(lost, SHARED, "me1", what, NOW, false)).toEqual({ update: there });

  const no = clientWith(async () => { throw Object.assign(new Error("You may only look here."), { code: "forbidden" }); });
  expect(await postSummary(no, SHARED, "me1", what, NOW, false)).toEqual({ why: "Nothing was posted. You may only look here.", unsure: false });
  expect(no.request).toHaveBeenCalledTimes(1);

  const down = clientWith(async () => { throw new Error("offline"); });
  expect(await postSummary(down, SHARED, "me1", what, NOW, false)).toMatchObject({ unsure: true });
  // Tried again: it was there after all, so nothing is sent.
  const back = clientWith(async <T,>() => ({ updates: [there] }) as T);
  expect(await postSummary(back, SHARED, "me1", what, NOW, true)).toEqual({ update: there });
  expect(back.request.mock.calls.map(c => c[0])).toEqual(["GET"]);
  expect(await postSummary(ok, SHARED, "me1", { ...what, body: "x".repeat(10_001) }, NOW, false)).toMatchObject({ unsure: false, why: expect.stringContaining("Nothing was posted") });
});
