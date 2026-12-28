// Keep a PDF's dates (Labs: `labsKeepDates`), the rules: what is kept, the words for a date, and what Schedule is given, through
// the real worker and held to the parser Schedule reads it with.
import { ownActs, parseDatesList, type DatesList } from "@mini/sdk/dates";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { comingLine, labelOf } from "../src/dates/label";
import { DATE_TASK, dateId, dateItems, datesKey, dayOf, dayText, isDateId, LIMITS, moveBack, moveDates, NONE, patched, readDates, withDate, withoutDate, writeDates, type Kept, type KeptDate } from "../src/dates/model";
import { findFacts } from "../src/labs/facts";
import worker from "../src/worker";
import { modelOf, must } from "./labs-kit";

const TODAY = must(dayOf("2026-12-24"));
const kept = (n: number, day: string, over: Partial<KeptDate> = {}): KeptDate => ({
  id: `d${String(n).padStart(10, "0")}`, path: "legal/private plans/lease.pdf", pdf: "Tenancy agreement", page: 3, quote: "The notice period ends on 31 March 2027.", mark: [26, 39], nth: 0, day, label: "Notice period ends", at: n, ...over,
});
const of = (...items: KeptDate[]): Kept => ({ told: true, items });

describe("the words for a date", () => {
  const said = (sentence: string, date = "31 March 2027") => { const i = sentence.indexOf(date); return labelOf(sentence, [i, i + date.length]); };
  it.each([
    ["The notice period ends on 31 March 2027.", "Notice period ends"],
    ["4.2 The notice period ends on Wednesday, 31 March 2027, at noon.", "Notice period ends"],
    ["On 31 March 2027 the lease ends and the keys are returned.", "Lease ends and the keys are returned"],
    ["If the Tenant wishes to leave, the Tenant must give notice by 31 March 2027.", "Tenant must give notice"],
    ["Renewal date | 31 March 2027", "Renewal date"],
    ["Renewal date: 31 March 2027", "Renewal date"],
    ["Send the report to Asha by 31 March 2027.", "Send the report to Asha"],
    ["The offer is valid until 31 March 2027.", "Last day the offer is valid"],
    ["You may cancel before 31 March 2027.", "You may cancel before this day"],
    ["Rent is due on 31 March 2027.", "Rent is due"],
    ["31 March 2027", "Date to remember"],
    ["Der Vertrag endet am 31 March 2027.", "Der Vertrag endet am"],
  ])("%s", (sentence, label) => { expect(said(sentence)).toBe(label); });
  it("leaves amounts and contact details out, as a calendar is often on a shared screen", () => {
    expect(said("Pay the balance of ₹50,000 by 31 March 2027.")).toBe("Pay the balance");
    expect(said("Write to asha@example.com by 31 March 2027.")).toBe("Write");
  });
  it("is one short line whatever the sentence", () => {
    const label = said(`${"The Supplier shall, without delay and at its own cost, carry out every one of the works listed ".repeat(3)}by 31 March 2027.`);
    expect(label.length).toBeLessThanOrEqual(LIMITS.label);
    expect(label).toMatch(/^\p{Lu}/u);
  });
});

describe("the start screen's line", () => {
  const line = (...items: KeptDate[]) => comingLine(of(...items), TODAY)?.words;
  it("is the next date of the week ahead, in one sentence", () => {
    expect(line(kept(1, "2026-12-30", { label: "Rent due" }), kept(2, "2026-12-27"))).toBe("Tenancy agreement: notice period ends in 3 days");
    expect(line(kept(1, "2026-12-24"))).toBe("Tenancy agreement: notice period ends today");
    expect(line(kept(1, "2026-12-25", { label: "Asha’s visa ends" }))).toBe("Tenancy agreement: Asha’s visa ends tomorrow");
    expect(line(kept(1, "2026-12-31"))).toBe("Tenancy agreement: notice period ends in 7 days");
  });
  it("is nothing for what is further off, past or done", () => {
    expect(line(kept(1, "2027-01-01"), kept(2, "2026-12-23"), kept(3, "2026-12-26", { done: true }))).toBeUndefined();
  });
});

describe("what is kept", () => {
  it("is read back one by one, and a bad one is left out, never the lot", () => {
    const good = kept(1, "2027-03-31", { week: true });
    const raw = { v: 1, told: true, items: [good, null, { ...good, id: "x" }, { ...good, id: "d0000000002", day: "2027-02-30" }, { ...good, id: "d0000000003", path: "../out.pdf" }, { ...good, id: "d0000000004", mark: [5, 900] }, { ...good, id: "d0000000005", label: " \u0007 " }, good] };
    expect(readDates(raw)).toEqual({ told: true, items: [good] });
    for (const odd of [null, 3, [], { v: 2, items: [good] }, { v: 1, items: "x" }]) expect(readDates(odd)).toBe(NONE);
    expect(readDates(writeDates(of(good)))).toEqual(of(good));
    expect(isDateId(dateId())).toBe(true);
  });
  it("is one a day and PDF, bounded: the longest past goes first, and a full list of days ahead takes no more", () => {
    const k = of(kept(1, "2027-03-31"));
    expect(withDate(k, kept(2, "2027-03-31"), TODAY)).toBe(k);
    const past = Array.from({ length: LIMITS.dates }, (_, i) => kept(i, dayText(TODAY - 1 - i))), full = must(withDate(of(...past), kept(900, "2027-05-01"), TODAY));
    expect(full.items).toHaveLength(LIMITS.dates);
    expect(full.items.some((d) => d.id === past.at(-1)?.id)).toBe(false);
    expect(withDate(of(...past.map((d, i) => ({ ...d, day: dayText(TODAY + i) }))), kept(900, "2028-05-01"), TODAY)).toBeNull();
  });
  it("is changed in place, let go of and put back where it was", () => {
    const [a, b, c] = [kept(1, "2027-01-01"), kept(2, "2027-02-01"), kept(3, "2027-03-01")], k = of(a, b, c);
    expect(patched(k, b.id, { label: "  Pay \n rent " }).items[1]?.label).toBe("Pay rent");
    expect(patched(k, b.id, { label: " " })).toBe(k);
    expect(patched(k, "d0000000009", { done: true })).toBe(k);
    const ticked = patched(patched(k, b.id, { done: true, week: true }), b.id, { week: false });
    expect(ticked.items[1]).toEqual({ ...b, done: true });
    expect(withDate(withoutDate(k, b.id), b, TODAY, 1)).toEqual(k);
  });
  it("goes along to a file's new path, where a day that is kept there stays as it is, and back", () => {
    const [a, b, c] = [kept(1, "2027-01-01"), kept(2, "2027-02-01"), kept(3, "2027-02-01", { path: "new.pdf", label: "Theirs" })], k = of(a, b, c);
    const moved = must(moveDates(k, a.path, "new.pdf"));
    expect(moved.items).toEqual([{ ...a, path: "new.pdf" }, c]);
    expect(moveDates(k, "none.pdf", "new.pdf")).toBeNull();
    // Changed at the new path meanwhile: Undo keeps the change.
    expect(moveBack(patched(moved, a.id, { label: "Mine now" }), [a, b]).items).toEqual([c, { ...a, label: "Mine now" }, b]);
  });
});

it("a row says its day only when it is one certain day", async () => {
  const facts = await findFacts(modelOf(["Due by 31 March 2027.", "Reviewed in March 2028.", "Pay within 30 days of receipt.", "Signed 03/04/2026.", "Issued on 1 May 2020."]), TODAY);
  expect(facts.groups.dates.map((f) => [f.value, f.day === undefined ? null : dayText(f.day)])).toEqual([["31 March 2027", "2027-03-31"], ["March 2028", null], ["Within 30 days of receipt", null], ["03/04/2026", null], ["1 May 2020", "2020-05-01"]]);
});

describe("what Schedule is given", () => {
  const SCHEDULE = { actor: { kind: "app" as const, appId: "dev.mini.schedule" } };
  let host: ReturnType<typeof createTestHost>, restore: () => void;
  const start = (settings: Record<string, unknown>) => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), settings }); restore = host.clock.install(); };
  beforeEach(() => start({ labsKeepDates: true }));
  afterEach(() => restore());
  const list = async (from: string, to: string, who: object = SCHEDULE) => {
    const out = await host.run(worker, "reader.dates.list.v1", { from, to }, who) as DatesList;
    // Nothing is dropped or cut at Schedule's own boundary.
    expect(parseDatesList(out)).toEqual(out);
    return out.dates;
  };
  const put = (...items: KeptDate[]) => { host.kv.set(datesKey("local:ws_1"), writeDates(of(...items))); };

  it("is each date ahead by the person's words and the PDF's title, never where the file is", async () => {
    put(kept(1, "2027-03-31", { week: true }), kept(2, "2026-12-01"), kept(3, "2027-01-05", { done: true }), kept(4, "2026-12-26", { week: true, label: "Rent" }));
    const out = await list("2026-12-01", "2027-12-31"), open = { view: "main", params: { task: `${DATE_TASK}d0000000001` } }, done = { label: "Mark done", said: "Marked done", action: "reader.dates.done.v1", input: { id: "d0000000001" } };
    expect(out.map((d) => [d.day, d.title, d.detail])).toEqual([["2026-12-26", "Rent", "Tenancy agreement"], ["2027-03-24", "A week left: Notice period ends", "Tenancy agreement"], ["2027-03-31", "Notice period ends", "Tenancy agreement"]]);
    expect(out[2]).toEqual({ id: "d0000000001", title: "Notice period ends", day: "2027-03-31", detail: "Tenancy agreement", open, done });
    expect(out[1]).toMatchObject({ id: "d0000000001/week", open });
    expect(JSON.stringify(out)).not.toMatch(/legal|private|\.pdf|page|quote/);
    expect(await list("2027-03-25", "2027-03-31")).toHaveLength(1);
  });
  it("is for Schedule and the person, not another app and not an assistant, whoever it works for", async () => {
    put(kept(1, "2027-03-31"));
    for (const who of [{ actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { ...SCHEDULE, task: "run_1" }]) {
      await expect(list("2026-12-01", "2027-12-31", who)).rejects.toThrow("only for the person and their Schedule");
      await expect(host.run(worker, "reader.dates.done.v1", { id: "d0000000001" }, who as never)).rejects.toThrow("only for the person and their Schedule");
    }
    expect(await list("2026-12-01", "2027-12-31", { actor: { kind: "user" } })).toHaveLength(1);
    await expect(list("2027-12-31", "2026-12-01")).rejects.toThrow("Give from and to");
    expect(manifest.provides).toContainEqual({ id: "dates.items", version: "1.0.0" });
  });
  it("is nothing with the switch off, whatever was kept, and nothing can be ticked off", async () => {
    restore();
    start({ labsKeyFacts: true });
    put(kept(1, "2027-03-31"));
    expect(await list("2026-12-01", "2027-12-31")).toEqual([]);
    await expect(host.run(worker, "reader.dates.done.v1", { id: "d0000000001" }, SCHEDULE)).rejects.toThrow("does not keep that date");
  });
  it("is ticked off there and taken back, by an action of the Reader's own that Schedule may run", async () => {
    put(kept(1, "2027-03-31", { week: true }), kept(2, "2027-04-01"));
    const before = await list("2026-12-01", "2027-12-31"), done = before.find((d) => d.day === "2027-03-31")?.done, act = must(done && "action" in done ? done : null);
    expect(ownActs(manifest.actions.map((a) => ({ ...a, appId: manifest.id })), manifest.id).has(act.action)).toBe(true);
    const { undo } = await host.run(worker, act.action as "reader.dates.done.v1", act.input as never, SCHEDULE) as { undo: { action: "reader.dates.done.v1"; input: never } };
    expect((await list("2026-12-01", "2027-12-31")).map((d) => d.day)).toEqual(["2027-04-01"]);
    await host.run(worker, undo.action, undo.input, SCHEDULE);
    expect(await list("2026-12-01", "2027-12-31")).toEqual(before);
    await expect(host.run(worker, "reader.dates.done.v1", { id: "d0000000009" }, SCHEDULE)).rejects.toThrow("does not keep that date");
  });
});

it("dateItems never names a passed day", () => { expect(dateItems(of(kept(1, "2026-12-23"), kept(2, "2026-12-24")), TODAY).map((d) => d.day)).toEqual(["2026-12-24"]); });
