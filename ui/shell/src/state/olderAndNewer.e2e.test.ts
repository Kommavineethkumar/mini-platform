// A team updates one by one, so a room that Mini's own window reads was also written by a window of before, or of later: docs/dev/TESTING.md,
// "Old and new Minis together". Skips itself unless MINI_E2E_OLDER is there.
import { expect, it } from "vitest";
import type * as Rules from "@mini/types/teamRules";
import type { CoreEntry } from "./coreRooms";
import { hasOlder, moduleOf, type Version } from "../../../../tools/e2e/two-people";

const rules = (v: Version) => moduleOf<typeof Rules>(v, "sdk/types/teamRules.ts"), day = 864e5, at = Date.now(), asha = { id: "ua", name: "Asha" };
const entry = (id: string, value: unknown, seq = 1): CoreEntry => ({ id, value, by: asha.id, at: at - seq, seq }) as CoreEntry;

it.skipIf(!hasOlder)("a rule about a row: a window from before shows it as a newer one, runs nothing for it, keeps all of it and does not take what it did for old", async () => {
  const now = await rules("newer"), was = await rules("older");
  const row = { when: { on: "row", table: { id: "deals", name: "Deals" }, where: { id: "stage", name: "Stage", is: "Won" } }, does: [{ do: "task", title: "Send the contract", to: "who" }] } as Rules.RuleWords;
  const all = [entry(now.ruleId("r1"), now.ruleValue({ ...row, on: true, by: asha, pos: 1 })), entry(now.ruleId("r2"), now.ruleValue({ when: { on: "done" }, does: [{ do: "shelf" }], on: true, by: asha, pos: 2 }))];
  expect(now.rulesOf(all).map((r) => [r.when.on, r.newer])).toEqual([["row", undefined], ["done", undefined]]);
  const [seen, plain] = was.rulesOf(all);
  expect(seen).toMatchObject({ id: "r1", newer: true, does: [], value: all[0].value });
  expect(plain).toMatchObject({ when: { on: "done" }, does: [{ do: "shelf" }] });
  // What it did stands in the list of both, and neither clears it away the day after.
  const run = entry(now.runId("r1", "deals/r-1"), now.runValue({ rule: "r1", words: now.ruleWords(row), item: { app: "dev.mini.tables", key: "deals", title: "Acme" }, steps: [{ words: "Added a task", ok: true }], state: "done", day: "row", who: asha, at }), 3);
  for (const m of [now, was]) { expect(m.runsOf([run]).map((r) => [r.rule, r.state, r.steps.length])).toEqual([["r1", "done", 1]]); expect(m.oldRuns([run], at + day)).toEqual([]); }
});
it.skipIf(!hasOlder)("what a rule of before did, and every rule of before, is read by the window of today as it was", async () => {
  const now = await rules("newer"), was = await rules("older"), column = { id: "c1", name: "Doing" };
  const whens: Rules.When[] = [{ on: "done" }, { on: "added", label: "Client" }, { on: "moved", column }, { on: "given", to: asha }, { on: "late" }, { on: "still", column, days: 3 }, { on: "all", label: "Launch" }, { on: "reached" }, { on: "joined" }, { on: "kept", app: { id: "dev.mini.notes", name: "Notes" } }];
  const all = whens.map((when, pos) => entry(was.ruleId(`r${pos}`), was.ruleValue({ when, does: [when.on === "reached" ? { do: "look" } : { do: "say", text: "Please look", to: asha }], on: true, by: asha, pos }), pos + 1));
  expect(now.rulesOf(all)).toEqual(was.rulesOf(all));
  const runs = whens.map((_, i) => entry(was.runId(`r${i}`, "t1"), was.runValue({ rule: `r${i}`, words: "When a task is done, say so", item: { app: "dev.mini.teamboard", key: "t1", title: "Launch" }, steps: [{ words: "Said it", ok: true, back: { kind: "shelf" } }], state: i % 2 ? "done" : "doing", who: asha, at }), i + 1));
  expect(now.runsOf(runs)).toEqual(was.runsOf(runs));
  expect(now.runsOf(runs)).toHaveLength(whens.length);
});
