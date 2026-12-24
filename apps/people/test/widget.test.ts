// "Your people", the widget: whose clock it shows, what it offers to do in place, and who may ask for it.
import { checkWidgetData } from "@mini/sdk";
import type { WidgetData } from "@mini/types";
import { describe, expect, it } from "vitest";
import { READ_ALL } from "../src/glance";
import worker from "../src/worker";
import { callWords, yourPeople } from "../src/widget";
import { contact, draft, fakeHost, manifest, thrown } from "./fake-ctx";

const NOW = Date.UTC(2026, 11, 24, 8, 50);
const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
const old = { createdAt: NOW - 90 * 86_400_000 };
const show = (people: Parameters<typeof yourPeople>[0], mine: string | null = null) => {
  const d = yourPeople(people, people.length, mine, "Europe/London", NOW);
  expect(checkWidgetData(d)).toBeNull();
  for (const i of d.items ?? []) expect(i.private).toBe(true);
  expect([...(d.glance?.text ?? "")].length).toBeLessThanOrEqual(24);
  return d;
};

describe("Your people", () => {
  it("puts the ones it is a good time to call first, and says why not for the others", () => {
    const d = show([
      contact(id(1), "Mira Okafor", { ...old, starred: true, zone: "America/New_York" }),
      contact(id(2), "Asha Rao", { ...old, starred: true, zone: "Asia/Kolkata" }),
      contact(id(3), "Ben", { ...old, starred: true, company: "Kite", role: "Designer" }),
      contact(id(4), "Zoe", { ...old, starred: true, zone: "Europe/London" }),
      contact(id(5), "Someone else", old),
    ]);
    expect(d.items?.map((i) => [i.title, i.subtitle])).toEqual([
      ["Asha Rao", "14:20 there, a good time to call"], ["Zoe", "Same time as you, it is early"], ["Ben", "Designer, Kite"], ["Mira Okafor", "03:50 there, it is night"],
    ]);
    expect([d.value, d.unit, d.glance?.text]).toEqual([1, "good to call", "1 good to call now"]);
    expect(d.items?.[0]).toMatchObject({ open: { params: { person: id(2) } }, more: [{ id: "people.star.v1", input: { id: id(2), starred: false } }] });
  });

  it("says the evening, and a day that is not today", () => {
    const at = (minute: number, day = 0, ahead = 60) => callWords({ minute, ahead, day, night: minute >= 1320 || minute < 420 });
    expect([at(9 * 60), at(18 * 60), at(17 * 60 + 59), at(60, 1)]).toEqual(["09:00 there, a good time to call", "18:00 there, it is evening", "17:59 there, a good time to call", "01:00 tomorrow there, it is night"]);
  });

  it("offers a star on who was added lately, and never lists the person's own card", () => {
    const d = show([contact(id(1), "Me", { starred: true, createdAt: NOW }), contact(id(2), "Asha Rao", { createdAt: NOW - 1000 }), contact(id(3), "Ben", { createdAt: NOW - 3 * 86_400_000 }), contact(id(4), "Cy", old)], id(1));
    expect(d.items?.map((i) => [i.title, i.subtitle, i.action?.label])).toEqual([["Asha Rao", "Added today", "Star"], ["Ben", "Added this week", "Star"], ["Cy", undefined, "Star"]]);
    expect(d.footer?.text).toMatch(/^Star the ones you call/);
  });

  it("holds nothing that is written on a card but the name, the role and the company", () => {
    const d = show([contact(id(1), "Asha Rao", { starred: true, phones: [{ value: "+91 98450 12345" }], emails: [{ value: "asha@example.com" }], about: "Secret words", birthday: { month: 5, day: 4 } })]);
    expect(JSON.stringify(d)).not.toMatch(/98450|example\.com|Secret|birthday/i);
  });

  it("adds a person by name and stars them, and both can be taken back", async () => {
    const h = fakeHost(worker), PERSON = { actor: { kind: "user" } } as never;
    const look = () => h.run("people.widget.yours.v1", {}, PERSON) as Promise<WidgetData>;
    const first = await look();
    expect([first.kind, first.add?.id, first.add?.field]).toEqual(["empty", "people.add.v1", "name"]);
    const { contact: asha, undo } = await h.run("people.add.v1", { name: "  Asha Rao " }, PERSON);
    const row = (await look()).items?.[0];
    expect([row?.title, row?.subtitle]).toEqual(["Asha Rao", "Added today"]);
    await h.run("people.star.v1", row?.action?.input as never, PERSON);
    expect((await h.run("people.list.v1")).people[0]?.starred).toBe(true);
    await h.run("people.star.v1", row?.action?.undo?.input as never, PERSON);
    expect((await h.run("people.list.v1")).people[0]).toEqual({ ...asha, updatedAt: expect.any(Number) });
    const again = await h.run("people.add.v1", { name: "Ben" }, PERSON);
    await h.run(again.undo.action as "people.undo.v1", again.undo.input, PERSON);
    expect((await h.run("people.list.v1")).people.map((p) => p.name)).toEqual(["Asha Rao"]);
    expect(undo.action).toBe("people.undo.v1");
    expect((await thrown(h.run("people.add.v1", { name: " " }, PERSON))).message).toBe("Add a name first.");
  });

  it("reads a few cards of a very long list, and still finds the starred ones and the newest", async () => {
    const h = fakeHost(worker);
    const more = (n: number, star: number) => h.run("people.import.v1", { fileName: "all.vcf", fill: [], add: Array.from({ length: n }, (_, i) => draft(`Person ${i}`, i === star ? { starred: true } : {})) });
    await more(READ_ALL + 300, 500);
    const look = async () => { const d = await h.run("people.widget.yours.v1"); return [d.value, d.unit, d.items?.filter((i) => i.icon === "star").map((i) => i.title)]; };
    expect(await look()).toEqual([1, "starred", ["Person 500"]]);
    const kept = h.store.get("glance") as { starred: string[]; lately: string[] };
    expect([kept.starred.length, kept.lately.length]).toEqual([1, 6]);
    const { contact: zed } = await h.run("people.add.v1", { name: "Zed" });
    expect((await h.run("people.widget.yours.v1")).items?.[1]?.title).toBe("Zed");
    await h.run("people.star.v1", { id: zed.id, starred: true });
    expect(await look()).toEqual([2, "starred", ["Person 500", "Zed"]]);
    const { change } = await h.run("people.remove.v1", { ids: kept.starred });
    expect(await look()).toEqual([1, "starred", ["Zed"]]);
    await h.run("people.undo.v1", { change: change.id });
    expect(await look()).toEqual([2, "starred", ["Person 500", "Zed"]]);
  });

  it("answers the person only: not an agent, another app or a run", async () => {
    const h = fakeHost(worker);
    await h.run("people.save.v1", { contact: draft("Asha Rao") });
    for (const caller of [{ actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "user" }, task: "run_1" }]) {
      expect((await thrown(h.run("people.widget.yours.v1", {}, caller as never))).code).toBe("forbidden");
      expect((await thrown(h.run("people.add.v1", { name: "X" }, caller as never))).code).toBe("forbidden");
    }
  });

  it("has a preview Mini can draw, with the buttons the widget has", () => {
    const [w] = manifest.widgets;
    expect(checkWidgetData(w.preview)).toBeNull();
    expect(JSON.stringify(w.preview).length).toBeLessThan(8192);
    expect(w.preview.add.id).toBe("people.add.v1");
  });
});
