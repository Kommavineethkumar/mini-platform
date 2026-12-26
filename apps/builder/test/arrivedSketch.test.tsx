// @vitest-environment happy-dom
// Make an app from a sketch (Trail, Labs): a screen drawn on a board arrives with "Make an app from this" as its parts in page
// order. Start shows a small read-only sketch of them under the note; the app made from it keeps the sketch on this device, and
// while the app lacks a sketched part, one note in the notes list says which, with Add them (which fills the chat box and
// waits). Off, nothing of it is read, kept or shown.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkScreen } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import {
  addThemRequest, keepSketch, missingParts, partWordsKey, readSketches, SKETCHES_LIMITS, sketchFor, sketchNote, sketchNoteKey, sketchNoteText, storedSketches,
  type SketchRecord,
} from "../src/core/arrivedSketch";
import { draftOf } from "../src/core/blueprints";
import { changeRequest } from "../src/core/feedback";
import { readPromptArrival } from "../src/core/handoff";
import { sketchDiff } from "../src/core/sketchDiff";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { ArrivedSketch, SKETCH_SHOWN, sketchTitle } from "../src/ui/ArrivedSketch";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const NOW = Date.UTC(2026, 11, 17, 10);
const SCREEN: WorkScreen = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "button", t: "Export" }, { k: "field", t: "Due date" }];
const sending = (o: Record<string, unknown> = {}, at = Date.now()) => ({
  handoff: { v: 1, id: "abc12345def", at, from: "canvas", title: "Tally sketch", prefill: 'Make an app for "Tally sketch". In this order, top to bottom:\n- Heading “Tally”', screen: SCREEN, back: { go: "f1:2" }, ...o },
});

describe("Make an app from a sketch, as Builder reads the hand-off", () => {
  it("reads the screen only with the lab on and only from Canvas; the arrival works either way", () => {
    const on = readPromptArrival(sending({}, NOW - 1000), NOW, { screen: true });
    expect(on?.ok && on.value.screen).toEqual(SCREEN);
    const off = readPromptArrival(sending({}, NOW - 1000), NOW);
    expect(off?.ok && off.value).toEqual({ id: "abc12345def", from: "canvas", title: "Tally sketch", prefill: expect.any(String), back: { app: "canvas", params: { go: "f1:2" } } });
    const creative = readPromptArrival(sending({ from: "creative", back: undefined }, NOW - 1000), NOW, { screen: true });
    expect(creative?.ok && "screen" in creative.value).toBe(false);
  });

  it("reads the screen strictly: a part with another key or kind is left out, and a bad screen is no screen, never a refusal", () => {
    const some = readPromptArrival(sending({ screen: [{ k: "heading", t: "Tally" }, { k: "image", t: "Logo" }, { k: "button", t: "Add", id: "s:1" }, { k: "field", t: "  " }] }, NOW - 1000), NOW, { screen: true });
    expect(some?.ok && some.value.screen).toEqual([{ k: "heading", t: "Tally" }]);
    for (const screen of ["Tally", { k: "heading", t: "x" }, [], [{ k: "image", t: "Logo" }], null]) {
      const r = readPromptArrival(sending({ screen }, NOW - 1000), NOW, { screen: true });
      expect(r?.ok).toBe(true);
      expect(r?.ok && "screen" in r.value).toBe(false);
    }
    const long = readPromptArrival(sending({ screen: Array.from({ length: 60 }, (_, i) => ({ k: "button", t: `${i} ${"x".repeat(80)}` })) }, NOW - 1000), NOW, { screen: true });
    const parts = long?.ok ? long.value.screen ?? [] : [];
    expect(parts).toHaveLength(40);
    expect(parts.every((p) => p.t.length <= 60)).toBe(true);
  });
});

describe("The sketch an app was made from, kept on this device", () => {
  const rec = (o: Partial<SketchRecord> = {}): SketchRecord => ({ project: PROJECT, at: 10, title: "Tally sketch", screen: SCREEN, back: { go: "f1:2" }, ...o });

  it("keeps one per app, the newest last, and reads back only what is well formed", () => {
    let book = keepSketch([], rec());
    book = keepSketch(book, rec({ project: "other", at: 20 }));
    book = keepSketch(book, rec({ at: 30 }));
    expect(book.map((r) => [r.project, r.at])).toEqual([["other", 20], [PROJECT, 30]]);
    expect(readSketches(JSON.parse(JSON.stringify(storedSketches(book))))).toEqual(book);
    expect(sketchFor(book, PROJECT)?.at).toBe(30);
    expect(sketchFor(book, null)).toBeNull();
    expect(keepSketch(book, rec({ project: "../x" }))).toBe(book);
    expect(keepSketch(book, rec({ screen: [] }))).toBe(book);
  });

  it("drops what it cannot read: a bad project, time, name or screen; a way back Builder would not open", () => {
    expect(readSketches({ v: 1, projects: [
      { project: "../x", at: 1, title: "A", screen: SCREEN },
      { project: "a", at: "1", title: "A", screen: SCREEN },
      { project: "b", at: 1, title: "", screen: SCREEN },
      { project: "c", at: 1, title: "C", screen: [{ k: "image", t: "x" }] },
      { project: "d", at: 1, title: "D", screen: SCREEN, back: { go: "javascript:alert(1)" } },
      "junk",
    ] })).toEqual([{ project: "d", at: 1, title: "D", screen: SCREEN }]);
    expect(readSketches({ projects: [] })).toEqual([]);
    expect(readSketches(null)).toEqual([]);
    let many = readSketches(null);
    for (let i = 0; i < SKETCHES_LIMITS.projects + 5; i++) many = keepSketch(many, rec({ project: `p${i}` }));
    expect(many).toHaveLength(SKETCHES_LIMITS.projects);
  });
});

describe("The sketch against the app", () => {
  it("matches kind and words, case and the punctuation around them aside, counting repeats", () => {
    expect(partWordsKey("  “Due  Date:” ")).toBe("due date");
    expect(partWordsKey("Add…")).toBe("add");
    const parts = [{ kind: "heading" as const, text: "tally" }, { kind: "field" as const, text: "Name *" }, { kind: "button" as const, text: "Add" }, { kind: "heading" as const, text: "Export" }];
    // "Export" is a heading in the app, not a button, so the sketched button is still missing.
    expect(missingParts(SCREEN, parts)).toEqual([{ k: "button", t: "Export" }, { k: "field", t: "Due date" }]);
    expect(missingParts([{ k: "button", t: "Add" }, { k: "button", t: "Add" }], [{ kind: "button", text: "add" }])).toEqual([{ k: "button", t: "Add" }]);
    expect(missingParts([{ k: "button", t: "…" }], [])).toEqual([]);
  });

  it("says what is missing in one note, and Add them asks for those parts where the sketch has them", () => {
    const missing = [{ k: "button" as const, t: "Export" }, { k: "field" as const, t: "Due date" }];
    expect(sketchNoteText(missing)).toBe("From the sketch: 2 parts aren't in the app yet: Button “Export”, Field “Due date”");
    expect(sketchNoteText(missing.slice(0, 1))).toBe("From the sketch: 1 part isn't in the app yet: Button “Export”");
    expect(sketchNoteText(Array.from({ length: 9 }, (_, i) => ({ k: "button" as const, t: `B${i}` })))).toMatch(/Button “B5” and 3 more$/);
    expect(addThemRequest(SCREEN, missing)).toBe(
      "Add the parts from the sketch that aren't in the app yet, where the sketch has them: a button “Export” after the button “Add”, and a field “Due date” after the button “Export”.",
    );
    expect(addThemRequest(SCREEN, [{ k: "heading", t: "Tally" }])).toBe("Add the part from the sketch that isn't in the app yet, where the sketch has it: a heading “Tally” before the field “Name”.");
    expect(addThemRequest([{ k: "button", t: "Go" }], [{ k: "button", t: "Go" }])).toBe("Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Go”.");
  });

  it("is one note from the board, none before the app is built or once it has every part", () => {
    const r: SketchRecord = { project: PROJECT, at: 10, title: "Tally sketch", screen: SCREEN, back: { go: "f1:2" } };
    const n = sketchNote(r, [{ kind: "heading", text: "Tally" }]);
    expect(n).toMatchObject({ key: sketchNoteKey(r), from: "canvas", at: 10, act: "Add them", place: { title: "Tally sketch", back: { app: "canvas", params: { go: "f1:2" } } } });
    expect(n?.key).toMatch(/^canvas:sketch\.n[0-9a-f]{16}$/);
    expect(n && changeRequest(n)).toBe(n?.ask);
    expect(sketchNote(r, null)).toBeNull();
    expect(sketchNote(null, [])).toBeNull();
    expect(sketchNote(r, SCREEN.map((p) => ({ kind: p.k, text: p.t })))).toBeNull();
  });

  it("gives the same answer as the Sketch panel: a part the app gave other words is not missing", () => {
    const r: SketchRecord = { project: PROJECT, at: 10, title: "Tally sketch", screen: SCREEN };
    const renamed = [{ kind: "heading" as const, text: "Tally" }, { kind: "field" as const, text: "Name" }, { kind: "button" as const, text: "Add" }, { kind: "button" as const, text: "Download" }, { kind: "field" as const, text: "Due date" }];
    expect(missingParts(SCREEN, renamed)).toEqual([]);
    expect(sketchNote(r, renamed)).toBeNull();
    // Renamed and missing together: the renamed field is in the app; only the parts it has no place for are asked for.
    const mixed = [{ kind: "heading" as const, text: "Tally" }, { kind: "field" as const, text: "Your name" }, { kind: "button" as const, text: "Add" }];
    const n = sketchNote(r, mixed);
    expect(n?.text).toBe("From the sketch: 2 parts aren't in the app yet: Button “Export”, Field “Due date”");
    expect(n?.ask).toBe(
      "Add the parts from the sketch that aren't in the app yet, where the sketch has them: a button “Export” after the button “Add”, and a field “Due date” after the button “Export”.",
    );
  });

  it("counts repeats: a sketched part paired once, as drawn or renamed, is not asked for twice", () => {
    const screen: WorkScreen = [{ k: "button", t: "Add" }, { k: "button", t: "Add" }, { k: "button", t: "Add" }];
    const r: SketchRecord = { project: PROJECT, at: 10, title: "Adds", screen };
    const app = [{ kind: "button" as const, text: "add" }, { kind: "button" as const, text: "Remove" }];
    expect(missingParts(screen, app)).toEqual([{ k: "button", t: "Add" }]);
    expect(sketchNote(r, app)?.text).toBe("From the sketch: 1 part isn't in the app yet: Button “Add”");
    expect(sketchNote(r, [...app, { kind: "button", text: "Clear" }])).toBeNull();
  });

  it("agrees with the panel for the same sketch and app", () => {
    const apps = [
      [],
      [{ kind: "heading" as const, text: "Tally" }],
      [{ kind: "field" as const, text: "Your name" }, { kind: "button" as const, text: "Export" }, { kind: "heading" as const, text: "Count" }],
      [{ kind: "button" as const, text: "Send" }, { kind: "field" as const, text: "Due date" }, { kind: "field" as const, text: "Name" }, { kind: "button" as const, text: "add" }],
      SCREEN.map((p) => ({ kind: p.k, text: `${p.t} now` })),
    ];
    const r: SketchRecord = { project: PROJECT, at: 10, title: "Tally sketch", screen: SCREEN };
    for (const parts of apps) {
      const d = sketchDiff(SCREEN, parts.map((p) => ({ k: p.kind, t: p.text })));
      const panel = (d?.rows ?? []).flatMap((row) => (row.state === "missing" ? [{ k: row.k, t: row.sketch }] : []));
      expect(missingParts(SCREEN, parts)).toEqual(panel);
      const n = sketchNote(r, parts);
      expect(n ? n.text : null).toBe(panel.length ? sketchNoteText(panel) : null);
      expect(n?.text.match(/(\d+) parts? (?:is|are)n't/)?.[1] ?? "0").toBe(String(d?.counts.missing ?? 0));
    }
  });
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); document.documentElement.setAttribute("data-motion", "full"); });
afterEach(() => { render(null, root); root.remove(); document.documentElement.removeAttribute("data-motion"); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);

describe("The sketch on Start", () => {
  it("is a quiet list named for where it came from, each part read with its kind", async () => {
    await act(async () => { render(h(ArrivedSketch, { screen: SCREEN }), root); });
    const card = root.querySelector("section.bd-sketch");
    expect(card?.querySelector(".bd-sketch-title")?.textContent).toBe(sketchTitle(5));
    expect(sketchTitle(5)).toBe("Sketched on the board · 5 parts");
    expect(sketchTitle(1)).toBe("Sketched on the board · 1 part");
    const list = card?.querySelector("ol");
    expect(list?.getAttribute("aria-labelledby")).toBe(card?.getAttribute("aria-labelledby"));
    expect([...(list?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Heading: Tally", "Field: Name", "Button: Add", "Button: Export", "Field: Due date"]);
    expect([...(list?.querySelectorAll("li") ?? [])].map((li) => li.className)).toEqual(["bd-sketch-part heading", "bd-sketch-part field", "bd-sketch-part button", "bd-sketch-part button", "bd-sketch-part field"]);
    // Only a picture: nothing to press or type in, and no "Show all" for a short sketch.
    expect(card?.querySelectorAll("button, input, textarea")).toHaveLength(0);
    // The parts arrive a beat apart, top to bottom.
    expect(card?.hasAttribute("data-still")).toBe(false);
    expect([...(list?.querySelectorAll("li") ?? [])].map((li) => (li as HTMLElement).style.getPropertyValue("--sk-i"))).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("shows the first parts of a long sketch, and Show all opens the rest in place", async () => {
    const long = Array.from({ length: 9 }, (_, i) => ({ k: "button" as const, t: `Part ${i + 1}` }));
    await act(async () => { render(h(ArrivedSketch, { screen: long }), root); });
    expect(root.querySelectorAll("li")).toHaveLength(SKETCH_SHOWN);
    const more = button("Show all 9");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    expect(more?.getAttribute("aria-controls")).toBe(root.querySelector("ol")?.id);
    await act(async () => { more?.click(); });
    expect(root.querySelectorAll("li")).toHaveLength(9);
    expect(button("Show fewer")?.getAttribute("aria-expanded")).toBe("true");
    // The parts that open step in from where the first ones stopped.
    expect((root.querySelectorAll("li")[SKETCH_SHOWN] as HTMLElement).style.getPropertyValue("--sk-i")).toBe("0");
  });

  it("with reduced motion, the parts simply appear", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await act(async () => { render(h(ArrivedSketch, { screen: SCREEN }), root); });
    expect(root.querySelector("section.bd-sketch")?.hasAttribute("data-still")).toBe(true);
  });
});

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main>${body}</main></body></html>`;
async function appDraft(body = "<h1>Tally</h1><label>Name <input></label><button>Add</button>"): Promise<Draft> {
  const app = await commit(undefined, { html: page(body), header, ask: "Count things", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const complete = vi.fn(async function* () { yield { type: "done" as const }; });
const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

function fakeHost(settings: Record<string, unknown> = { labsTrail: true }, kept: unknown = undefined, keptDone: unknown = undefined) {
  let listener: ((p: unknown) => void | Promise<void>) | null = null;
  const sketches: unknown[] = [];
  const done: unknown[] = [];
  const answer = vi.fn(async () => true);
  const opened: unknown[] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => settings,
    onViewParams: (f) => { listener = f; return () => { listener = null; }; },
    handoffsSeen: { get: async () => [], set: async () => {} },
    openView: (o) => { opened.push(o); },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }],
    feedback: {
      source: () => ({ ask: async () => ({ canvas: null, creative: null }), answer, rest: () => {} }),
      done: { get: async () => keptDone, set: async (v) => { done.push(JSON.parse(JSON.stringify(v))); } },
      sketches: { get: async () => kept, set: async (v) => { sketches.push(JSON.parse(JSON.stringify(v))); } },
    },
  };
  const params = async (p: unknown) => { await act(async () => { await listener?.(p); }); await settle(); };
  return { host, params, sketches, done, answer, opened };
}
const KEPT = { v: 1, projects: [{ project: PROJECT, at: 50, title: "Tally sketch", screen: SCREEN, back: { go: "f1:2" } }] };
const said = () => root.querySelector("section.bd-around .bd-around-count")?.textContent ?? "";
const openList = async () => { await act(async () => { root.querySelector<HTMLButtonElement>(".bd-feedback-line")?.click(); }); return root.querySelector<HTMLElement>("#bd-feedback-list"); };

describe("Make an app from a sketch, in Builder (Labs, Trail)", () => {
  it("shows the sketch under Start's note, and the new app keeps it once Make it is pressed", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending());
    const note = root.querySelector(".bd-start-origin");
    expect(note?.nextElementSibling?.matches("section.bd-sketch")).toBe(true);
    expect(root.querySelector(".bd-sketch-title")?.textContent).toBe("Sketched on the board · 5 parts");
    expect(f.sketches).toEqual([]);
    await act(async () => { button("Make it")?.click(); });
    await settle();
    const stored = f.sketches.at(-1) as { v: number; projects: SketchRecord[] };
    expect(stored.v).toBe(1);
    expect(stored.projects).toHaveLength(1);
    expect(stored.projects[0]).toMatchObject({ title: "Tally sketch", screen: SCREEN, back: { go: "f1:2" } });
    expect(Object.keys(stored.projects[0] ?? {})).toEqual(["project", "at", "title", "screen", "back"]);
  });

  it("keeps the review the sketch had in Creative with it (reviewMade.test.tsx)", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending({ review: { sketchKey: "a1b2c3d4e5f6g7h8" } }));
    await act(async () => { button("Make it")?.click(); });
    await settle();
    const stored = f.sketches.at(-1) as { v: number; projects: SketchRecord[] };
    expect(stored.projects[0]?.review).toEqual({ sketchKey: "a1b2c3d4e5f6g7h8" });
  });

  it("with the lab off, shows no sketch and keeps none", async () => {
    const f = fakeHost({});
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending());
    expect(root.querySelector(".bd-start-origin")?.textContent).toContain("From Canvas: Tally sketch");
    expect(root.querySelector("section.bd-sketch")).toBeNull();
    await act(async () => { button("Make it")?.click(); });
    await settle();
    expect(f.sketches).toEqual([]);
  });

  it("once built, one note says which sketched parts the app lacks, counted with the others; Add them fills the box and waits", async () => {
    const f = fakeHost(undefined, KEPT);
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    expect(said()).toContain("1 note came back from the board");
    const list = await openList();
    const items = [...(list?.querySelectorAll("li") ?? [])];
    expect(items).toHaveLength(1);
    expect(items[0]?.querySelector(".bd-feedback-text")?.textContent).toBe("From the sketch: 2 parts aren't in the app yet: Button “Export”, Field “Due date”");
    expect(items[0]?.querySelector(".bd-feedback-from")?.textContent).toBe("Canvas · Tally sketch");
    expect(items[0]?.querySelectorAll(".btn.primary")).toHaveLength(1);
    expect(button("Change this", items[0])).toBeUndefined();
    complete.mockClear();
    await act(async () => { button("Add them", items[0])?.click(); });
    await settle();
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    expect(box?.value).toBe("Add the parts from the sketch that aren't in the app yet, where the sketch has them: a button “Export” after the button “Add”, and a field “Due date” after the button “Export”.");
    expect(complete).not.toHaveBeenCalled();
  });

  it("Done keeps it away for this app on this device, and tells no other app", async () => {
    const f = fakeHost(undefined, KEPT);
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    const list = await openList();
    await act(async () => { button("Done", list?.querySelector("li") ?? root)?.click(); });
    await settle();
    const key = sketchNoteKey({ project: PROJECT, at: 50 });
    expect(f.done.at(-1)).toEqual({ v: 1, projects: [{ project: PROJECT, notes: [key] }] });
    expect(f.answer).not.toHaveBeenCalled();
    expect(said()).toBe("");
    render(null, root);
    const g = fakeHost(undefined, KEPT, f.done.at(-1));
    await act(async () => { render(h(App, { initial: await appDraft(), host: g.host }), root); });
    await settle();
    expect(said()).toBe("");
  });

  it("goes by itself once the app has every sketched part, and shows nothing with the lab off", async () => {
    const f = fakeHost(undefined, KEPT);
    await act(async () => { render(h(App, { initial: await appDraft("<h1>Tally</h1><label>Name <input></label><button>Add</button><button>Export…</button><label>Due date: <input></label>"), host: f.host }), root); });
    await settle();
    expect(said()).toBe("");
    render(null, root);
    const g = fakeHost({}, KEPT);
    await act(async () => { render(h(App, { initial: await appDraft(), host: g.host }), root); });
    await settle();
    expect(root.querySelector("section.bd-around")).toBeNull();
  });
});
