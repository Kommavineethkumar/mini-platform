// @vitest-environment happy-dom
// Arrive where you were sent (Trail, Labs): a prompt from Canvas or Creative lands in Start's box with the kit's moment, which
// says where it came from once; a reload that brings the same hand-off back plays nothing, and with the lab off nothing plays.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { promptArrived } from "../src/ui/trailArrive";

const sending = (id: string) => ({
  handoff: { v: 1, id, at: Date.now(), from: "canvas", title: "Launch board", prefill: 'Make an app for "Launch board".', back: { go: "f1:2" },
    trail: [{ from: "creative", title: "Spring launch", at: 1000, back: { session: "s1", title: "Spring launch", kind: "brainstorm" } }] },
});
const complete = vi.fn(async function* () { yield { type: "done" as const }; });
const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const line = () => document.querySelector(".mini-trail-arrive .mini-trail-arrive-line");
const said = () => root.querySelector(".mini-trail-arrive-said")?.textContent ?? "";

function fakeHost(settings: Record<string, unknown>, seen: string[]) {
  let listener: ((p: unknown) => void | Promise<void>) | null = null;
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => settings,
    onViewParams: (f) => { listener = f; return () => { listener = null; }; },
    handoffsSeen: { get: async () => [...seen], set: async (ids) => { seen.splice(0, seen.length, ...ids); } },
    trails: { get: async () => undefined, set: async () => {} },
    openView: () => {},
    request: async () => [],
  };
  const params = async (p: unknown) => { await act(async () => { await listener?.(p); }); await settle(); };
  return { host, params };
}

describe("Arrive where you were sent, in Builder (Labs, Trail)", () => {
  it("plays the moment once on Start's prompt, with the sender and the place in words; a reload does not replay it", async () => {
    const seen: string[] = [];
    const f = fakeHost({ labsTrail: true }, seen);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending("arrive0001a"));
    expect(document.querySelector(".mini-trail-arrive")?.getAttribute("data-from")).toBe("canvas");
    expect(document.querySelector(".mini-trail-arrive-ring")).toBeTruthy();
    // The note over the box says it already: no second line over that note.
    expect(root.querySelector(".bd-start-origin")?.textContent).toContain("Launch board");
    expect(line()).toBeNull();
    expect(said()).toBe("From Canvas: Launch board");
    // The ring sits where the prompt box is; the box keeps the words and the focus Start gives it.
    expect(document.querySelector(".bd-start-box")).toBeTruthy();
    expect(document.activeElement?.closest(".mini-trail-arrive")).toBeNull();

    // A reload: a new Builder, the same view params. The hand-off was taken already, so nothing plays.
    render(null, root);
    expect(document.querySelector(".mini-trail-arrive")).toBeNull();
    const again = fakeHost({ labsTrail: true }, seen);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: again.host }), root); });
    await settle();
    await again.params(sending("arrive0001a"));
    expect(document.querySelector(".mini-trail-arrive")).toBeNull();
    expect(said()).toBe("");
  });

  it("plays nothing with the lab off", async () => {
    const f = fakeHost({}, []);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: f.host }), root); });
    await settle();
    await f.params(sending("arrive0002b"));
    expect(root.querySelector(".bd-start-origin")?.textContent).toContain("From Canvas: Launch board");
    expect(document.querySelector(".mini-trail-arrive")).toBeNull();
    expect(promptArrived({ id: "x", from: "canvas", title: "Launch board" }, false)).toBeNull();
    expect(promptArrived({ id: "x", from: "creative", title: "Spring launch", quiet: true }, true)).toBeNull();
  });
});
