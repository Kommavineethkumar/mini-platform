// @vitest-environment happy-dom
// Hand-offs between Builder, Canvas and Creative (docs/design/cross-app-flow.md, "Canvas, Creative and Builder"). Make an app
// from this (Canvas, Creative) arrives on Start with the box filled in and focused and a note of where it came from; nothing is
// made until the person presses Make it. Send to… on an open app sends exactly its name, first ask and outline to Creative or
// Canvas, and says so in plain words when the other app is not there.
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
import {
  addSeen, APPS_PATH, HANDOFF_MAX_AGE_MS, projectParam, readPromptArrival, readSeen, sendTo, TAKE_LIMITS, toCanvas, toCreative,
} from "../src/core/handoff";
import { App, type Host } from "../src/ui/App";
import { moreRows } from "../src/ui/Header";

const NOW = 1_800_000_000_000;
const sent = (h: Record<string, unknown> = {}) => ({
  handoff: { v: 1, id: "abc12345def", at: NOW - 1000, from: "canvas", title: "Trip planner", prefill: 'Make an app for "Trip planner". It should cover:\n- Pick dates\n- Budget', back: { go: "f1:2" }, ...h },
});

describe("Make an app from this, as Builder reads it", () => {
  it("leaves other params to the rest of Builder", () => {
    expect(readPromptArrival({ source: "suggestion", prefill: "x" }, NOW)).toBeNull();
    expect(readPromptArrival(null, NOW)).toBeNull();
  });

  it("reads the title, the prompt and the way back", () => {
    expect(readPromptArrival(sent(), NOW)).toEqual({ ok: true, value: {
      id: "abc12345def", from: "canvas", title: "Trip planner", prefill: 'Make an app for "Trip planner". It should cover:\n- Pick dates\n- Budget', back: { app: "canvas", params: { go: "f1:2" } },
    } });
    const fromCreative = readPromptArrival(sent({ from: "creative", title: "Offsite ideas", back: { session: "s-1", title: "Offsite ideas", kind: "brainstorm" } }), NOW);
    expect(fromCreative?.ok && fromCreative.value.back).toEqual({ app: "creative", params: { session: "s-1", title: "Offsite ideas", kind: "brainstorm" } });
    const noBack = readPromptArrival(sent({ back: { session: "s-1" } }), NOW);
    expect(noBack?.ok && "back" in noBack.value).toBe(false);
  });

  it("refuses, in words, what it cannot read, an old send or a prompt that is too long", () => {
    const why = (p: unknown) => { const r = readPromptArrival(p, NOW); return r && !r.ok ? r.reason : r; };
    expect(why({ handoff: [] })).toBe("Builder could not read what was sent. Try again from the other app.");
    expect(why(sent({ from: "builder" }))).toBe("Builder could not read what was sent. Try again from the other app.");
    expect(why(sent({ prefill: 4 }))).toBe("Builder could not read what was sent. Try again from Canvas.");
    expect(why(sent({ prefill: "  " }))).toBe("Builder could not read what was sent. Try again from Canvas.");
    expect(why(sent({ at: NOW - HANDOFF_MAX_AGE_MS - 1 }))).toBe("That was sent a while ago, so Builder did not fill it in. Try again from Canvas.");
    expect(why(sent({ prefill: "x".repeat(TAKE_LIMITS.prefill + 1) }))).toBe(`Builder takes at most ${TAKE_LIMITS.prefill} characters to start an app. Try again from Canvas.`);
  });

  it("opens one of the person's apps from { project }, and nothing else", () => {
    expect(projectParam({ project: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" })).toBe("1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed");
    expect(projectParam({ project: "../x" })).toBeNull();
    expect(projectParam({ project: "p1", handoff: {} })).toBeNull();
    expect(readSeen(["abc12345", 3, "Bad!"])).toEqual(["abc12345"]);
    expect(addSeen(["abc12345"], "abc12345")).toEqual(["abc12345"]);
  });
});

describe("Send to…, as Builder sends it", () => {
  const app = { name: "Trip planner", ask: "A planner for our team trip\nwith a budget", parts: [
    { kind: "heading" as const, text: "Trip planner" }, { kind: "button" as const, text: "Add a day" }, { kind: "field" as const, text: "Budget" },
  ], project: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" };

  it("sends Creative exactly a Review session's title and kind, no cards, and the way back", () => {
    const p = toCreative(app, "abc12345def", NOW);
    expect(Object.keys(p)).toEqual(["handoff"]);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    expect(p.handoff).toEqual({ v: 1, id: "abc12345def", at: NOW, from: "builder", title: "Review: Trip planner", kind: "review", cards: [], back: { project: app.project } });
  });

  it("with Trail on, the review session also gets the screen: the same parts in page order as a board's sketch, and nothing more", () => {
    const p = toCreative(app, "abc12345def", NOW, { sketch: true });
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "screen", "back"]);
    expect(p.handoff.screen).toEqual(toCanvas(app, "abc12345def", NOW, { sketch: true }).handoff.screen);
    expect(p.handoff.screen?.every((x) => Object.keys(x).join() === "k,t")).toBe(true);
    const big = toCreative({ ...app, parts: Array.from({ length: 50 }, (_, i) => ({ kind: "field" as const, text: `Field ${i} ${"w".repeat(80)}` })) }, "abc12345def", NOW, { sketch: true });
    expect(big.handoff.screen).toHaveLength(40);
    expect(big.handoff.screen?.every((x) => x.t.length <= 60)).toBe(true);
    // Trail off, or an app with no parts: no screen.
    expect("screen" in toCreative(app, "abc12345def", NOW).handoff).toBe(false);
    expect("screen" in toCreative({ name: "", ask: "", parts: [] }, "abc12345def", NOW, { sketch: true }).handoff).toBe(false);
  });

  it("sends Canvas exactly the name, the first ask and a group each for headings, buttons and fields", () => {
    const p = toCanvas(app, "abc12345def", NOW);
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back"]);
    expect(p.handoff.about).toBe("A planner for our team trip\nwith a budget");
    expect(p.handoff.groups).toEqual([{ title: "Headings", items: ["Trip planner"] }, { title: "Buttons", items: ["Add a day"] }, { title: "Fields", items: ["Budget"] }]);
    const bare = toCanvas({ name: "", ask: "", parts: [] }, "abc12345def", NOW);
    expect(Object.keys(bare.handoff)).toEqual(["v", "id", "at", "from", "title", "groups"]);
    expect(bare.handoff).toMatchObject({ title: "Untitled app", groups: [{ title: "Headings and buttons", items: [] }] });
  });

  it("with Trail on, also sends a sketch of the screen: the parts in page order, words only, cut to 40 of 60 characters", () => {
    const p = toCanvas(app, "abc12345def", NOW, { sketch: true });
    expect(Object.keys(p.handoff)).toEqual(["v", "id", "at", "from", "title", "about", "groups", "screen", "back"]);
    expect(p.handoff.screen).toEqual([{ k: "heading", t: "Trip planner" }, { k: "button", t: "Add a day" }, { k: "field", t: "Budget" }]);
    // The groups stay as they were, for a Canvas that does not draw the sketch.
    expect(p.handoff.groups).toEqual(toCanvas(app, "abc12345def", NOW).handoff.groups);
    // Each part is exactly { k, t }: no ids, code or data.
    expect(p.handoff.screen?.every((x) => Object.keys(x).join() === "k,t")).toBe(true);
    // Page order across kinds, not grouped by kind.
    const mixed = toCanvas({ ...app, parts: [{ kind: "button", text: "Start" }, { kind: "heading", text: "Plan" }, { kind: "field", text: "Name" }] }, "abc12345def", NOW, { sketch: true });
    expect(mixed.handoff.screen?.map((x) => x.k)).toEqual(["button", "heading", "field"]);
    const big = toCanvas({ ...app, parts: Array.from({ length: 50 }, (_, i) => ({ kind: "button" as const, text: `Button ${i} ${"w".repeat(80)}` })) }, "abc12345def", NOW, { sketch: true });
    expect(big.handoff.screen).toHaveLength(40);
    expect(big.handoff.screen?.every((x) => x.t.length <= 60)).toBe(true);
    // An app with no parts sends no screen.
    expect("screen" in toCanvas({ name: "", ask: "", parts: [] }, "abc12345def", NOW, { sketch: true }).handoff).toBe(false);
  });

  it("asks which apps are here first, and says so when the other one is missing or off", async () => {
    const host = { request: vi.fn(async () => [{ id: "dev.mini.creative", enabled: true }]), openView: vi.fn() };
    expect(await sendTo("creative", { handoff: 1 }, host)).toEqual({ ok: true });
    expect(host.request).toHaveBeenCalledWith("GET", APPS_PATH);
    expect(host.openView).toHaveBeenCalledWith({ app: "dev.mini.creative", view: "main", params: { handoff: 1 } });
    expect(await sendTo("canvas", {}, host)).toEqual({ ok: false, message: "Canvas is not installed here. Install it from the Library, then try again." });
    expect(await sendTo("creative", {}, { ...host, request: vi.fn(async () => [{ id: "dev.mini.creative", enabled: false }]) })).toEqual({ ok: false, message: "Creative is turned off. Turn it on in the Library, then try again." });
  });

  it("is one row in More, only for an html app, so More keeps to ten rows", () => {
    expect(moreRows({ visual: false, bot: true, org: true, send: true }).length).toBeLessThanOrEqual(10);
    expect(moreRows({ visual: false, bot: false, org: false, send: true }).map((r) => r.label)).toContain("Send to…");
    expect(moreRows({ visual: true, bot: false, org: false, send: true }).map((r) => r.label)).not.toContain("Send to…");
  });
});

// ------------------------------------------------------------------ in the app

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

function fakeHost(over: Partial<Host> = {}) {
  let listener: ((p: unknown) => void | Promise<void>) | null = null;
  const seen: string[][] = [];
  const opened: unknown[] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke,
    onViewParams: (f) => { listener = f; return () => { listener = null; }; },
    handoffsSeen: { get: async () => seen.at(-1) ?? [], set: async (ids) => { seen.push(ids); } },
    openView: (o) => { opened.push(o); },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    ...over,
  };
  const deliver = (p: unknown) => listener?.(p);
  const params = async (p: unknown) => { await act(async () => { await deliver(p); }); await settle(); };
  return { host, deliver, params, seen, opened };
}

describe("Make an app from this, arriving in Builder", () => {
  it("opens Start with the words in the box, focused, a note of where they came from, and makes nothing", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    expect(root.querySelector(".bd-work-head")).toBeTruthy();
    await f.params({ handoff: { ...sent().handoff, at: Date.now() } });
    expect(box()?.value).toBe('Make an app for "Trip planner". It should cover:\n- Pick dates\n- Budget');
    expect(document.activeElement).toBe(box());
    const note = root.querySelector(".bd-start-origin");
    expect(note?.getAttribute("role")).toBe("note");
    expect(note?.textContent).toContain("From Canvas: Trip planner");
    expect(complete).not.toHaveBeenCalled();
    expect(f.seen.at(-1)).toEqual(["abc12345def"]);
    // The way back opens the frame on the board it came from.
    await act(async () => { button("Open in Canvas", note ?? root)?.click(); });
    await settle();
    expect(f.opened.at(-1)).toEqual({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } });
    // Dismiss takes the note away and leaves the words.
    await act(async () => { button("Dismiss where this came from")?.click(); });
    expect(root.querySelector(".bd-start-origin")).toBeNull();
    expect(box()?.value).toContain("Trip planner");
  });

  it("offers the same send once, even when the view params come back", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    const p = { handoff: { ...sent().handoff, at: Date.now() } };
    await f.params(p);
    await act(async () => { button("Dismiss where this came from")?.click(); });
    await f.params(p);
    expect(root.querySelector(".bd-start-origin")).toBeNull();
  });

  it.each(["another app", "the current app"])("keeps %s open when an earlier return from a board finishes last", async (target) => {
    const store = new Store(null);
    const a = await appDraft();
    const draftB = await store.create("Other board app");
    const draftC = await store.create("Newest board app");
    const { app } = a;
    if (!app || !a.projectId || !draftB.projectId || !draftC.projectId) throw new Error("Missing saved app fixtures");
    const b = withApp(draftB, app);
    const c = withApp(draftC, app);
    await store.save(a);
    await store.save(b);
    await store.save(c);
    let loading = () => {};
    const started = new Promise<void>((resolve) => { loading = resolve; });
    let finish = () => {};
    const delayed = new Promise<void>((resolve) => { finish = resolve; });
    const loadProject = store.project.bind(store);
    vi.spyOn(store, "project").mockImplementation(async (id) => {
      if (id === b.projectId) { loading(); await delayed; }
      return loadProject(id);
    });
    const f = fakeHost({ store });
    await act(async () => { render(h(App, { initial: a, host: f.host }), root); });
    await settle();

    // The first handoff is waiting on storage. A newer click can arrive before it returns.
    let earlier = Promise.resolve();
    await act(async () => { earlier = Promise.resolve(f.deliver({ project: b.projectId })); });
    try {
      await started;
      const latest = target === "another app" ? c : a;
      await f.params({ project: latest.projectId });
      expect(root.querySelector(".bd-work-head")?.textContent ?? "").toContain(latest.name);
      await act(async () => { finish(); await earlier; });
      expect(root.querySelector(".bd-work-head")?.textContent ?? "").toContain(latest.name);
      expect(box()).toBeNull();
      expect(complete).not.toHaveBeenCalled();
    } finally { finish(); await earlier; }
  });

  it("does not replace a newer incoming draft prompt when an earlier hand-off read finishes last", async () => {
    let read = () => {};
    const started = new Promise<void>((resolve) => { read = resolve; });
    let finish = () => {};
    const delayed = new Promise<void>((resolve) => { finish = resolve; });
    const written = vi.fn(async (_ids: string[]) => {});
    const get = vi.fn(async () => []);
    get.mockImplementationOnce(async () => { read(); await delayed; return []; });
    const f = fakeHost({ handoffsSeen: { get, set: written } });
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    const oldPrompt = sent({ at: Date.now(), title: "Old ideas", prefill: "Start with the old notes." });
    const newPrompt = sent({ id: "newabc345def", at: Date.now(), title: "New ideas", prefill: "Use the new ideas." });
    let earlier = Promise.resolve();
    await act(async () => { earlier = Promise.resolve(f.deliver(oldPrompt)); });
    try {
      await started;
      await f.params(newPrompt);
      const latestBox = box();
      expect(latestBox?.value).toBe("Use the new ideas.");
      if (!latestBox) throw new Error("Missing newer prompt textbox");
      await act(async () => {
        latestBox.value = "Use the new ideas. Keep the deadline.";
        latestBox.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { finish(); await earlier; });
      expect(box()?.value).toBe("Use the new ideas. Keep the deadline.");
      expect(written.mock.calls).toEqual([[["newabc345def"]]]);
      expect(root.querySelector(".bd-start-origin")?.textContent).toContain("New ideas");
      expect(complete).not.toHaveBeenCalled();
    } finally { finish(); await earlier; }
  });

  it("falls back to Start with an explanation when the latest return points to a missing app", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await f.params({ project: "b19347cb-84d2-4a97-a0c7-0c9eb33c1053" });
    expect(box()).toBeTruthy();
    expect(root.textContent).toContain("This project could not be found.");
  });

  it("says on Start, in words, why an old send was not filled in", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params({ handoff: { ...sent().handoff, at: Date.now() - 2 * HANDOFF_MAX_AGE_MS } });
    expect(root.textContent).toContain("That was sent a while ago, so Builder did not fill it in. Try again from Canvas.");
    expect(box()?.value).toBe("");
  });
});

describe("Send to…, from Builder's More", () => {
  const openSend = async () => {
    await act(async () => { button("More", root.querySelector(".bd-work-head") ?? root)?.click(); });
    const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')].find((b) => b.textContent?.trim() === "Send to…");
    await act(async () => { row?.click(); });
    return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  };

  it("shows its two rows in place, with Back, and opens Creative with a Review session for the app", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    const rows = await openSend();
    expect(rows.map((r) => r.textContent?.trim())).toEqual(["Back", "Get feedback in a session", "Put on a board"]);
    await act(async () => { rows[1]?.click(); });
    await settle();
    const o = f.opened.at(-1) as { app: string; view: string; params: { handoff: Record<string, unknown> } };
    expect(o.app).toBe("dev.mini.creative");
    expect(Object.keys(o.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    expect(o.params.handoff).toMatchObject({ from: "builder", title: "Review: Tally", kind: "review", cards: [], back: { project: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" } });
  });

  it("puts the app's name, first ask and outline on a board, and says so when Canvas is not installed", async () => {
    const f = fakeHost();
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    let rows = await openSend();
    await act(async () => { rows[2]?.click(); });
    await settle();
    const o = f.opened.at(-1) as { app: string; params: { handoff: Record<string, unknown> } };
    expect(o.app).toBe("dev.mini.canvas");
    expect(o.params.handoff).toMatchObject({ title: "Tally", about: "Count the cups of tea I drink", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one"] }] });
    // Trail off: no sketch of the screen.
    expect("screen" in o.params.handoff).toBe(false);
    render(null, root);
    const g = fakeHost({ request: async () => [] });
    await act(async () => { render(h(App, { initial: await appDraft(), host: g.host }), root); });
    await settle();
    rows = await openSend();
    await act(async () => { rows[2]?.click(); });
    await settle();
    expect(g.opened).toEqual([]);
    expect(root.textContent).toContain("Canvas is not installed here. Install it from the Library, then try again.");
  });

  it("with Trail on, Get feedback in a session also sends the screen beside the outline", async () => {
    const f = fakeHost({ settings: () => ({ labsTrail: true }) });
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    const rows = await openSend();
    await act(async () => { rows[1]?.click(); });
    await settle();
    const o = f.opened.at(-1) as { app: string; params: { handoff: Record<string, unknown> } };
    expect(o.app).toBe("dev.mini.creative");
    expect(Object.keys(o.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "screen", "back", "outline"]);
    expect(o.params.handoff.screen).toEqual([{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }]);
  });

  it("with Trail on, Put on a board also sends a sketch of the screen, the trail still last", async () => {
    const f = fakeHost({ settings: () => ({ labsTrail: true }) });
    await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
    await settle();
    const rows = await openSend();
    await act(async () => { rows[2]?.click(); });
    await settle();
    const o = f.opened.at(-1) as { app: string; params: { handoff: Record<string, unknown> } };
    expect(o.app).toBe("dev.mini.canvas");
    expect(o.params.handoff.screen).toEqual([{ k: "heading", t: "Tally" }, { k: "button", t: "Add one" }]);
    expect(Object.keys(o.params.handoff).at(-1)).toBe("back");
  });
});
