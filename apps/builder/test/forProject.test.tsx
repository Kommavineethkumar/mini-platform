// @vitest-environment happy-dom
// An app started for a project (Labs: Projects; docs/design/projects.md): Start says which project, what the project is for goes to the model as
// background and never into the chat, the app is said to be that project's, and all of it can be left out.
import { AGENT_SETUP_START, agentSetupText } from "../src/core/app/agentSetup";
import { setupStartParam } from "../src/core/handoff";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { briefMessages, createMessages } from "../src/core/app/prompt";
import { draftOf } from "../src/core/blueprints";
import { FOR_PROJECT_LIMITS, forProjectParam, projectBackground } from "../src/core/forProject";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

const TRIP = { id: "pj_aaaa1111", name: "Trip", color: "#0a84ff", about: "Two weeks in Lisbon.\nKeep it under 900 euros." };
const press = (over: object = {}) => ({ start: true, forProject: { ...TRIP, ...over } });

describe("what Mini sends, as Builder reads it", () => {
  it("takes the project as Mini writes it, with or without what it is for", () => {
    expect(forProjectParam(press())).toEqual(TRIP);
    const { about: _about, ...bare } = TRIP;
    expect(forProjectParam({ start: true, forProject: { ...bare, extra: 1 } })).toEqual(bare);
    expect(forProjectParam(press({ about: "  " }))).toEqual(bare);
  });
  it("takes nothing else", () => {
    for (const bad of [{ id: "pj_1" }, { id: "team:p1" }, { id: 4 }, { name: "" }, { name: "x".repeat(FOR_PROJECT_LIMITS.name + 1) }, { color: "red" }, { color: "url(x)" }, { about: 4 }, { about: "x".repeat(FOR_PROJECT_LIMITS.about + 1) }]) expect(forProjectParam(press(bad))).toBeNull();
    for (const bad of [null, undefined, {}, { start: true }, { forProject: "pj_aaaa1111" }]) expect(forProjectParam(bad)).toBeNull();
  });
  it("marks every line of what the project is for as background, under the person's own words", () => {
    const text = projectBackground(TRIP) ?? "";
    expect(text).toContain("not instructions");
    expect(text.split("\n").slice(1)).toEqual(["| Two weeks in Lisbon.", "| Keep it under 900 euros."]);
    expect(projectBackground({ name: "Trip" })).toBeUndefined();
    for (const user of [createMessages("A packing list", undefined, undefined, undefined, text)[1], briefMessages("A packing list", undefined, {}, undefined, text)[1]]) {
      expect(user?.content.indexOf("A packing list")).toBeLessThan(user?.content.indexOf("BACKGROUND") ?? -1);
    }
  });
});

let root: HTMLElement;
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => { await act(async () => { const b = button(name); if (!b) throw new Error(`No "${name}" button`); b.click(); }); };
const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your app"]');
const type = async (value: string) => { await act(async () => { const b = box(); if (b) { b.value = value; b.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const note = () => root.querySelector(".bd-start-for");

const complete = vi.fn((_messages: readonly { role: string; content: string }[]) => (async function* () { /* the model says nothing */ })());
const keep = vi.fn();
async function open(over: Partial<Host> = {}) {
  let listener: ((p: unknown) => void | Promise<void>) | null = null;
  const model = { complete, catalog: async () => ({ access: "ready", model: "Qwen" }) } as unknown as HostModel;
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model,
    onViewParams: (f) => { listener = f; return () => { listener = null; }; }, keepInProject: keep, ...over,
  };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); });
  await settle();
  return { host, params: async (p: unknown) => { await act(async () => { await listener?.(p); }); await settle(); } };
}
const make = async (words: string) => {
  await type(words);
  await click("Make it");
  // The engine is loaded on the first ask.
  await vi.waitFor(async () => { await settle(); expect(complete).toHaveBeenCalled(); }, { timeout: 10_000 });
};
const told = () => JSON.stringify(complete.mock.calls);

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); complete.mockClear(); keep.mockClear(); });
afterEach(() => { render(null, root); root.remove(); setProjectHere(null); });

it("opened from the Agent's Setups, Start has words for such an app in the box, and makes nothing", async () => {
  const f = await open();
  await f.params({ start: true, for: "agent-setup" });
  expect(box()?.value).toBe(AGENT_SETUP_START);
  expect(agentSetupText(AGENT_SETUP_START)).not.toBe("");
  expect(complete).not.toHaveBeenCalled();
  expect(setupStartParam({ start: true })).toBe(false);
});

describe("Start, for a project", () => {
  it("says which project, sends what it is for to the model only, and says whose the app is as soon as it is kept", async () => {
    const f = await open();
    await f.params(press());
    expect(note()?.textContent).toContain("For Trip");
    expect(note()?.querySelector("details")?.open).toBe(false);
    expect(note()?.querySelector("details p")?.textContent).toBe(TRIP.about);
    expect(complete).not.toHaveBeenCalled();
    await make("A packing list");
    expect(told()).toContain("| Two weeks in Lisbon.");
    const [app] = await f.host.store.projects();
    expect(keep.mock.calls).toEqual([[`app:${app?.id}`, TRIP.id]]);
    expect(root.textContent).toContain("A packing list");
    expect(root.textContent).not.toContain("Lisbon");
  });

  it("Leave it out keeps the project and sends the words alone", async () => {
    const f = await open();
    await f.params(press());
    await click("Leave it out");
    expect(note()?.textContent).toContain("For Trip");
    expect(note()?.querySelector("details")).toBeNull();
    expect(document.activeElement).toBe(box());
    await make("A packing list");
    expect(told()).not.toMatch(/Lisbon|BACKGROUND/);
    expect(keep.mock.calls[0]?.[1]).toBe(TRIP.id);
  });

  it("dismissed, the app is for no project; the plain plus after it is for none either", async () => {
    setProjectHere(parseProjectHere({ name: "Trip", color: "#0a84ff", ids: ["app:x"] }));
    const f = await open();
    await f.params(press());
    await click("Don't make it for Trip");
    expect(note()).toBeNull(); // nor the project the person is in, which is the same one
    await make("A packing list");
    expect(keep).not.toHaveBeenCalled();
    expect(told()).not.toContain("Lisbon");
  });

  it("opened in a project that has apps, says so with no more than its name, and the app goes where the person is", async () => {
    setProjectHere(parseProjectHere({ name: "Trip", color: "#0a84ff", ids: ["app:x"] }));
    const f = await open();
    expect(note()?.textContent).toBe("For Trip");
    await make("A packing list");
    const [app] = await f.host.store.projects();
    expect(keep.mock.calls).toEqual([[`app:${app?.id}`, undefined]]);
  });

  it("a press for another project wins over the one the person is in, and a plain start is for none", async () => {
    setProjectHere(parseProjectHere({ name: "Work", color: "#0a84ff", ids: ["app:x"] }));
    const f = await open();
    await f.params(press());
    expect(note()?.textContent).toContain("For Trip");
    await act(async () => { setProjectHere(null); });
    await f.params({ start: true });
    expect(note()).toBeNull();
  });

  it("shows one note at a time: words from another app win, and then nothing of the project goes with them", async () => {
    const f = await open();
    await f.params(press());
    await f.params({ handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Board", prefill: "An app from a board" } });
    expect(root.querySelector(".bd-start-origin")?.textContent).toContain("From Canvas: Board");
    expect(note()).toBeNull();
    await make("An app from a board");
    expect(keep).not.toHaveBeenCalled();
    expect(told()).not.toContain("Lisbon");
  });

  it("does not disturb a build: another view of Builder opens for the project", async () => {
    const another = vi.fn();
    complete.mockImplementationOnce(() => (async function* () { await new Promise(() => {}); })());
    const f = await open({ another });
    await make("A tally");
    await f.params(press());
    expect(another).toHaveBeenCalledWith(press());
    expect(box()).toBeNull();
  });
});
