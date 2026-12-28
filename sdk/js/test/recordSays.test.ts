// What a made app says of its fields beside their kinds, as Mini's window reads it (sdk/types/recordSays.ts).
import { describe, expect, it } from "vitest";
import { misfit, optionsNow, readSays, startsWith } from "@mini/types/recordSays";
import { renamed } from "@mini/types/ruleRenamed";
import type { TableHere } from "@mini/types/ruleRecords";

const FIELDS = [{ name: "who", type: "text", words: "who" }, { name: "from", type: "date", words: "from" }, { name: "to", type: "date", words: "to" }, { name: "score", type: "number", words: "score" }, { name: "state", type: "choice", words: "state", options: ["Open", "Closed"] }];
const SAYS = {
  to: { checks: [{ op: ">=", to: { field: "from" } }] }, from: { checks: [{ op: ">=", to: { now: true } }], start: "in 7 days" },
  score: { checks: [{ op: ">=", to: { number: 1 } }, { op: "<=", to: { number: 5 } }], start: 3 }, state: { start: "Open", was: { Done: "Closed" } },
};
const NOW = new Date("2027-03-01T09:00:00");

describe("what an app says of its fields", () => {
  it("is read as it was said, and what is not of that shape is left out", () => {
    expect(readSays(SAYS, FIELDS)).toEqual(SAYS);
    expect(readSays({ who: { checks: [{ op: ">=", to: { number: 1 } }], start: 4 }, from: { start: "soon", checks: [{ op: "=", to: { now: true } }] }, score: { checks: [{ op: ">", to: { field: "gone" } }, { op: ">", to: { number: "9" } }] }, state: { start: "Maybe", was: { Open: "Closed", Old: "Gone" } }, other: { start: "x" }, constructor: { start: "x" } }, FIELDS)).toBeUndefined();
    for (const v of [null, [], "x", 4, { to: null }]) expect(readSays(v, FIELDS)).toBeUndefined();
  });
  it("starts a record, turns old options into today's, and says no in the form's own words", () => {
    const says = readSays(SAYS, FIELDS), no = (to: object, ...before: object[]) => misfit(says, FIELDS, to as never, before as never, NOW);
    expect(startsWith(says, FIELDS, NOW)).toEqual({ from: "2027-03-08", score: 3, state: "Open" });
    expect(optionsNow(says, { state: "Done", who: "Done" })).toEqual({ state: "Closed", who: "Done" });
    const same = { state: "Open" }; expect(optionsNow(says, same)).toBe(same);
    expect(no({ from: "2027-03-04", to: "2027-03-02" })).toBe("The to cannot be before the from.");
    expect(no({ from: "2027-02-04" })).toBe("The from cannot be before today.");
    expect(no({ score: 9 })).toBe("The score must be from 1 to 5.");
    // What was there already is in nobody's way, and what an Undo puts back neither.
    expect(no({ from: "2027-02-04", score: 9 }, { from: "2027-02-04" }, { score: 9 })).toBeNull();
    expect(misfit(undefined, FIELDS, { score: 9 }, [])).toBeNull();
  });
  it("a rule finds a field and an option by the names they had before", () => {
    const table: TableHere = { appId: "local.a", app: "A", table: "visits", one: "Visit", many: "Visits", title: "who", fields: FIELDS, moved: { state: ["status"] }, says: readSays(SAYS, FIELDS) } as never;
    const at = { app: { id: "local.a", name: "A" }, table: "visits", one: "Visit" };
    const rule = (field: string, value: string) => ({ when: { on: "record", ...at, is: "becomes", field, words: field, value }, does: [{ do: "set", ...at, field, words: field, value: "Open" }, { do: "record", ...at, fields: [{ field: "who", words: "who", value: "Jo" }, { field, words: field, value }] }] }) as unknown as Parameters<typeof renamed>[0];
    expect(renamed(rule("status", "Done"), [table])).toMatchObject({ when: { field: "state", words: "state", value: "Closed" }, does: [{ field: "state", value: "Open" }, { fields: [{ field: "who", value: "Jo" }, { field: "state", value: "Closed" }] }] });
    // Nothing moved, or the app is not here: the rule says what it said.
    for (const [r, tables] of [[rule("state", "Open"), [table]], [rule("status", "Done"), []]] as const) expect(renamed(r, tables)).toEqual(r);
  });
});
