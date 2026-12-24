// The mark on the person's own card: one at a time, and it goes where the card goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { contact, draft, fakeHost, thrown } from "./fake-ctx";

const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.UTC(2026, 11, 24, 9)); });
afterEach(() => { vi.useRealTimers(); });

function host(...names: string[]) {
  const h = fakeHost(worker);
  names.forEach((name, i) => { h.store.set(`p/${id(i + 1)}`, contact(id(i + 1), name)); });
  return {
    ...h,
    mark: (n: number | null, show?: string[]) => h.run("people.me.set.v1", { me: n === null ? null : { id: id(n), ...(show ? { show } : {}) } }),
    me: async () => (await h.run("people.me.v1")).me,
    undo: (c: { change: { id: string } }) => h.run("people.undo.v1", { change: c.change.id }),
    merge: (keep: number, drop: number) => h.run("people.merge.v1", { keep: id(keep), drop: id(drop), result: draft("Asha Rao") }),
    remove: (...n: number[]) => h.run("people.remove.v1", { ids: n.map(id) }),
  };
}

it("is on one card, comes off, and stays through an edit with what was ticked", async () => {
  const h = host("Asha", "Tomas");
  expect(await h.me()).toBeNull();
  await h.mark(1);
  await h.mark(2, ["work"]);
  expect(await h.me()).toEqual({ id: id(2), show: ["work"] });
  await h.run("people.save.v1", { contact: { ...draft("Tomas Lind"), id: id(2) } });
  expect(await h.me()).toEqual({ id: id(2), show: ["work"] });
  await h.mark(null);
  expect(await h.me()).toBeNull();
  expect(h.store.has("me")).toBe(false);
});

it("refuses a card that is not there and a list that is not one", async () => {
  const h = host("Asha");
  expect((await thrown(h.mark(7))).code).toBe("not_found");
  expect((await thrown(h.run("people.me.set.v1", {} as never))).code).toBe("not_found");
  for (const show of ["work", [4], Array.from({ length: 200 }, () => "work"), ["x".repeat(9999)]]) expect((await thrown(h.run("people.me.set.v1", { me: { id: id(1), show } } as never))).code).toBe("invalid_input");
  expect(h.store.has("me")).toBe(false);
});

it("goes with a removed card, and comes back with it", async () => {
  const h = host("Asha", "Tomas");
  await h.mark(1, ["birthday"]);
  const gone = await h.remove(1);
  expect(await h.me()).toBeNull();
  expect(h.store.has("me")).toBe(false);
  await h.undo(gone);
  expect(await h.me()).toEqual({ id: id(1), show: ["birthday"] });
  // Another card was marked in between: that one stays.
  const again = await h.remove(1);
  await h.mark(2);
  await h.undo(again);
  expect(await h.me()).toEqual({ id: id(2) });
});

it("follows a merge to the card that is kept, and back again", async () => {
  const h = host("Asha", "A. Rao", "Tomas");
  await h.mark(2, ["work"]);
  const merged = await h.merge(1, 2);
  expect(await h.me()).toEqual({ id: id(1), show: ["work"] });
  await h.mark(1, ["birthday"]);
  await h.undo(merged);
  expect(await h.me()).toEqual({ id: id(2), show: ["birthday"] });
  // The kept card is the marked one, and a merge of two others: nothing moves.
  const kept = await h.merge(2, 1);
  expect((await h.me())?.id).toBe(id(2));
  await h.undo(kept);
  const others = await h.merge(1, 3);
  expect((await h.me())?.id).toBe(id(2));
  await h.undo(others);
  expect((await h.me())?.id).toBe(id(2));
  // Taken off after a merge: Undo does not put it back on.
  const last = await h.merge(1, 2);
  await h.mark(null);
  await h.undo(last);
  expect(await h.me()).toBeNull();
});

it("goes when adding the card is undone", async () => {
  const h = host();
  const added = await h.run("people.save.v1", { contact: draft("Asha") });
  await h.run("people.me.set.v1", { me: { id: added.contact.id } });
  await h.undo(added);
  expect(h.store.has("me")).toBe(false);
});

it("is never someone to talk with again in the widget, and keeps its birthday", async () => {
  const h = host();
  const own = await h.run("people.save.v1", { contact: draft("Asha", { keepUp: { by: "2026-12-26" }, birthday: { month: 12, day: 28 } }) });
  await h.run("people.save.v1", { contact: draft("Tomas", { keepUp: { by: "2026-12-27" } }) });
  const rows = async () => ((await h.run("people.widget.soon.v1", { today: "2026-12-24" })) as { items: { title: string; icon: string }[] }).items.map((i) => `${i.title} ${i.icon}`);
  expect(await rows()).toEqual(["Asha clock", "Tomas clock", "Asha star"]);
  await h.run("people.me.set.v1", { me: { id: own.contact.id } });
  expect(await rows()).toEqual(["Tomas clock", "Asha star"]);
});
