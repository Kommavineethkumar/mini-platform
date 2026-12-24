import { describe, expect, it } from "vitest";
import { MAX_RESULTS, type CaptureWire } from "../../../../apps/remote/src/sayland";
import type { Room } from "./rooms";
import { MAX_INBOX, MAX_SEEN, admit, digestSource, dueNow, emptySay, landingFor, parseSay, resultOf, toInbox, withLanded, withResult } from "./sayland";

const c = (id: string, room: string | null = "rm_a0000001", patch: Partial<CaptureWire> = {}): CaptureWire => ({ sayland: 1, kind: "capture", id, line: `line ${id}`, room, roomName: "Plan", to: "notes", at: 1, ...patch });
const rooms = [{ id: "rm_a0000001", name: "Plan" }, { id: "rm_b0000001", name: "Ferry" }];

describe("Say it, land it on your computer", () => {
  it("a Room gives the digest its name and the titles of what it holds, never an address", () => {
    const r = {
      id: "rm_a0000001", name: "Plan",
      tabs: { c0: { active: { appId: "b", id: "1", title: "Rail contrast", url: "https://example.test/secret?q=1" }, recent: [{ appId: "b", id: "2" }, { appId: "b", id: "3", title: "Venue" }] }, dock: undefined },
      members: [{ appId: "n", id: "m", title: "Budget" }],
    } as unknown as Room;
    expect(digestSource(r)).toEqual({ id: "rm_a0000001", name: "Plan", titles: ["Rail contrast", "Venue", "Budget"] });
  });

  it("lands now for what is on screen or the open Room, and waits for any other Room, saying why", () => {
    expect(landingFor(c("sl_1", null), { current: "rm_b0000001", rooms })).toEqual({ kind: "now" });
    expect(landingFor(c("sl_1"), { current: "rm_a0000001", rooms })).toEqual({ kind: "now" });
    expect(landingFor(c("sl_1"), { current: "rm_b0000001", rooms })).toEqual({ kind: "wait", reason: "It lands when Plan is open on your computer." });
    expect(landingFor(c("sl_1", "rm_zzzzzzz1", { roomName: "Old room" }), { current: null, rooms })).toEqual({ kind: "wait", reason: "Old room is not in the workspace open on your computer. It lands when it is open." });
  });

  it("takes each capture once, and lists what is due when a Room opens", () => {
    let s = admit(emptySay(), c("sl_1"));
    if (!s) throw new Error("not admitted");
    expect(admit(s, c("sl_1"))).toBeNull();
    s = toInbox(toInbox(s, c("sl_1")), c("sl_2", "rm_b0000001"));
    expect(dueNow(s, "rm_b0000001").map((x) => x.id)).toEqual(["sl_2"]);
    expect(dueNow(s, null)).toEqual([]);
    let many = emptySay();
    for (let i = 0; i < MAX_SEEN + 5; i++) many = admit(many, c(`sl_${i}`)) ?? many;
    expect(many.seen.length).toBe(MAX_SEEN);
    for (let i = 0; i < MAX_INBOX + 5; i++) many = toInbox(many, c(`sl_${i}`));
    expect(many.inbox.length).toBe(MAX_INBOX);
  });

  it("keeps reporting a capture that still waits when older results are dropped", () => {
    let s = toInbox(emptySay(), c("sl_wait"));
    s = withResult(s, resultOf(c("sl_wait"), "waiting", "It lands when Plan is open on your computer."));
    for (let i = 0; i < MAX_RESULTS + 3; i++) s = withResult(s, resultOf(c(`sl_${i}`), "landed"));
    expect(s.results.length).toBe(MAX_RESULTS);
    expect(s.results.some((r) => r.id === "sl_wait")).toBe(true);
    expect(s.results[0]).toEqual({ id: "sl_wait", state: "waiting", roomName: "Plan", to: "notes", reason: "It lands when Plan is open on your computer." });
  });

  it("is stored and read back, dropping anything malformed", () => {
    const s = withLanded(withResult(toInbox(emptySay(), c("sl_1")), resultOf(c("sl_1"), "waiting")), { id: "sl_0", to: "agent", line: "x", roomName: "Plan" });
    expect(parseSay(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseSay({ v: 1, inbox: [{ sayland: 1, kind: "capture", id: "bad id", line: "x", to: "notes", room: null }, c("sl_ok")], results: [{ id: "a", state: "boom" }], landed: [{ id: "b", to: "terminal", line: "x" }], seen: [1, "sl_ok"] }))
      .toEqual({ v: 1, inbox: [c("sl_ok")], results: [], landed: [], seen: ["sl_ok"] });
    expect(parseSay(null)).toEqual(emptySay());
    expect(parseSay({ v: 2 })).toEqual(emptySay());
  });
});
