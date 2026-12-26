// @vitest-environment node
// A setup for Mini's Agent that a made app brings (core/app/agentSetup.ts): what is read from the page, what the package says and
// answers, and `mini.work` in the page, over a pretend Mini.
import { AGENT_WORK_GET, AGENT_WORK_SET, readOffer } from "@mini/types/agentSetup";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { AGENT_SETUP_TEXT, agentSetupOf, agentSetupText, readAgentSetup } from "../src/core/app/agentSetup";
import { checkApp } from "../src/core/app/check";
import { addedUses, invokeCapability, readCatalog, usesLine } from "../src/core/app/crossApp";
import { appBootSource } from "../src/core/app/runtime";
import { appWorkerSource, surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const SETUP = { name: "Speed work", about: "Make something faster.", fits: ["slow"], method: "Measure first.\nChange one thing at a time.", fill: [{ id: "targets", label: "Targets", role: "target", need: true, hint: "Opens in under 200 ms" }], indicators: [{ rule: "targets" }, { label: "Risk", values: [{ label: "Low", tone: "ok" }, { label: "High", tone: "bad" }] }] };
const block = (x: unknown) => `<script type="application/json" data-mini-setup>${typeof x === "string" ? x : JSON.stringify(x)}</script>`;
const page = (blocks: string, script = "mini.work.watch(function (w) {});") => `<!doctype html><html><head><title>Speed</title></head><body><button id="go">Go</button>${blocks}<script>${script}</script></body></html>`;
const ALL = page(block(SETUP));
const draft = (html = ALL): Draft => ({ ...draftOf("live"), id: "com.acme.speed", name: "Speed", app: { html, header: { name: "Speed", description: "Speed", icon: "zap", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;
const wrong = (html: string) => readAgentSetup(html).problems.map((p) => p.message).join(" ");

describe("the block in the page", () => {
  it("is read as the Agent reads it, and what cannot be read is said to the model", () => {
    expect(agentSetupOf(ALL)).toMatchObject({ name: "Speed work", spec: { method: "Measure first.\nChange one thing at a time.", fill: [{ id: "targets" }] } });
    expect(readAgentSetup(ALL).problems).toEqual([]);
    expect(wrong(page(block("{ not json")))).toContain("not valid JSON");
    expect(wrong(page(block({ name: "A" })))).toContain("Say what it is for");
    expect(wrong(page(block(SETUP) + block(SETUP)))).toContain("is there twice");
    expect(wrong(page(block({ ...SETUP, fill: [{ label: "X", role: "allow" }] })))).toContain("1 boxes that cannot be read");
    expect(wrong(page(""))).toContain("The Agent setup is missing");
    expect(wrong(page("", "document.title = 1;"))).toBe("");
    expect(checkApp(page(block("{")), { icon: "zap" } as never).filter((p) => p.code === "app.setup")).toHaveLength(1);
  });
});

describe("the package", () => {
  it("offers the setup as a read-only action and asks for the Agent's two actions by name, and no more", async () => {
    const m = draftToManifest(draft()) as { actions: { id: string; sideEffect: string; handler: string }[]; capabilities: { id: string; actions?: string[]; reason?: string }[] };
    expect(manifestProblems(m as never)).toEqual([]);
    const action = m.actions.find((a) => a.id.endsWith(".agent-setup.v1"))!;
    expect(action).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(m.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: [AGENT_WORK_GET, AGENT_WORK_SET], reason: expect.stringContaining("this app's setup") });
    const source = appWorkerSource(draft(), { html: ALL })!, table = new Function(source.replace(/export default/, "return"))() as Record<string, () => Promise<unknown>>;
    expect(readOffer(await table[action.id]!())).toMatchObject({ name: "Speed work", spec: { indicators: [{ rule: "targets" }, { label: "Risk" }] } });
    const files = unzipStored(installPackage(draft()));
    expect(JSON.stringify([...Object.keys(files)])).toContain("worker.js");
    expect(surfaceNotes({ html: ALL })).toEqual(["It brings a setup for the Agent, “Speed work”. You add it in the Agent under Setups."]);
  });

  it("changes nothing for an app without one, and is not offered to other made apps", () => {
    const plain = page("", 'document.title = "x";');
    expect(invokeCapability(plain)).toEqual([]);
    expect(appWorkerSource(draft(plain), { html: plain })).toBeNull();
    // A page that calls mini.work without a setup gets nothing either.
    expect(invokeCapability(page(""))).toEqual([]);
    expect(readCatalog([{ id: "com.other.x.agent-setup.v1", title: "X setup", appName: "X", description: "For Mini itself: how the Agent works with X.", sideEffect: "none", handler: "worker" }])).toEqual([]);
  });

  it("asks the person once, in plain words", () => {
    const asked = addedUses(undefined, ALL, []);
    expect(usesLine(asked)).toBe("This lets the app show the Agent's work panel and canvas when it works by this app's setup, with what you fill in and what came out, fill in its boxes, turn its controls and set stage stops. It does not see the chat itself.");
    expect(addedUses(ALL, ALL, [])).toEqual([]);
  });

  it("is told to the model only when the request is about how the Agent works, or the app has one", () => {
    expect(agentSetupText("Make a screen where I steer the agent for performance work")).toBe(AGENT_SETUP_TEXT);
    expect(agentSetupText("Build a custom harness with Canvas integration")).toBe(AGENT_SETUP_TEXT);
    expect(agentSetupText("A tracker for my plants")).toBe("");
    expect(agentSetupText("Make it blue", ALL)).toBe(AGENT_SETUP_TEXT);
  });

  it("validates embedded board kits and stage art, emits the kit in the worker, and notes it cleanly", async () => {
    const kit = { v: 1, id: "harbor", name: "Harbor", colors: { blue: "#1d6fb8", sun: "#f4b942" } };
    const withCanvas = page(block({
      ...SETUP,
      stages: [{ id: "measure", label: "Measure", art: "dial" }, { id: "tune", label: "Tune", art: "wrench" }],
      controls: [{ id: "depth", label: "Depth", shape: "steps", options: ["Quick", "Deep"], start: "Quick" }],
      kit,
    }));
    expect(readAgentSetup(withCanvas).problems).toEqual([]);
    expect(agentSetupOf(withCanvas)?.kit).toMatchObject({ id: "harbor", name: "Harbor" });
    expect(surfaceNotes({ html: withCanvas })[0]).toContain("Canvas board kit (“Harbor”)");

    const source = appWorkerSource(draft(withCanvas), { html: withCanvas })!;
    const table = new Function(source.replace(/export default/, "return"))() as Record<string, () => Promise<Record<string, unknown>>>;
    const offered = await table["com.acme.speed.agent-setup.v1"]!();
    expect(offered.kit).toMatchObject({ id: "harbor", name: "Harbor" });

    expect(wrong(page(block({ ...SETUP, kit: { name: "Bad", colors: { blue: "not-hex" } } })))).toContain("board kit that cannot be used");
    expect(wrong(page(block({ ...SETUP, stages: [{ label: "A", art: "nonexistent" }, { label: "B" }] })))).toContain("stage art that is not in the board kit");
  });
});

type Work = {
  watch(fn: (w: Record<string, unknown> | null) => void): () => void;
  start(t: string, o?: unknown): Promise<string>;
  openCanvas(): Promise<string>;
  openBoard(): Promise<string>;
  fill(id: string, t: string): Promise<string>;
  time(m: number | null): Promise<string>;
  turn(id: string, v: unknown): Promise<string>;
  stop(stage: string, on: boolean): Promise<string>;
  choose(id: string, to: string): Promise<string>;
};
function open(o: { html?: string; work?: unknown; live?: boolean; send?: unknown } = {}) {
  const html = o.html ?? ALL;
  const win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" }), calls: { action: string; input: unknown }[] = [];
  const state = { work: o.work ?? null };
  const host = {
    cap: async (_c: string, op: string, args: Record<string, unknown>) => {
      if (op !== "invoke") return { entries: [] };
      calls.push(args as never);
      return { output: args.action === AGENT_WORK_GET ? { work: state.work } : { ok: true } };
    },
    ...(o.live === false ? { dump: () => ({}) } : {}), ...(o.send ? { send: o.send } : {}),
  };
  win.document.body.innerHTML = '<button id="go">Go</button>';
  win.eval(appBootSource(surfacesOf(html), html));
  const mb = (win as unknown as { __mb: { kv(h: unknown, o?: unknown): void; start(f: (l: unknown, s: unknown, mini: { work: Work }) => unknown): Promise<void> } }).__mb;
  let work!: Work;
  mb.kv(host, { use: true });
  const ready = mb.start((_l, _s, mini) => { work = mini.work; });
  const press = () => { const e = new win.MouseEvent("click", { bubbles: true }); Object.defineProperty(e, "isTrusted", { value: true }); win.document.getElementById("go")!.dispatchEvent(e); };
  return { win, calls, state, press, get work() { return work; }, ready };
}

describe("mini.work in the page", () => {
  it("shows the work as the Agent has it, and again when it changes", async () => {
    const t = open({ work: { running: true, targets: [] } });
    await t.ready;
    const seen: unknown[] = [], stop = t.work.watch((w) => seen.push(w));
    await vi.waitFor(() => expect(seen).toEqual([{ running: true, targets: [] }]));
    t.state.work = { running: false, targets: [1] };
    expect(await t.work.fill("targets", "Under 100 ms")).toBe("");
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(t.calls.filter((c) => c.action === AGENT_WORK_SET)).toEqual([{ action: AGENT_WORK_SET, input: { fill: { targets: "Under 100 ms" } } }]);
    expect(await t.work.turn("depth", "Deep")).toBe("");
    expect(await t.work.stop("measure", true)).toBe("");
    expect(t.calls.filter((c) => c.action === AGENT_WORK_SET).slice(1)).toEqual([
      { action: AGENT_WORK_SET, input: { turn: { id: "depth", value: "Deep" } } },
      { action: AGENT_WORK_SET, input: { stop: { stage: "measure", on: true } } },
    ]);
    stop();
    await t.win.happyDOM.close();
  });

  it("starts the Agent only after a press, with what was filled in, and opens Agent Canvas or Canvas board on press", async () => {
    const send = vi.fn(async () => ({ ok: true, status: "ok" })), t = open({ send });
    await t.ready;
    expect(await t.work.start("Make it fast")).toContain("only when you press a button");
    t.press();
    expect(await t.work.start("Make it fast", { fill: { targets: "Under 100 ms", empty: " " }, minutes: 5 })).toBe("");
    expect(send).toHaveBeenCalledExactlyOnceWith("ask.agent", { prompt: "Make it fast", setup: true, fill: { targets: "Under 100 ms" }, minutes: 5 });

    expect(await t.work.openCanvas()).toContain("only when you press a button");
    t.press();
    expect(await t.work.openCanvas()).toBe("");
    expect(send).toHaveBeenLastCalledWith("ask.agent", { prompt: "Speed work", blank: true, setup: true, openCanvas: true });

    expect(await t.work.openBoard()).toContain("only when you press a button");
    t.press();
    expect(await t.work.openBoard()).toBe("");
    expect(send).toHaveBeenLastCalledWith("canvas.open", { layWork: "all" });
    await t.win.happyDOM.close();
  });

  it("defaults to Canvas mode and passes controls/stops when a setup has Canvas stages, controls or kit", async () => {
    const html = page(block({
      ...SETUP,
      stages: [{ id: "measure", label: "Measure", art: "dial" }, { id: "check", label: "Check", art: "check" }],
      controls: [{ id: "depth", label: "Depth", shape: "steps", options: ["Quick", "Deep"], start: "Quick" }],
      kit: { v: 1, id: "harbor", name: "Harbor", colors: { blue: "#1d6fb8" } },
    }));
    const send = vi.fn(async () => ({ ok: true, status: "ok" })), t = open({ html, send });
    await t.ready;
    t.press();
    expect(await t.work.start("", { controls: { depth: "Deep" }, stops: ["check"] })).toBe("");
    expect(send).toHaveBeenCalledWith("ask.agent", {
      prompt: "Speed work",
      blank: true,
      setup: true,
      fill: {},
      controls: { depth: "Deep" },
      stops: ["check"],
      canvas: true,
    });
    await t.win.happyDOM.close();
  });

  it("renders a live interactive Canvas preview with Board Kit SVG and mutates controls/stops locally", async () => {
    const html = page(block({
      ...SETUP,
      stages: [{ id: "measure", label: "Measure", art: "dial" }, { id: "check", label: "Check", art: "check" }],
      controls: [{ id: "depth", label: "Depth", shape: "steps", options: ["Quick", "Deep"], start: "Quick" }],
      kit: { v: 1, id: "harbor", name: "Harbor", colors: { blue: "#1d6fb8" } },
    }));
    const t = open({ html, live: false });
    await t.ready;
    const seen: Record<string, unknown>[] = [];
    t.work.watch((w) => { if (w) seen.push(w); });
    await vi.waitFor(() => expect(seen[0]?.targets).toHaveLength(1));
    expect((seen[0]?.picture as { svg?: string })?.svg).toMatch(/^data:image\/svg\+xml/);
    expect((seen[0]?.kit as { name?: string })?.name).toBe("Harbor");

    // Preview interactions update local sample state and notify watchers.
    await t.work.turn("depth", "Deep");
    await t.work.stop("check", true);
    await vi.waitFor(() => {
      const latest = seen.at(-1) as { controls?: { id: string; value: unknown }[]; stages?: { id: string; stop: boolean }[] };
      expect(latest?.controls?.[0]?.value).toBe("Deep");
      expect(latest?.stages?.[1]?.stop).toBe(true);
    });

    t.press();
    expect(await t.work.start("x")).toContain("Nothing starts in this preview");
    expect(await t.work.openCanvas()).toContain("Nothing opens in this preview");
    expect(await t.work.openBoard()).toContain("Nothing opens in this preview");
    expect(t.calls).toEqual([]);
    await t.win.happyDOM.close();
  });
});
