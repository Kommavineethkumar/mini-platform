import { checkWidgetData } from "@mini/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Contact } from "../src/types";
import { WIDGET_ROWS } from "../src/widget";
import worker from "../src/worker";
import { APP, draft, fakeHost } from "./fake-ctx";

const TODAY = "2026-12-24";
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 9)); });
afterEach(() => { vi.useRealTimers(); });

interface Widget {
  kind: string; glance: { text: string }; empty?: { text: string }; footer?: { text: string };
  items: { title: string; subtitle: string; icon: string; private: boolean; open: unknown }[];
}
async function widget(people: [string, Partial<Contact>][], input: { today?: string } | undefined = { today: TODAY }) {
  const h = fakeHost(worker);
  for (const [name, more] of people) await h.run("people.save.v1", { contact: draft(name, more) });
  h.host.calls.length = 0;
  const w = await h.run("people.widget.soon.v1", input) as unknown as Widget;
  expect(checkWidgetData(w)).toBeNull();
  expect(w.glance.text.length).toBeLessThanOrEqual(24);
  for (const [name] of people) if (name) expect(w.glance.text).not.toContain(name);
  return { ...h, w };
}

describe("the days to remember widget", () => {
  it("lists the coming days, soonest first, each private and opening the person", async () => {
    const { w, store } = await widget([
      ["Tomas Lind", { keepUp: { by: "2026-12-27" } }], ["Asha Rao", { birthday: { month: 12, day: 25 } }], ["Mei", { birthday: { month: 6, day: 1 } }], ["Nobody special", {}],
    ]);
    expect(w.kind).toBe("list");
    expect(w.items.map((i) => [i.title, i.icon, i.private])).toEqual([["Asha Rao", "star", true], ["Tomas Lind", "clock", true]]);
    const asha = [...store.values()].find((v) => (v as Contact).name === "Asha Rao") as Contact;
    expect(w.items[0]?.open).toEqual({ app: APP, view: "main", params: { person: asha.id } });
    expect(w.items[0]?.subtitle).toMatch(/birthday|turns/i);
    expect(w.glance.text).toBe("2 days this week");
  });

  it("holds five rows and says how many more", async () => {
    const { w } = await widget(Array.from({ length: 8 }, (_, i) => [`P${i}`, { birthday: { month: 12, day: 25 } }]));
    expect(w.items).toHaveLength(WIDGET_ROWS);
    expect([w.footer?.text, w.glance.text]).toEqual(["3 more in People", "1 day this week"]);
  });

  it("speaks of nobody in the glance when the next day is later, or has passed", async () => {
    expect((await widget([["Asha", { birthday: { month: 1, day: 2 } }]])).w.glance.text).toBe("Next in 9 days");
    expect((await widget([["Asha", { keepUp: { by: "2026-12-20" } }]])).w.glance.text).toBe("Time to talk again");
  });

  it("says plainly that nothing is coming, or that nobody is here yet", async () => {
    const none = await widget([["Asha", {}]]);
    expect(none.w).toMatchObject({ kind: "empty", empty: { text: "No birthdays, dates or people to talk with in the next two weeks." }, glance: { text: "Nothing soon" } });
    expect((await widget([])).w.empty?.text).toMatch(/^No contacts yet/);
  });

  it("takes the day it is here when it is not told one", async () => {
    for (const input of [undefined, {}, { today: "tomorrow" }, { today: "2026-13-01" }]) {
      expect((await widget([["Asha", { birthday: { month: 12, day: 25 } }]], input)).w.glance.text).toBe("1 day this week");
    }
  });

  it("reads only the people who have a day, and forgets the days of someone removed or changed", async () => {
    const { run, store, host } = await widget([["Asha", { birthday: { month: 12, day: 25 } }], ["Mei", {}]]);
    expect(host.calls.flatMap((c) => (c.op === "getMany" ? c.args.keys : []))).toHaveLength(1);
    const asha = [...store.keys()].find((k) => k.startsWith("day/"))?.slice(4) ?? "";
    const { change } = await run("people.save.v1", { contact: { ...draft("Asha"), id: asha } });
    expect(await run("people.widget.soon.v1", { today: TODAY })).toMatchObject({ kind: "empty" });
    await run("people.undo.v1", { change: change.id });
    expect(await run("people.widget.soon.v1", { today: TODAY })).toMatchObject({ kind: "list" });
    await run("people.remove.v1", { ids: [asha] });
    expect([...store.keys()].filter((k) => k.startsWith("day/"))).toEqual([]);
  });

  it("finds something to call a card without a name", async () => {
    const { w } = await widget([["", { company: "Kite", birthday: { month: 12, day: 25 } }]]);
    expect(w.items[0]?.title).toBe("Kite");
  });
});
