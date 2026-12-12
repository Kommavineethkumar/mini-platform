// @vitest-environment happy-dom
// Fifteen seconds, the shell's side: applying the kept choices through the shell's actions, the leash guard, the lab
// switch, and Put it back undoing exactly what was set.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIFTEEN_KEY, DEFAULT_ANSWERS, type FifteenAnswers } from "./fifteen";
import { applyFifteen, clearPending, fifteenBack, putBackFifteen, readPending, savePending, type FifteenIo } from "./fifteenStore";
import { labFifteen } from "./labSignals";
import type { Room } from "./rooms";
import type { Season } from "./seasons";
import { toasts } from "./store";

function fakeIo(o: { core?: Record<string, unknown>; agent?: Record<string, unknown> | null; have?: string[]; seasonsOn?: boolean; roomFails?: boolean } = {}) {
  const core: Record<string, unknown> = { "agent.mode": "ask", "general.startPage": "app:dev.mini.dashboard", ...o.core };
  let agent = o.agent === undefined ? { defaultInteractionMode: "act" } : o.agent;
  const have = o.have ?? ["dev.mini.editor", "dev.mini.terminal", "dev.mini.notes", "dev.mini.browser", "dev.mini.teamboard", "dev.mini.dashboard", "dev.mini.agent"];
  const state = { rooms: [] as Room[], seasons: [] as Season[], seasonsOn: o.seasonsOn ?? false, entered: [] as string[], core, get agent() { return agent; }, writes: [] as [string, unknown][] };
  let n = 0;
  const io: FifteenIo = {
    coreSettings: async () => ({ ...core }),
    saveCore: async (k, v) => { core[k] = v; state.writes.push([k, v]); },
    agentSettings: async () => (agent ? { ...agent } : null),
    saveAgent: async (p) => { agent = { ...(agent ?? {}), ...p }; state.writes.push(["agent", p]); },
    available: (id) => have.includes(id),
    appName: (id) => id.split(".").pop()!,
    clock: (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`,
    workspace: () => "local:ws_1",
    seasonsOn: () => state.seasonsOn,
    setSeasonsLab: async (on) => { state.seasonsOn = on; },
    addRoom: (r) => { if (o.roomFails) return false; state.rooms.push(r); return true; },
    enterRoom: (id) => { state.entered.push(id); return true; },
    removeRoom: (id) => { state.rooms = state.rooms.filter((r) => r.id !== id); },
    addSeason: (s) => { state.seasons.push(s); return true; },
    removeSeason: (id) => { state.seasons = state.seasons.filter((s) => s.id !== id); },
    newId: (k) => `${k === "room" ? "rm" : "ss"}_${String(++n).padStart(8, "0")}`,
  };
  return { io, state };
}
const pending = (a: Partial<FifteenAnswers> = {}, undone: string[] = []) => ({ v: 1 as const, answers: { ...DEFAULT_ANSWERS, ...a }, undone: undone as never, startedAt: 1_000, savedAt: 13_000 });

beforeEach(() => { labFifteen.value = true; fifteenBack.value = null; localStorage.clear(); toasts.value = []; });
afterEach(() => { labFifteen.value = false; vi.restoreAllMocks(); });

describe("applying the sentence", () => {
  it("does nothing with the lab off", async () => {
    labFifteen.value = false;
    const { io, state } = fakeIo();
    expect(await applyFifteen(pending({ purpose: "ship" }), io)).toBeNull();
    expect(state.writes).toEqual([]);
    expect(state.rooms).toEqual([]);
  });

  it("adds and enters the first room, sets the start page, adds quiet hours and keeps the leash at Ask", async () => {
    const { io, state } = fakeIo();
    const r = await applyFifteen(pending({ purpose: "ship", dayStart: 8 * 60 }), io);
    expect(r).toMatchObject({ applied: ["room", "start", "quiet", "leash"], entered: true, seconds: "12 seconds" });
    expect(state.rooms[0]).toMatchObject({ name: "Shipping", pinned: true });
    expect(state.entered).toEqual([state.rooms[0]!.id]);
    expect(state.core["general.startPage"]).toBe("restore");
    expect(state.seasons[0]).toMatchObject({ name: "Quiet hours", quiet: true, slots: [{ from: 21 * 60, to: 8 * 60 }] });
    expect(state.seasonsOn).toBe(true);
    // "ask me" is Mini's default: nothing about the agent is written.
    expect(state.writes.some(([k]) => k === "agent.mode" || k === "agent")).toBe(false);
    expect(toasts.value.at(-1)).toMatchObject({ action: "Put it back" });
  });

  it("applies only the choices still kept", async () => {
    const { io, state } = fakeIo();
    const r = await applyFifteen(pending({ purpose: "ship" }, ["room", "quiet"]), io);
    expect(r?.applied).toEqual(["start", "leash"]);
    expect(state.rooms).toEqual([]);
    expect(state.seasons).toEqual([]);
    expect(state.seasonsOn).toBe(false);
  });

  it("tightens the leash to Read, or starts the Agent's composer in Plan", async () => {
    const a = fakeIo();
    await applyFifteen(pending({ leash: "read" }), a.io);
    expect(a.state.core["agent.mode"]).toBe("read");
    const b = fakeIo();
    await applyFifteen(pending({ leash: "plan" }), b.io);
    expect(b.state.core["agent.mode"]).toBe("ask");
    expect(b.state.agent).toMatchObject({ defaultInteractionMode: "plan" });
  });

  it("never loosens what is set now", async () => {
    const { io, state } = fakeIo({ core: { "agent.mode": "read" }, agent: { defaultInteractionMode: "review" } });
    await applyFifteen(pending({ leash: "plan" }), io);
    expect(state.core["agent.mode"]).toBe("read");
    expect(state.agent).toMatchObject({ defaultInteractionMode: "review" });
    expect(state.writes.filter(([k]) => k === "agent.mode" || k === "agent")).toEqual([]);
  });

  it("tightens a Full mode set before setup to Ask", async () => {
    const { io, state } = fakeIo({ core: { "agent.mode": "full" } });
    await applyFifteen(pending({ leash: "ask" }), io);
    expect(state.core["agent.mode"]).toBe("ask");
  });

  it("leaves the start page where the organisation fixed it, and skips the Agent's setting when it is not installed", async () => {
    const { io, state } = fakeIo({ core: { "general.startPageLocked": true }, agent: null });
    const r = await applyFifteen(pending({ purpose: "write", leash: "plan" }), io);
    expect(r?.applied).not.toContain("start");
    expect(state.core["general.startPage"]).toBe("app:dev.mini.dashboard");
    expect(state.writes.some(([k]) => k === "agent")).toBe(false);
  });

  it("does not enter a room it could not add", async () => {
    const { io, state } = fakeIo({ roomFails: true });
    const r = await applyFifteen(pending({ purpose: "ship" }), io);
    expect(r?.applied).not.toContain("room");
    expect(r?.entered).toBe(false);
    expect(state.entered).toEqual([]);
  });

  it("says which kept choice could not be set, keeps the others, and still offers Put it back", async () => {
    const { io, state } = fakeIo({ roomFails: true });
    const r = await applyFifteen(pending({ purpose: "ship" }), io);
    expect(r?.failed).toEqual(["room"]);
    expect(r?.applied).toContain("quiet");
    expect(toasts.value.at(-1)?.text).toMatch(/The first room could not be set/);
    expect(state.seasons).toHaveLength(1);
    expect(fifteenBack.value?.seasonId).not.toBeNull();
  });

  it("a write that throws part way is reported, and what was written can still be put back", async () => {
    const { io, state } = fakeIo({ seasonsOn: false });
    io.setSeasonsLab = async () => { throw new Error("no"); };
    const r = await applyFifteen(pending({ purpose: "look", leash: "read" }), io);
    expect(r?.failed).toEqual(["quiet"]);
    expect(r?.applied).toContain("leash");
    expect(toasts.value.at(-1)?.text).toMatch(/Quiet hours could not be set/);
    expect(fifteenBack.value?.seasonId).not.toBeNull();
    await putBackFifteen(io, 1);
    expect(state.seasons).toEqual([]);
  });

  it("when nothing could be set it still says so", async () => {
    const { io } = fakeIo({ roomFails: true, have: [] });
    io.addSeason = () => false;
    const r = await applyFifteen(pending({ purpose: "ship" }, ["start", "leash"]), io);
    expect(r?.applied).toEqual([]);
    expect(r?.failed).toEqual(["quiet"]);
    expect(toasts.value.at(-1)?.text).toMatch(/could not be applied/);
    expect(fifteenBack.value).toBeNull();
  });

  it("clears the waiting answers either way", async () => {
    savePending(DEFAULT_ANSWERS, ["quiet"], 10, 20);
    expect(readPending()).toMatchObject({ undone: ["quiet"], startedAt: 10, savedAt: 20 });
    labFifteen.value = false;
    await applyFifteen(undefined, fakeIo().io);
    expect(localStorage.getItem(FIFTEEN_KEY)).toBeNull();
    clearPending();
  });
});

describe("Put it back", () => {
  it("undoes exactly what was set", async () => {
    const { io, state } = fakeIo({ core: { "agent.mode": "ask" } });
    await applyFifteen(pending({ purpose: "ship", leash: "plan" }), io, 50_000);
    expect(await putBackFifteen(io, 60_000)).toBe(true);
    expect(state.rooms).toEqual([]);
    expect(state.seasons).toEqual([]);
    expect(state.seasonsOn).toBe(false);
    expect(state.core["general.startPage"]).toBe("app:dev.mini.dashboard");
    expect(state.agent).toMatchObject({ defaultInteractionMode: "act" });
    expect(fifteenBack.value).toBeNull();
  });

  it("is offered for ten minutes, once", async () => {
    const { io } = fakeIo();
    await applyFifteen(pending(), io, 0);
    expect(await putBackFifteen(io, 11 * 60_000)).toBe(false);
    await applyFifteen(pending(), io, 0);
    expect(await putBackFifteen(io, 1_000)).toBe(true);
    expect(await putBackFifteen(io, 2_000)).toBe(false);
  });

  it("keeps Seasons on when it was already on", async () => {
    const { io, state } = fakeIo({ seasonsOn: true });
    await applyFifteen(pending(), io, 0);
    await putBackFifteen(io, 1);
    expect(state.seasonsOn).toBe(true);
  });
});
