// @vitest-environment node
// An end kept as an hour alone goes by the clock its start is read on (src/core/app/ends.ts).
import { describe, expect, it } from "vitest";
import { endsBootSource, endsByStart } from "../src/core/app/ends";
import { openApp } from "./smokeRun";

type Row = { id: string; at: string; until?: unknown; note?: string };
function table(rows: Row[]) {
  const by = new Map(rows.map((r) => [r.id, Object.freeze(r)]));
  const put = (r: Row) => { by.set(r.id, Object.freeze(r)); return by.get(r.id) as Row; };
  return Object.freeze({
    all: () => [...by.values()], get: (id: string) => by.get(id) ?? null, count: () => by.size,
    update: (id: string, v: object) => put({ ...(by.get(id) as Row), ...v }),
    remove: (id: string) => { const r = by.get(id) ?? null; by.delete(id); return r; },
    restore: (r: unknown) => put(r as Row),
  });
}

describe("an end that is an hour alone", () => {
  // Written in India; read in London, five and a half hours before.
  const seen = (...rows: Row[]) => { const own = table(rows); return { own, mine: endsByStart(own, "until", "at", (id) => (id === "in" ? { at: "2027-01-05T14:30+05:30" } : null)) as unknown as typeof own }; };
  const india = { id: "in", at: "2027-01-05T09:00", until: "16:30" };
  it("is read on this clock, and one from here stays as it is", () => {
    const { mine } = seen(india, { id: "here", at: "2027-01-05T09:00", until: "16:30" });
    expect(mine.all().map((r) => r.until)).toEqual(["11:00", "16:30"]);
    expect(mine.count()).toBe(2);
  });
  it("goes back as it came, also when only the end or a word is changed", () => {
    const { own, mine } = seen(india);
    mine.update("in", { note: "Bring a knife" });
    expect(own.get("in")?.until).toBe("16:30");
    expect(mine.update("in", { until: "12:00" }).until).toBe("12:00");
    expect(own.get("in")?.until).toBe("17:30");
  });
  it("is on this clock from the change on when the start is put at another time", () => {
    const { own, mine } = seen(india);
    mine.update("in", { at: "2027-01-05T10:00" });
    expect(own.get("in")).toMatchObject({ at: "2027-01-05T10:00", until: "11:00" });
  });
  it("is the same after Undo of a deletion, and passes midnight", () => {
    const { own, mine } = seen({ ...india, until: "02:00" });
    const gone = mine.remove("in");
    expect(gone?.until).toBe("20:30");
    mine.restore(gone);
    expect(own.get("in")?.until).toBe("02:00");
  });
  it("leaves what is not an hour, and an empty end", () => {
    expect(seen({ ...india, until: "late" }).mine.get("in")?.until).toBe("late");
    expect(seen({ id: "in", at: india.at }).mine.get("in")).toEqual({ id: "in", at: india.at });
  });
  it("comes with a page that asks for it, and with no other", async () => {
    expect(endsBootSource("<script>mini.table('jobs')</script>")).toBe("");
    const { win, close } = await openApp(`<!doctype html><html><head><title>Jobs</title></head><body><main></main><script type="application/json" data-mini-tables>{"jobs":{"one":"job","title":"what","fields":{"what":"text!","at":"datetime","until":"text"}}}</script><script>const TABLES = { jobs: mini.table("jobs") }; TABLES.jobs = mini.ends?.("jobs", "until", "at") ?? 0; TABLES.jobs.add({ what: "Stalls", at: "2027-01-05T09:00", until: "10:00" }); window.said = TABLES.jobs.all().map((j) => j.until).join();</script></body></html>`, {});
    try { expect((win as unknown as { said: string }).said).toBe("10:00"); } finally { await close(); }
  });
});
