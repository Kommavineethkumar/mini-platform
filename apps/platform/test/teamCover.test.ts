// Keeping something for a teammate who is away, for whoever looks after their work: what is added, and for whom it is refused.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { backId, backValue } from "@mini/types/teamStatus";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

const NOW = new Date(2026, 11, 24, 14).getTime(), UNTIL = new Date(2026, 11, 28).getTime(), ID = backId("u_ben", "u_asha");
// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx() as WorkerCtx);
const note = act("platform.team.cover.note.v1"), waiting = act("platform.team.waiting.v1");
const away = (cover: unknown = { id: "u_asha", name: "Asha" }) => fakePortal({ status: [["u_ben", { v: 1, text: "Away", at: 1, until: UNTIL, day: "2026-12-28", cover }]] });
const kept = (p: FakePortal) => p.rooms["starters/w1"]?.get(ID);

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("platform.team.cover.note", () => {
  it("adds to what is kept, marked with the agent, and says all of it", async () => {
    const p = away();
    expect(await note(p, { to: "Ben", text: " Ana called.\r\nShe tries again on Monday. " })).toEqual({ kept: true, for: "Ben", until: "2026-12-28", text: "Ana called.\nShe tries again on Monday." });
    expect(kept(p)).toMatchObject({ by: "u_asha", value: { v: 1, byName: "Asha", words: "Ana called.\nShe tries again on Monday.", via: "Mini agent" } });
    // In the workspace's room, which this project has too: that is where Mini's own Home looks.
    expect(p.sent.map((s) => s.path)).toEqual(["orgs/o1/collab/workspace/w1/core/starters/ops"]);
    expect(await note(p, { to: "ben@acme.test", text: "The invites are out." })).toMatchObject({ text: "Ana called.\nShe tries again on Monday.\nThe invites are out." });
    expect((await waiting(p)).covering).toEqual([expect.objectContaining({ for: "Ben", kept: "Ana called.\nShe tries again on Monday.\nThe invites are out." })]);
    // The same line once more, after an answer that was lost, changes nothing.
    const sent = p.sent.length;
    expect(await note(p, { to: "Ben", text: "The invites are out." })).toMatchObject({ kept: true, text: expect.stringMatching(/tries again on Monday\.\nThe invites are out\.$/) });
    expect(p.sent.length).toBe(sent);
  });

  it("keeps what was written in Mini at the same moment", async () => {
    const p = away(), ctx = p.ctx() as WorkerCtx, cap = ctx.cap.bind(ctx);
    let first = true;
    const busy = { ...ctx, cap: async (a: string, b: string, c: Out) => {
      if (first && c.method === "POST" && String(c.path).includes("/starters/ops")) { first = false; p.rooms["starters/w1"].set(ID, { value: backValue("Typed on Home.", "Asha"), seq: 90, by: "u_asha", at: NOW }); }
      return cap(a, b, c);
    } } as unknown as WorkerCtx;
    const r = await (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)["platform.team.cover.note.v1"]({ to: "Ben", text: "From the agent." }, busy);
    expect(r.text).toBe("Typed on Home.\nFrom the agent.");
    expect(kept(p)?.value).toMatchObject({ words: "Typed on Home.\nFrom the agent." });
  });

  it("is only for somebody whose work the person looks after now, and only while it fits", async () => {
    for (const p of [away({ id: "u_vic", name: "Vic" }), fakePortal({})]) {
      await expect(note(p, { to: "Ben", text: "Hello" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/does not look after Ben's work now.*message instead/) });
      expect(p.sent).toEqual([]);
    }
    const p = away();
    await expect(note(p, { to: "Ben", text: "  " })).rejects.toMatchObject({ code: "invalid_input" });
    await note(p, { to: "Ben", text: "a".repeat(1990) });
    await expect(note(p, { to: "Ben", text: "eleven char" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/1990 of them are used/) });
  });
});
