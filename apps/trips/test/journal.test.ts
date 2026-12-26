import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { coverOf, daysToTell, didOn, emptyJournal, type Journal, readBook, readPage, sortByDay, storyOf, withCaption, withWords } from "../src/journal";
import { addPicture, changeBook, changePage, forgetJournal, hasJournal, isPicture, type Kv, moveJournal, readJournal, readPictures, SMALL_MAX, tidy } from "../src/journalStore";
import { stampedDay } from "../src/photo";
import { storyFile } from "../src/storyFile";
import type { TripOut } from "../src/worker";

const PIC = "data:image/jpeg;base64,/9j/AAAA";
const entry = (text: string, more: object = {}) => ({ kind: "item" as const, id: text, text, ...more });
const data = {
  today: "2027-05-16",
  trip: { id: "t1", name: "Tuscany <3", status: "now", when: "Day 3 of 4", dates: "14 to 17 May", places: "Florence & Pisa", from: "2027-05-14", to: "2027-05-17" },
  days: ["2027-05-14", "2027-05-15", "2027-05-16", "2027-05-17"].map((day, i) => ({ day, title: `Day ${i}`, number: i + 1, today: i === 2, past: i < 2, entries: i === 0 ? [entry("Uffizi, until 11:00"), entry("Bus tour", { iSitOut: true }), entry("Hotel", { open: true })] : [] })),
  nights: [{ from: "2027-05-14", to: "2027-05-16", nights: 2, kind: "stay", title: "Hotel Giotto" }, { from: "2027-05-16", to: "2027-05-17", nights: 1, kind: "none" }],
} as unknown as TripOut;
const journal = (): Journal => ({ ...emptyJournal(), pages: new Map([
  ["2027-05-14", { v: 1, day: "2027-05-14", title: "First <b>day</b>", text: "Rain.", best: "Gelato", photos: [{ id: "tall", ratio: 0.7 }, { id: "wide", ratio: 1.5, caption: "The \"tower\"" }] }],
  ["2027-05-20", { v: 1, day: "2027-05-20", text: "Written before the dates changed", photos: [] }],
]) });

describe("what a trip tells", () => {
  it("has the days so far, with what was done, and keeps a page whose day is not in the trip any more", () => {
    const days = daysToTell(data, journal());
    expect(days.map((d) => [d.day, d.number])).toEqual([["2027-05-14", 1], ["2027-05-15", 2], ["2027-05-16", 3], ["2027-05-20", 0]]);
    expect(days[0]?.did).toEqual(["Uffizi"]);
    const s = storyOf(data, journal());
    expect(s.facts).toEqual([{ count: 4, what: "days" }, { count: 1, what: "place to stay" }, { count: 1, what: "thing done" }, { count: 2, what: "photos" }]);
    expect(s.days.map((d) => d.day)).toEqual(["2027-05-14", "2027-05-20"]);
    expect(s.stops).toEqual([{ title: "Hotel Giotto", from: "2027-05-14", nights: 2, way: false }]);
  });
  it("takes a wide photo for the cover until one is chosen", () => {
    const j = journal();
    expect(coverOf(j)?.id).toBe("wide");
    expect(coverOf({ ...j, book: { v: 1, cover: "tall" } })?.id).toBe("tall");
    expect(coverOf({ ...j, book: { v: 1, cover: "gone" } })?.id).toBe("wide");
  });
  it("counts what was for others or sat out as not done", () => expect(didOn([entry("A"), entry("A"), { ...entry("B"), forOthers: ["Mia"] }])).toEqual(["A"]));
  it("saves as one file where nothing typed is read as code, and nothing is fetched", () => {
    const html = storyFile(storyOf(data, journal()), new Map([["wide", PIC]]));
    expect(html).toContain("Tuscany &#60;3");
    expect(html).not.toContain("<b>day</b>");
    expect(html).toContain('alt="The &#34;tower&#34;"');
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).not.toMatch(/https?:|<script/);
    expect(html).toContain("default-src 'none'");
  });
});

describe("words and photos", () => {
  it("drops what is empty, and reads only what it knows", () => {
    const p = withWords({ v: 1, day: "2027-05-14", photos: [] }, { title: "  A \n b ", text: " x\r\ny ", best: " " });
    expect(p).toEqual({ v: 1, day: "2027-05-14", title: "A b", text: "x\ny", photos: [] });
    expect(withCaption({ ...p, photos: [{ id: "a", ratio: 1, caption: "x" }] }, "a", " ").photos).toEqual([{ id: "a", ratio: 1 }]);
    expect(readPage({ day: "nope" })).toBeNull();
    expect(readPage({ day: "2027-05-14", photos: [{ id: "a", ratio: 99 }, 3], text: 4 })).toEqual({ v: 1, day: "2027-05-14", photos: [{ id: "a", ratio: 1.5 }] });
    expect(readBook(null)).toEqual({ v: 1 });
  });
  it("knows the day a photo was taken, and not the day it was changed", () => {
    expect(stampedDay("Exif 2027:05:20 10:00:00 .. 2027:05:14 18:22:01", "2027-06-01")).toBe("2027-05-14");
    expect(stampedDay("0000:00:00 00:00:00", "2027-06-01")).toBeNull();
    expect(stampedDay("2031:05:14 18:22:01", "2027-06-01")).toBeNull();
    const r = sortByDay([{ file: "a", day: "2027-05-14" }, { file: "b", day: "2027-04-01" }, { file: "c", day: null }], ["2027-05-14"]);
    expect([[...r.of], r.left]).toEqual([[["2027-05-14", ["a"]]], ["b", "c"]]);
  });
  it("takes nothing for a picture but the bytes of a JPEG", () => {
    expect(isPicture(PIC, SMALL_MAX)).toBe(true);
    for (const bad of [`${PIC}" onerror="x`, "https://x.test/a.jpg", PIC.replace("jpeg", "svg+xml"), 3]) expect(isPicture(bad, SMALL_MAX)).toBe(false);
  });
});

describe("where it is kept", () => {
  let host: ReturnType<typeof createTestHost>, kv: Kv, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 16, 10) }); restore = host.clock.install(); kv = { cap: (c, op, args) => host.ctx.cap(c, op, args) }; });
  afterEach(() => restore());
  const write = (trip: string, text: string) => changePage(kv, trip, "2027-05-14", (p) => ({ ...p, text, photos: [{ id: "a", ratio: 1 }] }));

  it("keeps a page, and takes it away once it is empty", async () => {
    await write("t1", "x");
    expect((await readJournal(kv, "t1")).pages.get("2027-05-14")?.text).toBe("x");
    expect(await hasJournal(kv, "t")).toBe(false);
    const { before } = await changePage(kv, "t1", "2027-05-14", ({ text: _t, ...p }) => ({ ...p, photos: [] }));
    expect(before.text).toBe("x");
    expect(await hasJournal(kv, "t1")).toBe(false);
  });
  it("never writes over a page that it cannot read", async () => {
    await kv.cap("storage.kv", "set", { key: "journal:t1/2027-05-14", value: "damaged" });
    await expect(write("t1", "x")).rejects.toThrow("could not be read");
  });
  it("goes along to the trip that stays theirs, and is forgotten with one that is gone for good", async () => {
    await write("t1", "x"); await addPicture(kv, "t1", "a", { large: PIC, small: PIC });
    await moveJournal(kv, "t1", "t2");
    expect(await hasJournal(kv, "t1")).toBe(false);
    expect((await readJournal(kv, "t2")).pages.size).toBe(1);
    expect((await readPictures(kv, "t2", ["a"], true)).get("a")).toBe(PIC);
    await forgetJournal(kv, "t2");
    expect((await kv.cap<{ keys: string[] }>("storage.kv", "list", { prefix: "" })).keys).toEqual([]);
  });
  it("lets a removed photo go after a day, unless it is on a page again", async () => {
    await write("t1", "x"); for (const id of ["a", "b"]) await addPicture(kv, "t1", id, { large: PIC, small: PIC });
    await changeBook(kv, "t1", (b) => ({ ...b, cuts: [{ id: "a", at: 0 }, { id: "b", at: 0 }, { id: "c", at: 100_000_000 }] }));
    await tidy(kv, "t1", await readJournal(kv, "t1"), 100_000_000);
    expect([...(await readPictures(kv, "t1", ["a", "b"], false)).keys()]).toEqual(["a"]);
    expect((await readJournal(kv, "t1")).book.cuts?.map((c) => c.id)).toEqual(["c"]);
  });
});
