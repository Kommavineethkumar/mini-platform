import { describe, expect, it } from "vitest";
import { partAdvice } from "../src/core/advice";
import { type BusyState, QUIET, busyFigure, busyTitle, closeBusy, nextBusy } from "../src/core/busyNote";
import type { Creature } from "../src/core/pond";

const GB = 1024 ** 3;
const part = (o: Partial<Creature> = {}): Creature => ({
  id: "webview", name: "Web pages", kind: "webview", form: "fish", cpu: 1, cpuRecent: 1, rssBytes: GB / 2, processes: 2, size: 1, ripple: 1, depth: 0, x: 0,
  heavy: false, reasons: [], sentence: "", about: "", trend: [1, 1, 1, 1, 1], grewBytes: 0, grewOverMs: 0, ...o,
});
const big = (rssBytes: number, o: Partial<Creature> = {}) => part({ rssBytes, heavy: true, reasons: ["memory"], ...o });
const follow = (...readings: Creature[][]): BusyState => readings.reduce((s, parts) => nextBusy(s, parts), QUIET);
const noteOf = (s: BusyState) => { if (!s.note) throw new Error("no note"); return s.note; };

describe("the note on a busy part of Mini", () => {
  it("is not there while nothing is heavy, and the state is the same object", () => {
    expect(nextBusy(QUIET, [part()])).toBe(QUIET);
  });

  it("leaves out memory this computer has plenty of, and says it on one that has less", () => {
    expect(nextBusy(QUIET, [big(0.6 * GB)], 16 * GB).note).toBeNull();
    expect(noteOf(nextBusy(QUIET, [big(0.6 * GB)], 8 * GB)).name).toBe("Web pages");
    expect(noteOf(nextBusy(QUIET, [big(0.6 * GB, { reasons: ["growing"] })], 16 * GB)).reason).toBe("growing");
  });

  it("names the part and its number now, then what it came down to from its highest", () => {
    const busy = noteOf(follow([big(2 * GB)], [big(3 * GB)], [big(2.5 * GB)]));
    expect(busyTitle(busy)).toBe("Web pages are using a lot of memory.");
    expect(busyFigure(busy)).toBe("2.5 GB of memory now.");
    const over = noteOf(follow([big(2 * GB)], [big(3 * GB)], [part()]));
    expect(busyTitle(over)).toBe("Web pages are back to normal.");
    expect(busyFigure(over)).toBe("512 MB of memory now, 2.5 GB less than at its highest.");
  });

  it("does not swing at the edge: just under what is expected is not over yet", () => {
    expect(noteOf(follow([big(1.05 * GB)], [part({ rssBytes: 0.99 * GB })])).over).toBe(false);
    expect(noteOf(follow([big(1.05 * GB)], [part({ rssBytes: 0.5 * GB })])).over).toBe(true);
  });

  it("a part that ended gave its memory back", () => {
    expect(busyFigure(noteOf(follow([big(2 * GB)], [])))).toBe("It gave back 2 GB of memory.");
  });

  it("one high processor reading is not enough; a few are, and it says so in percent", () => {
    const hot = (n: number) => part({ id: "terminal", name: "Terminals", kind: "terminal", heavy: true, reasons: ["processor"], cpuRecent: 120, trend: Array(n).fill(1) });
    expect(nextBusy(QUIET, [hot(1)]).note).toBeNull();
    const n = noteOf(nextBusy(QUIET, [hot(5)]));
    expect(busyTitle(n)).toBe("Terminals are keeping the processor busy.");
    expect(busyFigure(n)).toBe("120% of one processor core over the last half minute.");
    expect(busyFigure(noteOf(nextBusy({ note: n, closed: [] }, [part({ id: "terminal", cpuRecent: 4 })])))).toBe("4.0% of one processor core now, down from 120%.");
  });

  it("memory that grew and then stayed is no longer news", () => {
    const grew = part({ heavy: true, reasons: ["growing"], rssBytes: 0.8 * GB });
    expect(busyTitle(noteOf(follow([grew])))).toBe("Web pages are using more and more memory.");
    expect(follow([grew], [part({ rssBytes: 0.8 * GB })]).note).toBeNull();
  });

  it("closed, it stays closed while that part is heavy, lets another be named, and may come back after a calm", () => {
    const closed = closeBusy(follow([big(2 * GB)]));
    expect(nextBusy(closed, [big(2 * GB)])).toEqual(closed);
    expect(noteOf(nextBusy(closed, [big(2 * GB), big(2 * GB, { id: "host", name: "Mini", kind: "host" })])).id).toBe("host");
    const calm = nextBusy(closed, [part()]);
    expect(calm.closed).toEqual([]);
    expect(noteOf(nextBusy(calm, [big(2 * GB)])).id).toBe("webview");
  });

  it("while one part is over, another heavy one takes its place", () => {
    expect(noteOf(follow([big(2 * GB)], [big(3 * GB, { id: "host", name: "Mini", kind: "host" }), part()])).id).toBe("host");
  });
});

describe("what helps", () => {
  it("is said for every kind of part, and only an app the person added can be turned off", () => {
    for (const k of ["host", "webview", "engine", "service", "terminal", "other"] as const) expect(partAdvice(k).help).toMatch(/^[A-Z].*\.$/);
    expect(partAdvice("service", { id: "dev.acme.maps", name: "maps" })).toMatchObject({ go: { page: { view: "library", params: { appId: "dev.acme.maps" } } } });
    expect(partAdvice("service", { id: "dev.mini.editor", name: "Editor" })).not.toHaveProperty("go");
  });
});
