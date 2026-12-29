import { describe, expect, it } from "vitest";
import { declaredKinds, type Declared } from "./appRecordsModel";
import { made } from "./appRecordsFixture";
import { changesIn, dueFieldOf, endOf, isQuiet, madeCounts, madeLines, madeMark, madeWeek, unclear } from "./madeWeek";

/** Thursday 24 December 2026, noon. Its Monday is the 21st. */
const at = (d: number, h = 10) => new Date(2026, 11, d, h).getTime(), NOW = at(24, 12), WEEK = "2026-12-21";
const OF = declaredKinds("local.repairs", "Repair desk", made())[0];
const entry = (id: string, value: Record<string, unknown>, changed = value.createdAt as number) => ({ id, value: { status: "New", createdAt: at(10), ...value }, seq: 1, by: "u", at: changed ?? at(10) });
const names = (w: { added: { name: string }[]; finished: { name: string }[]; late: { name: string }[] }) => [w.added, w.finished, w.late].map((x) => x.map((r) => r.name));
const kind = (fields: Declared["kind"]["fields"], more: Partial<Declared["kind"]> = {}) => ({ ...OF.kind, fields, ...more });
const f = (name: string, type: string, options?: string[]) => ({ name, words: name, type, ...(options ? { options } : {}) }) as Declared["kind"]["fields"][number];

describe("a week in a made app", () => {
  it("tells what was added, finished and is late, and leaves out the app's own examples", () => {
    const all = [
      entry("r1", { name: "Printer", createdAt: at(22) }), entry("r2", { name: "Lamp", createdAt: at(18) }), entry("r3", { name: "Sample", createdAt: at(22), demo: true }),
      entry("r4", { name: "Door", status: "Done" }, at(23)), entry("r5", { name: "Sink", status: "Done" }, at(20)),
      entry("r6", { name: "Fan", due: "2026-12-23" }), entry("r7", { name: "Tap", due: "2026-12-24" }), entry("r8", { name: "Roof", due: "2026-12-01", status: "Done" }, at(2)),
    ];
    const w = madeWeek(OF, all, null, WEEK, NOW);
    expect(names(w)).toEqual([["Printer"], ["Door"], ["Fan"]]);
    expect(w.late[0].due).toBe("2026-12-23");
    expect(isQuiet(madeWeek(OF, all.slice(1, 3), null, WEEK, NOW))).toBe(true);
  });
  it("asks what was before only of those that are over and changed since, and goes by it", () => {
    const all = [entry("r1", { name: "Door", status: "Done" }, at(24)), entry("r2", { name: "Sink", status: "Done" }, at(24)), entry("r3", { name: "New one", status: "Done", createdAt: at(22) }, at(22)), entry("r4", { name: "Open" }, at(24)), entry("r5", { name: "Old", status: "Done" }, at(2))];
    expect([...unclear(OF, all, WEEK)]).toEqual(["r1", "r2", "r3"]);
    const change = (id: string, d: number, before: string | null, after: string) => ({ id, at: at(d), before: before && { name: "x", status: before }, after: { name: "x", status: after } });
    // The sink was done long before and only got a note this week. The new one was put in as finished, so it ended then.
    const past = [change("r1", 24, "Done", "Done"), change("r2", 24, "Done", "Done"), change("r1", 22, "Doing", "Done"), change("r3", 22, null, "Done"), change("r2", 15, "New", "Done")];
    expect(names(madeWeek(OF, all, past, WEEK, NOW))).toEqual([["New one"], ["Door", "New one"], []]);
  });
  it("has what is archived among the finished, and never as late", () => {
    const old = { "~:old": { at: at(23), by: "Kim" } };
    const all = [entry("r1", { name: "Door", status: "Done", ...old }, at(22)), entry("r2", { name: "Fan", due: "2026-12-15", createdAt: at(10), ...old })];
    expect(names(madeWeek(OF, all, null, WEEK, NOW))).toEqual([[], ["Door"], []]);
  });
  it("tells a week that is over as it ended, also when the work is finished by now", () => {
    const all = [entry("r1", { name: "Door", status: "Done", due: "2026-12-17" }, at(23)), entry("r2", { name: "Fan", due: "2026-12-22" }), entry("r3", { name: "Later", due: "2026-12-15", createdAt: at(22) })];
    expect(names(madeWeek(OF, all, null, "2026-12-14", NOW))).toEqual([[], [], ["Door"]]);
    expect(names(madeWeek(OF, all, null, WEEK, NOW))).toEqual([["Later"], ["Door"], ["Later", "Fan"]]);
  });
  it("knows an end by its status, a tick or the day something came back, and what was dropped is not late", () => {
    const status = endOf(kind([f("status", "choice", ["Open", "Won", "Cancelled"])]));
    expect(["Open", "Won", "Cancelled"].map((s) => status?.({ status: s }) ?? null)).toEqual([null, "done", "dropped"]);
    expect(endOf(kind([f("done", "yesno")]))?.({ done: true })).toBe("done");
    expect(endOf(kind([f("returnedOn", "date")]))?.({ returnedOn: "2026-12-02" })).toBe("done");
    // A list with no end to it has nothing finished and nothing late.
    const plain = { kind: kind([f("name", "text"), f("due", "date")]) };
    expect(names(madeWeek(plain, [entry("r1", { name: "Milk", due: "2026-12-01", createdAt: at(22) })], null, WEEK, NOW))).toEqual([["Milk"], [], []]);
  });
  it("takes a date for a due date only when its name says so", () => {
    const due = (...n: string[]) => dueFieldOf(kind(n.map((x) => f(x, "date"))));
    expect([due("due"), due("dueBack"), due("nextContact", "deadline"), due("followUp"), due("lastContact"), due("requestedBy", "startsOn"), due("birthday")]).toEqual(["due", "dueBack", "deadline", "followUp", null, null, null]);
    // The same dates Mini reminds people of, but not those on which something only ends.
    expect([due("nextOn", "assignedOn"), due("takenBy"), due("expiresOn"), due("endsOn", "dueOn"), due("closedBy")]).toEqual(["nextOn", null, null, "dueOn", null]);
  });
  it("knows late, finished and called off in an app in another language, and by the word an option was called before", () => {
    const de = kind([f("name", "text"), f("stand", "choice", ["Neu", "Erledigt", "Storniert"]), f("faellig", "date")]);
    expect(dueFieldOf(de)).toBe("faellig");
    expect(["Neu", "Erledigt", "Storniert"].map((stand) => endOf(de)?.({ stand }) ?? null)).toEqual([null, "done", "dropped"]);
    const own = kind([{ ...f("status", "choice", ["Open", "Wrapped up"]), was: { Done: "Wrapped up" } }]);
    expect(["Open", "Wrapped up"].map((status) => endOf(own)?.({ status }) ?? null)).toEqual([null, "done"]);
  });
  it("says it in words, some names of many", () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, name: `N${i}` })), w = { added: some(1), finished: some(5), late: [{ id: "x", name: "Fan", due: "2026-12-23" }] };
    expect(madeCounts(OF.kind, w)).toBe("1 repair added, 5 finished, 1 late");
    expect(madeLines(OF.kind, w, 3, (d) => d)).toEqual([{ key: "added", says: "1 repair added", names: "N0", more: 0 }, { key: "finished", says: "5 repairs finished", names: "N0, N1, N2", more: 2 }, { key: "late", says: "1 repair late", names: "Fan (was due 2026-12-23)", more: 0 }]);
  });
  it("marks an app without its name, another way each week, and reads nothing from what is not in shape", () => {
    const of = { app: "local.repairs", key: "k3y1" }, mark = madeMark("w1", WEEK, of);
    expect(mark).toMatch(/^[0-9a-f]{16}$/);
    expect(new Set([mark, madeMark("w1", "2026-12-14", of), madeMark("w2", WEEK, of), madeMark("w1", WEEK, { ...of, key: "other" })]).size).toBe(4);
    expect(changesIn({ changes: [1, { id: "a" }, { id: "a", at: 5, before: null, after: {} }], before: "x" })).toEqual({ changes: [{ id: "a", at: 5, before: null, after: {} }] });
    expect(madeWeek(OF, [{ id: "r1", value: "junk", seq: 1, by: "u", at: 1 }, entry("r2", { name: "", createdAt: at(22) })], null, WEEK, NOW).added).toEqual([{ id: "r2", name: "A repair without a name" }]);
  });
});
