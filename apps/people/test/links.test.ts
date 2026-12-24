// Who belongs together: one link for both pages, own words, merging, removing, undo in any order, names and cards, files.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardText, codeText, partsOf } from "../src/core/card";
import { byPerson, cleanWord, connectionsOf, turned, whoIsNamed, WORDS } from "../src/core/links";
import { sentFor } from "../src/core/keepintouch";
import { mergeOf, planImport } from "../src/core/same";
import { readVcard, writeVcard } from "../src/core/vcard";
import { LIMITS, type Contact, type Link } from "../src/types";
import worker from "../src/worker";
import { contact, draft, fakeHost, thrown } from "./fake-ctx";

const T0 = Date.UTC(2026, 11, 24, 9);
const tick = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

function host(...names: string[]) {
  const h = fakeHost(worker);
  names.forEach((name, i) => { h.store.set(`p/${id(i + 1)}`, contact(id(i + 1), name)); });
  const people = () => [...h.store].filter(([k]) => k.startsWith("p/")).map(([, v]) => v as Contact);
  const links = () => [...h.store].filter(([k]) => k.startsWith("link/")).map(([, v]) => v as Link);
  return {
    ...h, people, links,
    connect: async (of: number, to: number | string, word?: string) => { tick(); return (await h.run("people.connect.v1", { of: id(of), ...(typeof to === "number" ? { to: id(to) } : { name: to }), ...(word ? { word } : {}) })).change; },
    /** What a page says: "Dev Rao, partner"; a name without a card in brackets. */
    page: async (who: string | number) => {
      const all = (await h.run("people.links.v1")).links, at = typeof who === "number" ? id(who) : who;
      return connectionsOf(at, byPerson(all).get(at) ?? [], (x) => people().find((c) => c.id === x)?.name).map((c) => `${c.id ? c.name : `[${c.name}]`}${c.word ? `, ${c.word}` : ""}`);
    },
    idOf: (name: string) => people().find((c) => c.name === name)?.id ?? "",
    undo: (c: { id: string } | null | undefined) => h.run("people.undo.v1", { change: c?.id ?? "" }),
    remove: async (...n: number[]) => { tick(); return (await h.run("people.remove.v1", { ids: n.map(id) })).change; },
    merge: async (keep: number, drop: number) => {
      tick();
      const [a, b] = [keep, drop].map((n) => h.store.get(`p/${id(n)}`) as Contact);
      return (await h.run("people.merge.v1", { keep: id(keep), drop: id(drop), result: mergeOf(a as Contact, b as Contact) })).change;
    },
    load: async (text: string) => {
      tick();
      const plan = planImport(readVcard(text, "c.vcf").drafts, people());
      return (await h.run("people.import.v1", { fileName: "c.vcf", add: plan.add, fill: plan.fill.map((f) => f.next) })).change;
    },
  };
}
const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD", ""].join("\r\n");

describe("one connection, two pages", () => {
  it("turns every offered word round and back", () => {
    for (const w of WORDS) expect(turned(turned(w)), w).toBe(w);
    expect([turned("parent"), turned("manager"), turned("assistant"), turned("partner"), turned("godparent")]).toEqual(["child", "reports to them", "assisted by them", "partner", undefined]);
    expect([cleanWord("  Partner "), cleanWord("Choir\nfriend"), cleanWord(" "), cleanWord(undefined)]).toEqual(["partner", "Choir friend", undefined, undefined]);
  });

  it("shows on both, is kept once, and is one change", async () => {
    const h = host("Asha Rao", "Dev Rao", "Mira");
    const before = h.people();
    const made = await h.connect(1, 2, "manager");
    expect(made).toMatchObject({ label: "Connected Asha Rao and Dev Rao", count: 1 });
    await h.connect(3, 1, "parent");
    expect(await h.page(1)).toEqual(["Mira, child", "Dev Rao, manager"]);
    expect(await h.page(2)).toEqual(["Asha Rao, reports to them"]);
    expect(await h.page(3)).toEqual(["Asha Rao, parent"]);
    expect(h.links()).toHaveLength(2);
    // The cards themselves are not written, so nothing that is being edited there is in the way.
    expect(h.people()).toEqual(before);
    expect((await h.run("people.changes.v1")).changes.map((c) => c.label)).toEqual(["Connected Mira and Asha Rao", "Connected Asha Rao and Dev Rao"]);
    expect(await h.undo(made)).toEqual({ undone: 1, kept: 0 });
    expect(await h.page(2)).toEqual([]);
  });

  it("keeps own words on the side they were written, and only connects the other", async () => {
    const h = host("Asha", "Dev");
    await h.connect(1, 2, "Choir friend");
    expect([await h.page(1), await h.page(2)]).toEqual([["Dev, Choir friend"], ["Asha"]]);
  });

  it("changes the word from either page, and does nothing when it is so already", async () => {
    const h = host("Asha", "Dev");
    await h.connect(1, 2, "friend");
    expect(await h.connect(2, 1, "friend")).toBeNull();
    const changed = await h.connect(2, 1, "child");
    expect(changed?.label).toBe("Changed how Dev and Asha are connected");
    expect([await h.page(1), await h.page(2), h.links().length]).toEqual([["Dev, parent"], ["Asha, child"], 1]);
    await h.connect(1, 2);
    expect(await h.page(1)).toEqual(["Dev"]);
    const e = await thrown(h.undo(changed));
    expect([e.code, e.message]).toEqual(["conflict", "This connection was changed since, so it stays as it is."]);
    expect(await h.page(1)).toEqual(["Dev"]);
  });

  it("comes off with one press, and back with Undo", async () => {
    const h = host("Asha", "Dev");
    await h.connect(1, 2, "partner");
    const [link] = h.links();
    const { change } = await h.run("people.disconnect.v1", { link: link?.id ?? "" });
    expect(change.label).toBe("Asha and Dev are no longer connected");
    expect(await h.page(2)).toEqual([]);
    expect((await thrown(h.run("people.disconnect.v1", { link: link?.id ?? "" }))).code).toBe("not_found");
    await h.undo(change);
    expect(h.links()).toEqual([link]);
  });

  it("refuses what makes no sense, and writes nothing", async () => {
    const h = host("Asha", "Dev");
    const go = async (input: object) => (await thrown(h.run("people.connect.v1", { of: id(1), ...input } as never))).code;
    expect([await go({ to: id(1) }), await go({ to: id(9) }), await go({ of: "x", to: id(2) }), await go({}), await go({ name: " \n" }), await go({ name: 4 }), await go({ name: "x".repeat(LIMITS.name + 1) }), await go({ to: id(2), word: "x".repeat(LIMITS.tag + 1) }), await go({ to: id(2), word: 4 })])
      .toEqual(["invalid_input", "not_found", "not_found", "invalid_input", "invalid_input", "invalid_input", "invalid_input", "invalid_input", "invalid_input"]);
    for (const bad of ["", "me", `${id(1)}|${id(2)}`, "../p/x", `${id(1)}|x`]) expect((await thrown(h.run("people.disconnect.v1", { link: bad }))).code).toBe("not_found");
    expect(h.store.size).toBe(2);
  });
});

describe("someone who is only a name", () => {
  it("is on one page, once, and becomes a card that is connected", async () => {
    const h = host("Asha");
    await h.connect(1, "Mira  Rao", "child");
    expect(await h.connect(1, "mira rao", "child")).toBeNull();
    expect(await h.page(1)).toEqual(["[Mira Rao], child"]);
    const [link] = h.links();
    const made = await h.run("people.connect.card.v1", { link: link?.id ?? "" });
    expect([made.contact.name, made.contact.from, made.change.label]).toEqual(["Mira Rao", { kind: "typed" }, "Added Mira Rao"]);
    expect([await h.page(1), await h.page(made.contact.id)]).toEqual([["Mira Rao, child"], ["Asha, parent"]]);
    expect(await h.undo(made.change)).toEqual({ undone: 1, kept: 0 });
    expect([await h.page(1), h.people().length, h.links()]).toEqual([["[Mira Rao], child"], 1, [link]]);
  });

  it("stays a card, connected, when it was edited before the undo", async () => {
    const h = host("Asha");
    await h.connect(1, "Mira", "child");
    const { contact: mira, change } = await h.run("people.connect.card.v1", { link: h.links()[0]?.id ?? "" });
    tick();
    await h.run("people.save.v1", { contact: { ...draft("Mira", { company: "School" }), id: mira.id } });
    expect(await h.undo(change)).toEqual({ undone: 0, kept: 1 });
    expect(await h.page(1)).toEqual(["Mira, child"]);
  });

  it("gives way to the card of that name, with its word, when the person connects it", async () => {
    const h = host("Asha", "Mira Rao");
    await h.connect(1, "Mira Rao", "child");
    const joined = await h.connect(1, 2);
    expect([await h.page(1), await h.page(2)]).toEqual([["Mira Rao, child"], ["Asha, parent"]]);
    await h.undo(joined);
    expect(await h.page(1)).toEqual(["[Mira Rao], child"]);
    // The same from the other page.
    await h.connect(2, 1);
    expect(await h.page(1)).toEqual(["Mira Rao, child"]);
  });

  it("cannot be made a card twice", async () => {
    const h = host("Asha", "Dev");
    await h.connect(1, 2);
    expect((await thrown(h.run("people.connect.card.v1", { link: h.links()[0]?.id ?? "" }))).code).toBe("invalid_input");
    expect((await thrown(h.run("people.connect.card.v1", {} as never))).code).toBe("not_found");
  });
});

describe("merging two cards", () => {
  it("moves the links, drops the double and the one between them, and Undo puts each back", async () => {
    const h = host("Asha Rao", "Asha R.", "Dev", "Mira");
    await h.connect(1, 3, "partner");
    await h.connect(2, 3, "friend");
    await h.connect(4, 2, "parent");
    await h.connect(1, 2, "colleague");
    await h.connect(1, "Tomas");
    await h.connect(2, "tomas", "neighbour");
    const before = h.links(), [asha, other] = h.people();
    const merged = await h.merge(1, 2);
    expect(await h.page(1)).toEqual(["Dev, partner", "Mira, child", "[Tomas], neighbour"]);
    expect([await h.page(3), await h.page(4)]).toEqual([["Asha Rao, partner"], ["Asha Rao, parent"]]);
    expect(h.links()).toHaveLength(3);
    expect(await h.undo(merged)).toEqual({ undone: 2, kept: 0 });
    const sorted = (l: Link[]) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(sorted(h.links())).toEqual(sorted(before));
    expect(h.people().slice(0, 1).concat(h.people().filter((c) => c.id === id(2)))).toEqual([asha, other]);
  });

  it("takes the other card's word where the kept one had none", async () => {
    const h = host("Asha Rao", "Asha R.", "Dev");
    await h.connect(1, 3);
    await h.connect(3, 2, "manager");
    await h.merge(1, 2);
    expect([await h.page(1), await h.page(3)]).toEqual([["Dev, reports to them"], ["Asha Rao, manager"]]);
  });
});

describe("removing someone", () => {
  it("takes their links along, and Undo brings them back though the other person changed", async () => {
    const h = host("Asha", "Dev", "Mira");
    await h.connect(1, 2, "partner");
    await h.connect(1, "Tomas", "friend");
    await h.connect(2, 3, "child");
    const before = h.links();
    const gone = await h.remove(1);
    expect(h.links()).toEqual([before[2]]);
    tick();
    await h.run("people.save.v1", { contact: { ...draft("Dev Rao"), id: id(2) } });
    expect(await h.undo(gone)).toEqual({ undone: 1, kept: 0 });
    expect(await h.page(1)).toEqual(["Dev Rao, partner", "[Tomas], friend"]);
    expect(await h.page(2)).toEqual(["Asha, partner", "Mira, child"]);
  });

  it.each([[0, 1], [1, 0]])("brings a link back when both were removed, whichever is undone first (%i, %i)", async (first, second) => {
    const h = host("Asha", "Dev");
    await h.connect(1, 2, "parent");
    const gone = [await h.remove(1), await h.remove(2)];
    expect(h.links()).toEqual([]);
    await h.undo(gone[first]);
    expect(h.links()).toEqual([]);
    await h.undo(gone[second]);
    expect(await h.page(1)).toEqual(["Dev, parent"]);
  });

  it("does not leave a link behind when adding the card is undone, or bring one to someone who is gone", async () => {
    const h = host("Asha", "Dev");
    const { contact: mira, change } = await h.run("people.save.v1", { contact: draft("Mira") });
    await h.run("people.connect.v1", { of: id(1), to: mira.id });
    await h.undo(change);
    expect(h.links()).toEqual([]);
    await h.connect(1, 2);
    const off = (await h.run("people.disconnect.v1", { link: h.links()[0]?.id ?? "" })).change;
    await h.remove(2);
    expect((await thrown(h.undo(off))).code).toBe("not_found");
    expect(h.links()).toEqual([]);
  });

  it("leaves the pairs kept apart alone when a connection comes off", async () => {
    const h = host("Asha", "Dev");
    await h.run("people.notsame.v1", { a: id(1), b: id(2) });
    await h.connect(1, 2);
    await h.run("people.disconnect.v1", { link: h.links()[0]?.id ?? "" });
    expect((await h.run("people.notsame.list.v1")).pairs).toHaveLength(1);
  });
});

it("writes nothing when a write fails half way", async () => {
  const h = host("Asha", "Dev");
  await h.connect(1, 2, "partner");
  const before = JSON.stringify([...h.store].sort());
  h.options.onWrite = (op, key) => { if (op === "delete" && key.startsWith("link/")) { h.options.onWrite = undefined; throw new Error("disk full"); } };
  expect((await thrown(h.remove(1))).detail?.reason).toBe("nothing_kept");
  expect(JSON.stringify([...h.store].sort())).toBe(before);
});

describe("files", () => {
  const read = (...lines: string[]) => readVcard(card("FN:Asha Rao", ...lines), "c.vcf");
  it("reads what Apple, Android, Outlook, KDE and 4.0 write", () => {
    expect(read("item1.X-ABRELATEDNAMES;type=pref:Dev Rao", "item1.X-ABLabel:_$!<Spouse>!$_", "item2.X-ABRELATEDNAMES:Mira", "item2.X-ABLabel:_$!<Daughter>!$_", "item3.X-ABRELATEDNAMES:Sam", "item3.X-ABLabel:Choir friend", "X-ABRELATEDNAMES:Jo", "X-ABRELATEDNAMES:").drafts[0]?.related)
      .toEqual([{ name: "Dev Rao", word: "partner" }, { name: "Mira", word: "daughter" }, { name: "Sam", word: "Choir friend" }, { name: "Jo" }]);
    expect(read("X-SPOUSE:Dev Rao", "X-MS-MANAGER:Lena Berg", "X-ASSISTANT:Tomas", "X-KADDRESSBOOK-X-AssistantsName:Ida", "X-CHILD:Mira", "X-CHILD:Mira", "X-SPOUSES-CAR:no").drafts[0]?.related)
      .toEqual([{ name: "Dev Rao", word: "partner" }, { name: "Lena Berg", word: "manager" }, { name: "Tomas", word: "assistant" }, { name: "Ida", word: "assistant" }, { name: "Mira", word: "child" }]);
    expect(read("X-ANDROID-CUSTOM:vnd.android.cursor.item/relation;Dev Rao;14;;;", "X-ANDROID-CUSTOM:vnd.android.cursor.item/relation;Sam;0;Coach;;").drafts[0]?.related).toEqual([{ name: "Dev Rao", word: "partner" }, { name: "Sam", word: "Coach" }]);
    const four = read("RELATED;VALUE=text;TYPE=\"pref,co-worker\":Sam\\, Jr.", "RELATED;TYPE=sibling:Bina Rao", "RELATED;TYPE=friend:urn:uuid:f81d", "RELATED;TYPE=me;VALUE=text:Asha R.", "RELATED;TYPE=contact;VALUE=text:Ida");
    expect(four.drafts[0]?.related).toEqual([{ name: "Sam, Jr.", word: "colleague" }, { name: "Bina Rao", word: "sister or brother" }, { name: "Ida" }]);
    expect(four.left).toEqual({ "unnamed connection": 1 });
  });

  it("holds a card to the limit and says so", () => {
    const out = read(...Array.from({ length: LIMITS.linked + 3 }, (_, i) => `X-CHILD:Child ${i}`));
    expect([out.drafts[0]?.related?.length, out.shortened]).toEqual([LIMITS.linked, 3]);
  });

  it("links a name to a card only when exactly one person has it, in the file or here", async () => {
    const h = host("Dev Rao", "Sam Lee", "Sam Lee", "Mira Berg");
    const change = await h.load(card("FN:Asha Rao", "X-SPOUSE:Dev Rao", "X-MANAGER:Sam Lee", "X-ASSISTANT:Ida Holm", "X-CHILD:Mira", "X-CHILD:Asha Rao") + card("FN:Ida Holm"));
    // "Mira" is also part of "Mira Berg", who may be someone else, and nobody is their own child.
    expect(await h.page(h.idOf("Asha Rao"))).toEqual(["Dev Rao, partner", "[Asha Rao], child", "[Mira], child", "[Sam Lee], manager", "Ida Holm, assistant"]);
    expect(await h.page(1)).toEqual(["Asha Rao, partner"]);
    await h.undo(change);
    expect([h.links(), h.people().length]).toEqual([[], 4]);
  });

  it("makes one link of two cards that name each other, with the word that says most", async () => {
    const h = host();
    await h.load(card("FN:Asha Rao", "item1.X-ABRELATEDNAMES:Mira Rao", "item1.X-ABLabel:_$!<Daughter>!$_", "X-ABRELATEDNAMES:Dev Rao") + card("FN:Mira Rao", "item1.X-ABRELATEDNAMES:Asha Rao", "item1.X-ABLabel:_$!<Parent>!$_") + card("FN:Dev Rao", "X-SPOUSE:Asha Rao"));
    expect(h.links()).toHaveLength(2);
    expect(await h.page(h.idOf("Asha Rao"))).toEqual(["Dev Rao, partner", "Mira Rao, child"]);
  });

  it("adds only new names to someone who is here, and leaves the word the person chose", async () => {
    const h = host("Asha Rao", "Dev Rao");
    await h.connect(1, 2, "Best friend");
    const plan = (text: string) => planImport(readVcard(text, "c.vcf").drafts, h.people(), () => ["Dev Rao"]);
    expect(plan(card("FN:Asha Rao", "X-SPOUSE:Dev Rao"))).toMatchObject({ add: [], fill: [], same: 1 });
    expect(plan(card("FN:Asha Rao", "X-SPOUSE:Dev Rao", "X-CHILD:Mira", "X-CHILD:Jo"))).toMatchObject({ fill: [{ gains: ["2 connections"], next: { related: [{ name: "Mira", word: "child" }, { name: "Jo", word: "child" }] } }] });
    await h.load(card("FN:Asha Rao", "X-SPOUSE:Dev Rao", "X-CHILD:Mira"));
    expect(await h.page(1)).toEqual(["[Mira], child", "Dev Rao, Best friend"]);
    expect(h.people().some((c) => "related" in c)).toBe(false);
  });

  it("writes names in Apple's form, and reads its own file back as the same connections", async () => {
    const h = host("Asha Rao", "Dev Rao", "Lena; Berg, Dr.");
    await h.connect(1, 2, "partner");
    await h.connect(1, 3, "manager");
    await h.connect(1, "Mira", "Goddaughter");
    await h.connect(3, 2, "Tennis, on Fridays");
    await h.connect(2, "Jo");
    const index = byPerson(h.links());
    const names = new Map(h.people().map((c) => [c.id, c.name]));
    const text = writeVcard(h.people(), false, (c) => connectionsOf(c.id, index.get(c.id) ?? [], (x) => names.get(x)));
    expect(text).toContain("item1.X-ABRELATEDNAMES:Dev Rao\r\nitem1.X-ABLabel:_$!<Partner>!$_\r\n");
    expect(text).not.toMatch(/c_0|n_/);
    const other = host();
    await other.load(text);
    for (const name of names.values()) expect(await other.page(other.idOf(name))).toEqual(await h.page(h.idOf(name)));
    expect(other.links()).toHaveLength(h.links().length);
  });

  it("never puts a connection in a code, its text, or what goes to Keep in touch", () => {
    const asha = { ...contact(id(1), "Asha Rao", { phones: [{ value: "555-0100" }] }), related: [{ name: "Dev Rao", word: "partner" }] };
    const on = new Set(partsOf(asha).map((p) => p.key));
    expect(codeText(asha, on) + cardText(asha, on) + JSON.stringify(sentFor(asha, "2026-12-24")) + writeVcard([asha], true, () => asha.related)).not.toMatch(/Dev|partner/);
  });

  it("refuses names that are none, and keeps nothing", async () => {
    const h = host();
    for (const related of [[{ name: 4 }], [{ name: "Dev", word: 4 }], ["x"]]) expect((await thrown(h.run("people.import.v1", { fileName: "f", add: [{ ...draft("Asha"), related }], fill: [] } as never))).code).toBe("invalid_input");
    expect(h.store.size).toBe(0);
  });
});

it("finds someone by the whole name only", () => {
  const find = whoIsNamed([contact("a", "Dev Rao"), contact("b", "Mira"), contact("c", "Sunita Rao"), contact("d", "Jo"), contact("e", "Jo Lee")]);
  expect([find("rao, dev", "x"), find("Mira", "x"), find("Rao", "x"), find("Jo", "x"), find("Mira", "b"), find("Dev", "x"), find("", "x")]).toEqual(["a", "b", undefined, undefined, undefined, undefined, undefined]);
});

describe("5,000 people with 5,000 links", () => {
  const full = () => {
    const h = fakeHost(worker);
    const all = Array.from({ length: LIMITS.people }, (_, i) => contact(id(i), `Person ${i}`));
    for (const c of all) h.store.set(`p/${c.id}`, c);
    for (let i = 0; i < 5000; i++) {
      const [a, b] = [id(i), id((i + 1) % 5000)].sort() as [string, string];
      h.store.set(`link/${a}|${b}`, { id: `${a}|${b}`, of: a, to: b, word: "friend", updatedAt: 1 } satisfies Link);
    }
    return { h, all };
  };
  it("reads the contacts with no more calls than without links, and the links beside them", async () => {
    const { h } = full();
    expect((await h.run("people.list.v1")).people).toHaveLength(5000);
    expect(h.host.calls).toHaveLength(11);
    const start = performance.now();
    const { links } = await h.run("people.links.v1");
    const index = byPerson(links);
    expect([links.length, index.get(id(7))?.length]).toEqual([5000, 2]);
    expect(performance.now() - start).toBeLessThan(1500);
    // One connection reads the keys and its own few links, not all of them.
    const calls = h.host.calls.length;
    await h.run("people.connect.v1", { of: id(1), to: id(9), word: "partner" });
    expect(h.host.calls.length - calls).toBeLessThan(15);
  });

  it("removes everyone at once and brings everything back", async () => {
    const { h, all } = full();
    const { change } = await h.run("people.remove.v1", { ids: all.map((c) => c.id) });
    expect([...h.store.keys()].some((k) => k.startsWith("link/") || k.startsWith("p/"))).toBe(false);
    expect(await h.run("people.undo.v1", { change: change.id })).toEqual({ undone: 5000, kept: 0 });
    // Every card and link, and the one key that says whom the widget reads (glance.ts).
    expect([...h.store.keys()].filter((k) => k !== "glance")).toHaveLength(10_000);
  }, 30_000);

  it("imports them from a file in one go", async () => {
    const text = Array.from({ length: 5000 }, (_, i) => card(`FN:Person ${i} Example`, `X-SPOUSE:Person ${i % 2 ? i - 1 : i + 1} Example`, `X-MANAGER:Person ${(i + 100) % 5000} Example`)).join("");
    const h = host();
    const start = performance.now();
    await h.load(text);
    expect(performance.now() - start).toBeLessThan(15_000);
    expect(h.links()).toHaveLength(7500);
  }, 30_000);
});
