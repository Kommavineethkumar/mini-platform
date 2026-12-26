// The days' notes through the actions: writing on a day makes one note for it and finds the view's own, the days read back, and the widget.
import { checkWidgetData } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { DAY_KEY, dateOf, dayOf, dayTitle } from "../src/today/model";
import { journalWidget } from "../src/today/serve";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return dayOf(d); };
const TODAY = back(0), YESTERDAY = back(1);
const lastYear = `${Number(TODAY.slice(0, 4)) - 1}${TODAY.slice(4)}`;
const note = (id: string, text: string, createdAt = 1) => ({ id, text, pinned: false, createdAt, updatedAt: createdAt });

describe("write in my journal", () => {
  it("makes the day's note once, then adds to it, and Undo takes only that out", async () => {
    const { ctx, store } = fakeCtx();
    const one = await worker["notes.day.add.v1"]({ text: "Walked to the lake." }, ctx);
    expect(one).toMatchObject({ created: true, day: TODAY });
    expect(one.note.text).toBe(`${dayTitle(TODAY)}\n\nWalked to the lake.`);
    expect(store.get(DAY_KEY)).toEqual({ notes: { [TODAY]: one.id } });
    const two = await worker["notes.day.add.v1"]({ text: "It had frozen.", day: "today" }, ctx);
    expect(two).toMatchObject({ created: false, id: one.id });
    expect(two.note.text).toBe(`${dayTitle(TODAY)}\n\nWalked to the lake.\n\nIt had frozen.`);
    expect(two.undo?.action).toBe("notes.append.undo.v1");
    await worker["notes.append.undo.v1"](two.undo?.input as never, ctx);
    expect((await worker["notes.get.v1"]({ id: one.id }, ctx)).note.text).toBe(one.note.text);
  });
  it("two at once make one note, with both lines", async () => {
    const { ctx, store } = fakeCtx();
    const [a, b] = await Promise.all([worker["notes.day.add.v1"]({ text: "One" }, ctx), worker["notes.day.add.v1"]({ text: "Two" }, ctx)]);
    expect(a.id).toBe(b.id);
    const text = (store.get(`note:${a.id}`) as { text: string }).text;
    expect(text).toContain("One"); expect(text).toContain("Two");
  });
  it("uses the note the view made, renamed or lost from the book, and makes a new one when it is in Trash", async () => {
    const { ctx, store } = fakeCtx();
    store.set("note:n_y", note("n_y", "A named day\n\n- Post", 5));
    store.set(DAY_KEY, { notes: { [YESTERDAY]: "n_y" }, later: TODAY });
    expect((await worker["notes.day.add.v1"]({ text: "- Bank", day: "yesterday" }, ctx)).note.text).toBe("A named day\n\n- Post\n- Bank");
    expect(store.get(DAY_KEY)).toEqual({ notes: { [YESTERDAY]: "n_y" }, later: TODAY });
    store.set("note:n_t", note("n_t", `${dayTitle(TODAY)}\n\nBy hand`, 6));
    expect((await worker["notes.day.add.v1"]({ text: "More" }, ctx)).id).toBe("n_t");
    await worker["notes.delete.v1"]({ id: "n_t" }, ctx);
    const again = await worker["notes.day.add.v1"]({ text: "Again" }, ctx);
    expect(again.created).toBe(true); expect(again.id).not.toBe("n_t");
  });
  it("says what is wrong with a day in words", async () => {
    const { ctx, store } = fakeCtx();
    for (const [day, words] of [["2026-02-30", /like 2026-12-25/], ["soon", /like 2026-12-25/], ["2999-01-01", /still to come/]] as const) await expect(async () => worker["notes.day.add.v1"]({ text: "x", day }, ctx)).rejects.toThrow(words);
    await expect(async () => worker["notes.day.add.v1"]({ text: " " }, ctx)).rejects.toMatchObject({ code: "invalid_input" });
    expect([...store.keys()].filter((k) => k.startsWith("note:"))).toEqual([]);
  });
});

describe("read my journal", () => {
  it("answers the written days in order, and only those asked for", async () => {
    const { ctx, store } = fakeCtx();
    store.set("note:a", note("a", `${dayTitle(back(2))}\n\nMet Ana at the station and walked home.`, dateOf(back(2)).getTime()));
    store.set("note:b", note("b", "Yesterday, renamed\n\nRain all day.", 7));
    store.set("note:c", note("c", `${dayTitle(back(30))}\n\nLong ago`, dateOf(back(30)).getTime()));
    store.set("note:e", note("e", `${dayTitle(TODAY)}\n\n`, Date.now()));
    store.set(DAY_KEY, { notes: { [YESTERDAY]: "b" } });
    const { days, more } = await worker["notes.days.list.v1"](undefined, ctx);
    expect(more).toBe(false);
    expect(days.map((d) => [d.id, d.day, d.words, d.line])).toEqual([["a", back(2), 8, "Met Ana at the station and walked home."], ["b", YESTERDAY, 3, "Rain all day."]]);
    expect((await worker["notes.days.list.v1"]({ from: back(40), to: back(10) }, ctx)).days.map((d) => d.id)).toEqual(["c"]);
    await expect(async () => worker["notes.days.list.v1"]({ from: TODAY, to: YESTERDAY }, ctx)).rejects.toThrow(/before/);
  });
});

describe("the Journal widget", () => {
  it("is right empty, with days, and in its preview", async () => {
    const { ctx, store } = fakeCtx();
    const none = await worker["notes.widget.journal.v1"](undefined, ctx);
    expect(checkWidgetData(none)).toBeNull();
    expect(none).toMatchObject({ kind: "empty", add: { id: "notes.day.add.v1" } });
    store.set("note:y", note("y", "T\n\nFirst snow of the year, by the lake."));
    store.set("note:b", note("b", "T\n\nRain."));
    store.set("note:x", { ...note("x", "T\n\nIn Trash"), trashedAt: 5 });
    store.set(DAY_KEY, { notes: { [lastYear]: "y", [YESTERDAY]: "b", [back(2)]: "x", [back(3)]: "missing" } });
    const w = await worker["notes.widget.journal.v1"](undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect("items" in w && w.items?.map((i) => [i.title, i.subtitle, i.private])).toEqual([["First snow of the year, by the lake.", "On this day, a year ago", true], ["Rain.", "Yesterday", true]]);
    expect(JSON.stringify(w.glance)).not.toContain("Rain");
    expect(checkWidgetData(manifest.widgets.find((v) => v.id === "journal")?.preview)).toBeNull();
  });
  it("29 February has no year before it but a leap one", () => {
    const n = note("l", "T\n\nA leap");
    const w = journalWidget({ notes: { "2024-02-29": "l" } }, new Map([["l", n]]), "2028-02-29");
    expect("items" in w && w.items?.[0]?.subtitle).toBe("On this day, 4 years ago");
  });
});
