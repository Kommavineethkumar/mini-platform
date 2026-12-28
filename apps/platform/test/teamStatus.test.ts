// Setting and clearing what the person says of themselves, for an agent: the words, the end, and where it goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const NOW = new Date(2026, 11, 24, 14).getTime(), HOUR = 3_600_000;
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const set = act("platform.team.status.set.v1"), clear = act("platform.team.status.clear.v1");
const mine = (p: FakePortal, room = "status") => p.rooms[room]?.get("status:u_asha")?.value;
const others = [{ id: "w2", name: "Design", role: "member" }, { id: "w3", name: "Finance", role: "viewer" }, { id: "w4", name: "Run by her" }, { id: "w5", name: "Support", role: "admin" }];

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.status", () => {
  it("says it in the workspace, also from a project, and in the others they are a member of and may write in", async () => {
    const p = fakePortal({ workspaces: others }), r = await set(p, { text: " Back on Monday ", until: "2026-12-28" });
    expect(r).toEqual({ text: "Back on Monday", until: "2026-12-28", workspaces: ["Product", "Design", "Support"] });
    const said = { v: 1, text: "Back on Monday", at: NOW, until: new Date(2026, 11, 28).getTime(), day: "2026-12-28", via: "Mini agent" };
    expect([mine(p), mine(p, "status/w2"), mine(p, "status/w5"), mine(p, "status/w3"), mine(p, "status/w4")]).toEqual([said, said, said, undefined, undefined]);
    expect(p.sent.map((s) => s.path).every((x) => /\/workspace\/w\d\/core\/status\/ops$/.test(x))).toBe(true);
    // The next one takes its place, and clearing takes it from everywhere.
    await set(p, { text: "In a meeting", until: "cleared" }, { actor: { kind: "external", agentId: "a1", name: "Claude Code" } as WorkerCtx["actor"] });
    expect(mine(p)).toEqual({ v: 1, text: "In a meeting", at: NOW, via: "Claude Code" });
    expect(await clear(p)).toEqual({ cleared: true, workspaces: ["Product", "Design", "Support"] });
    expect([mine(p), mine(p, "status/w2")]).toEqual([undefined, undefined]);
  });

  it("leaves who covers for them while the end stays the same, here only, and says when that is over", async () => {
    const until = new Date(2026, 11, 28).getTime(), cover = { id: "u_ben", name: "Ben", note: "The demo is on Friday" };
    const p = fakePortal({ workspaces: others, status: [["u_asha", { v: 1, text: "Away", at: 1, until, day: "2026-12-28", cover }]] });
    expect(await set(p, { text: "Skiing", until: "2026-12-28" })).not.toHaveProperty("coverEnded");
    expect([mine(p), mine(p, "status/w2")]).toEqual([expect.objectContaining({ text: "Skiing", cover }), expect.not.objectContaining({ cover: expect.anything() })]);
    p.rooms.status.set("status:u_asha", { value: { v: 1, text: "Skiing", at: 1, until, day: "2026-12-28", cover }, seq: 200, by: "u_asha", at: 1 });
    expect(await set(p, { text: "Back early", until: "2026-12-26" })).toMatchObject({ coverEnded: "Ben" });
    expect(mine(p)).not.toHaveProperty("cover");
    p.rooms.status.set("status:u_asha", { value: { v: 1, text: "Skiing", at: 1, until, day: "2026-12-28", cover }, seq: 201, by: "u_asha", at: 1 });
    expect(await clear(p)).toMatchObject({ cleared: true, coverEnded: "Ben" });
  });

  it("leaves who covers in another workspace, and names them when that is over too", async () => {
    const until = new Date(2026, 11, 28).getTime(), there = { id: "u_cy", name: "Cy" }, p = fakePortal({ workspaces: others });
    const away = () => p.rooms["status/w2"].set("status:u_asha", { value: { v: 1, text: "Away", at: 1, until, day: "2026-12-28", cover: there }, seq: 200, by: "u_asha", at: 1 });
    p.rooms["status/w2"] = new Map(); away();
    expect(await set(p, { text: "Skiing", until: "2026-12-28", cover: "Ben" })).toMatchObject({ cover: "Ben" });
    expect([mine(p), mine(p, "status/w2")]).toEqual([expect.objectContaining({ cover: expect.objectContaining({ name: "Ben" }) }), expect.objectContaining({ text: "Skiing", cover: there })]);
    expect(await set(p, { text: "Back early", until: "2026-12-26" })).toMatchObject({ coverEnded: "Ben, Cy in Design" });
    away();
    expect(await clear(p)).toMatchObject({ coverEnded: "Cy in Design" });
  });

  it("names who covers and what they should know, in this workspace only", async () => {
    const p = fakePortal({ workspaces: others }), until = "2026-12-28";
    expect(await set(p, { text: "Away", until, cover: "Ben", note: " The demo is on Friday\r\nAsk Vic for the room " })).toMatchObject({ until, cover: "Ben" });
    expect(mine(p)).toMatchObject({ day: until, via: "Mini agent", cover: { id: "u_ben", name: "Ben", note: "The demo is on Friday\nAsk Vic for the room" } });
    expect(mine(p, "status/w2")).not.toHaveProperty("cover");
    // Somebody else takes over: the one before is named, because they are told nothing.
    expect(await set(p, { text: "Away", until, cover: "ben@acme.test" })).not.toHaveProperty("coverEnded");
    expect(await set(p, { text: "Still away", until })).toMatchObject({ cover: "Ben" });
    expect(await set(p, { text: "Away", until: "2026-12-29" })).toMatchObject({ coverEnded: "Ben" });
  });

  it("refuses somebody who cannot cover, a cover without an end and a note for nobody, before anything is sent", async () => {
    const p = fakePortal({}), until = "2026-12-28";
    for (const [input, says] of [[{ cover: "Vic" }, /not change things in it/], [{ cover: "Asha" }, /who is away/], [{ note: "Hello" }, /Name them in cover/], [{ cover: "Ben", until: "cleared" }, /until when/], [{ cover: "Ben", note: "x".repeat(601) }, /600/], [{ cover: "Ben", note: 7 }, /600/]] as const)
      await expect(set(p, { text: "Away", until, ...input }), JSON.stringify(input)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(says) });
    // The workspace's status would name somebody who can never see it.
    const alone = fakePortal({ projectOnly: "u_ben" });
    await expect(set(alone, { text: "Away", until, cover: "Ben" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/Ben is not in this workspace/) });
    expect(alone.sent).toEqual([]);
    const guest = fakePortal({ guest: "u_ben" });
    await expect(set(guest, { text: "Away", until, cover: "Ben" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/Ben is a guest here/) });
    expect(guest.sent).toEqual([]);
    await expect(set(p, { text: "Away", until, cover: "Nobody" })).rejects.toMatchObject({ code: "not_found" });
    expect(p.sent).toEqual([]);
  });

  it("ends at a time with its zone", async () => {
    const p = fakePortal({}), until = new Date(NOW + HOUR).toISOString();
    expect(await set(p, { text: "In a meeting", until })).toMatchObject({ until, workspaces: ["Product"] });
    expect(mine(p)).toMatchObject({ until: NOW + HOUR });
    expect(mine(p)).not.toHaveProperty("day");
  });

  it("refuses an end nobody could have meant, and words other than the ones on the card, before anything is sent", async () => {
    const p = fakePortal({});
    for (const until of [undefined, "", "Monday", "2026-12-24", "2026-02-31", "2028-01-01", "2026-12-24T18:00", "2026-12-24T01:00:00Z", 5]) await expect(set(p, { text: "Out", until }), String(until)).rejects.toMatchObject({ code: "invalid_input" });
    for (const text of ["", "  ", "Out\ntoday", "Out\u202etoday", "x".repeat(61), 7]) await expect(set(p, { text, until: "cleared" }), String(text)).rejects.toMatchObject({ code: "invalid_input" });
    expect(p.sent).toEqual([]);
  });

  it("is not said when the workspace they are in refuses it, and names the ones it did not reach", async () => {
    const no = { status: 403, code: "forbidden", message: "No." };
    const p = fakePortal({ workspaces: others, refuse: { "workspace/w1/core/status/ops": no } });
    await expect(set(p, { text: "Out", until: "cleared" })).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("may look at this workspace") });
    expect(p.sent).toHaveLength(1);
    const q = fakePortal({ workspaces: others, refuse: { "workspace/w2/core/status/ops": { ...no, status: 503 } } });
    expect(await set(q, { text: "Out", until: "cleared" })).toMatchObject({ workspaces: ["Product", "Support"], notReached: ["Design"] });
    await expect(set(fakePortal({}), { text: "Out", until: "cleared" }, { context: { account: "acc", org: "o1", workspace: "local:me" } } as Partial<WorkerCtx>)).rejects.toThrow(/personal workspace/);
  });
});
