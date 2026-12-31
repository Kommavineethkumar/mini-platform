// Where the tickets of a booking are kept, and when their pictures go.
import { readFileSync } from "node:fs";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { addPicture, forgetJournal, hasJournal, type Kv, LARGE_MAX, moveJournal, readPictures } from "../src/journalStore";
import { sizeOf } from "../src/photo";
import { addTicket, changeTicket, dropTickets, readTicket, readTickets, takeOff, ticketed, tidyTickets, TOO_MANY } from "../src/tickets";

const PIC = "data:image/jpeg;base64,/9j/AAAA", DAY = 86_400_000;
let host: ReturnType<typeof createTestHost>, kv: Kv, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 16, 10) }); restore = host.clock.install(); kv = { cap: (c, op, args) => host.ctx.cap(c, op, args) }; });
afterEach(() => restore());
const add = (id: string, booking = "b1", trip = "t1") => addTicket(kv, trip, booking, { id, ratio: 0.5 }, { large: PIC, small: PIC });
const ids = async (booking = "b1", trip = "t1") => (await readTickets(kv, trip)).get(booking)?.photos.map((p) => p.id);
const pictures = async (...of: string[]) => [...(await readPictures(kv, "t1", of, true)).keys()];
const keys = async () => (await kv.cap<{ keys: string[] }>("storage.kv", "list", { prefix: "" })).keys;
const tidy = async (now: number, ...bookings: string[]) => tidyTickets(kv, "t1", await readTickets(kv, "t1"), new Set(bookings), now);

describe("the tickets of a booking", () => {
  it("holds four, and leaves no picture behind of a fifth", async () => {
    for (const id of ["a", "b", "c", "d"]) await add(id);
    await expect(add("e")).rejects.toThrow(TOO_MANY);
    expect(await ids()).toEqual(["a", "b", "c", "d"]);
    expect((await keys()).filter((k) => k.endsWith("/e"))).toEqual([]);
  });
  it("keeps a picture that is larger than one of the journal may be", async () => {
    const large = `data:image/jpeg;base64,/9j/${"A".repeat(LARGE_MAX)}`;
    await addTicket(kv, "t1", "b1", { id: "a", ratio: 0.5 }, { large, small: PIC });
    expect((await readPictures(kv, "t1", ["a"], true)).get("a")).toBe(large);
  });
  it("puts one that was taken off back in its place, and lets its picture go after a day", async () => {
    for (const id of ["a", "b", "c"]) await add(id);
    const back = await takeOff(kv, "t1", "b1", "b", 0);
    expect(await ids()).toEqual(["a", "c"]);
    await back?.();
    expect(await ids()).toEqual(["a", "b", "c"]);
    await tidy(2 * DAY, "b1");
    expect(await pictures("b")).toEqual(["b"]);
    expect(await takeOff(kv, "t1", "b1", "nothing", 0)).toBeNull();
    await takeOff(kv, "t1", "b1", "b", 0);
    await tidy(DAY / 2, "b1");
    expect(await pictures("b")).toEqual(["b"]);
    await tidy(2 * DAY, "b1");
    expect(await pictures("a", "b", "c")).toEqual(["a", "c"]);
  });
  it("waits 30 days for a deleted booking, and starts again when it came back", async () => {
    await add("a");
    await tidy(0);
    await tidy(29 * DAY);
    expect(await ids()).toEqual(["a"]);
    await tidy(29 * DAY, "b1");
    expect((await readTickets(kv, "t1")).get("b1")?.gone).toBeUndefined();
    await tidy(40 * DAY);
    await tidy(60 * DAY);
    expect(await pictures("a")).toEqual(["a"]);
    await tidy(71 * DAY);
    expect(await keys()).toEqual([]);
  });
  it("leaves nothing after the Undo of what was added", async () => {
    await add("a"); await dropTickets(kv, "t1", "b1", ["a"]);
    expect(await keys()).toEqual([]);
  });
  it("goes along to the trip that stays theirs, beside the photos of the journal, and with a trip that is gone for good", async () => {
    await add("a"); await addPicture(kv, "t1", "photo", { large: PIC, small: PIC });
    expect(await hasJournal(kv, "t1")).toBe(false);
    expect([...(await ticketed(kv, "t1"))]).toEqual(["b1"]);
    await moveJournal(kv, "t1", "t2");
    expect(await ids("b1", "t1")).toBeUndefined(); expect(await ids("b1", "t2")).toEqual(["a"]);
    expect((await readPictures(kv, "t2", ["a", "photo"], false)).size).toBe(2);
    await forgetJournal(kv, "t2");
    expect(await keys()).toEqual([]);
  });
  it("never writes over what it cannot read, and takes nothing odd for a ticket", async () => {
    for (const odd of ["damaged", null, { v: 2, photos: [] }, { v: 1 }]) expect(readTicket(odd)).toBeNull();
    expect(readTicket({ v: 1, photos: [{ id: "a", ratio: "x" }, { ratio: 1 }, 3], cuts: [{ id: 1 }] })).toEqual({ v: 1, photos: [{ id: "a", ratio: 1.5 }] });
    await kv.cap("storage.kv", "set", { key: "ticket:t1/b1", value: { v: 2, photos: [{ id: "later" }] } });
    await expect(changeTicket(kv, "t1", "b1", (t) => t)).rejects.toThrow("could not be read");
    await expect(add("a")).rejects.toThrow("could not be read");
    expect((await keys())).toEqual(["ticket:t1/b1"]);
  });
});

it("keeps the width of a ticket that is a whole long page, so the code on it can still be read", () => {
  expect(sizeOf({ width: 1080, height: 9000 }, 2400, true)).toEqual({ width: 1080, height: 9000 });
  expect(sizeOf({ width: 1170, height: 2532 }, 2400, true)).toEqual({ width: 1109, height: 2400 });
  expect(sizeOf({ width: 4000, height: 3000 }, 2400, true)).toEqual({ width: 2400, height: 1800 });
  const { width, height } = sizeOf({ width: 2000, height: 40_000 }, 2400, true);
  expect(width * height).toBeLessThan(14_100_000);
  // What is kept of its shape is only for the place it takes until it is there: beyond ten to one it is not kept at all.
  expect(readTicket({ v: 1, photos: [{ id: "a", ratio: 0.09 }] })?.photos[0]?.ratio).toBe(1.5);
  expect(readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")).toMatch(/\.tr-ticket img \{[^}]*aspect-ratio: auto var\(--r\)/);
  // A photo of the journal is as large as it was.
  expect(sizeOf({ width: 1080, height: 9000 }, 1600)).toEqual({ width: 192, height: 1600 });
});
