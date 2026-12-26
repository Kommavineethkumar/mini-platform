// @vitest-environment happy-dom
// Labs: generative UI, the card in a real DOM. A waiting surface hands the press and what was typed to the run that
// waits; an open one sends them as the person's next message, once; a closed one cannot be pressed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurfaceOutcome, SurfaceShown } from "../src/core/surface";
import type { Conversation, Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { SurfaceCard } from "../src/ui/SurfaceCard";
import { createSurfaceWaits, surfaceMode, surfaceNote } from "../src/ui/surfaceModel";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const shown = (o: Partial<SurfaceShown> = {}): SurfaceShown => ({
  surfaceId: "trip", title: "Trip", wait: true, dataModel: { where: "" },
  components: [
    { id: "root", component: "Column", children: ["where", "go"] },
    { id: "where", component: "TextField", label: "Where to", value: { "@path": "/where" } },
    { id: "go", component: "Button", label: "Book it", action: { event: { name: "book", context: { where: { "@path": "/where" } } } } },
  ],
  ...o,
});
const step = (surface: SurfaceShown, o: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "agent.show_ui.v1", virtual: "surface", title: "Trip", status: "running", startedAt: 1_000, surface, ...o });
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({
  id: "r1", conversationId: "conv_1", title: "Trip", prompt: "Book a trip", status: "waiting",
  startedAt: 900, mode: "ask", research: false, maxSteps: 25, steps, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const conv = () => ({ id: "conv_1", title: "Trip", items: [{ id: "i1", kind: "run", runId: "r1" }], history: [], createdAt: 1, updatedAt: 1, lastRunId: "r1" }) as unknown as Conversation;

async function setup(r: Run, on = true) {
  const c = new Controller(stub({ labsGenUi: on }) as never, init);
  controllers.push(c);
  await c.load();
  c.set({ runs: { [r.id]: r }, conv: conv() });
  return c;
}
const draw = (c: Controller, r: Run) => act(() => render(<SurfaceCard step={must(r.steps[0])} run={r} c={c} />, root));
const byText = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const type = (value: string) => act(() => {
  const input = must(root.querySelector("input"));
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("surface waits", () => {
  it("settles a wait once and rejects on stop", async () => {
    const changed = vi.fn();
    const waits = createSurfaceWaits(changed);
    const got = waits.wait("a");
    expect(waits.waiting("a")).toBe(true);
    expect(waits.settle("a", { status: "dismissed" })).toBe(true);
    expect(await got).toEqual({ status: "dismissed" });
    expect(waits.waiting("a")).toBe(false);
    expect(waits.settle("a", { status: "dismissed" })).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);

    const stop = new AbortController();
    const stopped = waits.wait("b", stop.signal);
    stop.abort();
    await expect(stopped).rejects.toThrow("Stopped.");
    expect(waits.waiting("b")).toBe(false);
  });
});

describe("surfaceMode", () => {
  const scene = (r: Run, o: Partial<{ last: boolean; waiting: boolean }> = {}) => ({ runs: [r], last: true, waiting: false, ...o });
  it("waits only while a run in this view waits on it", () => {
    const r = run([step(shown())]);
    expect(surfaceMode(must(r.steps[0]), r, scene(r, { waiting: true }))).toBe("waiting");
    expect(surfaceMode(must(r.steps[0]), r, scene(r))).toBe("closed");
  });
  it("is open only for the last run of the chat, unanswered, with something to press", () => {
    const r = run([step(shown({ wait: false }), { status: "ok" })], { status: "done" });
    expect(surfaceMode(must(r.steps[0]), r, scene(r))).toBe("open");
    expect(surfaceMode(must(r.steps[0]), r, scene(r, { last: false }))).toBe("closed");
    const acted = run([step(shown({ wait: false, acted: { name: "book", context: {} } }), { status: "ok" })], { status: "done" });
    expect(surfaceMode(must(acted.steps[0]), acted, scene(acted))).toBe("closed");
    expect(surfaceNote(must(acted.steps[0]), "closed")).toBe("You pressed “book”.");
    const plain = run([step(shown({ wait: false, components: [{ id: "root", component: "Text", text: "Hi" }] }), { status: "ok" })], { status: "done" });
    expect(surfaceMode(must(plain.steps[0]), plain, scene(plain))).toBe("closed");
    expect(surfaceNote(must(plain.steps[0]), "closed")).toBe("");
  });
  it("hides a copy that a later step replaced", () => {
    const r = run([step(shown({ replaced: true, components: [] }), { status: "ok" }), step(shown(), { id: "s2" })]);
    expect(surfaceMode(must(r.steps[0]), r, scene(r, { waiting: true }))).toBe("hidden");
    expect(surfaceMode(must(r.steps[1]), r, scene(r, { waiting: true }))).toBe("waiting");
  });
});

describe("SurfaceCard", () => {
  it("hands a press and what was typed to the run that waits", async () => {
    const r = run([step(shown())]);
    const c = await setup(r);
    let outcome: SurfaceOutcome | undefined;
    void c.surfaceWaits.wait("trip").then((o) => { outcome = o; });
    await draw(c, r);
    expect(root.querySelector('[aria-label="Save as slides"]')).toBeNull();   // it asks; it has nothing to show yet
    expect(root.textContent).toContain("Waiting for you.");
    await type("Oslo");
    await act(() => must(byText("Book it")).click());
    expect(outcome).toEqual({ status: "acted", name: "book", context: { where: "Oslo" }, dataModel: { where: "Oslo" }, sourceComponentId: "go" });
  });

  it("a card from before the switch went off still reads in the chat, with what was answered", async () => {
    const r = run([step(shown({ acted: { name: "book", label: "Book it", context: { where: "Oslo" } }, dataModel: { where: "Oslo" } }), { status: "ok" })], { status: "done" });
    const c = await setup(r, false);
    await draw(c, r);
    expect(must(root.querySelector("input")).value).toBe("Oslo");
    expect(root.textContent).toContain("Book it");
    expect(root.textContent).not.toContain("This can no longer be shown.");
    expect(must(root.querySelector("fieldset")).disabled).toBe(true);
  });

  it("Esc skips a card the run waits on, the same as Skip", async () => {
    const r = run([step(shown())]);
    const c = await setup(r);
    let outcome: SurfaceOutcome | undefined;
    void c.surfaceWaits.wait("trip").then((o) => { outcome = o; });
    await draw(c, r);
    await act(() => { must(root.querySelector("input")).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(outcome).toEqual({ status: "dismissed" });
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(must(root.querySelector('[role="status"]')).textContent).toBe("Skipped.");
  });

  it("Esc does nothing on a card no run waits on", async () => {
    const r = run([step(shown())], { status: "done" });
    const c = await setup(r);
    const send = vi.spyOn(c, "surfaceActed");
    await draw(c, r);
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { must(root.querySelector("section")).dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("tells a screen reader the card arrived and that the answer was sent", async () => {
    const r = run([step(shown())]);
    const c = await setup(r);
    void c.surfaceWaits.wait("trip");
    await draw(c, r);
    await act(() => new Promise((done) => setTimeout(done, 0)));
    const live = must(root.querySelector('[role="status"]'));
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.textContent).toBe("The agent asks: Trip");
    expect(must(root.querySelector("section")).getAttribute("aria-label")).toBe("The agent shows: Trip");
    await type("Oslo");
    await act(() => must(byText("Book it")).click());
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(must(root.querySelector('[role="status"]')).textContent).toBe("Sent.");
  });

  it("Skip ends the wait without an action", async () => {
    const r = run([step(shown())]);
    const c = await setup(r);
    let outcome: SurfaceOutcome | undefined;
    void c.surfaceWaits.wait("trip").then((o) => { outcome = o; });
    await draw(c, r);
    await act(() => must(byText("Skip")).click());
    expect(outcome).toEqual({ status: "dismissed" });
  });

  it("an open surface sends the action once before paint and then reads as answered", async () => {
    const r = run([step(shown({ wait: false }), { status: "ok" })], { status: "done" });
    const c = await setup(r);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    const saved = vi.spyOn(c.store, "saveRun").mockResolvedValue(undefined);
    await draw(c, r);
    expect(root.textContent).toContain("What you choose is sent as your next message.");
    expect(byText("Skip")).toBeUndefined();
    await type("Oslo");
    await act(async () => {
      const select = must(byText("Book it"));
      select.click();
      select.click();
      await Promise.resolve();
    });
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(send).toHaveBeenCalledTimes(1);
    expect(must(send.mock.calls[0])[0]).toContain("Book it");
    expect(must(send.mock.calls[0])[0]).toContain("Oslo");
    expect(must(send.mock.calls[0])[1]).toMatchObject({ literal: true });
    const after = must(c.state.runs.r1);
    expect(after.steps[0]?.surface).toMatchObject({ dataModel: { where: "Oslo" }, acted: { name: "book", context: { where: "Oslo" }, label: "Book it" } });
    expect(saved.mock.calls.at(-1)?.[0].steps[0]?.surface?.acted?.name).toBe("book");
    await draw(c, after);
    expect(root.textContent).toContain("You pressed “Book it”.");
    expect(must(root.querySelector("fieldset")).disabled).toBe(true);
    expect(await c.surfaceActed("r1", "s1", { name: "book", context: {} }, {})).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says so when the message did not go out, and leaves the surface answerable", async () => {
    const r = run([step(shown({ wait: false }), { status: "ok" })], { status: "done" });
    const c = await setup(r);
    vi.spyOn(c, "send").mockResolvedValue(false);
    await draw(c, r);
    await act(async () => { must(byText("Book it")).click(); await Promise.resolve(); });
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("That was not sent.");
    expect(c.state.runs.r1?.steps[0]?.surface?.acted).toBeUndefined();
    expect(must(root.querySelector("fieldset")).disabled).toBe(false);
  });

  it("saves as slides with what was typed, once nothing waits for the answer", async () => {
    const r = run([step(shown({ wait: false, dataModel: { where: "Oslo" } }), { id: "s_slides", status: "ok" })], { status: "done" });
    const c = await setup(r);
    let file: Blob | undefined, name = "";
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { file = b as Blob; return "blob:slides"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    await draw(c, r);
    await act(() => must(root.querySelector<HTMLButtonElement>('[aria-label="Save as slides"]')).click());
    await vi.waitFor(() => expect(name).toBe("Trip.pptx"));
    const bytes = await must(file).text();
    expect(bytes).toContain("<a:t>Oslo</a:t>");
    expect(bytes).not.toContain("Book it");
    vi.restoreAllMocks();
  });

  it("a surface whose wait ended is read-only", async () => {
    const r = run([step(shown({ dataModel: { where: "Oslo" }, acted: { name: "book", context: { where: "Oslo" }, label: "Book it" } }), { status: "ok" })], { status: "done" });
    const c = await setup(r);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    await draw(c, r);
    expect(must(root.querySelector("fieldset")).disabled).toBe(true);
    expect((root.querySelector("input") as HTMLInputElement).value).toBe("Oslo");
    await act(() => must(byText("Book it")).click());
    expect(send).not.toHaveBeenCalled();
  });
});

describe("a card that is drawn while it is written (Labs: live drawing)", () => {
  const surface = shown({ dataModel: { where: "" } });
  const { surfaceId: _id, ...input } = surface;
  const json = JSON.stringify(input);
  const upTo = (words: string) => json.slice(0, json.indexOf(words) + words.length);
  const draft = (o: Partial<Step> = {}) => step({ surfaceId: "ui_draft", title: "", components: [], dataModel: {}, wait: false, drafting: true }, { countsTowardLimit: false, ...o });
  const emit = (c: Controller, e: unknown) => act(() => (c as unknown as { onEvent(e: unknown): void }).onEvent(e));
  const text = (t: string) => ({ type: "surface_draft", runId: "r1", stepId: "s1", text: t });
  const later = () => act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  const said = () => root.querySelector("[role=status]")?.textContent;

  it("is there from the start, can be filled in early, and is the same card when it waits", async () => {
    const c = await setup(run([], { status: "running" }));
    const going = run([draft()], { status: "running" });
    emit(c, { type: "run", run: going });
    draw(c, going);
    const card = must(root.querySelector("section"));
    expect(card.getAttribute("aria-busy")).toBe("true");
    expect(said()).toBe("The agent is drawing a card.");
    emit(c, text(upTo('"/where"}}')));
    await later();
    expect(root.textContent).toContain("Where to");
    expect(root.textContent).toContain("You can start filling this in.");
    type("Oslo");
    emit(c, text(json.slice(upTo('"/where"}}').length)));
    await later();
    expect((byText("Book it") as HTMLButtonElement).disabled).toBe(true);
    // Not a word was read out for all of this.
    expect(said()).toBe("The agent is drawing a card.");

    const field = root.querySelector("input");
    const whole = run([step(surface)], { status: "running" });
    emit(c, { type: "run", run: whole });
    draw(c, whole);
    // Checked, but the run does not wait yet: the field stays open, the button off.
    expect((must(root.querySelector("fieldset")) as HTMLFieldSetElement).disabled).toBe(false);
    expect((byText("Book it") as HTMLButtonElement).disabled).toBe(true);
    let outcome: SurfaceOutcome | undefined;
    await act(async () => { void c.surfaceWaits.wait("trip").then((o) => { outcome = o; }); });
    expect(root.querySelector("section")).toBe(card);
    expect(root.querySelector("input")).toBe(field);
    expect([card.getAttribute("aria-busy"), said()]).toEqual([null, "The agent asks: Trip"]);
    await act(async () => must(byText("Book it")).click());
    expect(outcome).toMatchObject({ status: "acted", name: "book", context: { where: "Oslo" }, dataModel: { where: "Oslo" } });
  });

  it("says when it is drawn again, and stays as it is when it never comes", async () => {
    const going = run([draft()], { status: "running" });
    const c = await setup(going);
    emit(c, { type: "run", run: going });
    draw(c, going);
    emit(c, text(upTo('"/where"}}')));
    emit(c, { type: "surface_draft", runId: "r1", stepId: "s1", again: true });
    await later();
    expect(root.textContent).toContain("That went wrong. Drawing it again.");
    const ended = run([draft({ status: "stopped" })], { status: "stopped" });
    emit(c, { type: "run", run: ended });
    draw(c, ended);
    expect(root.textContent).toContain("The agent did not finish this card.");
    expect(root.textContent).toContain("Where to");
    expect((must(root.querySelector("fieldset")) as HTMLFieldSetElement).disabled).toBe(true);
  });

  it("is one quiet line in a chat opened later, when it was never finished", async () => {
    const ended = run([draft({ status: "stopped" })], { status: "stopped" });
    const c = await setup(ended);
    draw(c, ended);
    expect(must(root.querySelector("section")).textContent).toBe("The agent did not finish this card.");
  });

  it("takes the place of the card it changes", async () => {
    const before = step({ ...surface, wait: false }, { status: "ok" });
    const going = run([before, draft({ id: "s2" })], { status: "running" });
    const c = await setup(going);
    emit(c, { type: "run", run: going });
    const scene = () => surfaceMode(before, going, { runs: [going], last: true, waiting: false, replacing: c.liveSurfaces.replacing("trip", "s1") });
    expect(scene()).toBe("closed");
    emit(c, { type: "surface_draft", runId: "r1", stepId: "s2", text: '{"surfaceId":"trip","wait"' });
    await later();
    expect(scene()).toBe("hidden");
    expect(c.liveSurfaces.get("s2")?.title).toBe("Trip");
  });
});
