// @vitest-environment happy-dom
// The review follows the sketch into the app (Trail, Labs; docs/design/trail.md). A sketch reviewed in Creative before it was made
// arrives from Canvas with `review: { sketchKey }`; Builder reads it strictly, only with a sketch and its lab on, keeps it with the
// sketch it keeps for the new app, and once the app is built and named tells Creative once (`made` on work.feedback.creative 1.5):
// `{ sketchKey, project, name, screen }`. Taken, the session counts as a place the app was sent to, as Get feedback's does; no
// answer is quiet and tried again next time; refused counts as told. Pure first, then the app on a fake host.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWorkFeedbackReviewMade, type WorkMadeResult, type WorkReviewMade, type WorkScreen } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { readSketches, storedSketches, type SketchRecord } from "../src/core/arrivedSketch";
import { draftOf } from "../src/core/blueprints";
import { readPromptArrival } from "../src/core/handoff";
import { markReviewTold, readSketchReview, reviewMadeArgs } from "../src/core/reviewFollows";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const KEY = "a1b2c3d4e5f6g7h8";
const NOW = Date.UTC(2026, 11, 18, 10);
const SKETCH: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }];
const RECORD: SketchRecord = { project: PROJECT, at: 50, title: "Tally sketch", screen: SKETCH, back: { go: "f1:2" }, review: { sketchKey: KEY } };
const sending = (o: Record<string, unknown> = {}, at = NOW - 1000) => ({
  handoff: { v: 1, id: "abc12345def", at, from: "canvas", title: "Tally sketch", prefill: "Make an app for \"Tally sketch\".", screen: SKETCH, review: { sketchKey: KEY }, back: { go: "f1:2" }, ...o },
});

describe("the review a sketch had, as Builder reads and keeps it", () => {
  it("reads `review` exactly: `{ sketchKey }` with 16 letters and digits", () => {
    expect(readSketchReview({ sketchKey: KEY })).toEqual({ sketchKey: KEY });
    for (const bad of [{ sketchKey: KEY, by: "Asha" }, { sketchKey: "short" }, { sketchKey: "a1b2c3d4e5f6g7h!" }, { key: KEY }, KEY, null, [KEY]]) {
      expect(readSketchReview(bad)).toBeNull();
    }
  });

  it("from Canvas, with a sketch and the lab on only; a review that does not read is no review, never a refusal", () => {
    const on = readPromptArrival(sending(), NOW, { screen: true });
    expect(on?.ok && on.value.review).toEqual({ sketchKey: KEY });
    expect(on?.ok && Object.keys(on.value)).toEqual(["id", "from", "title", "prefill", "screen", "review", "back"]);
    const off = readPromptArrival(sending(), NOW);
    expect(off?.ok && "review" in off.value).toBe(false);
    const creative = readPromptArrival(sending({ from: "creative", back: undefined }), NOW, { screen: true });
    expect(creative?.ok && "review" in creative.value).toBe(false);
    const noSketch = readPromptArrival(sending({ screen: undefined }), NOW, { screen: true });
    expect(noSketch?.ok && "review" in noSketch.value).toBe(false);
    const bad = readPromptArrival(sending({ review: { sketchKey: KEY, by: "Asha" } }), NOW, { screen: true });
    expect(bad?.ok).toBe(true);
    expect(bad?.ok && "review" in bad.value).toBe(false);
  });

  it("keeps it with the sketch, strictly; `reviewTold` only with a review; a record from before reads as it did", () => {
    expect(readSketches(storedSketches([RECORD]))).toEqual([RECORD]);
    const told = markReviewTold([RECORD], PROJECT);
    expect(told[0]?.reviewTold).toBe(true);
    expect(markReviewTold(told, PROJECT)).toBe(told);
    expect(readSketches(storedSketches(told))).toEqual(told);
    const { review: _r, ...before } = RECORD;
    expect(readSketches({ v: 1, projects: [before] })).toEqual([before]);
    expect(readSketches({ v: 1, projects: [{ ...RECORD, review: { sketchKey: "nope" } }] })).toEqual([before]);
    expect(readSketches({ v: 1, projects: [{ ...before, reviewTold: true }] })).toEqual([before]);
    expect(readSketches({ v: 1, projects: [{ ...RECORD, reviewTold: "yes" }] })).toEqual([RECORD]);
  });

  it("tells Creative the key, the app, its name in one line and its screen; nothing without a review, a name, or once told", () => {
    const args = reviewMadeArgs(RECORD, "  Tally\n counter ", SKETCH);
    expect(args).toEqual({ sketchKey: KEY, project: PROJECT, name: "Tally counter", screen: SKETCH });
    expect(parseWorkFeedbackReviewMade(args)).toEqual(args);
    expect(reviewMadeArgs(RECORD, "Tally", [])).toEqual({ sketchKey: KEY, project: PROJECT, name: "Tally" });
    expect(reviewMadeArgs(RECORD, "x".repeat(300), null)?.name.length).toBeLessThanOrEqual(120);
    expect(reviewMadeArgs(null, "Tally", SKETCH)).toBeNull();
    expect(reviewMadeArgs({ ...RECORD, review: undefined }, "Tally", SKETCH)).toBeNull();
    expect(reviewMadeArgs({ ...RECORD, reviewTold: true }, "Tally", SKETCH)).toBeNull();
    expect(reviewMadeArgs(RECORD, "  ", SKETCH)).toBeNull();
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

/** A host whose Creative answers `made` with `answer` (or has no `made`, as before 1.5), keeping the sketches and sessions given. */
function fakeHost(o: { settings?: Record<string, unknown>; kept?: unknown; reviewMade?: ((m: WorkReviewMade) => Promise<WorkMadeResult>) | null } = {}) {
  const sketches: unknown[] = [];
  const sessions: unknown[] = [];
  const rest = vi.fn();
  const reviewMade = o.reviewMade === null ? undefined : vi.fn(o.reviewMade ?? (async () => "made" as const));
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => o.settings ?? { labsTrail: true },
    onViewParams: () => () => {},
    handoffsSeen: { get: async () => [], set: async () => {} },
    openView: () => {},
    request: async () => [{ id: "dev.mini.creative", enabled: true }],
    feedback: {
      source: () => ({ ask: async () => ({ canvas: null, creative: null }), answer: async () => true, ...(reviewMade ? { reviewMade } : {}), rest }),
      done: { get: async () => undefined, set: async () => {} },
      sketches: { get: async () => o.kept ?? { v: 1, projects: [RECORD] }, set: async (v) => { sketches.push(JSON.parse(JSON.stringify(v))); } },
      sessions: { get: async () => sessions.at(-1), set: async (v) => { sessions.push(JSON.parse(JSON.stringify(v))); } },
    },
  };
  return { host, sketches, sessions, reviewMade, rest };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const open = async (f: ReturnType<typeof fakeHost>) => {
  await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
  await settle();
};
const lastSketch = (f: ReturnType<typeof fakeHost>) => (f.sketches.at(-1) as { projects: SketchRecord[] } | undefined)?.projects[0];

describe("The review follows the sketch into the app, in Builder (Labs, Trail)", () => {
  it("once the app is built, tells Creative once, remembers it did, and counts the session as a place the app was sent to", async () => {
    const f = fakeHost();
    await open(f);
    expect(f.reviewMade).toHaveBeenCalledTimes(1);
    expect(f.reviewMade).toHaveBeenCalledWith({ sketchKey: KEY, project: PROJECT, name: "Tally", screen: [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }] });
    expect(f.rest).toHaveBeenCalled();
    expect(lastSketch(f)?.reviewTold).toBe(true);
    // Recorded as Get feedback records a session: the app's outline and screen, by project.
    const placed = f.sessions.at(-1) as { v: number; projects: { project: string; outline: { title: string } }[] } | undefined;
    expect(placed?.projects.map((p) => [p.project, p.outline.title])).toEqual([[PROJECT, "Tally"]]);
    // Only the app's words go: nothing of anyone.
    expect(JSON.stringify(f.reviewMade?.mock.calls)).not.toMatch(/Asha|by/);
    // Opened again with what it kept: nothing more is sent.
    render(null, root);
    const g = fakeHost({ kept: f.sketches.at(-1) });
    await open(g);
    expect(g.reviewMade).not.toHaveBeenCalled();
  });

  it("a Creative that does not list `made` (or is not open) is not told, quietly, and is tried again next time", async () => {
    const f = fakeHost({ reviewMade: async () => "absent" });
    await open(f);
    expect(f.reviewMade).toHaveBeenCalledTimes(1);
    expect(lastSketch(f)?.reviewTold).toBeUndefined();
    expect(f.sessions).toEqual([]);
    expect(root.querySelector("[role=alert]")).toBeNull();
    render(null, root);
    const g = fakeHost();
    await open(g);
    expect(g.reviewMade).toHaveBeenCalledTimes(1);
  });

  it("a Creative from before 1.5, and a call that fails, are both quiet", async () => {
    const before = fakeHost({ reviewMade: null });
    await open(before);
    expect(lastSketch(before)?.reviewTold).toBeUndefined();
    expect(before.sessions).toEqual([]);
    render(null, root);
    const failing = fakeHost({ reviewMade: async () => { throw new Error("gone"); } });
    await open(failing);
    expect(failing.reviewMade).toHaveBeenCalledTimes(1);
    expect(lastSketch(failing)?.reviewTold).toBeUndefined();
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  it("refused (no such session there any more) counts as told, and records no place", async () => {
    const f = fakeHost({ reviewMade: async () => "refused" });
    await open(f);
    expect(lastSketch(f)?.reviewTold).toBe(true);
    expect(f.sessions).toEqual([]);
  });

  it("a sketch with no review, or the lab off, tells Creative nothing", async () => {
    const { review: _r, ...before } = RECORD;
    const f = fakeHost({ kept: { v: 1, projects: [before] } });
    await open(f);
    expect(f.reviewMade).not.toHaveBeenCalled();
    render(null, root);
    const off = fakeHost({ settings: {} });
    await open(off);
    expect(off.reviewMade).not.toHaveBeenCalled();
    expect(off.sessions).toEqual([]);
  });
});
