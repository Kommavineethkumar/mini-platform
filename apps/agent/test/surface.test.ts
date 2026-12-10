// Labs: generative UI. The loop's `show_ui` tool (core/surface.ts): offered only with the switch on and a view to
// draw in, refused with reasons the model can act on, waited for or not, and kept on the run for a reopened chat.
import { catalogPrompt } from "@mini/genui/core";
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { readSettings } from "../src/core/settings";
import { AgentStore } from "../src/core/store";
import { actionMessage, buildSurface, drawnSurfaceSteps, parseShowUi, type SurfaceOutcome } from "../src/core/surface";
import type { ContentBlock, ModelMessage, Step } from "../src/core/types";
import { FakePlatform, done, opts, text, tool } from "./fake";

const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const result = (m: ModelMessage) => blocks(m)[0] as Extract<ContentBlock, { type: "tool_result" }>;
const toolNames = (p: FakePlatform, n = 0) => p.requests[n].tools?.map((t) => t.name) ?? [];
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const lastResult = (p: FakePlatform, n: number) => result(must(p.requests[n].messages.at(-1)));
const surfaces = (steps: Step[]) => steps.filter((s) => s.virtual === "surface");

const FORM = [
  { id: "root", component: "Column", children: ["where", "go"] },
  { id: "where", component: "TextField", label: "Where to?", value: { "@path": "/where" } },
  { id: "go", component: "Button", label: "Book it", action: { event: { name: "book", context: { where: { "@path": "/where" } } } } },
];
const show = (id: string, input: Record<string, unknown>) => [tool(id, "show_ui", input), done("tool_use")];
const on = (o = {}) => opts({ labsGenUi: true, ...o });

/** A platform with a view: `answer` plays the person, and every surface waited on is noted. */
function viewed(p: FakePlatform, answer: (surfaceId: string, signal?: AbortSignal) => SurfaceOutcome | Promise<SurfaceOutcome> = () => ({ status: "dismissed" })) {
  const waited: string[] = [];
  (p as FakePlatform & { surfaceAction?: unknown }).surfaceAction = async (surfaceId: string, signal?: AbortSignal) => {
    waited.push(surfaceId);
    return answer(surfaceId, signal);
  };
  return waited;
}

describe("show_ui: when it is offered", () => {
  it("is absent, with its prompt text, while the switch is off", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    viewed(p);
    await runTurn(p, { text: "x", options: opts() });
    expect(toolNames(p)).not.toContain("show_ui");
    expect(p.requests[0].system).not.toContain("show_ui");
    expect(JSON.stringify(p.requests[0])).not.toContain("UI catalog");
    expect(readSettings({}).labsGenUi).toBe(false);
    expect(readSettings({ labsGenUi: "true" }).labsGenUi).toBe(false);
    expect(readSettings({ labsGenUi: true }).labsGenUi).toBe(true);
  });

  it("is offered with the catalog and one prompt line once the switch is on and a view can draw it", async () => {
    const p = new FakePlatform({ script: [[text("hi"), done()]] });
    viewed(p);
    await runTurn(p, { text: "x", options: on() });
    const spec = p.requests[0].tools?.find((t) => t.name === "show_ui");
    expect(spec?.description).toContain(catalogPrompt());
    expect(p.requests[0].system).toContain("- show_ui: show a form");
    expect(p.requests[0].system).not.toContain("UI catalog");
  });

  it("is not offered where nobody is looking: a platform with no view, a run nobody started, a dry run", async () => {
    const headless = new FakePlatform({ script: [[text("hi"), done()]] });
    await runTurn(headless, { text: "x", options: on() });
    expect(toolNames(headless)).not.toContain("show_ui");
    expect(headless.requests[0].system).not.toContain("show_ui");

    for (const o of [{ triggerSource: "trigger:t1" }, { dryRun: true }, { ephemeral: true }]) {
      const p = new FakePlatform({ script: [[text("hi"), done()]] });
      viewed(p);
      await runTurn(p, { text: "x", options: on(o) });
      expect(toolNames(p)).not.toContain("show_ui");
    }
  });

  it("tells a model that calls it anyway to answer in text", async () => {
    const p = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, wait: true }), [text("Where to?"), done()]] });
    const r = await runTurn(p, { text: "x", options: on() });
    expect(lastResult(p, 1).isError).toBe(true);
    expect(lastResult(p, 1).content).toContain('Unknown tool "show_ui"');
    expect(surfaces(r.run.steps)).toEqual([]);
    expect(r.run.status).toBe("done");
  });
});

describe("show_ui: refusing a surface", () => {
  it("returns every reason to the model and shows nothing", async () => {
    const bad = [{ id: "root", component: "Column", children: ["missing"] }, { id: "name", component: "TextField", label: "Name", value: "typed" }];
    const p = new FakePlatform({ script: [show("t1", { title: "Trip", components: bad, wait: true }), [text("sorry"), done()]] });
    const waited = viewed(p);
    const r = await runTurn(p, { text: "x", options: on() });
    const res = lastResult(p, 1);
    expect(res.isError).toBe(true);
    expect(res.content).toContain("Nothing was shown.");
    expect(res.content).toContain("missing");
    expect(res.content).toContain("@path");
    expect(waited).toEqual([]);
    expect(surfaces(r.run.steps)).toEqual([]);
  });

  it("refuses a waiting surface with nothing to press, and input of the wrong shape", () => {
    const text = [{ id: "root", component: "Text", text: "Hello" }];
    expect(buildSurface({ wait: true, title: "T", components: text }, "ui_1")).toEqual({ errors: [expect.stringContaining("needs a Button")] });
    expect(buildSurface({ wait: false, title: "T", components: text }, "ui_1")).toMatchObject({ shown: { surfaceId: "ui_1", wait: false } });
    expect(buildSurface({ wait: false, components: text }, "ui_1")).toEqual({ errors: [expect.stringContaining("title")] });
    expect(buildSurface({ wait: false, title: "T" }, "ui_1")).toEqual({ errors: [expect.stringContaining('"components" is empty')] });
    expect(parseShowUi({ title: "T", components: text })).toEqual({ error: '"wait" must be true or false.' });
    expect(parseShowUi({ wait: true, components: "root" })).toEqual({ error: '"components" must be a list.' });
    expect(parseShowUi("x")).toHaveProperty("error");
  });
});

describe("show_ui: wait true", () => {
  it("holds the run until the person acts, then returns the action, its context and the data", async () => {
    const p = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, dataModel: { where: "" }, wait: true }), [text("Booked Oslo."), done()]] });
    let during: { status: string; steps: Step[] } | undefined;
    const waited = viewed(p, async () => {
      during = (p.events.filter((e) => e.type === "run").at(-1) as { run: { status: string; steps: Step[] } }).run;
      return { status: "acted", name: "book", context: { where: "Oslo" }, dataModel: { where: "Oslo" }, sourceComponentId: "go" };
    });
    const r = await runTurn(p, { text: "book a trip", options: on() });

    expect(during?.status).toBe("waiting");
    expect(surfaces(during?.steps ?? [])[0]).toMatchObject({ status: "running", title: "Showed: Trip", surface: { wait: true, dataModel: { where: "" } } });
    const [step] = surfaces(r.run.steps);
    expect(waited).toEqual([step.surface?.surfaceId]);
    expect(JSON.parse(lastResult(p, 1).content as string)).toEqual({ surfaceId: step.surface?.surfaceId, status: "acted", action: { name: "book", context: { where: "Oslo" } }, dataModel: { where: "Oslo" } });
    expect(lastResult(p, 1).isError).toBeUndefined();
    expect(step).toMatchObject({ status: "ok", summary: "Pressed Book it", toolUseId: "t1", surface: { dataModel: { where: "Oslo" }, acted: { name: "book", context: { where: "Oslo" }, label: "Book it" } } });
    expect(r.run.status).toBe("done");
    expect(r.text).toBe("Booked Oslo.");
  });

  it("carries on when the person closes it, and stops cleanly when they stop the run", async () => {
    const closed = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, wait: true }), [text("No trip then."), done()]] });
    viewed(closed);
    const r = await runTurn(closed, { text: "x", options: on() });
    expect(lastResult(closed, 1)).toMatchObject({ isError: true, content: expect.stringContaining("closed it without choosing") });
    expect(surfaces(r.run.steps)[0]).toMatchObject({ status: "denied", error: "You closed it without choosing." });
    expect(surfaces(r.run.steps)[0].surface?.acted).toBeUndefined();

    const stopped = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, wait: true }), [text("never"), done()]] });
    const stop = new AbortController();
    viewed(stopped, (_id, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
      setTimeout(() => stop.abort(), 5);
    }));
    const s = await runTurn(stopped, { text: "x", options: on(), signal: stop.signal });
    expect(s.run.status).toBe("stopped");
    expect(surfaces(s.run.steps)[0]).toMatchObject({ status: "stopped", surface: { wait: true } });
    expect(surfaces(s.run.steps)[0].surface?.acted).toBeUndefined();
  });
});

describe("show_ui: wait false", () => {
  it("returns at once, and the later action reads as the person's next message", async () => {
    const p = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, dataModel: { where: "" }, wait: false }), [text("Fill it in when you are ready."), done()], [text("Booked Oslo."), done()]] });
    const waited = viewed(p);
    const first = await runTurn(p, { text: "book a trip", options: on() });
    const [step] = surfaces(first.run.steps);
    expect(waited).toEqual([]);
    expect(JSON.parse(lastResult(p, 1).content as string)).toEqual({ surfaceId: step.surface?.surfaceId, status: "shown" });
    expect(step).toMatchObject({ status: "ok", title: "Showed: Trip", surface: { wait: false } });
    expect(first.run.status).toBe("done");

    const said = actionMessage(must(step.surface), { name: "book", context: { where: "Oslo" }, label: "Book it" }, { where: "Oslo" });
    expect(said).toBe(`I pressed "Book it" in "Trip".\n(Surface ${step.surface?.surfaceId}, action "book", context {"where":"Oslo"}, data {"where":"Oslo"})`);
    await runTurn(p, { text: said, conversationId: first.conversation.id, options: on() });
    expect(p.requests[2].messages.at(-1)).toMatchObject({ role: "user" });
    expect(JSON.stringify(p.requests[2].messages.at(-1))).toContain("I pressed \\\"Book it\\\"");
  });

  it("words an action with no context or data in one plain line, and leaves out data too long to repeat", () => {
    const shown = { surfaceId: "ui_9", title: "Confirm" };
    expect(actionMessage(shown, { name: "yes", context: {} }, {})).toBe('I pressed "yes" in "Confirm".\n(Surface ui_9, action "yes")');
    expect(actionMessage(shown, { name: "yes", context: {}, label: "Yes" }, { rows: "x".repeat(9000) })).toBe('I pressed "Yes" in "Confirm".\n(Surface ui_9, action "yes", data too long to repeat here)');
  });
});

describe("show_ui: changing a surface already shown", () => {
  const DONE = [{ id: "where", component: "Text", text: { "@path": "/where" } }, { id: "go", component: "Badge", text: "Booked", kind: "ok" }];

  it("in the same run, the new step takes the surface over and the old one gives its copy up", async () => {
    const p = new FakePlatform({
      script: [
        show("t1", { title: "Trip", components: FORM, dataModel: { where: "" }, wait: true }),
        (req) => show("t2", { surfaceId: JSON.parse(result(must(req.messages.at(-1))).content as string).surfaceId, components: DONE, wait: false }),
        [text("Done."), done()],
      ],
    });
    viewed(p, () => ({ status: "acted", name: "book", context: {}, dataModel: { where: "Oslo" }, sourceComponentId: "go" }));
    const r = await runTurn(p, { text: "x", options: on() });
    const [first, second] = surfaces(r.run.steps);
    expect(first.surface).toMatchObject({ replaced: true, components: [], dataModel: {} });
    expect(second).toMatchObject({ title: "Updated: Trip", status: "ok", surface: { surfaceId: first.surface?.surfaceId, title: "Trip", wait: false, dataModel: { where: "Oslo" } } });
    expect(second.surface?.acted).toBeUndefined();
    expect(second.surface?.components.map((c) => `${c.id}:${c.component}`)).toEqual(["root:Column", "where:Text", "go:Badge"]);
    expect(drawnSurfaceSteps([r.run])).toEqual(new Map([[must(first.surface).surfaceId, second.id]]));
  });

  it("in a later run, finds the surface in the chat's earlier runs and draws it from the new step", async () => {
    const p = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, dataModel: { where: "Oslo" }, wait: false }), [text("Ready."), done()]] });
    viewed(p);
    const first = await runTurn(p, { text: "x", options: on() });
    const id = must(surfaces(first.run.steps)[0].surface).surfaceId;
    p.script.push(show("t2", { surfaceId: id, dataModel: { where: "Bergen" }, wait: false }), [text("Changed."), done()]);
    const second = await runTurn(p, { text: "make it Bergen", conversationId: first.conversation.id, options: on() });
    const [step] = surfaces(second.run.steps);
    expect(step.surface).toMatchObject({ surfaceId: id, title: "Trip", dataModel: { where: "Bergen" } });
    expect(step.surface?.components).toHaveLength(3);
    expect(drawnSurfaceSteps([first.run, second.run]).get(id)).toBe(step.id);
    // The earlier run is history: its copy stays as it was shown.
    expect(surfaces(first.run.steps)[0].surface?.replaced).toBeUndefined();
  });

  it("refuses an id the chat never showed, and a change that breaks the surface, leaving the surface as it was", async () => {
    const p = new FakePlatform({
      script: [
        show("t1", { surfaceId: "ui_nope", components: DONE, wait: false }),
        show("t2", { title: "Trip", components: FORM, wait: false }),
        (req) => show("t3", { surfaceId: JSON.parse(result(must(req.messages.at(-1))).content as string).surfaceId, components: [{ id: "root", component: "Marquee" }], wait: false }),
        [text("ok"), done()],
      ],
    });
    viewed(p);
    const r = await runTurn(p, { text: "x", options: on() });
    expect(lastResult(p, 1)).toMatchObject({ isError: true, content: expect.stringContaining('no surface "ui_nope"') });
    expect(lastResult(p, 3)).toMatchObject({ isError: true, content: expect.stringContaining("Marquee") });
    expect(surfaces(r.run.steps)).toHaveLength(1);
    expect(surfaces(r.run.steps)[0].surface?.components).toHaveLength(3);
  });
});

describe("show_ui: a reopened chat", () => {
  it("reads the surface and what the person did back from storage", async () => {
    const p = new FakePlatform({ script: [show("t1", { title: "Trip", components: FORM, dataModel: { where: "" }, wait: true }), [text("Booked."), done()]] });
    viewed(p, () => ({ status: "acted", name: "book", context: { where: "Oslo" }, dataModel: { where: "Oslo" }, sourceComponentId: "go" }));
    const r = await runTurn(p, { text: "x", options: on() });
    const saved = await new AgentStore(p.store).getRun(r.run.id);
    const [step] = surfaces(saved?.steps ?? []);
    expect(step).toMatchObject({ virtual: "surface", status: "ok", surface: { title: "Trip", wait: true, dataModel: { where: "Oslo" }, acted: { name: "book", label: "Book it" } } });
    expect(step.surface?.components).toEqual(FORM);
    expect(saved?.segments.some((s) => s.type === "step" && s.stepId === step.id)).toBe(true);
  });
});
