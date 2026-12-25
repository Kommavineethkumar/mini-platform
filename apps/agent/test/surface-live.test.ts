// Labs: live drawing (core/surface-draft.ts). A surface has its card from the first piece of the call that shows it.
// Drawing decides nothing: what runs, what is asked and what is refused is the same as without it.
import { describe, expect, it } from "vitest";
import { ranWith, optionsFrom } from "../src/core/ran-with";
import { Control } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import { readSettings } from "../src/core/settings";
import { LIVE_ORDER, type SurfaceOutcome } from "../src/core/surface";
import type { AgentEvent, CompleteRequest, ContentBlock, ModelMessage, Step } from "../src/core/types";
import { FakePlatform, done, opts, text, tool } from "./fake";

const FORM = {
  title: "Trip", wait: true,
  components: [
    { id: "root", component: "Column", children: ["where", "go"] },
    { id: "where", component: "TextField", label: "Where to?", value: { "@path": "/where" } },
    { id: "go", component: "Button", label: "Book it", action: { event: { name: "book", context: { where: { "@path": "/where" } } } } },
  ],
};
const on = (o = {}) => opts({ labsGenUi: true, labsLiveUi: true, ...o });
/** The pieces of a call, as the host sends them ahead of it. */
const pieces = (id: string, input: unknown, upTo = 1, name = "show_ui") => {
  const s = JSON.stringify(input), cut = s.slice(0, Math.floor(s.length * upTo));
  return [{ type: "tool_draft", id, name, text: "" }, ...(cut.match(/[\s\S]{1,9}/g) ?? []).map((t) => ({ type: "tool_draft", id, name, text: t }))];
};
const shows = (id: string, input: unknown = FORM) => [...pieces(id, input), tool(id, "show_ui", input as Record<string, unknown>), done("tool_use")];
function viewed(p: FakePlatform, answer: (id: string, signal?: AbortSignal) => SurfaceOutcome | Promise<SurfaceOutcome> = () => ({ status: "dismissed" })) {
  (p as FakePlatform & { surfaceAction?: unknown }).surfaceAction = async (id: string, signal?: AbortSignal) => answer(id, signal);
  return p;
}
const surfaces = (steps: Step[]) => steps.filter((s) => s.virtual === "surface");
const drafts = (p: FakePlatform) => p.events.filter((e): e is Extract<AgentEvent, { type: "surface_draft" }> => e.type === "surface_draft");
const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const results = (p: FakePlatform, n: number) => blocks(p.requests[n].messages.at(-1) as ModelMessage).filter((b): b is Extract<ContentBlock, { type: "tool_result" }> => b.type === "tool_result");

describe("live drawing: the switch", () => {
  it("is off by itself, brings the surfaces with it, and is remembered with the run", () => {
    expect(readSettings({})).toMatchObject({ labsGenUi: false, labsLiveUi: false });
    expect(readSettings({ labsGenUi: true })).toMatchObject({ labsGenUi: true, labsLiveUi: false });
    expect(readSettings({ labsLiveUi: true })).toMatchObject({ labsGenUi: true, labsLiveUi: true });
    expect(optionsFrom(ranWith({ labsGenUi: true, labsLiveUi: true }))).toMatchObject({ labsGenUi: true, labsLiveUi: true });
  });

  it("asks the host for drafts, and the model for an order, only when it is on and somebody can look", async () => {
    const asked = async (o: object, view = true) => {
      const p = new FakePlatform({ script: [[text("hi"), done()]] });
      if (view) viewed(p);
      await runTurn(p, { text: "x", options: opts(o) });
      return [p.requests[0].toolDrafts, JSON.stringify(p.requests[0].tools ?? []).includes(JSON.stringify(LIVE_ORDER).slice(1, -1))];
    };
    expect(await asked({ labsGenUi: true, labsLiveUi: true })).toEqual([["show_ui"], true]);
    expect(await asked({ labsGenUi: true })).toEqual([undefined, false]);
    expect(await asked({ labsLiveUi: true })).toEqual([undefined, false]);
    expect(await asked({ labsGenUi: true, labsLiveUi: true }, false)).toEqual([undefined, false]);
    expect(await asked({ labsGenUi: true, labsLiveUi: true, triggerSource: "trigger:t1" })).toEqual([undefined, false]);
  });
});

describe("live drawing: one card from the first word to the end", () => {
  it("shows the step while the call is written, and nothing else happens until the reply is whole", async () => {
    let seenAtWait: Step | undefined;
    const p = new FakePlatform({ script: [[text("Here you go."), ...shows("t1")], [text("Booked."), done()]] });
    viewed(p, (id) => {
      const run = [...p.events].reverse().find((e): e is Extract<AgentEvent, { type: "run" }> => e.type === "run")?.run;
      seenAtWait = run?.steps.find((s) => s.surface?.surfaceId === id);
      return { status: "acted", name: "book", context: { where: "Oslo" }, dataModel: { where: "Oslo" }, sourceComponentId: "go" };
    });
    const r = await runTurn(p, { text: "x", options: on() });
    const steps = surfaces(r.run.steps);
    expect(steps).toHaveLength(1);
    expect(r.run.segments.filter((s) => s.type === "step" && s.stepId === steps[0].id)).toHaveLength(1);
    expect(drafts(p).map((e) => e.text ?? "").join("")).toBe(JSON.stringify(FORM));
    expect(new Set(drafts(p).map((e) => e.stepId))).toEqual(new Set([steps[0].id]));
    // Its first showing: the card is there, empty, before the first piece of its text.
    const first = p.events.findIndex((e) => e.type === "run" && e.run.steps.some((s) => s.surface));
    expect(first).toBeLessThan(p.events.findIndex((e) => e.type === "surface_draft"));
    const at = p.events[first] as Extract<AgentEvent, { type: "run" }>;
    expect(at.run.steps.at(-1)).toMatchObject({ status: "running", countsTowardLimit: false, surface: { drafting: true, components: [], wait: false } });
    expect(seenAtWait).toMatchObject({ id: steps[0].id, status: "running", title: "Showed: Trip", surface: { title: "Trip", wait: true } });
    expect(seenAtWait?.surface?.drafting).toBeUndefined();
    expect(steps[0]).toMatchObject({ status: "ok", summary: "Pressed Book it", surface: { acted: { name: "book" }, dataModel: { where: "Oslo" } } });
    expect(steps[0].countsTowardLimit).toBeUndefined();
  });

  it("gives the same answer to the model, and keeps the same run, as without drafts", async () => {
    const play = async (o: object) => {
      const p = viewed(new FakePlatform({ script: [shows("t1"), [text("ok"), done()]] }), () => ({ status: "acted", name: "book", context: {}, dataModel: { where: "x" }, sourceComponentId: "go" }));
      const r = await runTurn(p, { text: "x", options: opts({ labsGenUi: true, ...o }) });
      return { result: String(results(p, 1)[0].content).replace(/ui_\w+/g, "ui"), steps: surfaces(r.run.steps).map((s) => ({ ...s, id: "", startedAt: 0, endedAt: 0, surface: { ...s.surface, surfaceId: "" } })) };
    };
    expect(await play({ labsLiveUi: true })).toEqual(await play({}));
  });

  it("draws a refused surface again in the same card, and the check is as strict as ever", async () => {
    const bad = { ...FORM, components: [...FORM.components, { id: "x", component: "Html", html: "<b>" }] };
    const p = viewed(new FakePlatform({ script: [shows("t1", bad), shows("t2"), [text("ok"), done()]] }));
    const r = await runTurn(p, { text: "x", options: on() });
    expect(results(p, 1)[0]).toMatchObject({ isError: true });
    expect(results(p, 1)[0].content).toContain("Html");
    expect(surfaces(r.run.steps)).toHaveLength(1);
    const ev = drafts(p), again = ev.findIndex((e) => e.again);
    expect(ev.filter((e) => e.again)).toHaveLength(1);
    expect(ev.slice(0, again).map((e) => e.text).join("")).toBe(JSON.stringify(bad));
    expect(ev.slice(again + 1).map((e) => e.text).join("")).toBe(JSON.stringify(FORM));
    expect(surfaces(r.run.steps)[0].surface?.drafting).toBeUndefined();
  });

  it("goes on in the same card when the stream breaks off, or the text is not JSON", async () => {
    const lost = [...pieces("t1", FORM, 0.5), { type: "error", message: "overloaded", code: "upstream_error" }];
    const p = viewed(new FakePlatform({ script: [lost, shows("t1"), [text("ok"), done()]] }));
    const r = await runTurn(p, { text: "x", options: on() });
    expect(r.run.status).toBe("done");
    expect(surfaces(r.run.steps)).toHaveLength(1);
    expect(drafts(p).filter((e) => e.again)).toHaveLength(1);

    const cut = [...pieces("t1", FORM, 0.7), tool("t1", "show_ui", { _unparsed: JSON.stringify(FORM).slice(0, 200) }), done("max_tokens")];
    const q = viewed(new FakePlatform({ script: [cut, shows("t2"), [text("ok"), done()]] }));
    const r2 = await runTurn(q, { text: "x", options: on() });
    expect(results(q, 1)[0]).toMatchObject({ isError: true });
    expect(r2.run.steps.filter((s) => s.kind === "tool")).toHaveLength(1);
    expect(surfaces(r2.run.steps)[0]).toMatchObject({ status: "denied", surface: { title: "Trip" } });
  });

  it("leaves an unfinished card when the agent answers in words after all, and counts it as no step", async () => {
    const bad = { title: "Trip", wait: true, components: [{ id: "root", component: "Text", text: "No button" }] };
    const p = viewed(new FakePlatform({ script: [shows("t1", bad), [text("Where do you want to go?"), done()]] }));
    const r = await runTurn(p, { text: "x", options: on() });
    expect(r.run.status).toBe("done");
    expect(surfaces(r.run.steps)).toEqual([expect.objectContaining({ status: "stopped", countsTowardLimit: false, surface: expect.objectContaining({ drafting: true, components: [] }) })]);
  });

  it("stops with the person: Stop in the middle of a drawing leaves no surface and asks nothing", async () => {
    const stop = new AbortController();
    let asked = 0;
    const p = viewed(new FakePlatform({ script: [shows("t1")] }), () => { asked++; return { status: "dismissed" }; });
    const emit = p.emit.bind(p);
    p.emit = (e: AgentEvent) => {
      emit(e);
      if (e.type === "surface_draft") stop.abort();
    };
    const r = await runTurn(p, { text: "x", options: on(), signal: stop.signal });
    expect(r.run.status).toBe("stopped");
    expect(asked).toBe(0);
    expect(surfaces(r.run.steps)).toEqual([expect.objectContaining({ status: "stopped", surface: expect.objectContaining({ drafting: true }) })]);
  });

  it("lets a new message of the person's end the drawing, and shows the next surface in a card of its own", async () => {
    const control = new Control();
    const p = viewed(new FakePlatform({ script: [shows("t1"), shows("t1"), [text("ok"), done()]] }));
    const emit = p.emit.bind(p);
    let sent = false;
    p.emit = (e: AgentEvent) => {
      emit(e);
      if (e.type === "surface_draft" && !sent) { sent = true; control.steer({ text: "Make it Bergen" }); }
    };
    const r = await runTurn(p, { text: "x", options: on({ control }) });
    expect(surfaces(r.run.steps).map((s) => [s.status, !!s.surface?.drafting])).toEqual([["stopped", true], ["denied", false]]);
  });

  it("takes no notice of drafts of anything else, or while it is off", async () => {
    const p = viewed(new FakePlatform({ script: [[...pieces("t9", { a: 1 }, 1, "notes_add"), text("hi"), done()]] }));
    const r = await runTurn(p, { text: "x", options: on() });
    expect(r.text).toBe("hi");
    expect([drafts(p), surfaces(r.run.steps)]).toEqual([[], []]);
    const off = viewed(new FakePlatform({ script: [shows("t1"), [text("ok"), done()]] }));
    const r2 = await runTurn(off, { text: "x", options: opts({ labsGenUi: true }) });
    expect(drafts(off)).toEqual([]);
    expect(surfaces(r2.run.steps)).toHaveLength(1);
  });

  it("changes a surface it showed before: the new card takes it over when it is whole", async () => {
    const shown: string[] = [];
    const change = (req: CompleteRequest) => {
      const { surfaceId } = JSON.parse((blocks(req.messages.at(-1) as ModelMessage)[0] as { content: string }).content);
      return shows("t2", { surfaceId, wait: true, components: [FORM.components[1]] });
    };
    const p = viewed(new FakePlatform({ script: [shows("t1", { ...FORM, wait: false }), change, [text("ok"), done()]] }), (id) => { shown.push(id); return { status: "dismissed" }; });
    const r = await runTurn(p, { text: "x", options: on() });
    const s = surfaces(r.run.steps);
    expect(s).toHaveLength(2);
    expect(s[0].surface).toMatchObject({ replaced: true, components: [] });
    expect(s[1].surface).toMatchObject({ surfaceId: s[0].surface?.surfaceId, title: "Trip" });
    expect(s[1].surface?.components).toHaveLength(3);
    expect(shown).toEqual([s[0].surface?.surfaceId]);
  });
});
