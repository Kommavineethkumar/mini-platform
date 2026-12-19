// @vitest-environment happy-dom
// Trail (Labs): a prompt from Canvas or Creative brings the whole path the work took; the app made from it keeps that path on
// this device, shows it, and Send to… carries it on. Off, nothing of it is read, kept or sent.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { checkBack, promptTrail, trailOn } from "../src/core/trail";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const EARLIER = { from: "creative", title: "Spring launch", at: 1000, back: { session: "s1", title: "Spring launch", kind: "brainstorm" } };
const sending = (o: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Trip planner", prefill: 'Make an app for "Trip planner".', back: { go: "f1:2" }, trail: [EARLIER], ...o },
});

describe("Trail in Builder, as it reads it", () => {
  it("is on only when Builder's own switch is", () => {
    expect(trailOn({ labsTrail: true })).toBe(true);
    expect(trailOn({ labsTrail: "on" })).toBe(false);
    expect(trailOn(null)).toBe(false);
  });

  it("checks each stop's way back by the rules Builder already uses", () => {
    expect(checkBack("builder", { project: PROJECT, extra: 1 })).toEqual({ project: PROJECT });
    expect(checkBack("builder", { project: "../x" })).toBeUndefined();
    expect(checkBack("builder", { project: PROJECT, handoff: {} })).toBeUndefined();
    expect(checkBack("canvas", { go: "f1:2" })).toEqual({ go: "f1:2" });
    expect(checkBack("creative", { session: "s1", title: "x", kind: "nope" })).toBeUndefined();
  });

  it("reads what arrived, its sender last, and leaves other params alone", () => {
    expect(promptTrail(sending({ trail: [EARLIER, { from: "builder", title: "Old app", at: 2, back: { project: "bad project" } }] }))).toEqual([
      EARLIER, { from: "canvas", title: "Trip planner", at: expect.any(Number), back: { go: "f1:2" } },
    ]);
    expect(promptTrail({ project: PROJECT })).toBeNull();
  });
});

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button>Add one</button></main></body></html>`;
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "Count the cups of tea I drink", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" };
}
const complete = vi.fn(async function* () { yield { type: "done" as const }; });
const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); complete.mockClear(); });
afterEach(() => { render(null, root); root.remove(); for (const m of document.querySelectorAll('[role="menu"]')) m.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');


function fakeHost(over: Partial<Host> = {}, settings: Record<string, unknown> = { labsTrail: true }, kept: unknown = undefined) {
  let listener: ((p: unknown) => void | Promise<void>) | null = null;
  const opened: unknown[] = [];
  const books: unknown[] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => settings,
    onViewParams: (f) => { listener = f; return () => { listener = null; }; },
    handoffsSeen: { get: async () => [], set: async () => {} },
    trails: { get: async () => kept, set: async (book) => { books.push(JSON.parse(JSON.stringify(book))); } },
    openView: (o) => { opened.push(o); },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    ...over,
  };
  const params = async (p: unknown) => { await act(async () => { await listener?.(p); }); await settle(); };
  return { host, params, opened, books };
}
const chips = (within: ParentNode | null) => [...(within?.querySelectorAll("nav.mini-trail li") ?? [])].map((li) => li.textContent);
const openSend = async () => {
  await act(async () => { button("More", root.querySelector(".bd-work-head") ?? root)?.click(); });
  const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
  await act(async () => { row?.click(); });
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
};

describe("Trail in Builder (Labs)", () => {
  it("shows the path in Start's note, and the new app keeps it once Make it is pressed", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending());
    expect(box()?.value).toBe('Make an app for "Trip planner".');
    const note = root.querySelector(".bd-start-origin");
    expect(chips(note)).toEqual(["CreativeSpring launch", "CanvasTrip planner", "BuilderNew app"]);
    expect(button("Open in Canvas", note ?? root)).toBeUndefined();
    await act(async () => { button("Open in Creative: Spring launch", note ?? root)?.click(); });
    await settle();
    expect(f.opened.at(-1)).toEqual({ app: "dev.mini.creative", view: "main", params: { session: "s1", title: "Spring launch", kind: "brainstorm" } });
    expect(f.books).toEqual([]);
    await act(async () => { button("Make it")?.click(); });
    await settle();
    const book = f.books.at(-1) as { key: string; trail: { from: string }[] }[];
    expect(book).toHaveLength(1);
    expect(book[0]?.trail.map((s) => s.from)).toEqual(["creative", "canvas"]);
  });

  it("shows a kept path under the app's name and carries it on with Send to…", async () => {
    const f = fakeHost({}, { labsTrail: true }, [{ key: PROJECT, trail: [EARLIER, { from: "canvas", title: "Launch board", at: 2000, back: { go: "f1:2" } }] }]);
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    expect(chips(root.querySelector(".bd-around-path"))).toEqual(["CreativeSpring launch", "CanvasLaunch board", "BuilderTally"]);
    const rows = await openSend();
    await act(async () => { rows[2]?.click(); });
    await settle();
    const o = f.opened.at(-1) as { app: string; params: { handoff: Record<string, unknown> } };
    expect(o.app).toBe("dev.mini.canvas");
    // With the lab on, a sketch of the screen goes too (the app's parts in page order); the trail stays the last key.
    expect(Object.keys(o.params.handoff)).toEqual(["v", "id", "at", "from", "title", "about", "groups", "screen", "back", "trail"]);
    expect((o.params.handoff.trail as { title: string }[]).map((s) => s.title)).toEqual(["Spring launch", "Launch board"]);
  });

  it.each([
    { app: "dev.mini.canvas", row: "Put on a board", content: { title: "Tally", about: "Count the cups of tea I drink", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one"] }] } },
    { app: "dev.mini.creative", row: "Get feedback in a session", content: { title: "Review: Tally", kind: "review", cards: [] } },
  ])("still opens $app without the trail if switched off during the installed-app check", async ({ app, row, content }) => {
    let settings!: (s: Record<string, unknown>) => void;
    let release!: (apps: unknown) => void;
    const pending = new Promise((resolve) => { release = resolve; });
    const request = vi.fn(() => pending);
    const keep = vi.fn(async (_book: unknown) => {});
    const store = { get: async () => [], set: keep };
    const f = fakeHost({ request, onSettings: (fn) => { settings = fn; },
      feedback: { source: () => null, boards: store, sessions: store },
    }, { labsTrail: true }, [{ key: PROJECT, trail: [EARLIER] }]);
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    expect(chips(root.querySelector(".bd-trail-line"))).toContain("CreativeSpring launch");
    const rows = await openSend();
    await act(async () => { rows.find((r) => r.textContent?.trim() === row)?.click(); });
    expect(request).toHaveBeenCalledWith("GET", "/api/v1/apps?context=current");
    expect(f.opened).toEqual([]);
    await act(async () => { settings({ labsTrail: false }); });
    expect(root.querySelector(".bd-trail-line")).toBeNull();
    await act(async () => { release([{ id: app, enabled: true }]); });
    expect(f.opened).toStrictEqual([{ app, view: "main", params: { handoff: {
      v: 1, id: expect.any(String), at: expect.any(Number), from: "builder", ...content, back: { project: PROJECT },
    } } }]);
    expect(keep).not.toHaveBeenCalled();
  });

  it("with the lab off, reads no trail, keeps none and sends none", async () => {
    const f = fakeHost({}, {}, [{ key: PROJECT, trail: [EARLIER] }]);
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    expect(root.querySelector(".bd-around-path")).toBeNull();
    const rows = await openSend();
    await act(async () => { rows[1]?.click(); });
    await settle();
    const o = f.opened.at(-1) as { params: { handoff: Record<string, unknown> } };
    expect(Object.keys(o.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    await f.params(sending());
    const note = root.querySelector(".bd-start-origin");
    expect(note?.querySelector("nav.mini-trail")).toBeNull();
    expect(note?.textContent).toContain("From Canvas: Trip planner");
    await act(async () => { button("Make it")?.click(); });
    await settle();
    expect(f.books).toEqual([]);
  });
});

describe("Who is there now in Builder's trail (Labs)", () => {
  /** A stand-in for `workHereSource(mini.link)`: Creative has two people in the session, Canvas answers nothing. */
  const source = () => {
    const asked: unknown[] = [];
    const rest = vi.fn();
    const make = vi.fn(() => ({
      ask: async (stop: { from: string; back?: unknown }) => { asked.push(stop); return stop.from === "creative" ? { count: 2, hues: [5, 1] } : null; },
      rest,
    }));
    return { make, asked, rest };
  };

  it("shows who is at an earlier stop now on Start's note and under the app's name, asking only Builder's on-screen trail", async () => {
    const s = source();
    const f = fakeHost({ trailHere: { source: s.make } });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending());
    await settle();
    const note = root.querySelector(".bd-start-origin") ?? root;
    const chip = button("Join them in Creative: Spring launch. 2 people are in this session now", note);
    expect([...(chip?.querySelectorAll<HTMLElement>(".mini-trail-dot") ?? [])].map((d) => d.dataset.peerHue)).toEqual(["5", "1"]);
    // Canvas said nothing: nobody, and the chip reads as before.
    expect(button("Open in Canvas: Trip planner", note)).toBeTruthy();
    expect(s.asked.map((x) => (x as { from: string }).from).sort()).toEqual(["canvas", "creative"]);
  });

  it("with the lab off, asks nothing", async () => {
    const s = source();
    const f = fakeHost({ trailHere: { source: s.make } }, {});
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending());
    await settle();
    expect(s.make).not.toHaveBeenCalled();
    expect(s.asked).toEqual([]);
  });
});
