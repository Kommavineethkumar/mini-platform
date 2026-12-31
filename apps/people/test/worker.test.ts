import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMITS, type Contact } from "../src/types";
import worker from "../src/worker";
import { contact, draft, fakeHost, thrown } from "./fake-ctx";

const T0 = Date.UTC(2026, 11, 24, 9);
const tick = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const id = (n: number) => `c_${String(n).padStart(16, "0")}`;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

/** A host that already keeps these people. */
function keeping(people: Contact[], options = {}) {
  const h = fakeHost(worker, options);
  for (const p of people) h.store.set(`p/${p.id}`, p);
  const contacts = () => new Map([...h.store].filter(([k]) => k.startsWith("p/")).map(([k, v]) => [k.slice(2), v as Contact]));
  const records = () => [...h.store.keys()].filter((k) => k.startsWith("change/") || k.startsWith("before/"));
  return { ...h, contacts, records };
}

describe("saving a contact", () => {
  it("adds one, typed here, and lists it", async () => {
    const h = keeping([]);
    const { contact: c, change } = await h.run("people.save.v1", { contact: draft("Asha Rao", { emails: [{ value: "asha@example.com" }] }) });
    expect(c).toMatchObject({ name: "Asha Rao", from: { kind: "typed" }, createdAt: T0, updatedAt: T0 });
    expect(c.id).toMatch(/^c_[a-z0-9]{16}$/);
    expect(change).toMatchObject({ label: "Added Asha Rao", count: 1, at: T0 });
    expect(await h.run("people.list.v1")).toEqual({ people: [c] });
  });

  it("changes one, and keeps its id, its first day and where it came from", async () => {
    const h = keeping([contact(id(1), "Asha", { from: { kind: "file", name: "a.vcf" } })]);
    const { contact: c, change } = await h.run("people.save.v1", { contact: { ...draft("Asha Rao"), id: id(1) }, was: 1 });
    expect(c).toMatchObject({ id: id(1), name: "Asha Rao", from: { kind: "file", name: "a.vcf" }, createdAt: 1, updatedAt: T0 });
    expect(change.label).toBe("Changed Asha Rao");
  });

  it("keeps what a newer version wrote in a card when it is changed, filled from a file or merged", async () => {
    const more = { pronouns: "she/her", pets: ["Miso"] }, asha = { ...contact(id(1), "Asha", { role: "Editor" }), ...more } as Contact, twin = { ...contact(id(2), "Asha R"), allergy: "nuts" } as Contact;
    const h = keeping([asha, twin]);
    const { contact: c } = await h.run("people.save.v1", { contact: { ...draft("Asha Rao"), id: id(1) }, was: 1 });
    expect(h.contacts().get(id(1))).toMatchObject({ name: "Asha Rao", ...more });
    expect(h.contacts().get(id(1))).not.toHaveProperty("role");
    tick();
    await h.run("people.import.v1", { fileName: "a.vcf", add: [], fill: [{ ...draft("Asha Rao", { company: "Northlight" }), id: id(1), createdAt: 1, updatedAt: c.updatedAt }] });
    expect(h.contacts().get(id(1))).toMatchObject({ company: "Northlight", ...more });
    tick();
    await h.run("people.merge.v1", { keep: id(1), drop: id(2), result: draft("Asha Rao") });
    expect(h.contacts().get(id(1))).toMatchObject({ ...more, allergy: "nuts" });
  });

  it("refuses to write over a change it has not seen", async () => {
    const h = keeping([contact(id(1), "Asha Rao", { updatedAt: 50 })]);
    const e = await thrown(h.run("people.save.v1", { contact: { ...draft("Asha"), id: id(1) }, was: 49 }));
    expect(e).toMatchObject({ code: "conflict", detail: { reason: "changed" } });
    expect(e.message).toMatch(/^Asha Rao was changed somewhere else/);
    expect(h.contacts().get(id(1))?.name).toBe("Asha Rao");
    expect(h.records()).toEqual([]);
  });

  it("tells two edits in the same millisecond apart", async () => {
    const h = keeping([]);
    const { contact: a } = await h.run("people.save.v1", { contact: draft("Asha") });
    const { contact: b } = await h.run("people.save.v1", { contact: { ...draft("Asha R"), id: a.id }, was: a.updatedAt });
    expect(b.updatedAt).toBeGreaterThan(a.updatedAt);
    expect((await thrown(h.run("people.save.v1", { contact: { ...draft("Asha"), id: a.id }, was: a.updatedAt }))).code).toBe("conflict");
  });

  it("says so when the contact is gone, and passes on what is wrong with one", async () => {
    const h = keeping([]);
    expect((await thrown(h.run("people.save.v1", { contact: { ...draft("Asha"), id: id(9) } }))).code).toBe("not_found");
    expect((await thrown(h.run("people.save.v1", { contact: "Asha" as never }))).code).toBe("invalid_input");
    expect(h.store.size).toBe(0);
  });

  it("stops at the limit with a reason of its own", async () => {
    const h = keeping(Array.from({ length: LIMITS.people }, (_, i) => contact(id(i), `P${i}`)));
    const e = await thrown(h.run("people.save.v1", { contact: draft("One more") }));
    expect(e).toMatchObject({ code: "conflict", detail: { reason: "too_many" } });
    expect(e.message).toBe("People keeps up to 5000 contacts. There are 5000 now, so 1 more does not fit. Remove some first.");
    await h.run("people.save.v1", { contact: { ...draft("Changed"), id: id(1) } });
  });

  it("saves while an organisation's workspace is open, and follows the person out of it", async () => {
    const h = keeping([]);
    const there = { context: { account: "a", org: "acme", workspace: "w" } } as never;
    const { contact: c } = await h.run("people.save.v1", { contact: draft("Asha") }, there);
    expect((await h.run("people.list.v1")).people).toEqual([c]);
  });
});

describe("importing a file", () => {
  it("adds and fills in one change", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    const r = await h.run("people.import.v1", {
      fileName: "contacts.vcf", add: [draft("Tomas Lind"), draft("Mei Chen", { from: { kind: "file", name: "contacts.vcf" } })],
      fill: [contact(id(1), "Asha Rao", { company: "Kite" })],
    });
    expect(r).toMatchObject({ added: 2, filled: 1, change: { label: "Imported 3 people from contacts.vcf", count: 3 } });
    const all = [...h.contacts().values()];
    expect(all.map((c) => c.name).sort()).toEqual(["Asha Rao", "Mei Chen", "Tomas Lind"]);
    expect(all.filter((c) => c.id !== id(1)).every((c) => c.from?.kind === "file" && c.from.name === "contacts.vcf")).toBe(true);
    expect(h.contacts().get(id(1))).toMatchObject({ company: "Kite", createdAt: 1, updatedAt: T0 });
    expect(await h.run("people.undo.v1", { change: r.change.id })).toEqual({ undone: 3, kept: 0 });
    expect([...h.contacts().values()]).toEqual([contact(id(1), "Asha Rao")]);
  });

  it("names what it did for one person, and for a file that only filled", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    expect((await h.run("people.import.v1", { fileName: "a\n.vcf", add: [draft("Mei")], fill: [] })).change.label).toBe("Imported 1 person from a .vcf");
    expect((await h.run("people.import.v1", { fileName: "", add: [], fill: [contact(id(1), "Asha Rao")] })).change.label).toBe("Updated 1 person from a file");
  });

  it("writes nothing when a card is bad, the plan is old, or there is nothing in it", async () => {
    const h = keeping([contact(id(1), "Asha Rao", { updatedAt: 9 })]);
    const go = (add: unknown[], fill: unknown[]) => thrown(h.run("people.import.v1", { fileName: "f.vcf", add, fill } as never));
    const bad = await go([draft("Mei"), "nobody"], []);
    expect(bad.code).toBe("invalid_input");
    expect(bad.message).toMatch(/^Card 2 of the file: /);
    for (const old of [contact(id(1), "Asha", { updatedAt: 8 }), contact(id(2), "Gone")]) {
      expect(await go([draft("Mei")], [old])).toMatchObject({ code: "conflict", detail: { reason: "changed" } });
    }
    expect((await go([], [contact(id(1), "A", { updatedAt: 9 }), contact(id(1), "B", { updatedAt: 9 })])).code).toBe("invalid_input");
    expect((await go([], [])).code).toBe("invalid_input");
    expect((await go("x" as never, [])).code).toBe("invalid_input");
    expect([h.contacts().size, h.records().length]).toEqual([1, 0]);
  });

  it("takes back what it wrote when a write fails half way", async () => {
    let writes = 0;
    const h = keeping([contact(id(1), "Asha Rao")], { onWrite: (op: string, key: string) => { if (op === "set" && key.startsWith("p/") && ++writes === 60) throw new Error("disk full"); } });
    const e = await thrown(h.run("people.import.v1", { fileName: "f.vcf", add: Array.from({ length: 100 }, (_, i) => draft(`P${i}`, { birthday: { month: 5, day: 4 } })), fill: [contact(id(1), "Asha Rao", { company: "Kite" })] }));
    expect(e).toMatchObject({ code: "internal", message: "Mini could not import this, so nothing was kept. Try again.", detail: { reason: "nothing_kept" } });
    expect([...h.store]).toEqual([[`p/${id(1)}`, contact(id(1), "Asha Rao")]]);
  });

  it("passes on why, when the host says what the person can do", async () => {
    const locked = Object.assign(new Error("Your data is locked. Unlock Mini to read or save it."), { code: "conflict" });
    const h = keeping([], { onWrite: () => { throw locked; } });
    const e = await thrown(h.run("people.save.v1", { contact: draft("Asha") }));
    expect(e).toMatchObject({ code: "conflict", message: `Mini could not save this, so nothing was changed. ${locked.message}`, detail: { reason: "nothing_kept" } });
  });

  it("keeps the change to undo later when it cannot even take back", async () => {
    let writes = 0;
    let broken = false;
    const h = keeping([], { onWrite: (_op: string, key: string) => { if (key.startsWith("p/") && ++writes >= 40) broken = true; if (broken) throw new Error("disk gone"); } });
    const e = await thrown(h.run("people.import.v1", { fileName: "f.vcf", add: Array.from({ length: 100 }, (_, i) => draft(`P${i}`)), fill: [] }));
    expect(e.detail?.reason).toBe("half_done");
    expect(h.contacts().size).toBeGreaterThan(0);
    h.options.onWrite = undefined;
    const { changes } = await h.run("people.changes.v1");
    expect(changes).toHaveLength(1);
    await h.run("people.undo.v1", { change: changes[0]?.id ?? "" });
    expect(h.store.size).toBe(0);
  });

  it("takes a full address book, and one Undo takes all of it back", async () => {
    const h = keeping([]);
    const add = Array.from({ length: LIMITS.people }, (_, i) => draft(`Person ${i}`, { emails: [{ value: `p${i}@example.com` }], about: "字".repeat(40) }));
    const { change, added } = await h.run("people.import.v1", { fileName: "all.vcf", add, fill: [] });
    expect(added).toBe(5000);
    expect(h.records()).toEqual([`change/${change.id}`]);
    expect((await h.run("people.list.v1")).people).toHaveLength(5000);
    expect(await h.run("people.undo.v1", { change: change.id })).toEqual({ undone: 5000, kept: 0 });
    expect(h.store.size).toBe(0);
  }, 30_000);
});

describe("removing", () => {
  it("removes 5000 long cards in one change, in parts the store takes, and brings each back as it was", async () => {
    const all = Array.from({ length: LIMITS.people }, (_, i) => contact(id(i), `Person ${i}`, { about: "字".repeat(300), createdAt: i + 1, updatedAt: i + 1 }));
    const h = keeping(all);
    const { change } = await h.run("people.remove.v1", { ids: all.map((c) => c.id) });
    expect(change).toMatchObject({ label: "Removed 5000 people", count: 5000 });
    expect(h.contacts().size).toBe(0);
    expect(h.records().length).toBeGreaterThan(5);
    expect(await h.run("people.undo.v1", { change: change.id })).toEqual({ undone: 5000, kept: 0 });
    expect([...h.contacts().values()].sort((a, b) => a.createdAt - b.createdAt)).toEqual(all);
    expect(h.records()).toEqual([]);
  }, 30_000);

  it("names one person, and passes over ids that are not there", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    expect((await h.run("people.remove.v1", { ids: [id(1), id(1), id(2), "../x"] })).change).toMatchObject({ label: "Removed Asha Rao", count: 1 });
    expect((await thrown(h.run("people.remove.v1", { ids: [id(1)] }))).code).toBe("not_found");
    expect((await thrown(h.run("people.remove.v1", {} as never))).code).toBe("invalid_input");
  });
});

describe("tagging several", () => {
  it("adds a tag as one change, passes over who has it in any case, and one Undo takes it back", async () => {
    const all = [contact(id(1), "Asha Rao", { tags: ["Choir"] }), contact(id(2), "Ben Okafor", { tags: ["work"], birthday: { month: 5, day: 4 } }), contact(id(3), "Mei Chen"), contact(id(4), "Zoe Park")];
    const h = keeping(all);
    const r = await h.run("people.tag.v1", { ids: [id(1), id(2), id(2), id(3), id(9), "../x"], add: " #choir " });
    expect(r).toMatchObject({ changed: 2, same: 1, full: 0, change: { label: "Added the tag “choir” to 2 people", count: 2 } });
    expect([...h.contacts().values()].map((c) => c.tags)).toEqual([["Choir"], ["work", "choir"], ["choir"], []]);
    expect(h.contacts().get(id(1))).toEqual(all[0]);
    expect(h.contacts().get(id(3))?.updatedAt).toBe(T0);
    expect(h.records()).toHaveLength(1);
    expect(await h.run("people.undo.v1", { change: r.change?.id ?? "" })).toEqual({ undone: 2, kept: 0 });
    expect([...h.contacts().values()]).toEqual(all);
  });

  it("takes a tag off in whatever case it is written, and can swap one for another", async () => {
    const h = keeping([contact(id(1), "Asha", { tags: ["Work", "choir"] }), contact(id(2), "Ben", { tags: ["work"] }), contact(id(3), "Mei")]);
    const ids = [id(1), id(2), id(3)];
    expect(await h.run("people.tag.v1", { ids, remove: "WORK" })).toMatchObject({ changed: 2, same: 1, full: 0, change: { label: "Took the tag “WORK” off 2 people" } });
    expect([...h.contacts().values()].map((c) => c.tags)).toEqual([["choir"], [], []]);
    expect(await h.run("people.tag.v1", { ids: [id(1)], remove: "choir", add: "singers" })).toMatchObject({ changed: 1, change: { label: "Added the tag “singers” to Asha" } });
    expect(h.contacts().get(id(1))?.tags).toEqual(["singers"]);
  });

  it("writes nothing, and keeps no change, when everyone has it", async () => {
    const h = keeping([contact(id(1), "Asha", { tags: ["Work"] })]);
    const before = [...h.store];
    expect(await h.run("people.tag.v1", { ids: [id(1)], add: "work" })).toEqual({ changed: 0, same: 1, full: 0, change: null });
    expect([...h.store]).toEqual(before);
  });

  it("leaves a card with no room alone and counts it, and refuses a tag that is too long or missing", async () => {
    const most = Array.from({ length: LIMITS.tags }, (_, i) => `t${i}`);
    const h = keeping([contact(id(1), "Asha", { tags: most }), contact(id(2), "Ben", { tags: most.slice(1) })]);
    const tag = (input: object) => h.run("people.tag.v1", input as never);
    expect(await tag({ ids: [id(1), id(2)], add: "one more" })).toMatchObject({ changed: 1, same: 0, full: 1 });
    expect(h.contacts().get(id(1))?.tags).toEqual(most);
    expect(h.contacts().get(id(2))?.tags).toHaveLength(LIMITS.tags);
    expect((await thrown(tag({ ids: [id(1)], add: "x".repeat(LIMITS.tag + 1) }))).message).toBe("The tag is too long. Keep it to 40 characters.");
    for (const input of [{ ids: [id(1)] }, { ids: [id(1)], add: " # " }, { ids: [id(1)], add: 4 }, { add: "x" }]) expect((await thrown(tag(input))).code).toBe("invalid_input");
    expect((await thrown(tag({ ids: [id(9)], add: "x" }))).code).toBe("not_found");
  });

  it("takes back what it wrote when a write fails half way", async () => {
    let writes = 0;
    const all = Array.from({ length: 100 }, (_, i) => contact(id(i), `P${i}`));
    const h = keeping(all, { onWrite: (_op: string, key: string) => { if (key.startsWith("p/") && ++writes === 60) throw new Error("disk full"); } });
    expect(await thrown(h.run("people.tag.v1", { ids: all.map((c) => c.id), add: "x" }))).toMatchObject({ code: "internal", detail: { reason: "nothing_kept" } });
    expect([...h.contacts().values()]).toEqual(all);
    expect(h.records()).toEqual([]);
  });

  it("tags 5000 long cards in one change, in parts the store takes, and puts each back as it was", async () => {
    const all = Array.from({ length: LIMITS.people }, (_, i) => contact(id(i), `Person ${i}`, { about: "字".repeat(300), tags: i % 5 ? ["work"] : ["Club"] }));
    const h = keeping(all);
    const { change, ...n } = await h.run("people.tag.v1", { ids: all.map((c) => c.id), add: "club" });
    expect(n).toEqual({ changed: 4000, same: 1000, full: 0 });
    expect(h.records().length).toBeGreaterThan(5);
    expect(await h.run("people.undo.v1", { change: change?.id ?? "" })).toEqual({ undone: 4000, kept: 0 });
    expect([...h.contacts().values()]).toEqual(all);
    expect(h.records()).toEqual([]);
  }, 30_000);
});

describe("merging, and keeping apart", () => {
  it("makes one card of two and splits them again", async () => {
    const [a, b] = [contact(id(1), "Asha Rao", { createdAt: 5 }), contact(id(2), "A. Rao", { birthday: { month: 5, day: 4 } })];
    const h = keeping([a, b]);
    const { contact: c, change } = await h.run("people.merge.v1", { keep: a.id, drop: b.id, result: draft("Asha Rao", { company: "Kite" }) });
    expect(c).toMatchObject({ id: a.id, createdAt: 5, company: "Kite" });
    expect(change).toMatchObject({ label: "Merged two cards for Asha Rao", count: 2 });
    expect([...h.contacts().keys()]).toEqual([a.id]);
    expect(await h.run("people.undo.v1", { change: change.id })).toEqual({ undone: 2, kept: 0 });
    expect(h.contacts()).toEqual(new Map([[a.id, a], [b.id, b]]));
  });

  it("needs two cards that are there", async () => {
    const h = keeping([contact(id(1), "Asha")]);
    const merge = (keep: string, drop: string) => thrown(h.run("people.merge.v1", { keep, drop, result: draft("A") }));
    expect((await merge(id(1), id(1))).code).toBe("invalid_input");
    expect((await merge(id(1), id(2))).code).toBe("not_found");
    expect((await thrown(h.run("people.notsame.v1", { a: id(1), b: id(1) }))).code).toBe("invalid_input");
    expect((await thrown(h.run("people.notsame.v1", { a: id(1), b: id(2) }))).code).toBe("not_found");
    expect(h.contacts().size).toBe(1);
  });

  it("remembers a pair once, forgets it with a card, and knows it again after Undo", async () => {
    const h = keeping([1, 2, 3].map((n) => contact(id(n), `P${n}`)));
    const pairs = async () => (await h.run("people.notsame.list.v1")).pairs;
    await h.run("people.notsame.v1", { a: id(1), b: id(2) });
    await h.run("people.notsame.v1", { a: id(2), b: id(1) });
    await h.run("people.notsame.v1", { a: id(1), b: id(3) });
    const both = await pairs();
    expect(both).toHaveLength(2);
    const { change } = await h.run("people.remove.v1", { ids: [id(2)] });
    expect(await pairs()).toEqual([both[1]]);
    await h.run("people.undo.v1", { change: change.id });
    expect((await pairs()).sort()).toEqual([...both].sort());
  });

  it("forgets a pair that was kept apart by mistake", async () => {
    const h = keeping([1, 2].map((n) => contact(id(n), `P${n}`)));
    await h.run("people.notsame.v1", { a: id(1), b: id(2) });
    await h.run("people.notsame.v1", { a: id(2), b: id(1), again: true });
    expect((await h.run("people.notsame.list.v1")).pairs).toEqual([]);
    await h.run("people.notsame.v1", { a: id(1), b: id(2), again: true }); // nothing to take back
    expect((await h.run("people.notsame.list.v1")).pairs).toEqual([]);
  });
});

describe("undo and recent changes", () => {
  it("leaves a contact that was edited since as it is, and counts it", async () => {
    const h = keeping([]);
    const { change } = await h.run("people.import.v1", { fileName: "f.vcf", add: [draft("Asha"), draft("Mei")], fill: [] });
    const asha = [...h.contacts().values()].find((c) => c.name === "Asha");
    tick();
    const { contact: edited } = await h.run("people.save.v1", { contact: { ...draft("Asha Rao"), id: asha?.id } });
    expect(asha?.id).toBe(edited.id);
    expect(await h.run("people.undo.v1", { change: change.id })).toEqual({ undone: 1, kept: 1 });
    expect([...h.contacts().values()]).toEqual([edited]);
  });

  it("walks back through two edits, newest first, and keeps the older one until then", async () => {
    const first = contact(id(1), "One");
    const h = keeping([first]);
    const a = await h.run("people.save.v1", { contact: { ...draft("Two"), id: id(1) } });
    tick();
    const b = await h.run("people.save.v1", { contact: { ...draft("Three"), id: id(1) } });
    expect(await h.run("people.undo.v1", { change: a.change.id })).toEqual({ undone: 0, kept: 1 });
    await h.run("people.undo.v1", { change: b.change.id });
    expect(h.contacts().get(id(1))).toEqual(a.contact);
    await h.run("people.undo.v1", { change: a.change.id });
    expect(h.contacts().get(id(1))).toEqual(first);
    expect((await thrown(h.run("people.undo.v1", { change: a.change.id }))).code).toBe("not_found");
  });

  it("goes on where an undo stopped", async () => {
    const all = Array.from({ length: 50 }, (_, i) => contact(id(i), `P${i}`));
    let left = Number.POSITIVE_INFINITY;
    const h = keeping(all, { onWrite: (op: string, key: string) => { if (op === "set" && key.startsWith("p/") && left-- <= 0) throw new Error("disk full"); } });
    const { change } = await h.run("people.remove.v1", { ids: all.map((c) => c.id) });
    left = 20;
    expect((await thrown(h.run("people.undo.v1", { change: change.id }))).message).toBe("Undo stopped half way, and can still finish. Try again.");
    left = Number.POSITIVE_INFINITY;
    expect(await h.run("people.undo.v1", { change: change.id })).toEqual({ undone: 50, kept: 0 });
    expect(h.contacts().size).toBe(50);
  });

  it("does not bring people back past the limit, and keeps the change", async () => {
    const all = Array.from({ length: LIMITS.people }, (_, i) => contact(id(i), `P${i}`));
    const h = keeping(all);
    const { change } = await h.run("people.remove.v1", { ids: [id(1), id(2)] });
    tick();
    await h.run("people.save.v1", { contact: draft("New") });
    expect((await thrown(h.run("people.undo.v1", { change: change.id }))).detail?.reason).toBe("too_many");
    expect((await h.run("people.changes.v1")).changes.map((c) => c.id)).toContain(change.id);
  });

  it("keeps the last ten for 30 days, newest first, and clears the rest with the next change", async () => {
    const h = keeping([]);
    for (let i = 0; i < 12; i++) { await h.run("people.save.v1", { contact: draft(`P${i}`) }); tick(); }
    const { changes } = await h.run("people.changes.v1");
    expect(changes.map((c) => c.label)).toEqual(Array.from({ length: 10 }, (_, i) => `Added P${11 - i}`));
    expect(h.records()).toHaveLength(10);
    h.store.set("before/u_000000001abcdefgh/0", []);
    tick(30 * 86_400_000);
    expect((await h.run("people.changes.v1")).changes).toEqual([]);
    expect((await thrown(h.run("people.undo.v1", { change: changes[0]?.id ?? "" }))).code).toBe("not_found");
    await h.run("people.save.v1", { contact: draft("Later") });
    expect(h.records()).toHaveLength(1);
  });

  it("refuses a change id that is not one", async () => {
    const h = keeping([contact(id(1), "Asha")]);
    for (const change of ["", "../p/x", undefined, 4]) expect((await thrown(h.run("people.undo.v1", { change } as never))).code).toBe("not_found");
  });

  it("does not take back a change because old ones could not be cleared", async () => {
    const h = keeping([], { onWrite: (op: string) => { if (op === "delete") throw new Error("busy"); } });
    for (let i = 0; i < 12; i++) { await h.run("people.save.v1", { contact: draft(`P${i}`) }); tick(); }
    expect(h.contacts().size).toBe(12);
  });
});

describe("reading", () => {
  it("reads in batches the host takes, and one by one on a Mini without them", async () => {
    const all = Array.from({ length: 1200 }, (_, i) => contact(id(i), `P${i}`));
    for (const old of [false, true]) {
      const h = keeping(all, { old });
      expect((await h.run("people.list.v1")).people).toEqual(all);
      expect(h.host.calls.filter((c) => c.op === "getMany")).toHaveLength(old ? 1 : 3);
    }
  });

  it("leaves out what is not a contact instead of failing", async () => {
    const h = keeping([contact(id(1), "Asha")]);
    h.store.set(`p/${id(2)}`, { id: id(2) });
    h.store.set(`p/${id(3)}`, "x");
    expect((await h.run("people.list.v1")).people.map((c) => c.id)).toEqual([id(1)]);
  });
});
