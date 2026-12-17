// @vitest-environment happy-dom
// The sketch knows its app (Trail, Labs): once the app made from a sketch on a board is built, Builder tells Canvas which frame
// became it (`made` on `work.feedback.canvas`, 1.5), once, and remembers on this device that it did. Only a Canvas that lists
// `made` is told; no answer is quiet and tried again next time; the lab off tells nothing. Pure first, then the app on a fake host.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWorkFeedbackMade, type WorkMade, type WorkMadeResult, type WorkScreen } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { MADE_NAME_MAX, madeArgs, markTold, readSketches, storedSketches, type SketchRecord } from "../src/core/arrivedSketch";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const RECORD: SketchRecord = { project: PROJECT, at: 50, title: "Tally sketch", screen: SCREEN, back: { go: "f1:2" } };

describe("The sketch knows its app, as Builder keeps it", () => {
  it("tells the frame from the way back, the board only for a copy board, and the app's name in one line", () => {
    expect(madeArgs(RECORD, "Tally")).toEqual({ frame: "f1:2", project: PROJECT, name: "Tally" });
    expect(madeArgs({ ...RECORD, back: { go: "f1:2", board: "copy-1" } }, "  Tally\n counter ")).toEqual({ frame: "f1:2", board: "copy-1", project: PROJECT, name: "Tally counter" });
    expect(madeArgs(RECORD, "x".repeat(300))?.name.length).toBeLessThanOrEqual(MADE_NAME_MAX);
    // What Builder sends, Canvas reads whole.
    const args = madeArgs({ ...RECORD, back: { go: "f1:2", board: "copy-1" } }, "Tally");
    expect(parseWorkFeedbackMade(args)).toEqual(args);
  });

  it("has nothing to tell without a sketch, a way back, a name, or once told", () => {
    expect(madeArgs(null, "Tally")).toBeNull();
    expect(madeArgs({ ...RECORD, back: undefined }, "Tally")).toBeNull();
    expect(madeArgs(RECORD, "   ")).toBeNull();
    expect(madeArgs({ ...RECORD, told: true }, "Tally")).toBeNull();
  });

  it("marks it told and reads `told` strictly; a record from before reads as it did", () => {
    const book = [RECORD];
    const told = markTold(book, PROJECT);
    expect(told[0]).toEqual({ ...RECORD, told: true });
    expect(markTold(told, PROJECT)).toBe(told);
    expect(markTold(book, "other-project")).toBe(book);
    expect(readSketches(storedSketches(told))).toEqual(told);
    expect(readSketches({ v: 1, projects: [{ ...RECORD, told: "yes" }] })).toEqual([RECORD]);
    expect(readSketches({ v: 1, projects: [{ ...RECORD, told: 1 }] })[0]?.told).toBeUndefined();
    expect(Object.keys(readSketches({ v: 1, projects: [RECORD] })[0] ?? {})).toEqual(["project", "at", "title", "screen", "back"]);
  });
});

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main>${body}</main></body></html>`;
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page("<h1>Tally</h1><label>Name <input></label><button>Add</button>"), header, ask: "Count things", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const model: HostModel = { complete: vi.fn(async function* () { yield { type: "done" as const }; }), catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

/** A host whose Canvas answers `made` with `answer` (or no `made` at all, as before 1.5), keeping the sketches it is given. */
function fakeHost(o: { settings?: Record<string, unknown>; kept?: unknown; made?: ((m: WorkMade) => Promise<WorkMadeResult>) | null } = {}) {
  const sketches: unknown[] = [];
  const rest = vi.fn();
  const made = o.made === null ? undefined : vi.fn(o.made ?? (async () => "made" as const));
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => o.settings ?? { labsTrail: true },
    onViewParams: () => () => {},
    handoffsSeen: { get: async () => [], set: async () => {} },
    openView: () => {},
    request: async () => [{ id: "dev.mini.canvas", enabled: true }],
    feedback: {
      source: () => ({ ask: async () => ({ canvas: null, creative: null }), answer: async () => true, ...(made ? { made } : {}), rest }),
      done: { get: async () => undefined, set: async () => {} },
      sketches: { get: async () => o.kept ?? { v: 1, projects: [RECORD] }, set: async (v) => { sketches.push(JSON.parse(JSON.stringify(v))); } },
    },
  };
  return { host, sketches, made, rest };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const open = async (f: ReturnType<typeof fakeHost>) => {
  await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
  await settle();
};

describe("The sketch knows its app, in Builder (Labs, Trail)", () => {
  it("once the app is built, tells Canvas which frame became it, once, and remembers it did", async () => {
    const f = fakeHost();
    await open(f);
    expect(f.made).toHaveBeenCalledTimes(1);
    expect(f.made).toHaveBeenCalledWith({ frame: "f1:2", project: PROJECT, name: "Tally" });
    expect(f.rest).toHaveBeenCalled();
    const stored = f.sketches.at(-1) as { projects: SketchRecord[] };
    expect(stored.projects[0]?.told).toBe(true);
    // Opened again with what it kept: nothing more is sent.
    render(null, root);
    const g = fakeHost({ kept: stored });
    await open(g);
    expect(g.made).not.toHaveBeenCalled();
  });

  it("a Canvas that does not list `made` (or is not open) is not told, quietly, and is tried again next time", async () => {
    const f = fakeHost({ made: async () => "absent" });
    await open(f);
    expect(f.made).toHaveBeenCalledTimes(1);
    expect(f.sketches).toEqual([]);
    expect(root.querySelector("[role=alert]")).toBeNull();
    render(null, root);
    const g = fakeHost();
    await open(g);
    expect(g.made).toHaveBeenCalledTimes(1);
  });

  it("a Canvas from before 1.5, with no `made` at all, and a call that fails, are both quiet", async () => {
    const before = fakeHost({ made: null });
    await open(before);
    expect(before.sketches).toEqual([]);
    expect(before.rest).toHaveBeenCalled();
    render(null, root);
    const failing = fakeHost({ made: async () => { throw new Error("gone"); } });
    await open(failing);
    expect(failing.made).toHaveBeenCalledTimes(1);
    expect(failing.sketches).toEqual([]);
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  it("refused (the frame is gone, or another board) counts as told: Canvas is not asked again", async () => {
    const f = fakeHost({ made: async () => "refused" });
    await open(f);
    expect((f.sketches.at(-1) as { projects: SketchRecord[] }).projects[0]?.told).toBe(true);
  });

  it("with the lab off, tells nothing", async () => {
    const f = fakeHost({ settings: {} });
    await open(f);
    expect(f.made).not.toHaveBeenCalled();
    expect(f.sketches).toEqual([]);
  });
});
