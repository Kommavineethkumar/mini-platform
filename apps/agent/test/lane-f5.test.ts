// F5 · agent foundations: files a run made (DC3), local time zone for what the agent schedules, a chat scoped to a real project,
// hand-offs that can only make a run stricter (RC4), pause / take over / hand back, and headless runs that can be paused.
import { describe, expect, it } from "vitest";
import { HeadlessControl, type RemoteCommand } from "../src/core/control";
import { addFile, fileRecord, splitFiles, writePath } from "../src/core/files";
import { parseLaunch, stricterMode } from "../src/core/launch";
import { runTurn } from "../src/core/loop";
import { MemoryEngine } from "../src/core/memory";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import worker from "../src/worker";
import { Controller } from "../src/ui/controller";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const notesCreate = action("notes.create.v1", "local", "notes");
const notesDelete = { ...action("notes.delete.v1", "destructive", "notes"), input: { type: "object", properties: { id: { type: "string" } } } };

describe("files a run made (DC3)", () => {
  it("records what a create action made, with the action that removes it again", () => {
    const rec = fileRecord(notesCreate, { text: "Milk and eggs\nmore" }, { id: "n_1", note: { id: "n_1" } }, [notesDelete], 5);
    expect(rec).toEqual({ action: "notes.create.v1", app: "dev.mini.notes", id: "n_1", title: "Milk and eggs", existed: false, deleteAction: "notes.delete.v1", at: 5 });
    // An app with no delete action: listed, left in place.
    const lone = fileRecord(notesCreate, { text: "x" }, { id: "n_2" }, [], 6);
    expect(lone!.deleteAction).toBeUndefined();
    expect(splitFiles([rec!, lone!])).toMatchObject({ removable: [{ id: "n_1" }], kept: [{ id: "n_2" }] });
    expect(fileRecord(action("notes.list.v1"), {}, { notes: [] }, [], 1)).toBeUndefined();
  });

  it("never offers to delete a file the run replaced, and remembers that across a second write", () => {
    const w = action("editor.write.v1", "local", "editor");
    expect(writePath("editor.write.v1", { path: "/a/b.md" })).toBe("/a/b.md");
    const replaced = fileRecord(w, { path: "/a/b.md", content: "x" }, { path: "/a/b.md", bytes: 1 }, [], 1, true)!;
    const fresh = fileRecord(w, { path: "/a/c.md", content: "x" }, { path: "/a/c.md", bytes: 1 }, [], 1, false)!;
    expect(replaced.existed).toBe(true);
    expect(fresh.existed).toBe(false);
    // Unknown (no way to check) counts as existing: never deleted on doubt.
    expect(fileRecord(w, { path: "/a/d.md" }, { path: "/a/d.md" }, [], 1)!.existed).toBe(true);
    // A path made by the run and then written again by it is still the run's.
    const twice = addFile(addFile(undefined, fresh), { ...fresh, existed: true });
    expect(twice).toHaveLength(1);
    expect(twice[0].existed).toBe(true); // the second write found it there: be careful
    expect(splitFiles([replaced, fresh]).removable).toEqual([]); // no delete action exists for paths
  });

  it("a run's ledger lists the notes it created and the files it wrote, with a check before and after each write", async () => {
    const write = action("editor.write.v1", "local", "editor");
    const read = action("editor.read.v1", "none", "editor");
    let wrote: string | undefined;
    const p = new FakePlatform({
      actions: [notesCreate, notesDelete, write, read],
      invoke: (a, input) => {
        if (a === "editor.read.v1" && wrote !== undefined) return { status: "ok", output: { content: wrote } };
        if (a === "editor.read.v1") throw Object.assign(new Error("No such file"), { code: "not_found" });
        if (a === "notes.create.v1") return { status: "ok", output: { id: "n_9", note: { id: "n_9" } } };
        wrote = (input as { content: string }).content;
        return { status: "ok", output: { path: (input as { path: string }).path, bytes: 3 } };
      },
      script: [
        [tool("t1", "notes__create__v1", { text: "Shopping" }), tool("t2", "editor__write__v1", { path: "/tmp/out.md", content: "abc" }), done("tool_use")],
        [text("Done."), done()],
      ],
    });
    const r = await runTurn(p, { text: "make things", options: opts() });
    expect(r.run.files).toMatchObject([{ action: "notes.create.v1", id: "n_9", existed: false, deleteAction: "notes.delete.v1" }, { action: "editor.write.v1", path: "/tmp/out.md", existed: false }]);
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.create.v1", "editor.read.v1", "editor.write.v1", "editor.read.v1"]);
    const store = new AgentStore(p.store);
    expect((await store.chatFiles(r.conversation.id)).files).toHaveLength(2);
  });
});

describe("the person's time zone for what the agent schedules", () => {
  const routine = { ...action("recipes.routine.create.v1", "local", "recipes"), input: { type: "object", properties: { label: { type: "string" }, tzOffsetMinutes: { type: "number" } } } };
  const run = (input: unknown, o: Record<string, unknown> = {}) => {
    const p = new FakePlatform({ actions: [routine], script: [[tool("t1", "recipes__routine__create__v1", input), done("tool_use")], [text("ok"), done()]] });
    return runTurn(p, { text: "remind me", options: opts(o) }).then(() => p.invocations[0].input as Record<string, unknown>);
  };
  it("fills in the device's offset when the model left it out, and leaves an explicit one alone", async () => {
    expect(await run({ label: "x" }, { tzOffsetMinutes: 330 })).toMatchObject({ tzOffsetMinutes: 330 });
    expect(await run({ label: "x", tzOffsetMinutes: -300 }, { tzOffsetMinutes: 330 })).toMatchObject({ tzOffsetMinutes: -300 });
    expect(await run({ label: "x" })).not.toHaveProperty("tzOffsetMinutes");
    expect(await run({ label: "x" }, { tzOffsetMinutes: 0 })).toMatchObject({ tzOffsetMinutes: 0 });
  });
  it("gives the zone's name too where it is taken, so the hour stays when the clocks change", async () => {
    const named = { ...routine, input: { type: "object", properties: { label: { type: "string" }, tzOffsetMinutes: { type: "number" }, timeZone: { type: "string" } } } };
    const call = async (input: unknown, act: typeof routine = named) => {
      const p = new FakePlatform({ actions: [act], script: [[tool("t1", act.id.replaceAll(".", "__"), input), done("tool_use")], [text("ok"), done()]] });
      await runTurn(p, { text: "go", options: opts({ tzOffsetMinutes: 60, timeZone: "Europe/Berlin" }) });
      return p.invocations[0].input as Record<string, unknown>;
    };
    expect(await call({ label: "x" })).toMatchObject({ tzOffsetMinutes: 60, timeZone: "Europe/Berlin" });
    expect(await call({ label: "x", timeZone: "Asia/Tokyo" })).toMatchObject({ timeZone: "Asia/Tokyo" });
    expect(await call({ label: "x", tzOffsetMinutes: -300 })).not.toHaveProperty("timeZone");
    expect(await call({ label: "x" }, routine)).not.toHaveProperty("timeZone");
    // A new name for a routine must not move it to another clock, or be refused because it has no time of day.
    expect(await call({ label: "x" }, { ...named, id: "recipes.routine.update.v1" })).toEqual({ label: "x" });
  });
  it("does not add it to actions that take no time zone", async () => {
    const p = new FakePlatform({ actions: [notesCreate], script: [[tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")], [text("ok"), done()]] });
    await runTurn(p, { text: "note", options: opts({ tzOffsetMinutes: 60 }) });
    expect(p.invocations[0].input).toEqual({ text: "a" });
  });
});

describe("a chat scoped to a real project", () => {
  it("dispatches in the pinned workspace without reading the foreground store, even for matching project ids", async () => {
    const p = new FakePlatform({ actions: [notesCreate], script: [[tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")], [text("ok"), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "Atlas", createdAt: 1, updatedAt: 1, items: [], history: [], projectId: "p_atlas", projectWorkspace: "ws_2" });
    const e = new MemoryEngine({ kv: p.store, now: () => 5 });
    expect((await e.save({ text: "Atlas deploys with release-9", scope: "project", pinned: true }, { workspace: "ws_1", project: "p_atlas" }, { author: "person" })).status).toBe("saved");
    await runTurn(p, { text: "How does Atlas deploy?", conversationId: "c1", options: opts({ context: { workspace: "ws_1", project: "p_atlas" } }) });
    expect(p.contexts[0]).toEqual({ workspace: "ws_2", project: "p_atlas" });
    expect(JSON.stringify(p.requests)).not.toContain("release-9");
  });

  it("uses the pinned project's actions and memory when the workspace matches", async () => {
    const p = new FakePlatform({ actions: [notesCreate], script: [[tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")], [text("ok"), done()]] });
    const store = new AgentStore(p.store);
    await store.saveConversation({ id: "c1", title: "Atlas", createdAt: 1, updatedAt: 1, items: [], history: [], project: "Atlas", projectId: "p_atlas", projectWorkspace: "ws_2" });
    const e = new MemoryEngine({ kv: p.store, now: () => 5 });
    await e.save({ text: "Atlas deploys with release-9", scope: "project" }, { project: "p_atlas" }, { author: "person" });
    await e.save({ text: "Borealis deploys with trunk", scope: "project" }, { project: "p_other" }, { author: "person" });
    const r = await runTurn(p, { text: "How does Atlas deploy?", conversationId: "c1", options: opts({ context: { workspace: "ws_2", project: "p_view" } }) });
    expect(p.contexts[0]).toEqual({ workspace: "ws_2", project: "p_atlas" });
    // A project's facts are in the one-pager (system prompt); what matches the message beyond it rides with the message.
    const sent = JSON.stringify([p.requests[0].system, p.requests[0].messages]);
    expect(sent).toContain("release-9");
    expect(sent).not.toContain("trunk");
    // What this run learns about the project is saved in the project.
    await e.save({ text: "Atlas freezes on Thursdays", scope: "project" }, { project: "p_atlas" }, { author: "agent", runId: r.run.id });
    expect((await e.items({ project: "p_atlas" })).filter((i) => i.type !== "episode").length).toBe(2);
    expect((await e.items({ project: "p_other" })).length).toBe(1);
    // A chat with no project keeps the view's context and makes no override.
    const q = new FakePlatform({ actions: [notesCreate], script: [[tool("t1", "notes__create__v1", { text: "a" }), done("tool_use")], [text("ok"), done()]] });
    await runTurn(q, { text: "x", options: opts() });
    expect(q.contexts[0]).toBeUndefined();
  });
});

describe("hand-offs can only make a run stricter (RC4)", () => {
  it("reads the mode and recipe from the params and takes the stricter of the two modes", () => {
    expect(parseLaunch({ prompt: "p", send: true, source: "recipes", recipe: "daily-brief", mode: "read" })).toMatchObject({ mode: "read", recipe: "daily-brief", send: true });
    expect(parseLaunch({ prompt: "p", mode: "root" }).mode).toBeUndefined();
    expect(parseLaunch({ prompt: "p", recipe: "has space/../x" }).recipe).toBeUndefined();
    expect(stricterMode("full", "read")).toBe("read");
    expect(stricterMode("ask", "full")).toBe("ask");
    expect(stricterMode("read", "full")).toBe("read");
    expect(stricterMode("ask", undefined)).toBe("ask");
  });
});

// ---------------------------------------------------------------- pause, take over, hand back

describe("headless control", () => {
  it("pauses at a checkpoint when asked from outside, resumes, stops, and gives up when the action's time is nearly out", async () => {
    let state: { stop?: unknown; ctl?: { cmd?: string; at?: number } } = {};
    let stopped = 0;
    let t = 1000;
    const ctl = new HeadlessControl(async () => state, () => stopped++, { deadline: 5000, sleep: async (ms) => void (t += ms), now: () => t, pollMs: 1000 });
    await ctl.poll();
    expect(ctl.paused).toBe(false);
    state = { ctl: { cmd: "pause", at: 10 } };
    await ctl.poll();
    expect(ctl.paused).toBe(true);
    // Resumed from outside while it waits.
    const waiting = ctl.whenResumed();
    state = { ctl: { cmd: "resume", at: 11 } };
    await waiting;
    expect(ctl.paused).toBe(false);
    // The same command is not applied twice.
    await ctl.poll();
    expect(ctl.paused).toBe(false);
    // Past the deadline it stops instead of waiting for the host to kill it.
    state = { ctl: { cmd: "pause", at: 12 } };
    await ctl.poll();
    await ctl.whenResumed();
    expect(ctl.timedOut).toBe(true);
    expect(stopped).toBe(1);
    // Take over and hand back.
    const c2 = new HeadlessControl(async () => state, () => stopped++);
    state = { ctl: { cmd: "takeover", at: 20 } };
    await c2.poll();
    expect(c2).toMatchObject({ paused: true, takenOver: true });
    state = { ctl: { cmd: "handback", at: 21 } };
    await c2.poll();
    expect(c2).toMatchObject({ paused: false, takenOver: false });
    state = { stop: Date.now() };
    await c2.poll();
    expect(stopped).toBe(2);
  });

  function ctxFor(kv: Map<string, unknown>, onModel: (n: number) => void | Promise<void>) {
    let n = 0;
    return {
      actor: { kind: "external" as const, agentId: "cli", name: "cli" },
      context: { workspace: "local:w" },
      settings: { defaultMode: "full", memory: false },
      log() {},
      async invoke() {
        throw new Error("no");
      },
      async cap(cap: string, op: string, args: any = {}) {
        if (cap === "storage.kv" && op === "get") return { value: kv.has(args.key) ? JSON.parse(JSON.stringify(kv.get(args.key))) : undefined };
        if (cap === "storage.kv" && op === "set") return void kv.set(args.key, JSON.parse(JSON.stringify(args.value)));
        if (cap === "storage.kv" && op === "delete") return void kv.delete(args.key);
        if (cap === "model" && op === "complete") {
          await onModel(n);
          return n++ === 0
            ? [{ type: "tool_use", id: "t1", name: "notes__create__v1", input: { text: "milk" } }, { type: "done", stopReason: "tool_use", usage: { inputTokens: 5, outputTokens: 5 } }]
            : [{ type: "text", text: "All done." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 5 } }];
        }
        if (cap === "actions.invoke" && op === "list") return { actions: [action("notes.create.v1", "local")] };
        if (cap === "actions.invoke" && op === "invoke") return { status: "ok", output: { id: "n_1" }, invocation: "i" };
        if (cap === "actions.invoke" && (op === "endTask" || op === "skills")) return {};
        if (cap === "notify") return {};
        throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
      },
    };
  }
  const runId = (kv: Map<string, unknown>) => [...kv.keys()].find((k) => k.startsWith("run:"))!.slice(4);

  it("a headless run holds at its next step when paused through agent.run.pause.v1, reports pausing then paused, and carries on when resumed", async () => {
    const kv = new Map<string, unknown>();
    const answers: unknown[] = [];
    const ctx = ctxFor(kv, async (n) => {
      if (n !== 0) return;
      // While the first model call is in flight, another app asks the run to pause; later it asks it to resume.
      answers.push(await worker["agent.run.pause.v1"]({ task: runId(kv) }, ctxFor(kv, () => {}) as never));
      setTimeout(async () => {
        answers.push({ status: (kv.get(`run:${runId(kv)}`) as { paused?: boolean }).paused });
        answers.push(await worker["agent.run.pause.v1"]({ task: runId(kv), resume: true }, ctxFor(kv, () => {}) as never));
      }, 400);
    });
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctx as never);
    expect(out).toMatchObject({ status: "done", text: "All done." });
    expect(answers[0]).toMatchObject({ requested: true, paused: false, pausing: true, headless: true });
    expect(answers[1]).toEqual({ status: true }); // the record says paused only once it really held
    expect(answers[2]).toMatchObject({ requested: true, paused: false });
  }, 10_000);

  it("a headless run can be stopped through agent.run.cancel.v1 and says it was", async () => {
    const kv = new Map<string, unknown>();
    const ctx = ctxFor(kv, async (n) => {
      if (n === 0) await worker["agent.run.cancel.v1"]({ task: runId(kv) }, ctxFor(kv, () => {}) as never);
    });
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctx as never);
    expect(out.status).toBe("stopped");
  }, 10_000);

  it("agent.run.get.v1 gives the status and, once finished, the text of the answer (V1)", async () => {
    const kv = new Map<string, unknown>();
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctxFor(kv, () => {}) as never);
    const got = await worker["agent.run.get.v1"]({ task: out.runId }, ctxFor(kv, () => {}) as never);
    expect(got).toMatchObject({ runId: out.runId, status: "done", text: "All done.", steps: 1 });
    await expect(worker["agent.run.get.v1"]({ task: "nope" }, ctxFor(kv, () => {}) as never)).rejects.toMatchObject({ code: "not_found" });
  });

  it("agent.run.get.v1 with card: true adds the run's card for the phone, and only then (labs.runcard)", async () => {
    const kv = new Map<string, unknown>();
    const out = await worker["agent.ask.v1"]({ prompt: "add milk" }, ctxFor(kv, () => {}) as never);
    const plain = await worker["agent.run.get.v1"]({ task: out.runId }, ctxFor(kv, () => {}) as never);
    expect(plain).not.toHaveProperty("card");
    const got = await worker["agent.run.get.v1"]({ task: out.runId, card: true }, ctxFor(kv, () => {}) as never);
    expect(got.card).toMatchObject({ from: "none", steps: [], current: -1, done: 1, total: 1, waiting: false });
    expect(typeof got.card?.title).toBe("string");
  });
});

describe("pausing and taking over in the Tasks view", () => {
  function stub(beforeSwap?: (key: string, replacement: unknown) => Promise<void>) {
    const kv = new MemoryKv();
    const opened: unknown[] = [];
    const mini = {
      context: { workspace: "local:w" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => kv.set(k, v), delete: async (k: string) => kv.delete?.(k) },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      cap: async (c: string, op: string, args?: { key: string; value?: unknown; expected?: { value?: unknown }; replacement?: { value?: unknown } }) => {
        if (c === "storage.kv" && args) {
          if (op === "get") return { value: await kv.get(args.key) };
          if (op === "set") return kv.set(args.key, args.value);
          if (op === "compareExchange") {
            if (!beforeSwap) throw Object.assign(new Error("No such operation."), { code: "not_found" });
            await beforeSwap(args.key, args.replacement?.value);
            return { swapped: await kv.compareExchange(args.key, args.expected?.value, args.replacement?.value) };
          }
        }
        return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
      },
      capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: (o: unknown) => void opened.push(o) },
      invoke: async () => ({ status: "ok", output: {} }),
    };
    return { mini, kv, opened };
  }
  async function make(beforeSwap?: Parameters<typeof stub>[0]) {
    const s = stub(beforeSwap);
    const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    const store = new AgentStore(s.kv);
    await store.saveConversation({ id: "c1", title: "Job", createdAt: 1, updatedAt: 1, items: [], history: [] });
    await store.saveRun({ id: "r1", conversationId: "c1", title: "Job", prompt: "p", status: "running", startedAt: Date.now(), mode: "ask", research: false, maxSteps: 5, steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "worker", tabId: "tab_7" } as never, true);
    await c.loadTasks();
    return { c, ...s, store };
  }

  it("is 'pausing' until the run really holds, then 'paused'; resume puts it back", async () => {
    const { c, kv } = await make();
    await c.requestPause("r1");
    expect(c.state.tasks.pausing).toEqual(["r1"]);
    expect(c.state.tasks.runs.find((r) => r.id === "r1")!.paused).toBeUndefined();
    expect(await kv.get(`ctl:r1`)).toMatchObject({ cmd: "pause" });
    // The run reports that it holds (its saved record says so).
    c["onEvent"]({ type: "run", run: { id: "r1", paused: true } as never });
    expect(c.state.tasks.pausing).toEqual([]);
    expect(c.state.tasks.runs.find((r) => r.id === "r1")!.paused).toBe(true);
    await c.requestResume("r1");
    expect(await kv.get(`ctl:r1`)).toMatchObject({ cmd: "resume" });
    expect(c.state.tasks.runs.find((r) => r.id === "r1")!.paused).toBeUndefined();
    // A pause that was asked for and never reached is dropped once the run ends.
    await c.requestPause("r1");
    const run = (await new AgentStore(kv).getRun("r1"))!;
    await new AgentStore(kv).saveRun({ ...run, status: "done" }, true);
    await c.loadTasks();
    expect(c.state.tasks.pausing).toEqual([]);
  });

  it("take over pauses the run, opens its chat and brings its browser tab to the front; hand back lets it carry on", async () => {
    const { c, kv, opened } = await make();
    await c.takeOver("r1", "c1");
    expect(await kv.get("ctl:r1")).toMatchObject({ cmd: "takeover" });
    expect(c.state.tasks.runs.find((r) => r.id === "r1")).toMatchObject({ takenOver: true });
    expect(c.state.conv?.id).toBe("c1");
    expect(opened).toEqual([{ app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: "tab_7" } }]);
    await c.handBack("r1");
    expect(await kv.get("ctl:r1")).toMatchObject({ cmd: "handback" });
    expect(c.state.tasks.runs.find((r) => r.id === "r1")!.takenOver).toBeUndefined();
  });
  it.each(["pause", "resume", "takeover", "handback"] as const)("keeps a teammate's acknowledged steer when Tasks sends %s", async cmd => {
    const { c, kv, mini } = await make(async () => {});
    const ctx = { cap: mini.cap, context: mini.context, settings: mini.settings };
    const steer = await worker["agent.run.steer.v1"]({ task: "r1", id: "st_one", text: "Keep the newer draft." }, ctx as never);
    expect(steer).toMatchObject({ steered: true, id: "st_one", headless: true });
    const send = { pause: () => c.requestPause("r1"), resume: () => c.requestResume("r1"),
      takeover: () => c.takeOver("r1", "c1"), handback: () => c.handBack("r1") }[cmd];
    try {
      await send();
      expect(await kv.get(K.ctl("r1"))).toMatchObject({ cmd });
      const owner = new HeadlessControl(async () => ({ ctl: await kv.get<RemoteCommand>(K.ctl("r1")) }), () => {});
      await owner.poll();
      await owner.poll();
      expect(owner.takeSteers()).toEqual([{ id: "st_one", text: "Keep the newer draft." }]);
      expect(owner.paused).toBe(cmd === "pause" || cmd === "takeover");
    } finally { c.dispose(); }
  });

  it("does not clobber a steering message arriving during a Tasks pause write", async () => {
    let signalStart!: () => void, release!: () => void;
    const observed = new Promise<void>(resolve => { signalStart = resolve; });
    const blocked = new Promise<void>(resolve => { release = resolve; });
    let pauseWrites = 0;
    const { c, kv, mini } = await make(async (key, replacement) => {
      if (key !== K.ctl("r1") || (replacement as RemoteCommand | undefined)?.cmd !== "pause") return;
      if (++pauseWrites === 1) { signalStart(); await blocked; }
    });
    const ctx = { cap: mini.cap, context: mini.context, settings: mini.settings };
    const pending = c.requestPause("r1");
    try {
      await Promise.race([observed, pending]);
      expect(pauseWrites).toBe(1);
      expect(await worker["agent.run.steer.v1"]({ task: "r1", id: "st_race", text: "Use only the agreed figures." }, ctx as never))
        .toMatchObject({ steered: true });
      release();
      await pending;
      expect(pauseWrites).toBe(2);
      const owner = new HeadlessControl(async () => ({ ctl: await kv.get<RemoteCommand>(K.ctl("r1")) }), () => {});
      await owner.poll();
      await owner.poll();
      expect(owner.paused).toBe(true);
      expect(owner.takeSteers()).toEqual([{ id: "st_race", text: "Use only the agreed figures." }]);
    } finally { release(); await pending; c.dispose(); }
  });

});

describe("deleting a chat forgets what only it taught and removes what it made (DC3)", () => {
  async function scenario() {
    const kv = new MemoryKv();
    const invoked: { action: string; input: unknown }[] = [];
    const mini = {
      context: { workspace: "local:w" }, settings: {}, on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => kv.set(k, v), delete: async (k: string) => kv.delete?.(k) },
      model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
      // Chat deletion fails closed without compare-and-swap, so the host stub provides it like the real storage.kv does.
      cap: async (c: string, op: string, arg?: any) => {
        if (c === "storage.kv" && op === "compareExchange") {
          const expected = arg.expected.present ? arg.expected.value : undefined;
          const replacement = arg.replacement.present ? arg.replacement.value : undefined;
          return { swapped: await kv.compareExchange(arg.key, expected, replacement) };
        }
        return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
      },
      capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView() {} },
      invoke: async (action: string, input: unknown) => (invoked.push({ action, input }), { status: "ok", output: { deleted: true } }),
    };
    // A chat in which the agent made a note, learned two things and finished a task; another chat taught one of them too.
    const p = new FakePlatform({
      actions: [notesCreate, notesDelete, { ...action("agent.memory.remember.v1", "local", "agent"), appId: "dev.mini.agent" }],
      invoke: (a) => (a === "notes.create.v1" ? { status: "ok", output: { id: "n_9" } } : { status: "ok", output: { ok: true } }),
      script: [[tool("t1", "notes__create__v1", { text: "Trip plan" }), done("tool_use")], [text("Made the note."), done()]],
    });
    p.store = kv;
    const r = await runTurn(p, { text: "plan my trip", options: opts() });
    const chat = r.conversation.id;
    const e = new MemoryEngine({ kv, now: () => 1000 });
    const ctx = { workspace: "local:w", chatId: chat };
    await e.save({ text: "The trip is to Lisbon" }, ctx, { author: "agent", runId: r.run.id, chatId: chat });
    await e.save({ text: "Prefers window seats" }, ctx, { author: "agent", runId: r.run.id, chatId: chat });
    await e.save({ text: "Prefers window seats" }, { workspace: "local:w", chatId: "other" }, { author: "agent", runId: "run_x", chatId: "other" });
    await e.save({ text: "Budget is 2000 euros" }, ctx, { author: "person", chatId: chat });
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load({ openLast: false });
    return { c, kv, invoked, chat, e, run: r.run };
  }

  it("shows what it would take, then forgets what only this chat taught, purges its task records and removes the files the person chose to remove", async () => {
    const { c, kv, invoked, chat, e } = await scenario();
    const pre = await c.deletePreview(chat);
    expect(pre.learned.map((i) => i.text).sort()).toEqual(["plan my trip", "The trip is to Lisbon"].sort());
    expect(pre.removable).toEqual([{ title: "Trip plan", app: "dev.mini.notes" }]);
    expect(pre.kept).toEqual([]);

    const out = await c.remove(chat, { forgetMemory: true, deleteFiles: true });
    expect(out).toMatchObject({ forgotten: 2, filesDeleted: 1, filesAsked: 0, filesKept: 0 });
    expect(invoked).toEqual([{ action: "notes.delete.v1", input: { id: "n_9" } }]);
    const left = (await e.items({ workspace: "local:w", chatId: "z" }, { all: true })).map((i) => i.text).sort();
    expect(left).toEqual(["Budget is 2000 euros", "Prefers window seats"]); // the person's note and what another chat also taught
    expect([...kv.data.keys()].filter((k) => k.includes(chat))).toEqual([]);
    expect(JSON.stringify([...kv.data.values()])).not.toContain("Lisbon");
    expect(c.state.convs.find((x) => x.id === chat)).toBeUndefined();
  });

  it("leaves the files alone unless asked, and keeps the memory when the person says so", async () => {
    const { c, invoked, chat, e } = await scenario();
    const out = await c.remove(chat, { forgetMemory: false });
    expect(out).toMatchObject({ forgotten: 0, filesDeleted: 0, filesKept: 1 });
    expect(invoked).toEqual([]);
    expect((await e.items({ workspace: "local:w", chatId: "z" })).map((i) => i.text)).toContain("The trip is to Lisbon");
  });
});
