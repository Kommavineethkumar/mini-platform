// Photos in the worker: kept beside the cards, moved by id, undone with their change, and gone when nobody needs them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { personItem } from "../src/launcherScreen";
import { sentFor } from "../src/core/keepintouch";
import { codeText, pickCard, partsOf } from "../src/core/card";
import { LIMITS, type Contact } from "../src/types";
import worker from "../src/worker";
import { contact, draft, fakeHost, thrown } from "./fake-ctx";
import { base64, jpeg, photo, svg } from "./pictures";

const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
const tick = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.UTC(2026, 11, 24, 9)); });
afterEach(() => { vi.useRealTimers(); });

function keeping(people: Contact[], options = {}) {
  const h = fakeHost(worker, options);
  for (const p of people) h.store.set(`p/${p.id}`, p);
  const card = (n: number) => h.store.get(`p/${id(n)}`) as Contact | undefined;
  const photos = () => [...h.store].filter(([k]) => k.startsWith("photo/")).map(([, v]) => v);
  const shown = (n: number) => h.store.get(`photo/${card(n)?.photo}`);
  const set = async (n: number, p: string | null) => { tick(); return h.run("people.photo.set.v1", { id: id(n), photo: p }); };
  const undo = async (change: { id: string } | null) => { tick(); return h.run("people.undo.v1", { change: change?.id ?? "" }); };
  const rest = () => [...h.store.keys()].filter((k) => k.startsWith("loose/") || k.endsWith("/photos"));
  return { ...h, card, photos, shown, set, undo, rest };
}
const [A, B, C] = [photo(1), photo(2), photo(3)];

describe("one person's photo", () => {
  it("goes on, is changed and comes off, each with its Undo", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    const on = await h.set(1, A);
    expect(on.change?.label).toBe("Added a photo of Asha Rao");
    expect(JSON.stringify(on.contact)).not.toContain("base64");
    expect(await h.run("people.photos.v1", { ids: [on.contact.photo ?? ""] })).toEqual({ photos: { [on.contact.photo ?? ""]: A } });
    const other = await h.set(1, B);
    expect([other.change?.label, h.shown(1)]).toEqual(["Changed the photo of Asha Rao", B]);
    const off = await h.set(1, null);
    expect([off.change?.label, h.card(1)?.photo]).toEqual(["Took the photo off Asha Rao", undefined]);
    expect((await h.set(1, null)).change).toBeNull();
    await h.undo(off.change);
    expect(h.shown(1)).toBe(B);
    await h.undo(other.change);
    expect([h.shown(1), h.photos()]).toEqual([A, [A]]);
    await h.undo(on.change);
    expect([...h.store]).toEqual([[`p/${id(1)}`, contact(id(1), "Asha Rao")]]);
  });

  it("stays through an edit and a tag, whatever is sent as the card", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    const { contact: c } = await h.set(1, A);
    tick();
    const { contact: d } = await h.run("people.save.v1", { contact: { ...draft("Asha R. Rao"), id: id(1), photo: "f_00000000000000000" } });
    expect(d.photo).toBe(c.photo);
    await h.run("people.tag.v1", { ids: [id(1)], add: "work" });
    expect(h.shown(1)).toBe(A);
    const { contact: fresh } = await h.run("people.save.v1", { contact: { ...draft("Mei"), photo: c.photo } });
    expect(fresh.photo).toBeUndefined();
  });

  it("comes with a new card or an edit as one change with one Undo, and is not left behind when that fails", async () => {
    const h = keeping([contact(id(1), "Ben Okafor")]), before = [...h.store];
    const made = await h.run("people.save.v1", { contact: draft("Asha Rao"), photo: A });
    expect([made.change.label, made.change.count, h.store.get(`photo/${made.contact.photo}`), h.rest()]).toEqual(["Added Asha Rao", 1, A, []]);
    await h.undo(made.change);
    expect([...h.store]).toEqual(before);
    tick();
    const edit = await h.run("people.save.v1", { contact: { ...draft("Ben Okafor", { company: "Blue Door" }), id: id(1) }, was: 1, photo: B });
    expect([h.shown(1), h.card(1)?.company]).toEqual([B, "Blue Door"]);
    await h.undo(edit.change);
    expect([...h.store]).toEqual(before);
    expect((await thrown(h.run("people.save.v1", { contact: draft("Asha Rao"), photo: "data:image/svg+xml;base64,AAAA" }))).code).toBe("invalid_input");
    expect((await thrown(h.run("people.save.v1", { contact: { ...draft("Ben"), id: id(1) }, was: 99, photo: A }))).code).toBe("conflict");
    h.options.onWrite = (op, key) => { if (op === "set" && key.startsWith("p/")) throw new Error("disk full"); };
    expect((await thrown(h.run("people.save.v1", { contact: draft("Asha Rao"), photo: A }))).message).toContain("nothing was changed");
    expect([...h.store]).toEqual(before);
  });

  it("is checked by its bytes, and nothing is written when it is refused", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    const before = [...h.store];
    for (const bad of [`data:image/webp;base64,${base64(jpeg(64))}`, `data:image/svg+xml;base64,${base64(svg())}`, photo(0, 300), "https://example.com/a.webp", 4, undefined, `data:image/jpeg;base64,${base64(jpeg(64, 64, 50_000))}`]) {
      expect((await thrown(h.run("people.photo.set.v1", { id: id(1), photo: bad as never }))).code).toBe("invalid_input");
    }
    expect((await thrown(h.run("people.photo.set.v1", { id: id(2), photo: A }))).code).toBe("not_found");
    for (const photos of [[], "x", [A, "x"], Array.from({ length: 41 }, () => A)]) expect((await thrown(h.run("people.photos.keep.v1", { photos } as never))).code).toBe("invalid_input");
    for (const ids of [[], undefined, Array.from({ length: 41 }, () => "f")]) expect((await thrown(h.run("people.photos.v1", { ids } as never))).code).toBe("invalid_input");
    expect([...h.store]).toEqual(before);
  });

  it("reads photos only: another key, a broken one and one that is gone are left out", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    h.store.set("photo/f_00000000000000001", "<svg>");
    expect(await h.run("people.photos.v1", { ids: ["../p/x", `p/${id(1)}`, "f_00000000000000001", "f_00000000000000002"] })).toEqual({ photos: {} });
  });

  it("leaves nothing behind when it cannot be saved", async () => {
    let full = true;
    const h = keeping([contact(id(1), "Asha Rao")], { onWrite: (op: string, key: string) => { if (full && op === "set" && key.startsWith("p/")) { full = false; throw new Error("disk full"); } } });
    expect(await thrown(h.set(1, A))).toMatchObject({ code: "internal", detail: { reason: "nothing_kept" } });
    expect([...h.store]).toEqual([[`p/${id(1)}`, contact(id(1), "Asha Rao")]]);
    h.options.onWrite = (op: string, key: string) => { if (op === "set" && key.startsWith("photo/")) throw new Error("disk full"); };
    expect((await thrown(h.set(1, A))).message).toBe("Mini could not keep the photos, so nothing was changed. Try again.");
    expect(h.store.size).toBe(1);
  });
});

describe("two cards for one person", () => {
  it.each([["the kept card's own", A, B, A], ["the other's when the kept card has none", null, B, B], ["the kept card's when the other has none", A, null, A]])("keeps %s, and Undo gives each its own again", async (_, keep, drop, wins) => {
    const h = keeping([contact(id(1), "Asha Rao"), contact(id(2), "A. Rao")]);
    if (keep) await h.set(1, keep);
    if (drop) await h.set(2, drop);
    const were = [h.card(1), h.card(2)];
    tick();
    const { change } = await h.run("people.merge.v1", { keep: id(1), drop: id(2), result: draft("Asha Rao") });
    expect([h.shown(1), h.card(2)]).toEqual([wins, undefined]);
    await h.undo(change);
    expect([h.card(1), h.card(2)]).toEqual(were);
    expect([keep && h.shown(1), drop && h.shown(2)]).toEqual([keep, drop]);
  });

  it("does not lose a photo that moved to the kept card when the merge is forgotten", async () => {
    const h = keeping([contact(id(1), "Asha Rao"), contact(id(2), "A. Rao"), contact(id(3), "Ash")]);
    await h.set(2, B);
    await h.run("people.merge.v1", { keep: id(1), drop: id(2), result: draft("Asha Rao") });
    tick();
    await h.run("people.merge.v1", { keep: id(3), drop: id(1), result: draft("Ash") });
    tick(31 * DAY);
    await h.run("people.save.v1", { contact: draft("Later") });
    expect([h.shown(3), h.photos()]).toEqual([B, [B]]);
  });
});

describe("photos nobody needs any more", () => {
  it("stay while the removal can be undone, and are gone for good after", async () => {
    const h = keeping([contact(id(1), "Asha Rao"), contact(id(2), "Ben Okafor")]);
    await h.set(1, A);
    await h.set(2, B);
    const { change } = await h.run("people.remove.v1", { ids: [id(1)] });
    expect(h.photos()).toEqual([A, B]);
    await h.undo(change);
    expect(h.shown(1)).toBe(A);
    tick();
    await h.run("people.remove.v1", { ids: [id(1)] });
    tick(31 * DAY);
    await h.run("people.save.v1", { contact: draft("Later") });
    expect([h.photos(), h.rest(), h.shown(2)]).toEqual([[B], [], B]);
  });

  it("go with the eleventh change after, and not before", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    await h.set(1, A);
    await h.set(1, B);
    for (let i = 0; i < 9; i++) { tick(); await h.run("people.save.v1", { contact: draft(`P${i}`) }); }
    expect(h.photos()).toEqual([A, B]);
    tick();
    await h.run("people.save.v1", { contact: draft("One more") });
    expect([h.photos(), h.shown(1)]).toEqual([[B], B]);
  });

  it("stay when an older change is undone and a newer one still holds them", async () => {
    const h = keeping([]);
    const { ids: [p] } = await h.run("people.photos.keep.v1", { photos: [A] });
    const { change: came } = await h.run("people.import.v1", { fileName: "a.vcf", add: [draft("Asha Rao", { photo: p })], fill: [] });
    const [asha] = (await h.run("people.list.v1")).people;
    tick();
    const { change: went } = await h.run("people.remove.v1", { ids: [asha?.id ?? ""] });
    await h.undo(came);
    expect(h.photos()).toEqual([A]);
    await h.undo(went);
    expect((await h.run("people.list.v1")).people).toEqual([asha]);
    expect((await h.run("people.photos.v1", { ids: [p ?? ""] })).photos).toEqual({ [p ?? ""]: A });
  });

  it("are cleared with a later change when an import never came, but not while it may still come", async () => {
    const h = keeping([]);
    await h.run("people.photos.keep.v1", { photos: [A, B] });
    tick(30 * 60_000);
    await h.run("people.save.v1", { contact: draft("Mei") });
    expect(h.photos()).toEqual([A, B]);
    tick(31 * 60_000);
    await h.run("people.save.v1", { contact: draft("Ben") });
    expect([h.photos(), h.rest()]).toEqual([[], []]);
  });

  it("are looked for in the cards only when there is one", async () => {
    const h = keeping(Array.from({ length: 1200 }, (_, i) => contact(id(i), `P${i}`)));
    // Whom the widget reads is known already (glance.ts): the first change after a long list came to be reads the cards for that, once.
    h.store.set("glance", { starred: [], lately: [] });
    for (let i = 0; i < 11; i++) { tick(); await h.run("people.save.v1", { contact: { ...draft(`Q${i}`), id: id(5) } }); }
    expect(h.host.calls.filter((c) => c.op === "getMany" && (c.args as { keys: string[] }).keys.length > 100)).toEqual([]);
  });
});

describe("importing photos", () => {
  it("puts each on its own card, fills one only where there is none, and one Undo takes all of it back", async () => {
    const h = keeping([contact(id(1), "Asha Rao"), contact(id(2), "Ben Okafor")]);
    await h.set(1, A);
    const were = [...h.store];
    const { ids: [x, y, z] } = await h.run("people.photos.keep.v1", { photos: [B, C, photo(9)] });
    tick();
    const { change, added, filled } = await h.run("people.import.v1", {
      fileName: "a.vcf", add: [draft("Mei Chen", { photo: x }), draft("Tomas Lind")],
      fill: [{ ...h.card(1) as Contact, company: "Kite", photo: y }, { ...h.card(2) as Contact, photo: z }],
    });
    expect([added, filled, h.shown(1), h.shown(2)]).toEqual([2, 2, A, photo(9)]);
    const all = (await h.run("people.list.v1")).people;
    expect(all.map((c) => [c.name, h.store.get(`photo/${c.photo}`)]).sort()).toEqual([["Asha Rao", A], ["Ben Okafor", photo(9)], ["Mei Chen", B], ["Tomas Lind", undefined]]);
    expect(await h.undo(change)).toEqual({ undone: 4, kept: 0 });
    // The one that was not needed goes an hour later, like any that no card took.
    tick(2 * 3_600_000);
    await h.run("people.photo.set.v1", { id: id(2), photo: null });
    await h.run("people.tag.v1", { ids: [id(2)], add: "x" });
    expect([h.photos(), h.rest()]).toEqual([[A], []]);
    expect(h.store.get(`p/${id(1)}`)).toEqual(new Map(were).get(`p/${id(1)}`));
  });

  it("takes only a photo that was kept for it", async () => {
    const h = keeping([contact(id(1), "Asha Rao")]);
    const { contact: c } = await h.set(1, A);
    for (const p of [c.photo, "f_00000000000000000", A, 4, { a: 1 }]) {
      expect((await thrown(h.run("people.import.v1", { fileName: "a.vcf", add: [draft("Mei", { photo: p as never })], fill: [] }))).code).toBe("conflict");
    }
    expect(h.photos()).toEqual([A]);
  });

  it("takes its photos back when the import fails half way", async () => {
    let writes = 0;
    const h = keeping([], { onWrite: (op: string, key: string) => { if (op === "set" && key.startsWith("p/") && ++writes === 20) throw new Error("disk full"); } });
    const { ids } = await h.run("people.photos.keep.v1", { photos: Array.from({ length: 40 }, (_, i) => photo(i)) });
    expect((await thrown(h.run("people.import.v1", { fileName: "a.vcf", add: ids.map((p, i) => draft(`P${i}`, { photo: p })), fill: [] }))).detail?.reason).toBe("nothing_kept");
    expect(h.store.size).toBe(0);
  });

  it("brings 5,000 people and 1,000 photos in as one change, and the list is read as before", async () => {
    const h = keeping([]);
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) ids.push(...(await h.run("people.photos.keep.v1", { photos: Array.from({ length: 40 }, (_, n) => photo(i * 40 + n)) })).ids);
    const add = Array.from({ length: LIMITS.people }, (_, i) => draft(`Person ${i}`, i % 5 ? {} : { photo: ids[i / 5] }));
    const { change } = await h.run("people.import.v1", { fileName: "all.vcf", add, fill: [] });
    expect([h.photos().length, h.rest()]).toEqual([1000, []]);
    const from = h.host.calls.length;
    const { people } = await h.run("people.list.v1");
    const calls = h.host.calls.slice(from).map((c) => [c.op, ((c.args as { keys?: string[] }).keys ?? []).every((k) => k.startsWith("p/"))]);
    expect(calls).toEqual([["list", true], ...Array.from({ length: 10 }, () => ["getMany", true])]);
    expect(people.filter((c) => c.photo)).toHaveLength(1000);
    expect(JSON.stringify(people)).not.toContain("data:");
    expect(await h.undo(change)).toEqual({ undone: 5000, kept: 0 });
    expect(h.store.size).toBe(0);
  }, 60_000);
});

it("never goes into a code, the file beside it, Keep in touch or the launcher", async () => {
  const h = keeping([contact(id(1), "Asha Rao", { phones: [{ value: "555-0100" }] })]);
  const { contact: c } = await h.set(1, A);
  const on = new Set(partsOf(c).map((p) => p.key));
  for (const out of [codeText(c, on), pickCard(c, on), personItem(c), sentFor(c, "2026-12-24"), await h.run("people.launcher.find.v1", { query: "asha" })]) expect(JSON.stringify(out)).not.toMatch(/photo|f_0/i);
});
