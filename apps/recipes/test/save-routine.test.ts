// Saving a routine from the views: the host's schedule first, so a refused one leaves nothing behind, then the routine;
// if keeping it fails, the host's schedule goes back to what it was. And the notify choices the manifest offers an agent
// are the ones routines know.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { KEY, type Routine } from "../src/core";
import { api } from "../src/ui/api";

const routine = (o: Partial<Routine> = {}): Routine => ({
  id: "rt_1", kind: "heartbeat", recipeId: "", heartbeat: { conversationId: "bot", prompt: "Check in" }, label: "Check in", inputs: {},
  schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 330, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...o,
});

function host(o: { scheduleFails?: boolean; kvFails?: boolean; stored?: Routine } = {}) {
  const kv = new Map<string, unknown>(o.stored ? [[KEY.routine + o.stored.id, o.stored]] : []);
  const log: string[] = [];
  const caps: { op: string; args: Record<string, unknown> }[] = [];
  vi.spyOn(mini.kv, "get").mockImplementation((async (k: string) => kv.get(k)) as never);
  vi.spyOn(mini.kv, "set").mockImplementation((async (k: string, v: unknown) => {
    log.push(`kv.set ${k}`);
    if (o.kvFails) throw new Error("storage is full");
    kv.set(k, v);
  }) as never);
  vi.spyOn(mini, "cap").mockImplementation((async (cap: string, op: string, args: Record<string, unknown>) => {
    log.push(`${cap}.${op}`);
    caps.push({ op, args });
    if (cap === "schedule" && op === "set" && o.scheduleFails && caps.filter((c) => c.op === "set").length === 1) throw Object.assign(new Error("That was not allowed."), { code: "request_denied" });
    return { schedule: { id: args.id, nextAt: 1, runs: 0, describe: "Daily 09:00", enabled: true } };
  }) as never);
  return { kv, log, caps };
}

afterEach(() => vi.restoreAllMocks());

describe("api.saveRoutine", () => {
  it("schedules with the host before it keeps the routine", async () => {
    const h = host();
    await api.saveRoutine({ ...routine(), history: [], host: undefined } as never);
    expect(h.log).toEqual(["schedule.set", `kv.set ${KEY.routine}rt_1`]);
    expect(h.caps[0]!.args).toMatchObject({ id: "rt_1", daily: "09:00", tzOffsetMinutes: 330, input: { routineId: "rt_1" } });
    expect(h.kv.get(KEY.routine + "rt_1")).not.toHaveProperty("history");
  });

  it("does not overlap a second save with an unsettled write for the same routine", async () => {
    const firstDraft = routine({ label: "First draft" });
    const replacement = routine({ label: "New draft", schedule: { kind: "daily", at: "18:00" } });
    const h = host();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const cap = vi.mocked(mini.cap);
    const invoke = cap.getMockImplementation();
    if (!invoke) throw new Error("Missing capability mock implementation");
    cap.mockImplementationOnce((async (name: string, op: string, args: object) => {
      await pending; return invoke(name, op, args);
    }) as typeof mini.cap);
    const first = api.saveRoutine(firstDraft);
    try {
      await expect(api.saveRoutine(replacement)).rejects.toThrow("This routine is already being saved");
      expect(h.caps).toEqual([]);
      finish();
      await first;
      expect(h.kv.get(KEY.routine + firstDraft.id)).toMatchObject({ label: "First draft" });
      await api.saveRoutine(replacement);
      expect(h.kv.get(KEY.routine + replacement.id)).toMatchObject({ label: "New draft" });
      expect(h.caps.map(call => call.args.daily)).toEqual(["09:00", "18:00"]);
    } finally { finish(); await first; }
  });

  it("a schedule the host refuses leaves no routine behind", async () => {
    const h = host({ scheduleFails: true });
    await expect(api.saveRoutine(routine())).rejects.toThrow("not allowed");
    expect(h.kv.has(KEY.routine + "rt_1")).toBe(false);
    expect(h.log).toEqual(["schedule.set"]);
  });

  it("does not touch the existing routine or schedule if the saved routine cannot be checked", async () => {
    const old = routine({ schedule: { kind: "weekdays", at: "08:00" } });
    const next = routine({ schedule: { kind: "daily", at: "18:00" } });
    const h = host({ stored: old });
    vi.mocked(mini.kv.get).mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(api.saveRoutine(next)).rejects.toThrow("Could not check the saved routine. No schedule was changed.");
    expect(h.log).toEqual([]);
    expect(h.kv.get(KEY.routine + old.id)).toEqual(old);

    // Only a separate request after storage recovers changes anything.
    await api.saveRoutine(next);
    expect(h.log).toEqual(["schedule.set", `kv.set ${KEY.routine}rt_1`]);
    expect(h.caps[0]!.args.daily).toBe("18:00");
  });

  it("if keeping a new routine fails, its schedule is removed again", async () => {
    const h = host({ kvFails: true });
    await expect(api.saveRoutine(routine())).rejects.toThrow("storage is full");
    expect(h.caps.map((c) => c.op)).toEqual(["set", "remove"]);
    expect(h.caps[1]!.args).toEqual({ id: "rt_1" });
  });

  it("if keeping an edit fails, the host's schedule goes back to the saved routine", async () => {
    const h = host({ kvFails: true, stored: routine({ schedule: { kind: "weekdays", at: "08:00" } }) });
    await expect(api.saveRoutine(routine({ schedule: { kind: "daily", at: "18:00" } }))).rejects.toThrow("storage is full");
    expect(h.caps.map((c) => [c.op, c.args.daily])).toEqual([["set", "18:00"], ["set", "08:00"]]);
    expect(h.caps[1]!.args.days).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("the manifest", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as {
    actions: { id: string; input?: { properties?: Record<string, { enum?: string[] }> } }[];
    settings: { key: string; options?: string[] }[];
  };
  it("offers agents the notify choices routines know (none, toast, island, when-needed)", () => {
    const create = manifest.actions.find((a) => a.id === "recipes.routine.create.v1")!;
    expect([...create.input!.properties!.notify!.enum!].sort()).toEqual(["island", "none", "toast", "when-needed"]);
    expect([...manifest.settings.find((s) => s.key === "notify")!.options!].sort()).toEqual(["island", "none", "toast", "when-needed"]);
  });
});
