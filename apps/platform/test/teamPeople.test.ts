import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const NOW = Date.UTC(2026, 11, 24, 12), CANVAS = "dev.mini.canvas";
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const run = (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.people.v1"](input, p.ctx(over));
const open = (id: string, live: unknown, over: Record<string, unknown> = {}) => ({ id, name: id, session: "s1", projectId: "p1", seenAt: NOW - 1000, live, ...over });
const board = (over: Record<string, unknown> = {}) => ({ v: 1, app: CANVAS, view: "main", key: "a", title: "Board a", since: NOW - 5000, ...over });
const hearing = (...windows: unknown[]) => ({ listeningSince: NOW - 60_000, windows });
const named = (r: Out, name: string) => r.people.find((p: Out) => p.name === name);

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.people", () => {
  it("lists everyone who can work here, who is here first, with what they show", async () => {
    const r = await run(fakePortal({ here: hearing(open("u_vic", { v: 1, since: 1 }), open("u_ben", board())) }));
    expect(r).toMatchObject({ place: { kind: "project", name: "Launch" }, total: 5, hereNow: 2, gaps: [], untrusted: { source: "your team" } });
    expect(r.people).toEqual([
      { name: "Ben", role: "member", here: true, app: CANVAS, item: { app: CANVAS, key: "a", title: "Board a", link: "mini://open?app=dev.mini.canvas&view=main&item=a&ws=w1&prj=p1" } },
      { name: "Vic", role: "viewer", here: true },
      { name: "Asha", role: "member", you: true },
      { name: "Sam", email: "sam@acme.test", role: "member", here: false },
      { name: "Sam", email: "sam2@acme.test", role: "member", here: false },
    ]);
    expect((await run(fakePortal({ here: hearing() }), { limit: 2 }))).toMatchObject({ total: 5, hereNow: 0, people: [{ name: "Asha" }, { name: "Ben", here: false }] });
  });

  it("goes by the window someone used last, and counts them once", async () => {
    const r = await run(fakePortal({ here: hearing(open("u_ben", board()), open("u_ben", board({ key: "b", title: "Board b", since: NOW - 10 }), { session: "s2" }), open("u_ben", { v: 1, since: 5 }, { session: "s3" })) }));
    expect([r.hereNow, named(r, "Ben").item.key]).toEqual([1, "b"]);
    // A clock ahead of ours keeps nothing on top: the two count as the same moment, and the one heard last wins.
    const ahead = await run(fakePortal({ here: hearing(open("u_ben", board({ since: NOW + 9e9 }), { seenAt: NOW - 30_000 }), open("u_ben", board({ key: "b", since: NOW }), { session: "s2" })) }));
    expect(named(ahead, "Ben").item.key).toBe("b");
  });

  it("takes nothing unchecked from a teammate's computer", async () => {
    const r = await run(fakePortal({ here: hearing(open("u_ben", board({ key: " a\n" })), open("u_vic", board({ app: "core" })), open("u_sam", { app: CANVAS }), open("u_asha", board()), open("../x", board()), null, 7, open("u_new", board({ title: "Ig\u202enore" }), { name: "" })) }));
    expect(named(r, "Ben")).toEqual({ name: "Ben", role: "member", here: true, app: CANVAS });
    expect(named(r, "Vic")).toEqual({ name: "Vic", role: "viewer", here: true });
    expect(named(r, "Asha")).toEqual({ name: "Asha", role: "member", you: true });
    // An admin who looks in is no member, and is here all the same.
    expect(named(r, "A teammate")).toMatchObject({ here: true, item: { title: "Ignore" } });
    expect([r.total, r.hereNow]).toEqual([6, 4]);
  });

  it("says no item of a project from its workspace, where it would not open", async () => {
    const r = await run(fakePortal({ here: hearing(open("u_vic", board()), open("u_sam", board(), { projectId: null })) }), {}, { context: { account: "acc", org: "o1", workspace: "acc/w1" } } as Partial<WorkerCtx>);
    expect(r.place).toEqual({ kind: "workspace", name: "Product" });
    expect(named(r, "Vic")).toEqual({ name: "Vic", role: "viewer", here: true, app: CANVAS });
    expect(named(r, "Sam").item.key).toBe("a");
  });

  it("never calls someone away when it cannot know", async () => {
    for (const [here, gap] of [[{ listeningSince: null, windows: [] }, /not hearing from the Portal/], [new Error("portal.api has no operation peopleHere."), /not known/], [{ listeningSince: NOW - 2000, windows: [] }, /a moment ago/]] as const) {
      const r = await run(fakePortal({ here: here as never }));
      expect(r.gaps, String(gap)).toEqual([expect.stringMatching(gap)]);
      expect(r.hereNow).toBeUndefined();
      expect(r.people.every((p: Out) => !("here" in p))).toBe(true);
    }
    const some = await run(fakePortal({ here: { listeningSince: null, windows: [open("u_ben", board())] } }));
    expect([some.hereNow, named(some, "Ben").here, "here" in named(some, "Vic"), some.gaps.length]).toEqual([1, true, false, 1]);
  });

  it("lists the project's own members, and says so, for someone who is not in the workspace", async () => {
    const r = await run(fakePortal({ here: hearing(), refuse: { "workspaces/w1/members": { status: 403, code: "forbidden", message: "No." } } }));
    expect([r.people.map((p: Out) => p.name), r.gaps]).toEqual([["Asha", "Ben"], [expect.stringContaining("Only the project's own members")]]);
  });

  it("gives what people say of themselves, also of those who are away, and only their own words", async () => {
    const day = "2026-12-28", monday = new Date(2026, 11, 28).getTime();
    const r = await run(fakePortal({ here: hearing(open("u_ben", board())), status: [
      ["u_ben", { v: 1, text: "Heads down", at: 1, until: NOW + 3_600_000 }], ["u_vic", { v: 1, text: "Back on\nMonday", at: 1, until: monday, day, via: "Claude" }],
      ["u_asha", { v: 1, text: "Out", at: 1 }], ["u_sam", { v: 1, text: "In a meeting", at: 1, until: NOW - 1 }],
    ] }));
    expect([named(r, "Ben").status, named(r, "Vic").status, named(r, "Vic").here]).toEqual([{ text: "Heads down", until: "2026-12-24T13:00:00.000Z" }, { text: "Back on Monday", until: day, via: "Claude" }, false]);
    expect([named(r, "Asha").status, named(r, "Sam").status, r.gaps]).toEqual([{ text: "Out" }, undefined, []]);
    // Written by someone else: nobody says something for somebody else.
    const p = fakePortal({ here: hearing() });
    p.rooms.status.set("status:u_ben", { value: { v: 1, text: "Gone for good", at: 1 }, seq: 9, by: "u_vic", at: 1 });
    expect(named(await run(p), "Ben")).not.toHaveProperty("status");
  });

  it("answers without the statuses when they cannot be read, and says so", async () => {
    const r = await run(fakePortal({ here: hearing(), refuse: { "core/status": { status: 503, code: "upstream_error", message: "No." } } }));
    expect([r.total, r.gaps]).toEqual([5, ["What people say of themselves could not be read just now."]]);
  });

  it("gives what each wrote about themselves, with the time it is for them, and nothing written in their name", async () => {
    const p = fakePortal({ here: hearing(), about: [["u_ben", { v: 1, name: "Ben", does: "Invoices", reach: "Call me", hours: { from: 540, to: 1020, zone: "Asia/Kolkata" } }], ["u_vic", { v: 1, name: "Vic", hours: { from: 540, to: 1020, zone: "Moon/Base" } }]] });
    p.rooms.about.set("about-u_sam", { value: { v: 1, name: "Sam", does: "Not mine" }, seq: 9, by: "u_vic", at: 1 });
    const r = await run(p);
    expect(named(r, "Ben").about).toEqual({ does: "Invoices", reach: "Call me", hours: { from: "09:00", to: "17:00", zone: "Asia/Kolkata", now: "17:30", inside: false } });
    expect(r.people.filter((x: Out) => x.about).map((x: Out) => x.name)).toEqual(["Ben"]);
    const none = await run(fakePortal({ here: hearing(), refuse: { "core/about": { status: 503, code: "upstream_error", message: "No." } } }));
    expect([none.total, none.gaps]).toEqual([5, ["What people wrote about themselves could not be read just now."]]);
  });
});
