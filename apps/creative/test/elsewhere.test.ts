// Sessions in your other projects (Labs): the switch is off by default, what the shell answers is read strictly, places are
// named as people know them, and each says in words what is happening there.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { PlacesAnswer } from "@mini/sdk";
import { elsewhereLab, failedWords, foundWords, groupsOf, momentWords, moreWords, placeWords, readLook, rowsOf, type Seen } from "../src/elsewhere";
import { listSessions, type Entry, type SessionInfo } from "../src/model";

const NOW = new Date(2026, 11, 16, 12, 0).getTime();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const by = { id: "amy", name: "Amy Lee" };
const row = (id: string, o: Partial<SessionInfo> = {}): Entry<SessionInfo> => ({ id, value: { title: id, kind: "meeting", by, at: NOW - DAY, ...o } });
const moment = (...rows: Entry<SessionInfo>[]) => momentWords(listSessions(rows, NOW), NOW, "en-GB");
const place = (o: Record<string, unknown> = {}) => ({ context: { account: "a", org: "acme", workspace: "a/design", project: "p1" }, kind: "project", label: { workspace: "Design", project: "Launch plan", org: "Acme" }, state: "ready", entries: [row("one")], ...o });
const answer = (places: unknown, more?: unknown) => ({ ok: true, places, ...(more === undefined ? {} : { more }) }) as unknown as PlacesAnswer;
const seenOf = (a: PlacesAnswer): Seen => { const l = readLook(a); if (!l.ok) throw new Error(l.reason); return l.seen; };

it("is one setting, off by default, and on only when it is exactly true", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings: { key: string }[] };
  expect(manifest.settings.find((s) => s.key === "labsElsewhere")).toMatchObject({ type: "boolean", default: false, title: "Labs: Sessions in your other projects" });
  expect(elsewhereLab({ labsElsewhere: true })).toBe(true);
  for (const s of [{}, null, undefined, { labsElsewhere: "true" }, { labsElsewhere: 1 }]) expect(elsewhereLab(s)).toBe(false);
});

it("names a place as people know it", () => {
  expect(placeWords("project", { workspace: "Design", project: "Launch plan", org: "Acme" })).toEqual({ name: "Launch plan", where: "Acme · Design" });
  expect(placeWords("project", { workspace: "Design", project: "Launch plan" })).toEqual({ name: "Launch plan", where: "Design" });
  expect(placeWords("workspace", { workspace: "Design", org: "Acme" })).toEqual({ name: "Design", where: "Acme" });
  expect(placeWords("personal", { workspace: "Home" })).toEqual({ name: "Home", where: "On this device" });
});

it("says what is happening in a place: live, then next, then last", () => {
  const live = row("l", { starts: NOW - MIN, ends: NOW + MIN }), next = (at: number) => row("n", { starts: at, ends: at + HOUR });
  expect(moment(live, next(NOW + DAY), row("e"))).toBe("1 live now");
  expect(moment(next(NOW + 12 * MIN), row("e"))).toBe("Next: in 12 min");
  expect(moment(next(NOW + 3 * HOUR))).toBe("Next: today 15:00");
  expect(moment(next(NOW + DAY - 2 * HOUR))).toBe("Next: tomorrow 10:00");
  expect(moment(next(NOW + 3 * DAY))).toBe("Next: Sat 12:00");
  expect(moment(next(NOW + 20 * DAY))).toBe("Next: 5 Jan");
  expect(moment(row("e", { at: NOW }))).toBe("Last: just now");
  expect(moment(row("e", { at: NOW - 5 * MIN }))).toBe("Last: 5 min ago");
  expect(moment(row("e", { at: NOW - 4 * HOUR }))).toBe("Last: earlier today");
  expect(moment(row("e"))).toBe("Last: yesterday");
  expect(moment(row("e", { at: NOW - 2 * DAY }), row("f", { at: NOW - 9 * DAY }))).toBe("Last: 2 days ago");
  // One planned long ago and held today counts from when it ended.
  expect(moment(row("e", { at: NOW - 40 * DAY, starts: NOW - HOUR, ends: NOW - 10 * MIN }))).toBe("Last: 10 min ago");
  expect(moment()).toBe("");
});

it("reads an answer strictly", () => {
  expect(readLook(undefined)).toEqual({ ok: false, reason: "failed" });
  expect(readLook({ ok: false, reason: "hidden" })).toEqual({ ok: false, reason: "hidden" });
  expect(readLook({ ok: false, reason: "odd" } as unknown as PlacesAnswer)).toEqual({ ok: false, reason: "failed" });
  expect(readLook(answer("no"))).toEqual({ ok: false, reason: "failed" });
  const seen = seenOf(answer([
    place({ context: { workspace: "w", project: "p", extra: "x" }, entries: [row("one"), row("one"), { id: 7, value: row("x").value }, null] }),
    place({ context: { workspace: "w", project: "p" } }),
    place({ state: "failed" }), place({ context: {} }), place({ kind: "room" }), null,
  ], 3));
  expect(seen.places.map((p) => [p.context, p.entries.map((e) => e.id)])).toEqual([[{ workspace: "w", project: "p" }, ["one"]]]);
  expect(seen).toMatchObject({ failed: 4, more: 3 });
  expect(seenOf(answer([], -1)).more).toBe(0);
});

it("drops malformed sessions and places with nothing in them, and puts what is on now first", () => {
  const seen = seenOf(answer([
    place({ entries: [row("old", { at: NOW - 3 * DAY }), row("new"), row("next", { starts: NOW + HOUR, ends: NOW + 2 * HOUR }), row("live", { starts: NOW - HOUR, ends: NOW + HOUR }),
      { id: "BAD ID", value: row("x").value }, { id: "untitled", value: { ...row("x").value, title: "" } }, { id: "odd", value: "<b>hi</b>" }] }),
    place({ context: { workspace: "w" }, kind: "personal", entries: [{ id: "odd", value: null }] }),
  ]));
  const groups = groupsOf(seen, NOW);
  expect(groups.map((g) => rowsOf(g.list).map((r) => r.session))).toEqual([["live", "next", "new", "old"]]);
  expect(foundWords(groups, seen)).toBe("4 sessions in 1 place.");
});

it("says plainly what was not read", () => {
  const seen: Seen = { places: [], failed: 2, more: 5 };
  expect(failedWords(seen)).toBe("2 places could not be read.");
  expect(moreWords(seen)).toBe("Only the first 2 places were looked at.");
  expect(failedWords({ places: [], failed: 0, more: 0 })).toBe("");
  expect(moreWords({ places: [], failed: 0, more: 0 })).toBe("");
});
