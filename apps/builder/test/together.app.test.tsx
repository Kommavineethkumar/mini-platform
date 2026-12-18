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

function host(link: ReturnType<typeof fakeLink>, over: Partial<Host> = {}): Host & { kept: unknown[] } {
  let kept: unknown = null;
  const keptAll: unknown[] = [];
  return {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    smoke: async () => smokePassed(), settings: () => ({ labsTogether: true }),
    together: { link: () => link, last: { get: async () => kept, set: async (v) => { kept = v; keptAll.push(v); } } },
    kept: keptAll,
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
});
