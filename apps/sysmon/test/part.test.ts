import { describe, expect, it } from "vitest";
import { AWAY, folderOf, isKnown, lastWords, lineOf, partAskFrom, partsOfFolder, pastOf, processWords, runningOf, usualPartWords } from "../src/part/model";
import { emptyRecord, fold, HOUR, MINUTE } from "../src/timeline/record";
import { highest, usualOf } from "../src/timeline/read";
import { snapshot } from "./fixtures";

const NOW = new Date(2026, 2, 3, 12, 0).getTime(), MB = 1024 ** 2;
/** Eight hours, closed for two. The Editor helper is large in the first three and the last hour, and one of many small ones in between. */
function record() {
  let r = emptyRecord();
  for (let t = NOW - 8 * HOUR; t <= NOW; t += 5 * MINUTE) {
    if (t > NOW - 7 * HOUR && t < NOW - 5 * HOUR) continue;
    const large = t < NOW - 4 * HOUR || t > NOW - HOUR, g: Record<string, [number, number]> = { host: [1, 60 * MB], webview: [2, 300 * MB], terminal: [1, 50 * MB], other: [1, 40 * MB], "service:dev.mini.mail/a": [1, 30 * MB], "service:dev.acme.maps/a": [1, 30 * MB], "service:dev.mini.editor/lsp": [0.5, (large ? 120 : 2) * MB] };
    r = fold(r, [{ t, cpu: 7, mem: 600 * MB, g }], t, { startedAt: t - 1000 });
  }
  return r;
}

describe("a link to one part of Mini", () => {
  it("takes a plain name, and a moment and figure when they are right", () => {
    expect(partAskFrom({ show: "part", part: " Web pages " })).toEqual({ name: "Web pages" });
    expect(partAskFrom({ show: "part", part: "Maps (not from Mini) helper", what: "cpu", at: "1700000000000" })).toEqual({ name: "Maps (not from Mini) helper", what: "cpu", at: 1_700_000_000_000 });
    expect(partAskFrom({ show: "part", part: "Mini", what: "disk", at: -1 })).toEqual({ name: "Mini" });
  });
  it("ignores everything else", () => {
    for (const p of [null, undefined, "part", {}, { show: "moment", part: "Mini" }, { show: "part" }, { show: "part", part: 4 }, { show: "part", part: "" }, { show: "part", part: "<b>Mini</b>" }, { show: "part", part: "https://x.example" }, { show: "part", part: "a".repeat(81) }, { show: "part", part: "Mini\nnow" }, { show: "part", part: "Everything else" }]) expect(partAskFrom(p)).toBeNull();
    expect(partAskFrom({ show: "part", part: "Mini", at: [5] })).toEqual({ name: "Mini" });
  });
});

describe("its line through the record", () => {
  it("leaves out the times it was not among the largest, says so, and never counts them as nothing", () => {
    const r = record(), line = lineOf(r, "Editor helper");
    expect(line.slots.every((s) => s.mem > 100 * MB)).toBe(true);
    const away = line.holes.filter((h) => h.why === AWAY);
    expect(away).toHaveLength(1);
    expect(Math.abs((away[0]?.from ?? 0) - (NOW - 4 * HOUR))).toBeLessThanOrEqual(5 * MINUTE);
    expect(Math.abs((away[0]?.to ?? 0) - (NOW - HOUR))).toBeLessThanOrEqual(5 * MINUTE);
    // Where Mini was closed stays what it is.
    expect(line.holes.filter((h) => !h.why)).toEqual(r.gaps);
    expect(line.share).toBeGreaterThan(0.3);
    expect(line.share).toBeLessThan(0.7);
    expect(Math.round((highest(line.slots, "mem")?.mem ?? 0) / MB)).toBe(120);
  });
  it("covers the whole record for a part that is always large", () => {
    const line = lineOf(record(), "Web pages");
    expect(line.share).toBe(1);
    expect(line.holes.some((h) => h.why)).toBe(false);
    expect(usualPartWords(line, "mem")).toBe("Usually about 300 MB of memory.");
  });
  it("says what usual stands on, and does not guess", () => {
    const r = record();
    expect(usualPartWords(lineOf({ ...r, slots: r.slots.slice(-20) }, "Editor helper"), "mem")).toMatch(/^Mini learns what is usual/);
    expect(usualPartWords(lineOf(r, "Nothing helper"), "mem")).toBe("The record has nothing about it yet.");
    const line = lineOf({ ...r, slots: r.slots.map((s, i) => (i % 5 ? s : { ...s, parts: s.parts.filter((p) => p.name !== "Web pages") })) }, "Web pages");
    expect(usualOf(line.slots, "mem")).not.toBeNull();
    expect(usualPartWords(line, "mem")).toBe("Usually about 300 MB of memory, at the times it is among Mini's largest parts.");
  });
  it("gives the last time of a part that stopped", () => {
    expect(lastWords(lineOf(record(), "Editor helper"), NOW)).toMatch(/^It was last among Mini's largest parts at \d+:\d\d [AP]M, with 120 MB of memory\.$/);
  });
});

describe("what runs for it", () => {
  it("adds up the groups with one name, and lists their processes in plain words", () => {
    const s = snapshot(), more = (id: string, mb: number) => ({ id, kind: "service" as const, label: id, appId: "dev.mini.editor", processes: 1, cpu: 1, rssBytes: mb * MB, procs: [{ pid: mb, name: "node", role: "main", cpu: 1, rssBytes: mb * MB }] });
    s.groups.push(more("service:dev.mini.editor/lsp", 10), more("service:dev.mini.editor/git", 20));
    const run = runningOf(s, "Editor helper");
    expect(run).toMatchObject({ count: 2, cpu: 2, mem: 30 * MB, appId: "dev.mini.editor" });
    expect(run?.procs.map((p) => p.pid)).toEqual([20, 10]);
    expect(runningOf(s, "Gone helper")).toBeNull();
    expect(runningOf(s, "Web pages")?.procs.map(processWords)).toEqual(["Runs apps and pages you have open", "Loads pages from the internet"]);
    expect(runningOf(s, "Terminals")?.procs.map(processWords)).toEqual(["What you run in terminals, together", "The shell of a terminal"]);
  });
  it("shows disk only for a part that a folder belongs to", () => {
    const { disk } = snapshot();
    expect(folderOf(disk, "engine")).toMatchObject({ id: "engines", bytes: 1800 * MB });
    for (const k of ["host", "webview", "terminal", "other", "service"] as const) expect(folderOf(disk, k)).toBeNull(); // no helper keeps anything here
    expect(folderOf({ ...disk, scannedAt: null }, "engine")).toBeNull();
    expect(partsOfFolder(snapshot(), "engines")).toEqual(["Chromium engine"]);
    expect(partsOfFolder(snapshot(), "caches")).toEqual([]);
    expect(partsOfFolder(null, "engines")).toEqual([]);
  });
  it("knows a part from what runs, the record or an alert, and nothing else", () => {
    const none = lineOf(emptyRecord(), "Web pages"), e = { id: "a", what: "mem" as const, limit: 1, from: 1, to: 2, end: "calm" as const, top: 2, topAt: 1, part: "Web pages", folder: null, told: "yes" as const };
    expect(isKnown(none, null, [])).toBe(false);
    expect(isKnown(none, null, pastOf([e], "Web pages"))).toBe(true);
    expect(pastOf([e, { ...e, id: "b" }, { ...e, id: "c", part: "Mini" }], "Web pages").map((x) => x.id)).toEqual(["b", "a"]);
  });
});
