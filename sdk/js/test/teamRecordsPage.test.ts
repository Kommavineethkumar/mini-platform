// The store a built app's page works over (apps/builder/src/core/app/records.ts): its own while records are private, the
// team's once they are shared, with nothing for the app to do.
import { describe, expect, it, vi } from "vitest";
import { pageStore, type PageRecord, type PageStore } from "../src/teamRecordsPage";
import type { RecordRow, RecordStore, TeamRecords, TeamState } from "../src/teamRecords";
import { tick } from "./harness";

const lead = (id: string, name: string, at = 5): PageRecord => ({ id, name, createdAt: 1, updatedAt: at });
function setup(rows: RecordRow[] = []) {
  const kept = new Map<string, PageRecord>([["mine", lead("mine", "Mine")]]);
  let ownTell: (t?: string, id?: string, r?: unknown) => void = () => {};
  const own: PageStore = { load: async () => [...kept.values()], put: (_t, r) => { kept.set(r.id, r); }, drop: (_t, id) => { kept.delete(id); }, flush: vi.fn(async () => {}), watch: (fn) => { ownTell = fn; } };
  const shared = new Map(rows.map((r) => [r.id, r])), subs = new Set<() => void>();
  const calls: { op: string; id: string; value?: unknown; base?: unknown }[] = [];
  let refuse = "";
  const store: RecordStore = {
    load: async () => [...shared.values()], readOnly: false,
    set: async (id, value, base) => { calls.push({ op: "set", id, value, base }); if (refuse) throw new Error(refuse); shared.set(id, { id, value, at: 9 }); },
    remove: async (id) => { calls.push({ op: "del", id }); if (refuse) throw new Error(refuse); shared.delete(id); },
    subscribe: (cb) => { subs.add(cb); return () => subs.delete(cb); },
  };
  const state = { using: "mine" as TeamState["using"] }, say = vi.fn();
  const team = { state: () => state, store: () => store, say } as unknown as TeamRecords;
  return { page: pageStore(own, team, ["leads"]), kept, shared, calls, say, own: () => ownTell, change: () => subs.forEach((cb) => { cb(); }), use: (u: TeamState["using"]) => { state.using = u; }, refuse: (m: string) => { refuse = m; } };
}

describe("the page's store", () => {
  it("is the app's own until records are shared, and nothing goes to the team", async () => {
    const s = setup();
    s.page.put("leads", lead("a", "Acme"));
    s.page.drop("leads", "mine");
    expect([...s.kept.keys()]).toEqual(["a"]);
    expect(await s.page.load("leads")).toEqual([lead("a", "Acme")]);
    expect(s.calls).toEqual([]);
  });

  it("then is the team's: a record goes out without its id and time, and comes back with them", async () => {
    const s = setup([{ id: "t", value: { name: "Team", createdAt: 1 }, at: 7 }]);
    s.use("team");
    expect(await s.page.load("leads")).toEqual([{ id: "t", name: "Team", createdAt: 1, updatedAt: 7 }]);
    s.page.put("leads", { ...lead("t", "Team B", 99) });
    s.page.put("leads", { ...lead("t", "Team C", 100) });
    expect(s.calls).toEqual([
      { op: "set", id: "t", value: { name: "Team B", createdAt: 1 }, base: { name: "Team", createdAt: 1 } },
      { op: "set", id: "t", value: { name: "Team C", createdAt: 1 }, base: { name: "Team B", createdAt: 1 } },
    ]);
    s.page.drop("leads", "t");
    expect([...s.kept.keys()]).toEqual(["mine"]);
  });

  it("a change that did not hold is said, and the page reads again what is there", async () => {
    const s = setup();
    s.use("team");
    const look = vi.fn();
    s.page.watch(look);
    s.refuse("You can look at these records but not change them.");
    s.page.put("leads", lead("a", "Acme"));
    await tick();
    expect(s.say).toHaveBeenCalledWith("You can look at these records but not change them.");
    expect(look).toHaveBeenCalledWith();
    expect(await s.page.load("leads")).toEqual([]);
  });

  it("hears the team while shared and its own store while private, never both", async () => {
    const s = setup(), look = vi.fn();
    s.page.watch(look);
    s.own()("leads", "mine", lead("mine", "New"));
    expect(look.mock.calls).toEqual([["leads", "mine", lead("mine", "New")]]);
    s.use("team"); look.mockClear();
    s.own()("leads", "mine", null);
    expect(look).not.toHaveBeenCalled();
    s.change(); s.change();
    await tick();
    expect(look.mock.calls).toEqual([[]]);
  });
});
