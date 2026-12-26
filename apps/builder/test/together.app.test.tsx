// @vitest-environment happy-dom
// Build an app together (Labs, `labsTogether`): a Creative session asks Builder over `work.together.builder` to build what the
// group chose; Builder builds it as its own chat would and publishes the turn's phase, steps, name and screen, words only.
import type { ModelChunk, ProvideOptions, TogetherState } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { briefSystemPrompt, type PromptMessage } from "../src/core/app/prompt";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { asksForDrawing } from "./drawings";

const page = (label: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Packing list</title>
</head>
<body>
<main>
<h1>${label}</h1>
<button id="add">Add item</button>
</main>
<script>
document.getElementById("add").addEventListener("click", () => localStorage.setItem("app:items", "1"));
</script>
</body>
</html>`;
const reply = (label: string) =>
  `@@SAY Made ${label}.\n@@APP\n{"name":"Packing list","description":"Pack for a trip.","icon":"check","permissions":[]}\n@@END\n${page(label)}`;

/** A model whose replies wait for `release()`, and that remembers what each writing turn was asked. */
function gatedModel(replies: readonly string[]) {
  let released = 0;
  const m: HostModel & { calls: number; asked: string[]; release: () => void } = {
    calls: 0,
    asked: [],
    release: () => { released += 1; },
    complete: async function* (messages: PromptMessage[], o?: { signal?: AbortSignal }): AsyncIterable<ModelChunk> {
      if (asksForDrawing(messages)) { yield { type: "done" }; return; }
      if (messages[0]?.content === briefSystemPrompt()) { yield { type: "done" }; return; }
      const n = m.calls++;
      m.asked.push(messages.map((x) => x.content).join("\n"));
      const text = replies[n];
      if (text === undefined) throw new Error("No reply scripted");
      while (released <= n) {
        if (o?.signal?.aborted) throw new DOMException("Stopped", "AbortError");
        await new Promise((r) => setTimeout(r, 5));
      }
      yield { type: "text", text };
      yield { type: "done" };
    },
    catalog: async () => ({ access: "ready" as const, model: "Qwen" }),
  };
  return m;
}

const smokePassed = (): SmokeResult => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

/** The frame link as Builder sees it: what it provides, what it published, and a way to call it as Creative would. */
function fakeLink() {
  const l = {
    provided: [] as string[],
    opts: null as ProvideOptions | null,
    published: [] as TogetherState[],
    closed: 0,
    provide(name: string, opts: ProvideOptions) {
      l.provided.push(name);
      l.opts = opts;
      return { publish: (d: unknown) => { l.published.push(d as TogetherState); }, signal: () => {}, close: () => { l.closed += 1; } };
    },
    call: (name: string, args: unknown) => l.opts?.onCall?.(name, args, { appId: "dev.mini.creative" }),
    last: () => l.published.at(-1),
  };
  return l;
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });

function host(link: ReturnType<typeof fakeLink>, over: Partial<Host> = {}): Host & { kept: unknown[]; credits: () => unknown } {
  let kept: unknown = null;
  let credits: unknown = null;
  const keptAll: unknown[] = [];
  return {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    smoke: async () => smokePassed(), settings: () => ({ labsTogether: true }),
    together: {
      link: () => link, last: { get: async () => kept, set: async (v) => { kept = v; keptAll.push(v); } },
      credits: { get: async () => credits, set: async (v) => { credits = v; } },
    },
    kept: keptAll,
    credits: () => credits,
    ...over,
  };
}
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await wait(20);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const log = () => root.querySelector('[role="log"]')?.textContent ?? "";
const TURN1 = "turnAAAA2222bbbb";
const TURN2 = "turnCCCC3333dddd";
const build = (turn: string, ask: string, fresh: boolean) => ({ turn, ask, session: "Spring launch", by: "Ana", fresh });

describe("Build together from Creative (Labs)", () => {
  it("serves the link only while the lab is on", async () => {
    const link = fakeLink();
    const model = gatedModel([]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(link, { model, settings: () => ({}) }) }), root); });
    expect(link.provided).toEqual([]);
  });

  it("builds a session's ask in a new app, then the next turn in the same app, and says how each went", async () => {
    const link = fakeLink();
    const model = gatedModel([reply("Packing list"), reply("Packing list for two")]);
    const hst = host(link, { model });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hst }), root); });
    expect(link.provided).toEqual(["work.together.builder"]);

    let answer: unknown;
    await act(async () => { answer = await link.call("build", build(TURN1, "A packing list with a checkbox per item", true)); });
    expect(answer).toEqual({ ok: true });
    await until(() => link.last()?.phase === "writing", "the writing phase");
    expect(link.last()?.turn).toBe(TURN1);
    // A second ask while the first one builds is refused.
    await act(async () => { answer = await link.call("build", build(TURN2, "Something else", true)); });
    expect(answer).toEqual({ ok: false, reason: "busy" });

    model.release();
    await until(() => link.last()?.phase === "done", "the first turn to be built");
    const done = link.last() as TogetherState;
    expect(done).toMatchObject({ v: 1, phase: "done", turn: TURN1, app: "Packing list" });
    expect(done.steps?.length).toBeGreaterThanOrEqual(2);
    expect(done.screen).toEqual([{ k: "heading", t: "Packing list" }, { k: "button", t: "Add item" }]);
    // The thread says where the ask came from; the model is asked the group's words.
    expect(log()).toContain("From Spring launch · Ana");
    expect(model.asked[0]).toContain("A packing list with a checkbox per item");
    // Only words leave Builder: no page source.
    expect(JSON.stringify(link.published)).not.toMatch(/<h1>|<button|doctype|localStorage/i);
    const project = (hst.kept.at(-1) as { project: string }).project;
    expect(typeof project).toBe("string");

    await act(async () => { answer = await link.call("build", build(TURN2, "Make it for two people", false)); });
    expect(answer).toEqual({ ok: true });
    model.release();
    await until(() => link.last()?.phase === "done" && link.last()?.turn === TURN2, "the second turn to be built");
    expect(link.last()?.screen?.[0]).toEqual({ k: "heading", t: "Packing list for two" });
    expect((hst.kept.at(-1) as { project: string }).project).toBe(project);
    expect((await hst.store.projects()).filter((p) => !p.id.startsWith("legacy:"))).toHaveLength(1);
  });

  it("stops the session's turn from the stage, and only that turn", async () => {
    const link = fakeLink();
    const model = gatedModel([reply("Packing list")]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(link, { model }) }), root); });
    await act(async () => { await link.call("build", build(TURN1, "A packing list", true)); });
    await until(() => link.last()?.phase === "writing", "the writing phase");
    let stopped: unknown;
    await act(async () => { stopped = await link.call("stop", { turn: TURN2 }); });
    expect(stopped).toEqual({ ok: false });
    await act(async () => { stopped = await link.call("stop", { turn: TURN1 }); });
    expect(stopped).toEqual({ ok: true });
    await until(() => link.last()?.phase === "stopped", "the stopped phase");
    await act(async () => { stopped = await link.call("stop", { turn: TURN1 }); });
    expect(stopped).toEqual({ ok: false });
  });

  it("closes the link when the lab goes off", async () => {
    const link = fakeLink();
    let on: ((s: Record<string, unknown>) => void) | null = null;
    const model = gatedModel([]);
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(link, { model, onSettings: (f) => { on = f; } }) }), root); });
    expect(link.provided).toEqual(["work.together.builder"]);
    await act(async () => { on?.({ labsTogether: false }); });
    expect(link.closed).toBe(1);
  });

  it("keeps who made the app when the session finishes it, says so on the working screen, and only with the lab on", async () => {
    const link = fakeLink();
    const model = gatedModel([reply("Packing list"), reply("Packing list for two")]);
    let on: ((s: Record<string, unknown>) => void) | null = null;
    const hst = host(link, { model, onSettings: (f) => { on = f; } });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hst }), root); });
    expect(link.opts?.version).toBe("1.1.0");
    expect(link.opts?.features).toEqual(["build", "stop", "credit"]);
    const credit = { turn: TURN1, names: ["Ana", "Kenji", "Jun"] };
    // Nothing built here yet: there is no app to keep it with.
    let answer: unknown;
    await act(async () => { answer = await link.call("credit", credit); });
    expect(answer).toEqual({ ok: false, reason: "refused" });

    await act(async () => { await link.call("build", build(TURN1, "A packing list", true)); });
    await until(() => link.last()?.phase === "writing", "the writing phase");
    // Never while a build runs.
    await act(async () => { answer = await link.call("credit", credit); });
    expect(answer).toEqual({ ok: false, reason: "busy" });
    model.release();
    await until(() => link.last()?.phase === "done", "the turn to be built");
    expect(root.querySelector(".bd-made-together")).toBeNull();

    // Strict: a credit that is not exactly { turn, names } is refused before Builder sees it.
    await act(async () => { answer = await link.call("credit", { ...credit, extra: 1 }); });
    expect(answer).toEqual({ ok: false, reason: "refused" });
    await act(async () => { answer = await link.call("credit", credit); });
    expect(answer).toEqual({ ok: true });
    const project = (hst.kept.at(-1) as { project: string }).project;
    expect(hst.credits()).toMatchObject({ v: 1, apps: { [project]: { turn: TURN1, names: ["Ana", "Kenji", "Jun"] } } });
    await until(() => root.querySelector(".bd-made-together") !== null, "the credit line");
    expect(root.querySelector(".bd-made-together")?.textContent).toBe("Made together by Ana, Kenji and Jun");

    // The lab off: the line goes, and a late credit is not kept.
    await act(async () => { on?.({ labsTogether: false }); });
    expect(root.querySelector(".bd-made-together")).toBeNull();
    await act(async () => { answer = await link.call("credit", { turn: TURN1, names: ["Someone"] }); });
    expect(answer).toEqual({ ok: false, reason: "off" });
    expect(hst.credits()).toMatchObject({ apps: { [project]: { names: ["Ana", "Kenji", "Jun"] } } });
    // On again: the kept credit is said again.
    await act(async () => { on?.({ labsTogether: true }); });
    await until(() => root.querySelector(".bd-made-together") !== null, "the credit line again");
  });

  it("serves 1.0's features when the host keeps no credits", async () => {
    const link = fakeLink();
    const hst = host(link, { model: gatedModel([]) });
    const { credits: _c, ...rest } = hst.together ?? { link: () => null, last: { get: async () => null, set: async () => {} } };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: { ...hst, together: rest } }), root); });
    expect(link.opts?.features).toEqual(["build", "stop"]);
  });

  it("keeps two sessions' apps apart: a change from the first goes to the first one's app", async () => {
    const link = fakeLink();
    const model = gatedModel([reply("Packing list"), reply("Guest list"), reply("Packing list for two")]);
    model.release(); model.release(); model.release();
    const hst = host(link, { model });
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hst }), root); });
    const send = async (turn: string, session: string, fresh: boolean) => {
      await act(async () => { await link.call("build", { ...build(turn, "Make it", fresh), session }); });
      await until(() => link.last()?.phase === "done" && link.last()?.turn === turn, `${turn} to be built`);
      await wait(20);
      return (hst.kept.at(-1) as { project: string }).project;
    };
    const first = await send(TURN1, "Spring launch", true);
    const second = await send(TURN2, "Garden party", true);
    expect(second).not.toBe(first);
    expect(await send("turnEEEE4444ffff", "Spring launch", false)).toBe(first);
  });

  it("tells a session that its turn stopped when Builder was closed in the middle of it", async () => {
    const link = fakeLink();
    let kept: unknown = { v: 1, sessions: [{ session: "Spring launch", turn: TURN1, at: Date.now() - 60_000 }] };
    const hst = host(link, { model: gatedModel([]) });
    hst.together = { ...(hst.together as NonNullable<typeof hst.together>), last: { get: async () => kept, set: async (v) => { kept = v; } } };
    await act(async () => { render(h(App, { initial: draftOf("focus"), host: hst }), root); });
    await until(() => link.last()?.phase === "stopped", "the stopped phase");
    expect(link.last()?.turn).toBe(TURN1);
    await wait(20);
    expect(kept).toMatchObject({ sessions: [{ turn: TURN1, end: "stopped" }] });
  });
});
