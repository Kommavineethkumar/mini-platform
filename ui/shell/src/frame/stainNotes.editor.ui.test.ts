// @vitest-environment happy-dom
// Stain reaches the Editor (round seventy-nine): the same relay and the same Agent action as Notes, asked with
// `{app: "editor"}`, and the same `labs.stain {on, values}` command posted to Editor frames only. Each app hears only its own
// values; an Agent run's change in the Editor makes the Editor's relay ask again, not Notes'.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke } };
});
const labOnNow = vi.hoisted(() => ({ on: true }));
vi.mock("../state/labs", async (orig) => {
  const m = await orig<typeof import("../state/labs")>();
  return { ...m, readLab: vi.fn(async () => labOnNow.on) };
});

import { markReady, registerFrame } from "./bridge";
import { NOTES_APP } from "./kinNotes";
import { STAIN_APPS, STAIN_COMMAND, STAIN_EDITOR_APP, STAIN_NOTES_ACTION, createStainNotes, resetStainNotesForTest, wireStainNotes } from "./stainNotes";

const SITE = "harbourferries.example";
const NOTE_VALUES = [{ value: "pay@harbourferries.example", origin: SITE }];
const FILE_VALUES = [{ value: "https://harbourferries.example/api", origin: SITE }];
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
const agentWrote = (app: string): MiniEvent => ({ type: "activity.appended", at: 1, activity: { kind: "action.invoke", result: "ok", appId: app, action: `${app}.write.v1`, actor: { kind: "agent", appId: "dev.mini.agent", runId: "run_1" }, detail: { sideEffect: "local" } } });

describe("the relay for the Editor", () => {
  it("tells Notes and the Editor, each with its own app input", () => {
    expect(STAIN_APPS).toEqual([{ appId: NOTES_APP, app: "notes" }, { appId: STAIN_EDITOR_APP, app: "editor" }]);
  });

  it("asks again shortly after an Agent run changed something in the Editor, and not for a change in Notes", () => {
    const timers: (() => void)[] = [];
    const r = createStainNotes({
      appId: STAIN_EDITOR_APP, readOn: async () => true, fetch: async () => ({ values: FILE_VALUES }), notesOpen: () => true, tell: () => {},
      setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
    });
    r.tap(agentWrote(NOTES_APP));
    expect(timers).toHaveLength(0);
    r.tap(agentWrote(STAIN_EDITOR_APP));
    expect(timers).toHaveLength(1);
  });
});

describe("wired to the bridge", () => {
  const regs: { unregister(): void }[] = [];
  afterEach(() => {
    regs.splice(0).forEach((r) => { r.unregister(); });
    resetStainNotesForTest();
    invoke.mockReset();
    labOnNow.on = true;
  });

  const frames = () => {
    const got = new Map<string, Record<string, unknown>[]>();
    const open = (appId: string) => {
      const mine: Record<string, unknown>[] = got.get(appId) ?? [];
      got.set(appId, mine);
      const win = { postMessage: (m: Record<string, unknown>) => { mine.push(m); } } as unknown as Window;
      const reg = registerFrame({ itemId: `${appId}-${regs.length}`, appId, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
      regs.push(reg);
      markReady(reg.ctx);
    };
    const heard = (appId: string) => (got.get(appId) ?? []).filter((m) => m.type === "command" && m.name === STAIN_COMMAND).map((m) => m.args);
    return { open, heard };
  };

  it("an Editor file that gets ready hears the Editor's values, and only Editor frames hear them", async () => {
    invoke.mockImplementation(async (req: { action: string; input: { app?: string } }) => ({ status: "ok", output: { values: req.input.app === "editor" ? FILE_VALUES : NOTE_VALUES } }));
    wireStainNotes();
    const { open, heard } = frames();
    open("dev.mini.browser");
    open(STAIN_EDITOR_APP);
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({ action: STAIN_NOTES_ACTION, input: { app: "editor" } });
    expect(heard(STAIN_EDITOR_APP)).toEqual([{ on: true, values: FILE_VALUES }]);
    expect(heard("dev.mini.browser")).toEqual([]);
    // A Notes document asks as before, with no input, and hears its own values only.
    open(NOTES_APP);
    await flush();
    expect(invoke).toHaveBeenLastCalledWith({ action: STAIN_NOTES_ACTION, input: {} });
    expect(heard(NOTES_APP)).toEqual([{ on: true, values: NOTE_VALUES }]);
    expect(heard(STAIN_EDITOR_APP)).toEqual([{ on: true, values: FILE_VALUES }]);
  });

  it("asks nothing and tells nothing with the lab off, and a failed ask takes the Editor's marks away", async () => {
    labOnNow.on = false;
    wireStainNotes();
    const { open, heard } = frames();
    open(STAIN_EDITOR_APP);
    await flush();
    expect(invoke).not.toHaveBeenCalled();
    expect(heard(STAIN_EDITOR_APP)).toEqual([]);
    labOnNow.on = true;
    invoke.mockResolvedValueOnce({ status: "ok", output: { values: FILE_VALUES } }).mockResolvedValueOnce({ status: "error", error: { code: "forbidden" } });
    open(STAIN_EDITOR_APP);
    await flush();
    open(STAIN_EDITOR_APP);
    await flush();
    // Every open Editor frame heard the values, then hears them taken away (none heard a stale list after the failure).
    const said = heard(STAIN_EDITOR_APP);
    expect(said[0]).toEqual({ on: true, values: FILE_VALUES });
    expect(said.slice(said.findIndex((a) => (a as { on: boolean }).on === false))).toEqual([{ on: false }, { on: false }, { on: false }]);
  });
});
