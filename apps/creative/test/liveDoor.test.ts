// Live sessions at the top of Mini (Labs, liveDoor.ts): what the one entry says, and Doorway's manners for it.
import { describe, expect, it } from "vitest";
import {
  arrivals, clip, doorFields, doorView, endWords, GHOST_MS, leftText, liveDoorLab, liveRows, namesText, nextBoundary, nextGhosts,
  type DoorRow,
} from "../src/liveDoor";
import { listSessions, type SessionInfo } from "../src/model";

/** doorView for rows that are on, which always gives an entry. */
const view = (...a: Parameters<typeof doorView>) => {
  const v = doorView(...a);
  if (!v) throw new Error("no entry");
  return v;
};

const MIN = 60_000;
const T0 = new Date(2026, 11, 18, 14, 0).getTime();
const ana = { id: "u1", name: "Ana" };
const row = (session: string, title: string, o: Partial<DoorRow> = {}): DoorRow =>
  ({ session, title, kind: "brainstorm", by: ana, starts: T0 - 10 * MIN, ends: T0 + 30 * MIN, ...o });

describe("the lab switch", () => {
  it("is off unless the setting is true", () => {
    expect(liveDoorLab(undefined)).toBe(false);
    expect(liveDoorLab({ labsLiveDoor: "yes" })).toBe(false);
    expect(liveDoorLab({ labsLiveDoor: true })).toBe(true);
  });
});

describe("the words", () => {
  it("clips, counts time left and names sessions", () => {
    expect(clip("  Design   crit  ", 40)).toBe("Design crit");
    expect(clip("Quarterly planning", 10)).toBe("Quarterly…");
    expect(leftText(T0 + 12 * MIN, T0)).toBe("12 min left");
    expect(leftText(T0 + 65 * MIN, T0)).toBe("1 h 5 min left");
    expect(leftText(T0 + 120 * MIN, T0)).toBe("2 h left");
    expect(leftText(T0 + 30_000, T0)).toBe("Ending now");
    expect(namesText(["Retro"])).toBe("Retro");
    expect(namesText(["Retro", "Crit"])).toBe("Retro and Crit");
    expect(namesText(["Retro", "Crit", "Plan", "Demo"])).toBe("Retro, Crit and 2 more");
  });
});

describe("which sessions are live", () => {
  it("takes only the sessions on now, with their times", () => {
    const at = T0 - 60 * MIN;
    const entries: { id: string; value: SessionInfo }[] = [
      { id: "now1", value: { title: "Retro", kind: "meeting", starts: T0 - MIN, ends: T0 + MIN, by: ana, at } },
      { id: "later", value: { title: "Plan", kind: "meeting", starts: T0 + 10 * MIN, ends: T0 + 40 * MIN, by: ana, at } },
      { id: "plain", value: { title: "No time", kind: "brainstorm", by: ana, at } },
    ];
    const rows = liveRows(listSessions(entries as never, T0));
    expect(rows.map((r) => r.session)).toEqual(["now1"]);
    expect(rows[0]).toMatchObject({ title: "Retro", kind: "meeting", starts: T0 - MIN, ends: T0 + MIN, by: ana });
    expect(nextBoundary(entries.map((e) => e.value), T0)).toBe(T0 + MIN);
  });
});

describe("one door, not many", () => {
  it("says nothing when nothing is on", () => {
    expect(doorView([], { now: T0 })).toBeNull();
  });

  it("names a single session with who set it up and when it ends", () => {
    const v = view([row("a", "Retro")], { now: T0 });
    expect(v).toMatchObject({ title: "Retro is live", subtitle: "Brainstorm · set up by Ana", endsAt: T0 + 30 * MIN, priority: "low" });
    expect(v.actions).toEqual([{ id: "join", label: "Join", session: "a" }]);
    expect(view([row("a", "Retro")], { now: T0, me: "u1" }).subtitle).toBe("Brainstorm · set up by you");
  });

  it("offers the way back into a session you stepped out of", () => {
    const v = view([row("a", "Retro")], { now: T0, inSession: "a" });
    expect(v).toMatchObject({ title: "Back to Retro", subtitle: "You stepped out of this session" });
    expect(v.actions[0]).toMatchObject({ label: "Go back", session: "a" });
  });

  it("gathers several sessions into one entry with two named doors", () => {
    const v = view([row("a", "Retro"), row("b", "Design crit"), row("c", "Planning")], { now: T0, inSession: "b" });
    expect(v.title).toBe("3 sessions are live");
    expect(v.subtitle).toBe("Design crit, Retro and 1 more");
    expect(v.compact).toEqual({ text: "3 live" });
    expect((v.expanded?.rows ?? [])[0]).toEqual({ label: "Design crit", value: "You stepped out · 30 min left" });
    expect((v.expanded?.rows ?? [])[1]).toEqual({ label: "Retro", value: "Brainstorm · 30 min left" });
    expect(v.actions.map((a) => [a.id, a.label, a.session])).toEqual([["join.0", "Back to Design crit", "b"], ["join.1", "Join Retro", "a"]]);
  });

  it("keeps every label inside the band's limits", () => {
    const long = "A very long session title that keeps going well past what any band could show";
    const v = view([row("a", long), row("b", long), row("c", long), row("d", long), row("e", long)], { now: T0 });
    expect((v.expanded?.rows ?? [])).toHaveLength(4);
    for (const a of v.actions) expect(a.label.length).toBeLessThanOrEqual(24);
    for (const r of (v.expanded?.rows ?? [])) expect(r.label.length).toBeLessThanOrEqual(32);
    expect((v.subtitle ?? "").length).toBeLessThanOrEqual(120);
    expect(view([row("a", long)], { now: T0 }).title.length).toBeLessThanOrEqual(80);
  });

  it("sits forward only while a session is new", () => {
    expect(view([row("a", "Retro")], { now: T0, fresh: new Set(["a"]) }).priority).toBe("normal");
    expect(view([row("a", "Retro")], { now: T0, fresh: new Set() }).priority).toBe("low");
  });
});

describe("Doorway's manners", () => {
  it("counts only sessions that were not live before as arrivals", () => {
    expect(arrivals([row("a", "Retro")], [row("a", "Retro"), row("b", "Crit")]).map((r) => r.session)).toEqual(["b"]);
  });

  it("keeps a session whose time ran out as a ghost for a moment", () => {
    const before = [row("a", "Retro", { ends: T0 }), row("b", "Crit")];
    const ghosts = nextGhosts(before, [row("b", "Crit")], [], T0);
    expect(ghosts).toEqual([{ session: "a", title: "Retro", until: T0 + GHOST_MS }]);
    expect(view([row("b", "Crit")], { now: T0, ghosts }).subtitle).toBe("Retro has ended");
    // The ghost fades.
    expect(nextGhosts([row("b", "Crit")], [row("b", "Crit")], ghosts, T0 + GHOST_MS)).toEqual([]);
  });

  it("does not call a session removed early ended", () => {
    expect(nextGhosts([row("a", "Retro")], [], [], T0)).toEqual([]);
  });

  it("takes a session that runs over back as a return, not an arrival", () => {
    const ghosts = nextGhosts([row("a", "Retro", { ends: T0 })], [], [], T0);
    expect(nextGhosts([], [row("a", "Retro", { ends: T0 + 10 * MIN })], ghosts, T0 + 1000)).toEqual([]);
  });

  it("says goodbye with the last ghost", () => {
    expect(endWords([])).toBeNull();
    expect(endWords([{ session: "a", title: "Retro", until: T0 }])).toEqual({ title: "Retro has ended", compact: { text: "Ended" } });
    expect(endWords([{ session: "a", title: "Retro", until: T0 }, { session: "b", title: "Crit", until: T0 }])?.title).toBe("2 sessions have ended");
  });
});

describe("the activity fields", () => {
  it("leave session ids out and clear what a view does not have", () => {
    const f = doorFields(view([row("a", "Retro")], { now: T0 }), T0);
    expect(f.actions).toEqual([{ id: "join", label: "Join" }]);
    expect(f.compact).toBeNull();
    expect(f.expanded).toBeNull();
    expect(f.staleAt).toBeGreaterThan(T0);
    expect(f).toMatchObject({ icon: "users", tint: "accent", priority: "low" });
  });
});
