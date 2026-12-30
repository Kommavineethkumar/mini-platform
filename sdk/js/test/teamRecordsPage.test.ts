// The store a built app's page works over (apps/builder/src/core/app/records.ts): its own while records are private, the
// team's once they are shared, with nothing for the app to do.
import { describe, expect, it, vi } from "vitest";
import { pageStore, privateSide, type Did, type PageRecord, type PageStore } from "../src/teamRecordsPage";
import type { RecordRow, RecordStore, TeamRecords, TeamState } from "../src/teamRecords";
import { tick } from "./harness";

const lead = (id: string, name: string, at = 5): PageRecord => ({ id, name, createdAt: 1, updatedAt: at });
function setup(rows: RecordRow[] = [], did?: Did, after?: Parameters<typeof pageStore>[6]) {
  const kept = new Map<string, PageRecord>([["mine", lead("mine", "Mine")]]);
  const before: PageRecord[] = [];
  let ownTell: (t?: string, id?: string, r?: unknown) => void = () => {};
  const own: PageStore = { load: async () => [...kept.values()], put: (_t, r, from) => { kept.set(r.id, r); if (from) before.push(from); }, drop: (_t, id) => { kept.delete(id); }, flush: vi.fn(async () => {}), watch: (fn) => { ownTell = fn; } };
  const shared = new Map(rows.map((r) => [r.id, r])), subs = new Set<() => void>();
  const calls: { op: string; id: string; value?: unknown; base?: unknown }[] = [];
  let refuse = "";
  const store: RecordStore = {
    load: async () => [...shared.values()], readOnly: false,
    set: async (id, value, base) => { calls.push({ op: "set", id, value, base }); if (refuse) throw new Error(refuse); shared.set(id, { id, value, at: 9 }); },
    remove: async (id) => { calls.push({ op: "del", id }); if (refuse) throw new Error(refuse); shared.delete(id); },
    subscribe: (cb) => { subs.add(cb); return () => subs.delete(cb); },
  };
  const there: { table: string; id: string }[] = [], names: { id: string; name: string }[] = [];
  const state = { using: "mine" as TeamState["using"], offline: false, readOnly: false, can: "edit" as TeamState["can"] }, states = new Set<() => void>(), say = vi.fn();
  const team = { state: () => state, onState: (cb: () => void) => { states.add(cb); return () => states.delete(cb); }, may: (what: string) => what === "add" || state.can !== "add", store: () => store, record: (t: string, id: string) => there.find((r) => r.table === t && r.id === id), say, checked: Promise.resolve(), people: () => names, sent: () => !state.offline, now: async (_t: string, id: string, value: unknown) => { calls.push({ op: value ? "now" : "now-del", id, value }); if (refuse) throw new Error(refuse); }, me: () => ({ id: "usr_sam", name: "Sam" }) } as unknown as TeamRecords;
  return { names, state, level: (can: TeamState["can"]) => { state.can = can; for (const cb of states) cb(); }, page: pageStore(own, team, ["leads"], did, undefined, undefined, after), team, kept, before, shared, calls, say, own: () => ownTell, change: () => subs.forEach((cb) => { cb(); }), use: (u: TeamState["using"], offline = false) => { state.using = u; state.offline = offline; }, refuse: (m: string) => { refuse = m; }, theirs: (table: string, id: string) => { there.push({ table, id }); } };
}

describe("the page's store", () => {
  it("says what a shared record was and is once a change by hand is kept, and nothing of private ones or one that was refused", async () => {
    const after = vi.fn(), s = setup([{ id: "a", value: { name: "Acme", createdAt: 1 }, at: 1 }], undefined, after);
    s.page.put("leads", lead("mine", "Mine 2"));
    s.use("team"); await s.page.load("leads");
    s.page.put("leads", { ...lead("a", "Acme"), owner: "Ben" }); await tick();
    expect(after.mock.calls).toEqual([[{ table: "leads", id: "a" }, { name: "Acme", createdAt: 1 }, { name: "Acme", createdAt: 1, owner: "Ben" }]]);
    s.refuse("No."); s.page.put("leads", { ...lead("a", "Acme"), owner: "Lee" }); await tick();
    expect(after).toHaveBeenCalledOnce();
  });
  it("keeps the record that comes after another where the rest are, and is content with the one a teammate made first", async () => {
    const s = setup();
    await s.page.follow!("leads", lead("a_r2", "Next"));
    expect([s.kept.get("a_r2"), s.calls]).toEqual([lead("a_r2", "Next"), []]);
    s.use("team"); await s.page.load("leads");
    await s.page.follow!("leads", lead("t_r2", "Next"));
    expect(s.calls).toEqual([{ op: "set", id: "t_r2", value: { name: "Next", createdAt: 1, addedBy: "Sam", addedById: "usr_sam" }, base: undefined }]);
    s.refuse("Somebody else changed this first.");
    await expect(s.page.follow!("leads", lead("u_r2", "Next"))).rejects.toThrow("changed this first");
    s.theirs("leads", "u_r2");
    await expect(s.page.follow!("leads", lead("u_r2", "Next"))).resolves.toBeUndefined();
  });
  it("tells the page who looks at it, also when they may only look and others cannot choose their name", () => {
    const s = setup();
    expect(s.page.people?.()).toEqual([]);
    s.use("team");
    expect(s.page.people?.()).toEqual([]);
    s.state.readOnly = true;
    expect(s.page.people?.()).toEqual([{ name: "Sam", me: true }]);
    s.names.push({ id: "kim", name: "Kim" });
    expect(s.page.people?.()).toEqual([{ name: "Kim", me: false }, { name: "Sam", me: true }]);
  });
  it("has the page drawn again when the names come after the records, and not for a state that changes none", async () => {
    const s = setup(), seen = vi.fn();
    s.use("team"); s.page.watch(seen); await tick();
    seen.mockClear();
    s.level("edit"); await tick();
    expect(seen).not.toHaveBeenCalled();
    s.names.push({ id: "usr_sam", name: "Sam" });
    s.level("edit"); await tick();
    expect(seen).toHaveBeenCalledOnce();
    expect(seen).toHaveBeenCalledWith();
  });
  it("says the same of each one changed together, and nothing of those that are new or removed", async () => {
    const after = vi.fn(), s = setup([{ id: "a", value: { name: "Acme", createdAt: 1 }, at: 1 }, { id: "b", value: { name: "Birch", createdAt: 1 }, at: 1 }], undefined, after);
    Object.assign(s.team, { many: async (_t: string, all: unknown[], saved: (i: number) => void) => { all.forEach((_, i) => { saved(i); }); return []; } });
    s.use("team"); await s.page.load("leads");
    await s.page.saveAll?.([
      { table: "leads", from: lead("a", "Acme"), to: { ...lead("a", "Acme"), owner: "Ben" } },
      { table: "leads", to: { ...lead("n", "New"), owner: "Ben" } },
      { table: "leads", from: lead("b", "Birch") },
    ] as never, () => {});
    expect(after.mock.calls).toEqual([[{ table: "leads", id: "a" }, { name: "Acme", createdAt: 1 }, { name: "Acme", createdAt: 1, owner: "Ben" }]]);
  });
  it("is the app's own until records are shared, and nothing goes to the team", async () => {
    const s = setup();
    s.page.put("leads", lead("a", "Acme"));
    // The app's own store hears what the record was, so it can keep what another open copy changed on it meanwhile.
    s.page.put("leads", lead("a", "Acme"), lead("a", "Was"));
    expect(s.before).toEqual([lead("a", "Was")]);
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

  it("keeps who added a record when the page changes it before it hears that it was signed", async () => {
    const s = setup([]);
    s.use("team");
    await s.page.load("leads");
    // An app that names what was just added: it adds, and changes the record it got back at once.
    s.page.put("leads", lead("a", "New"));
    s.page.put("leads", lead("a", "Acme for Kim"), lead("a", "New"));
    await tick();
    expect(s.calls.map((c) => c.value)).toMatchObject([{ name: "New", addedBy: "Sam", addedById: "usr_sam" }, { name: "Acme for Kim", addedBy: "Sam", addedById: "usr_sam" }]);
  });

  it("says who added a shared record, and whether that was this person", async () => {
    const s = setup([{ id: "k", value: { name: "Kim's", createdAt: 1, addedBy: "Kim", addedById: "usr_kim" }, at: 7 }]);
    s.use("team");
    await s.page.load("leads");
    s.page.put("leads", lead("a", "Acme"));
    expect(s.calls[0]).toMatchObject({ id: "a", value: { name: "Acme", addedBy: "Sam", addedById: "usr_sam" } });
    const [k, a] = (await s.page.load("leads")) as Record<string, unknown>[];
    expect(k).toMatchObject({ addedBy: "Kim", mine: false });
    expect(a).toMatchObject({ addedBy: "Sam", mine: true });
    // Changing someone else's record leaves who added it, and what only this page works out is not sent.
    s.page.put("leads", { ...(k as PageRecord), name: "Changed" });
    expect(s.calls[1]?.value).toEqual({ name: "Changed", createdAt: 1, addedBy: "Kim", addedById: "usr_kim" });
  });

  it("leaves an app's own field of that name alone", async () => {
    const s = setup();
    s.use("team");
    s.page.put("leads", { ...lead("a", "Acme"), addedBy: "Typed", mine: "yes" });
    expect(s.calls[0]?.value).toMatchObject({ addedBy: "Typed", mine: "yes" });
    const [had] = (await s.page.load("leads")) as PageRecord[];
    expect(had).toMatchObject({ addedBy: "Typed", mine: "yes" });
    s.page.put("leads", { ...(had as PageRecord), name: "Later" });
    expect(s.calls[1]?.value).toMatchObject({ name: "Later", mine: "yes" });
  });

  it("a record put back after it was removed goes out as it was, without what this page worked out", async () => {
    const s = setup([{ id: "k", value: { name: "Kim's", createdAt: 1, addedBy: "Kim", addedById: "usr_kim" }, at: 7 }]);
    s.use("team");
    const [k] = (await s.page.load("leads")) as PageRecord[];
    s.page.drop("leads", "k");
    s.page.put("leads", k as PageRecord);
    expect(s.calls[1]?.value).toEqual({ name: "Kim's", createdAt: 1, addedBy: "Kim", addedById: "usr_kim" });
  });

  it("a change on request waits for its answer, and is only for shared records", async () => {
    const s = setup([{ id: "t", value: { name: "Team", createdAt: 1 }, at: 7 }]);
    await expect(s.page.changeShared?.("leads", "a", lead("a", "Acme"))).rejects.toThrow("not shared");
    s.use("team");
    await s.page.changeShared?.("leads", "a", lead("a", "Acme"));
    expect(s.calls).toMatchObject([{ op: "now", id: "a", value: { addedBy: "Sam" } }]);
    await s.page.changeShared?.("leads", "t", null);
    expect(s.calls.at(-1)).toMatchObject({ op: "now-del", id: "t" });
    s.refuse("You can look at these records but not change them.");
    await expect(s.page.changeShared?.("leads", "b", lead("b", "Beta"))).rejects.toThrow("You can look at these records");
    expect(s.say).not.toHaveBeenCalled();
    expect(s.kept.size).toBe(1);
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

  it("has the page look again when what this person may do changes, and answers what that is", async () => {
    const s = setup(), look = vi.fn();
    s.use("team"); s.page.watch(look);
    expect(s.page.may?.("edit", "leads", "a")).toBe(true);
    s.level("edit"); await tick(); expect(look).not.toHaveBeenCalled();
    s.level("add"); await tick(); expect(look).toHaveBeenCalledOnce();
    expect(s.page.may?.("edit", "leads", "a")).toBe(false);
  });

  it("says a change that did not hold once: the page has it with its words, so the line above does not say it too", async () => {
    const why = "Someone else changed this first, so your change was not saved.", told: string[] = [];
    let notice: string | undefined = why;
    const own = { load: async () => [], put: () => {}, drop: () => {}, flush: async () => {}, watch: () => {}, lost: (_t: string, _r: PageRecord, w: string) => { told.push(w); } } as unknown as PageStore;
    const team = { state: () => ({ using: "team", notice }), dismiss: () => { notice = undefined; }, say: vi.fn(), me: () => ({ id: "usr_sam", name: "Sam" }), sent: () => true, records: () => [], record: () => undefined, store: () => ({ set: async () => { throw new Error(why); } }) } as unknown as TeamRecords;
    const page = pageStore(own, team, ["leads"]);
    page.put("leads", lead("a", "Acme")); await tick();
    expect(told).toEqual([why]);
    expect(notice).toBeUndefined();
    // Something else it has to say stays.
    notice = "2 changes could not be sent."; page.put("leads", lead("a", "Acme 2")); await tick();
    expect(notice).toBe("2 changes could not be sent.");
  });

  it("counts and shares a record that is still being saved", async () => {
    const saved: PageRecord[] = [], waiting: PageRecord[] = [lead("a", "Acme")];
    const own = { load: async () => [...saved], stored: async () => { saved.push(...waiting.splice(0)); }, put: () => {}, drop: () => {}, flush: async () => {}, watch: () => {} } as unknown as PageStore;
    const side = privateSide(own, "leads", () => ({ id: "usr_sam", name: "Sam" }));
    expect((await side.load()).map((r) => r.id)).toEqual(["a"]);
    // One that cannot be saved now does not keep the rest from being counted.
    own.stored = async () => { throw new Error("Try again in a moment."); };
    expect(await side.load()).toHaveLength(1);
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

  it("tells what this person did to the shared records, once the Portal has it, and only what they did by hand", async () => {
    const said: unknown[][] = [];
    const s = setup([{ id: "t", value: { name: "Team", createdAt: 1 }, at: 7 }], (...a) => { said.push(a); });
    s.page.put("leads", lead("a", "Private"));
    s.use("team"); await s.page.load("leads"); await tick();
    expect(said).toEqual([]);
    s.page.put("leads", lead("b", "Beta")); s.page.put("leads", lead("t", "Team B", 99)); s.page.put("leads", lead("t", "Team B", 100)); s.page.drop("leads", "b");
    await tick();
    expect(said).toEqual([["added", "leads"], ["changed", "leads"], ["removed", "leads"]]);
    s.refuse("No."); s.page.put("leads", lead("c", "Refused")); await tick();
    expect(said).toHaveLength(3);
    s.refuse("");
    vi.stubGlobal("navigator", { userActivation: { isActive: false, hasBeenActive: true } });
    s.page.put("leads", lead("d", "By a timer")); await tick();
    vi.unstubAllGlobals();
    expect(said).toHaveLength(3);
    // It waits on this device: nobody has it yet, and the Portal may still refuse it.
    s.use("team", true); s.page.put("leads", lead("e", "Offline")); s.page.drop("leads", "d"); await tick();
    expect(said).toHaveLength(3);
  });
});

describe("what a page asks for each row it draws", () => {
  it("is found without going through all the records, for links, comments and dates", () => {
    const records = vi.fn(() => []), one = { value: { name: "Acme", due: "2099-01-02" }, at: 1 };
    const team = { state: () => ({ using: "team", talk: true }), records, record: (_t: string, id: string) => (id === "a" ? one : undefined), onLost: () => () => {}, me: () => ({ id: "s", name: "Sam" }), people: () => [], comments: () => [], links: () => ({ task: null, approval: null }), may: () => true } as unknown as TeamRecords;
    const own = { load: async () => [], put: () => {}, drop: () => {}, flush: async () => {}, watch: () => {} } as PageStore;
    const words = { leads: { one: "lead", title: "name", fields: [{ name: "name", type: "text" }, { name: "due", type: "date" }] } };
    const page = pageStore(own, team, ["leads"], undefined, () => {}, { at: () => {}, can: () => true, hand: () => {}, onHanded: () => {}, ask: () => {} }, undefined, undefined, undefined, words);
    expect([page.links?.("leads", "a"), page.comments?.("leads", "a"), page.due?.("leads", "a")].every(Boolean)).toBe(true);
    expect([page.links?.("leads", "gone"), page.comments?.("leads", "gone"), page.due?.("leads", "gone")]).toEqual([null, null, null]);
    expect(records).not.toHaveBeenCalled();
  });
});

describe("when a shared record is due", () => {
  const words = { leads: { one: "lead", title: "name", fields: [{ name: "name", type: "text" }, { name: "due", type: "date" }, { name: "visit", type: "date" }, { name: "owner", type: "text" }] } };
  const rows = [{ table: "leads", id: "a", value: { name: "Acme", due: "2099-01-02", owner: "Ben Ode" }, at: 1 }, { table: "leads", id: "v", value: { name: "Vera", visit: "2099-01-03" }, at: 1 }, { table: "leads", id: "n", value: { name: "None" }, at: 1 }];
  const team = (o: { using?: string; offline?: boolean; opening?: boolean }) => ({ state: () => ({ using: "team", offline: false, opening: false, ...o }), checked: Promise.resolve(), me: () => ({ id: "s", name: "Sam Hill" }), people: () => [{ id: "s", name: "Sam Hill" }, { id: "b", name: "Ben Ode" }],
    store: () => ({ subscribe: () => () => {} }),
    records: () => rows, record: (t: string, id: string) => (o.using === "mine" ? undefined : rows.find((r) => r.table === t && r.id === id)) }) as unknown as TeamRecords;
  const own = { load: async () => [], put: () => {}, drop: () => {}, flush: async () => {}, watch: () => {} } as PageStore;
  const store = (o: Parameters<typeof team>[0], ask = vi.fn(), reminds = true) => pageStore(own, team(o), ["leads"], undefined, undefined, { at: () => {}, can: () => true, hand: () => {}, onHanded: () => {}, ask }, undefined, undefined, undefined, words, reminds);
  it("the page can say so, with whom Mini reminds, and open the person's own choice", () => {
    const ask = vi.fn(), page = store({}, ask), due = page.due?.("leads", "a");
    expect(due?.line).toMatch(/^Due on .*2099.*\. Mini reminds Ben on the day\.$/);
    due?.remind?.(); expect(ask).toHaveBeenCalledWith({ table: "leads", id: "a" }, "remind");
    // A plain date reminds nobody by itself, and can be asked for.
    expect(page.due?.("leads", "v")).toEqual({ line: "", remind: expect.any(Function) });
    expect([page.due?.("leads", "n"), page.due?.("leads", "gone"), page.due?.("other", "a")]).toEqual([null, null, null]);
    expect(page.reminded?.()).toEqual([{ title: "Acme", day: "2099-01-02" }]);
  });
  it("an older Mini reminds nobody of them, so the app's own reminders stay and nothing says that Mini does", () => {
    const page = store({}, vi.fn(), false);
    expect(page.reminded?.()).toEqual([]);
    expect(page.due?.("leads", "a")).toEqual({ line: expect.stringMatching(/^Due on [^.]*2099\.$/) });
  });
  it("private records are the app's own to remind of", () => {
    expect([store({ using: "mine" }).due?.("leads", "a"), store({ using: "mine" }).reminded?.()]).toEqual([null, []]);
    expect(store({ opening: true }).reminded?.()).toBeNull();
    expect(store({ offline: true }).due?.("leads", "a")).toEqual({ line: expect.stringContaining("Due on") });
  });
});
