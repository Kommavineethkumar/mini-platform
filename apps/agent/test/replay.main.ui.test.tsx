// @vitest-environment happy-dom
// Consolidated Agent Replay test suite (apps, capital, ghost, inverse, kept-before, kept, leash).
import { snapshotLabel } from "../src/core/replay";
import { keptCopies, letGoBeforeScope, letGoCopies, letGoCopiesBefore, letGoScope, sizeText, undoLetGo, undoLetGoAll, type CopyHost } from "../src/core/replay-copies";
import { canGhost, ghostRewind, ghostShownText } from "../src/core/replay-ghost";
import { LEASH_BEFORE, LEASH_TASKS_MAX, leashHeadline, leashLedgerParams, leashOpenLabel, leashSub, reportRewound, rewoundBodies, stepsOfApps, stepsOfFiles } from "../src/core/replay-leash";
import { appName, stepUndo, worldAt, worldSteps } from "../src/core/replay-world";
import { rewindFiles } from "../src/core/rewind-files";
import { contentHash } from "../src/core/snapshots";
import type { Conversation, FileSnapshot, KvStore, ModelMessage, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { GoBackDialog } from "../src/ui/GoBack";
import { ReplayApps, appLines } from "../src/ui/ReplayApps";
import { ReplayKept, type KeptSource } from "../src/ui/ReplayKept";
import { ReplayWorld } from "../src/ui/ReplayWorld";
import { Controller } from "../src/ui/controller";
import { pickMore } from "./headerMore";
import type { LeashRewoundBody } from "@mini/types";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStainCardEnv, must, replayUser as user, replayRunItem as runItem, replayTool as tool, replayRun as run, replaySnap as snap, STAIN_INIT as init, replaySettle as settle, settleUntil } from "./replayHarness";

const CAPITAL = join(dirname(fileURLToPath(import.meta.url)), "../../capital");
const capital = (await import(/* @vite-ignore */ join(CAPITAL, "src/worker.ts"))).default as Record<string, (input: Record<string, unknown>, ctx: unknown) => Promise<unknown>>;

const env = useStainCardEnv();
describe("Replay · apps", () => {
  const write = (id: string, path: string, o: Partial<Step> = {}) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path }, ...o });
  const store = () => ({ get: async () => undefined, set: async () => { throw new Error("the world view wrote to the store"); } });

  // Turn 1 reads a page and makes b.ts; turn 2 rewrites a.ts and sends a mail; turn 3 rewrites a.ts, adds a calendar event
  // with no kept copy, and tries a mail that was refused.
  const runs: Record<string, Run> = {
    r1: run("r1", [tool("m", "model.x", { kind: "model", title: "Thinking" }), tool("p", "browser.read.v1", { title: "Read the invoice page", risk: "read" }), write("w1", "src/b.ts")]),
    r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
    r3: run("r3", [
      write("w1", "src/a.ts"),
      tool("c1", "calendar.add.v1", { title: "Add Pay Northwind on Friday", risk: "write_local" }),
      tool("s2", "mail.send.v1", { title: "Send mail to Lee", risk: "send_publish", status: "denied" }),
    ]),
  };
  const conv = (): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
      { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
      { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20)] },
    ],
  });

  describe("Replay: what each step left behind", () => {
    it("marks each step by whether what it did can be taken back, and names its app", () => {
      expect(worldSteps(conv(), runs).map((s) => [s.id, s.app, s.undo])).toEqual([
        ["r1:p", "browser", "read"],
        ["r1:w1", "editor", "back"],
        ["r2:w1", "editor", "back"],
        ["r2:s1", "mail", "outside"],
        ["r3:w1", "editor", "back"],
        ["r3:c1", "calendar", "uncopied"],
        ["r3:s2", "mail", "none"],
      ]);
    });

    it("gives no mark to a step that did nothing that counts", () => {
      const ok = { status: "ok", kind: "tool" } as const;
      expect(stepUndo({ ...ok, risk: "write_local", simulated: true }, 1, false)).toBe("none");
      expect(stepUndo({ ...ok, risk: "send_publish", status: "error" }, 0, false)).toBe("none");
      expect(stepUndo({ ...ok, virtual: "delegate" }, 0, false)).toBe("none");
      expect(stepUndo({ ...ok }, 0, false)).toBe("none");
      expect(stepUndo({ ...ok, risk: "destructive" }, 0, false)).toBe("uncopied");
      expect(stepUndo({ ...ok, risk: "destructive" }, 2, false)).toBe("back");
      expect(stepUndo({ ...ok, risk: "write_external" }, 0, true)).toBe("outside");
      expect(stepUndo({ status: "ok", kind: "agent", risk: "write_local" }, 0, true)).toBe("outside");
    });

    it("names apps plainly", () => {
      expect(appName("mail")).toBe("Mail");
      expect(appName("dev.mini.notes")).toBe("Notes");
      expect(appName("local_agent")).toBe("A local agent");
      expect(appName("my_ledger-app")).toBe("My ledger app");
      expect(appName("")).toBe("Another app");
    });
  });

  describe("Replay: the world as one box per app", () => {
    it("boxes only the apps the chat changed, marked when something there changed after the cut", async () => {
      const w = await worldAt(store(), conv(), runs, { turn: 1 });
      expect(w.apps.map((a) => [a.key, a.name, a.differs])).toEqual([["editor", "Editor", true], ["mail", "Mail", true], ["calendar", "Calendar", true]]);
      expect(w.readOnly).toEqual(["Browser"]);
      const [editor, mail, calendar] = [must(w.apps[0], "editor"), must(w.apps[1], "mail"), must(w.apps[2], "calendar")];
      expect(editor.files.map((f) => f.label).sort()).toEqual(["src/a.ts", "src/b.ts"]);
      expect(appLines(editor)).toEqual([
        { text: "src/a.ts: changed later", later: true },
        { text: "src/b.ts: as it is now", later: false },
      ]);
      expect(appLines(mail)).toEqual([{ text: "After this point: Send mail to Dana. It left Mini, so no rewind takes it back.", later: true }]);
      expect(appLines(calendar)).toEqual([{ text: "After this point: Add Pay Northwind on Friday, with no copy kept. It stays as it is.", later: true }]);
    });

    it("follows a picked step, and at the end of the chat no box is marked", async () => {
      const mid = await worldAt(store(), conv(), runs, { turn: 2, step: "r2:s1" });
      const mail = must(mid.apps.find((a) => a.key === "mail"), "mail");
      expect(appLines(mail)).toEqual([{ text: "Send mail to Dana: done, and it can't be taken back", later: false }]);
      expect(mail.differs).toBe(false);
      expect(must(mid.apps.find((a) => a.key === "editor"), "editor").differs).toBe(true);

      const end = await worldAt(store(), conv(), runs, { turn: 3 });
      expect(end.apps.every((a) => !a.differs)).toBe(true);
      expect(appLines(must(end.apps.find((a) => a.key === "calendar"), "calendar"))).toEqual([{ text: "Add Pay Northwind on Friday: no copy kept", later: false }]);
    });

    it("a chat that only changed notes shows one box", async () => {
      const c: Conversation = {
        ...conv(), items: [user("m1", "Tag it"), runItem("i1", "rn")],
        checkpoints: [{ id: "cp", runId: "rn", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [{ action: "notes.update.v1", app: "dev.mini.notes", id: "n1", existed: true, beforeContent: "a", afterContent: "a #paid", at: 3 }] }],
      };
      const r = { rn: run("rn", [tool("u", "notes.update.v1", { title: "Tag the note", risk: "write_local", input: { id: "n1" } })]) };
      const w = await worldAt(store(), c, r, { turn: 1 });
      expect(w.apps.map((a) => a.name)).toEqual(["Notes"]);
      expect(w.readOnly).toEqual([]);
    });
  });

  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };

  describe("Replay: the boxes and marks in the world view", () => {
    it("draws a box per changed app with its lines, names read-only apps, and has nothing to press", async () => {
      const w = await worldAt(store(), conv(), runs, { turn: 1 });
      await act(() => render(<ReplayApps at={w} />, env.root));
      const boxes = [...env.root.querySelectorAll<HTMLElement>(".ag-replay-app")];
      expect(boxes.map((b) => b.querySelector("b")?.textContent)).toEqual(["Editor", "Mail", "Calendar"]);
      expect(boxes.every((b) => b.hasAttribute("data-differs"))).toBe(true);
      expect(boxes[0]?.getAttribute("aria-labelledby")).toBe("ag-replay-app-0");
      expect(boxes[0]?.textContent).toContain("Changes after this point");
      expect(boxes[1]?.textContent).toContain("After this point: Send mail to Dana. It left Mini, so no rewind takes it back.");
      expect(env.root.textContent).toContain("Only read: Browser.");
      expect(env.root.querySelector("#ag-replay-apps-h")?.textContent).toBe("Apps this chat changed");
      expect(env.root.querySelectorAll("button, input, a")).toHaveLength(0);

      const end = await worldAt(store(), conv(), runs, { turn: 3 });
      await act(() => render(<ReplayApps at={end} />, env.root));
      expect([...env.root.querySelectorAll(".ag-replay-app")].some((b) => b.hasAttribute("data-differs"))).toBe(false);
      expect(env.root.textContent).not.toContain("Changes after this point");

      await act(() => render(<ReplayApps at={{ apps: [], readOnly: [] }} />, env.root));
      expect(env.root.innerHTML).toBe("");
    });

    it("puts the boxes in the world view and a mark beside each step, leaving the step's own button as it was", async () => {
      const c = conv();
      const calls: unknown[] = [];
      const src = { replayWorld: (cv: Conversation, cut: { turn: number; step?: string }) => { calls.push(cut); return worldAt(store(), cv, runs, cut); } };
      await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} />, env.root));
      for (let i = 0; i < 50 && !env.root.querySelector(".ag-replay-app"); i++) await settle();
      expect([...env.root.querySelectorAll(".ag-replay-app b")].map((b) => b.textContent)).toEqual(["Editor", "Mail", "Calendar"]);
      const rows = [...env.root.querySelectorAll<HTMLElement>(".ag-replay-world-step")].map((b) => [b.textContent, must(b.closest("li"), "step row").querySelector(".ag-replay-world-mark")?.textContent ?? ""]);
      expect(rows).toEqual([
        ["1Read the invoice page", "Read only"],
        ["1Edit src/b.ts · changed src/b.ts", "Can be taken back"],
        ["2Edit src/a.ts · changed src/a.ts", "Can be taken back"],
        ["2Send mail to Dana · done outside Mini", "Can't be taken back"],
        ["3Edit src/a.ts · changed src/a.ts", "Can be taken back"],
        ["3Add Pay Northwind on Friday", "No copy kept"],
        ["3Send mail to Lee · not allowed", ""],
      ]);
      // Only the world was read; the marks and boxes ask for nothing more.
      expect(calls).toEqual([{ turn: 3 }]);
    });
  });
});

describe("Replay · capital", () => {
  type Answer = Record<string, unknown> & { hour?: { id: string; updatedAt: string } };

  // The real Capital worker, loaded at run time from its own app (not compiled with this app's settings).
  const manifest = JSON.parse(readFileSync(join(CAPITAL, "manifest.json"), "utf8")) as { actions: { id: string; title: string; sideEffect: string }[] };
  const ACTIONS = manifest.actions.map((a) => ({ id: a.id, appId: "dev.mini.capital", appName: "Capital", title: a.title, sideEffect: a.sideEffect }));

  /** Capital as installed in the workspace "test", with its own storage. */
  function capitalApp() {
    const rows = new Map<string, unknown>();
    const ctx = {
      actor: { kind: "user" }, context: { workspace: "test" }, settings: {}, log() {},
      invoke: async () => { throw new Error("unexpected invoke"); },
      async cap(capability: string, op: string, args: { key: string; prefix: string; value: unknown; expectedWorkspace?: string }) {
        if (capability !== "storage.kv") throw new Error("unexpected capability");
        if (op.endsWith("Guarded") && args.expectedWorkspace !== ctx.context.workspace) throw new Error("workspace changed");
        switch (op.replace(/Guarded$/, "")) {
          case "get": return { value: structuredClone(rows.get(args.key) ?? null) };
          case "set": rows.set(args.key, structuredClone(args.value)); return {};
          case "delete": rows.delete(args.key); return {};
          case "list": return { keys: [...rows.keys()].filter((k) => k.startsWith(args.prefix)) };
          default: throw new Error("unexpected operation");
        }
      },
    };
    const run = async (action: string, input: Record<string, unknown>) => {
      const h = capital[action];
      if (!h) throw new Error(`unknown action ${action}`);
      return (await h(input, ctx)) as Answer;
    };
    const hours = () => [...rows.entries()].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, unknown>);
    return { run, hours };
  }

  function stub(settings: Record<string, unknown>, app: ReturnType<typeof capitalApp>) {
    const data = new Map<string, unknown>();
    const calls: [string, Record<string, unknown>][] = [];
    const invoke = async (action: string, input: Record<string, unknown>) => {
      calls.push([action, input]);
      // The host runs the app's worker; a worker's refusal comes back as an error.
      return { status: "ok", output: await app.run(action, input), invocation: `inv_${calls.length}` };
    };
    const mini = {
      context: { workspace: "test" }, settings,
      on() { return () => {}; },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") { const arg = raw as { action: string; input: Record<string, unknown> }; return invoke(arg.action, arg.input); }
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    return { mini, calls };
  }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const history: ModelMessage[] = [
    { role: "user", content: "Hello" }, { role: "assistant", content: [{ type: "text", text: "Hi." }] },
    { role: "user", content: "Plan my afternoon" }, { role: "assistant", content: [{ type: "text", text: "Planned." }] },
  ];
  const chat = (): Conversation => ({
    id: "conv_1", title: "Plan", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Plan my afternoon"), runItem("i2", "r1")],
    history, lastRunId: "r1", lastStatus: "done",
    checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Plan my afternoon”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
  });

  const PLAN = { intention: "Write the Q3 summary", category: "Learning", workMode: "agent", date: "2026-12-12", startTime: "14:00" };

  /** A chat whose second turn planned an hour in Capital, through the real worker, with the answer it gave kept on the step. */
  async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
    const app = capitalApp();
    const planned = await app.run("capital.hour.plan.v1", PLAN);
    const s = stub(settings, app);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    await c.store.saveRun(run("r0"));
    await c.store.saveRun(run("r1", [tool("h1", "capital.hour.plan.v1", { title: "Plan Write the Q3 summary at 14:00", risk: "write_local", input: PLAN, output: planned })]));
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, app, planned, ...s };
  }

  const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, env.root)); };
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const marks = () => [...(world()?.querySelectorAll(".ag-replay-world-mark") ?? [])].map((m) => m.textContent?.trim());
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  const TITLE = "Plan Write the Q3 summary at 14:00";
  const openAtStep = async () => {
    await pickMore("Replay");
    await settleUntil(() => steps().some((s) => s.textContent?.includes(TITLE)));
    await click(steps().find((s) => s.textContent?.includes(TITLE)));
    await settleUntil(() => !!inPanel("Take back this step"));
  };

  describe("Replay: a planned hour comes back off the calendar through Capital", () => {
    it("marks the step, checks first, takes the hour off on the second press, and Undo puts it back", async () => {
      const { c, app, planned, calls } = await setup();
      expect(app.hours()).toHaveLength(1);
      await show(c);
      await pickMore("Replay");
      await settleUntil(() => steps().some((s) => s.textContent?.includes(TITLE)));
      expect(marks()).toEqual(["Its app can take it back"]);
      await click(steps().find((s) => s.textContent?.includes(TITLE)));
      await settleUntil(() => !!inPanel("Take back this step"));
      expect(panel()?.textContent).toContain("No copy was kept, but Capital named its own way back.");

      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      expect(panel()?.textContent).toContain("Capital takes it back with its own action, Delete one planned hour: Take “Write the Q3 summary” at 14:00 on 2026-12-12 off the plan.");
      // The check only read.
      expect(calls).toEqual([]);
      expect(app.hours()).toHaveLength(1);

      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Capital."));
      expect(calls).toEqual([["capital.hour.delete.v1", { id: planned.hour?.id, expectedUpdatedAt: planned.hour?.updatedAt, expectedWorkspace: "test" }]]);
      expect(app.hours()).toHaveLength(0);
      expect(must(c.state.conv).fileNotes).toEqual(["The person took back these steps of yours through their apps: “Plan Write the Q3 summary at 14:00” in turn 2 (Capital)."]);

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
      expect(panel()?.textContent).toContain("Undone through Capital: Put “Write the Q3 summary” at 14:00 on 2026-12-12 back on the plan.");
      expect(calls.at(-1)?.[0]).toBe("capital.hour.restore.v1");
      expect(app.hours()).toEqual([expect.objectContaining({ id: planned.hour?.id, intention: "Write the Q3 summary", startTime: "14:00", status: "planned" })]);
      expect(must(c.state.conv).fileNotes).toBeUndefined();
    });

    it("leaves an hour closed since as it is, and says why", async () => {
      const { c, app, planned } = await setup();
      await app.run("capital.hour.close.v1", { id: planned.hour?.id, actualActivity: "Wrote it", score: 4, focus: 4, energy: "High", interruptions: 0 });
      await show(c);
      await openAtStep();
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
      expect(panel()?.textContent).toContain("That changed since, so it was left as it is.");
      expect(app.hours()).toEqual([expect.objectContaining({ status: "completed", actualActivity: "Wrote it" })]);
    });

    it("offers nothing with Replay off", async () => {
      const { c, calls, app } = await setup({});
      expect(await c.replayInverseCheck(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(await c.replayInverseRun(must(c.state.conv), "r1:h1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(calls).toEqual([]);
      expect(app.hours()).toHaveLength(1);
    });
  });

});

describe("Replay · ghost", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });

  // Turn 1 changes nothing; turn 2 rewrites src/a.ts ("v1" → "v2"), makes src/new.ts and changes a note kept by id.
  const runs = (): Run[] => [
    run("r1"),
    run("r2", [write("w1", "src/a.ts"), write("w2", "src/new.ts"), tool("n1", "notes.update.v1", { title: "Edit the plan", risk: "write_local", input: { id: "n1" } })]),
  ];
  const history: ModelMessage[] = [
    { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
    { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
    history, lastRunId: "r2", lastStatus: "done",
    checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [
      snap("src/a.ts", "v1\n", "v2\n", 10),
      snap("src/new.ts", undefined, "made\n", 11),
      { action: "notes.update.v1", app: "dev.mini.notes", id: "n1", existed: true, beforeContent: "plan 1", afterContent: "plan 2", at: 12 },
    ] }],
    ...o,
  });
  const runMap = () => Object.fromEntries(runs().map((r) => [r.id, r]));
  const store = () => ({ get: async () => undefined, set: async () => { throw new Error("the ghost wrote to the store"); } });

  /** A disk reader whose Editor holds `files`: only reads get through; anything else fails the test. */
  function disk(files: Record<string, string>, opts: { unreadable?: boolean } = {}) {
    const calls: string[] = [];
    return {
      calls,
      store: store(),
      listTools: async () => [{ id: "editor.read.v1" }, { id: "notes.get.v1" }] as never,
      invoke: async (action: string, input: { path?: string }, _task: string, mode?: string) => {
        calls.push(`${action}:${mode}`);
        if (!/\.(read|get)\.v1$/.test(action)) throw new Error(`wrote with ${action}`);
        if (opts.unreadable) return { status: "denied", error: { code: "forbidden", message: "no" } } as never;
        return input.path && input.path in files ? { status: "ok", output: { content: files[input.path] } } as never : { status: "denied", error: { code: "not_found", message: "gone" } } as never;
      },
    };
  }

  describe("Replay: what a rewind would do, as a review for the Editor", () => {
    it("diffs the file on disk now against the file as it was then, reading only", async () => {
      const c = chat();
      const at = await worldAt(store(), c, runMap(), { turn: 1 });
      const a = must(at.files.find((f) => f.label === "src/a.ts"));
      expect(a.path).toBe("src/a.ts");
      expect(canGhost(a)).toBe(true);
      const d = disk({ "src/a.ts": "v2\nedited by hand\n" });
      const g = await ghostRewind(d, c, at, a, { context: { workspace: "ws" } });
      if (!g.ok) throw new Error(g.reason);
      expect(g.base).toBe("disk");
      expect(g.review).toMatchObject({ kind: "rewind", where: "after turn 1", path: "src/a.ts", runId: "r1", workspace: "ws" });
      expect(g.review.id).toMatch(/^rewind:conv_1:[0-9a-f]{16}$/);
      expect(g.review.diff).toContain("-edited by hand");
      expect(g.review.diff).toContain("-v2");
      expect(g.review.diff).toContain("+v1");
      expect(d.calls).toEqual(["editor.read.v1:read"]);
      expect(ghostShownText(g, false)).toBe("Shown beside in the Editor: back to how it was after turn 1, 1 line added, 2 lines removed, from the file on disk now. Nothing was changed.");
      // Another disk gives another id, so the Editor never refuses it as a different review under the same id.
      const g2 = await ghostRewind(disk({ "src/a.ts": "v2\n" }), c, at, a);
      expect(g2.ok && g2.review.id).not.toBe(g.review.id);
    });

    it("shows a file made later as removed, and one gone from disk as made again", async () => {
      const c = chat();
      const at = await worldAt(store(), c, runMap(), { turn: 1 });
      const made = must(at.files.find((f) => f.label === "src/new.ts"));
      const g = await ghostRewind(disk({ "src/new.ts": "made\n" }), c, at, made);
      expect(g.ok && g.review.diff).toContain("-made");
      const a = must(at.files.find((f) => f.label === "src/a.ts"));
      const gone = await ghostRewind(disk({}), c, at, a);
      if (!gone.ok) throw new Error(gone.reason);
      expect(gone.base).toBe("missing");
      expect(gone.review.diff).toContain("+v1");
      expect(ghostShownText(gone, true)).toContain("Already shown beside in the Editor");
      expect(ghostShownText(gone, true)).toContain("from nothing on disk now");
    });

    it("falls back to how the chat left it when the disk can't be read, and says so", async () => {
      const c = chat();
      const at = await worldAt(store(), c, runMap(), { turn: 1 });
      const a = must(at.files.find((f) => f.label === "src/a.ts"));
      const g = await ghostRewind(disk({}, { unreadable: true }), c, at, a);
      if (!g.ok) throw new Error(g.reason);
      expect(g.base).toBe("left");
      expect(g.review.diff).toContain("-v2");
      expect(ghostShownText(g, false)).toContain("from how the chat left it, because Mini could not read it now");
    });

    it("shows nothing when a rewind would change nothing, and offers nothing for a note kept by id", async () => {
      const c = chat();
      const end = await worldAt(store(), c, runMap(), { turn: 2 });
      const a = must(end.files.find((f) => f.label === "src/a.ts"));
      const same = await ghostRewind(disk({ "src/a.ts": "v2\n" }), c, end, a);
      expect(same).toEqual({ ok: false, same: true, reason: "On disk it is already as it was then, so a rewind changes nothing here." });
      const note = must(end.files.find((f) => f.app.endsWith("notes")));
      expect(note.path).toBeUndefined();
      expect(canGhost(note)).toBe(false);
      expect((await ghostRewind(disk({}), c, end, note)).ok).toBe(false);
    });
  });

  // ---------------------------------------------------------------- end to end, through the controller and the Chat

  const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }, { id: "editor.open.v1", appId: "dev.mini.editor" }];
  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const files = new Map<string, string>();
    const calls: [string, Record<string, unknown>][] = [];
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const invoke = async (action: string, input: Record<string, unknown>) => {
      calls.push([action, input]);
      const path = input.path as string;
      if (action === "editor.read.v1") return files.has(path) ? { status: "ok", output: { content: files.get(path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
      if (action === "editor.open.v1") return { status: "ok", output: { opened: true, path, review: "shown" } };
      if (action === "editor.write.v1") { files.set(path, input.content as string); return { status: "ok", output: {} }; }
      return { status: "ok", output: {} };
    };
    const mini = {
      context: { workspace: "test" }, settings,
      on(ev: string, cb: (v: unknown) => void) {
        let set = listeners.get(ev);
        if (!set) { set = new Set(); listeners.set(ev, set); }
        set.add(cb);
        return () => must(listeners.get(ev), "listeners").delete(cb);
      },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as KvSwap;
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") { const arg = raw as { action: string; input: Record<string, unknown> }; return invoke(arg.action, arg.input); }
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    return { mini, files, calls };
  }

  async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
    const s = stub(settings);
    s.files.set("src/a.ts", "v2\n");
    s.files.set("src/new.ts", "made\n");
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const key = async (el: Element | null | undefined, k: string) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const slider = () => env.root.querySelector<HTMLElement>('.ag-replay-scrub [role="slider"]');
  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const fileRow = (label: string) => [...(world()?.querySelectorAll<HTMLElement>(".ag-replay-world-file") ?? [])].find((li) => li.querySelector(".p")?.textContent === label);
  const ghostIn = (label: string) => fileRow(label)?.querySelector<HTMLElement>(".ag-replay-world-ghost");
  const ghostButton = (label: string) => [...(ghostIn(label)?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes("Show beside in the Editor"));

  describe("Replay: Show beside in the Editor", () => {
    it("asks the Editor to show, read only, what rewinding to the point would do, and writes nothing", async () => {
      const { c, files, calls } = await setup();
      files.set("src/a.ts", "v2\nedited by hand\n");
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!slider() && !!world()?.querySelector(".ag-replay-world-file"));
      await key(slider(), "Home");
      await settleUntil(() => heading().includes("after turn 1"));
      // A note kept by id has no Editor to show it in.
      expect(fileRow("notes/n1")).toBeTruthy();
      expect(ghostIn("notes/n1")).toBeFalsy();
      const press = ghostButton("src/a.ts");
      expect(press?.getAttribute("aria-describedby")).toBeTruthy();
      await click(press);
      await settleUntil(() => !!ghostIn("src/a.ts")?.textContent?.includes("Shown beside"));
      const open = calls.filter(([a]) => a === "editor.open.v1");
      expect(open).toHaveLength(1);
      const review = must(open[0])[1].review as Record<string, unknown>;
      expect(review).toMatchObject({ kind: "rewind", where: "after turn 1", path: "src/a.ts", workspace: "test" });
      expect(review.diff).toContain("-edited by hand");
      expect(review.diff).toContain("+v1");
      expect(ghostIn("src/a.ts")?.textContent).toContain("Shown beside in the Editor: back to how it was after turn 1");
      // Only reads and the Editor's read-only open: no write anywhere, and the files are as they were.
      expect(calls.map(([a]) => a).filter((a) => a !== "editor.read.v1" && a !== "editor.open.v1")).toEqual([]);
      expect(files.get("src/a.ts")).toBe("v2\nedited by hand\n");
      expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
    });

    it("says a rewind would change nothing at the end of the chat, and sends nothing", async () => {
      const { c, calls } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!slider() && !!ghostButton("src/a.ts"));
      expect(heading()).toContain("after turn 2");
      await click(ghostButton("src/a.ts"));
      await settleUntil(() => !!ghostIn("src/a.ts")?.textContent?.includes("changes nothing"));
      expect(ghostIn("src/a.ts")?.textContent).toContain("On disk it is already as it was then, so a rewind changes nothing here.");
      expect(calls.some(([a]) => a === "editor.open.v1")).toBe(false);
    });

    it("refuses with the lab off and sends nothing", async () => {
      const { c, calls } = await setup({ labsReplay: false });
      const r = await c.replayGhost(must(c.state.conv, "conv"), "src/a.ts", { turn: 1 });
      expect(r).toEqual({ ok: false, error: "Replay is off." });
      expect(calls.some(([a]) => a === "editor.open.v1")).toBe(false);
    });

    it("says why when the Editor is not there", async () => {
      const { c, mini } = await setup();
      const base = mini.invoke;
      mini.invoke = async (action: string, input: Record<string, unknown>) => (action === "editor.open.v1" ? { status: "denied", error: { code: "not_found", message: "no app" } } : base(action, input));
      const r = await c.replayGhost(must(c.state.conv, "conv"), "src/a.ts", { turn: 1 });
      expect(r).toEqual({ ok: false, error: "The Editor isn't installed, so the change can't be reviewed there." });
    });
  });
});

describe("Replay · inverse", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
  interface NoteInput { id: string; expectedUpdatedAt?: number }
  interface InvokeArg { action: string; input: NoteInput }

  const ACTIONS = [
    { id: "notes.get.v1", appId: "dev.mini.notes", appName: "Notes", title: "Get a note", sideEffect: "none" },
    { id: "notes.delete.v1", appId: "dev.mini.notes", appName: "Notes", title: "Move a note to Trash", sideEffect: "destructive" },
    { id: "notes.restore.v1", appId: "dev.mini.notes", appName: "Notes", title: "Take a note out of Trash", sideEffect: "local" },
    { id: "notes.share.v1", appId: "dev.mini.notes", appName: "Notes", title: "Share a note", sideEffect: "external" },
  ];

  /** A shell whose Notes holds one note, "Standup", in Trash (the run moved it there). */
  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const note = { id: "n1", text: "Standup", updatedAt: 5, trashed: true };
    const calls: [string, unknown][] = [];
    const invoke = async (action: string, input: NoteInput) => {
      if (action === "notes.restore.v1") {
        calls.push([action, input]);
        if (!note.trashed) return { status: "ok", output: { note: { id: note.id }, restored: false } };
        note.trashed = false;
        return { status: "ok", output: { note: { id: note.id }, restored: true, undo: { action: "notes.delete.v1", input: { id: note.id, expectedUpdatedAt: note.updatedAt }, title: "Move “Standup” back to Trash" } } };
      }
      if (action === "notes.delete.v1") {
        calls.push([action, input]);
        if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== note.updatedAt) return { status: "denied", error: { code: "invalid_input", message: "That note changed since, so it was left as it is." } };
        note.trashed = true;
        return { status: "ok", output: { deleted: true, undo: { action: "notes.restore.v1", input: { id: note.id }, title: "Take “Standup” out of Trash" } } };
      }
      if (action !== "notes.get.v1") calls.push([action, input]);
      return { status: "ok", output: {} };
    };
    const mini = {
      context: { workspace: "test" }, settings,
      on() { return () => {}; },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as KvSwap;
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") { const arg = raw as InvokeArg; return invoke(arg.action, arg.input); }
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    return { mini, note, calls };
  }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const history: ModelMessage[] = [
    { role: "user", content: "Hello" }, { role: "assistant", content: [{ type: "text", text: "Hi." }] },
    { role: "user", content: "Tidy my notes" }, { role: "assistant", content: [{ type: "text", text: "Tidied." }] },
  ];
  const trashed = { deleted: true, undo: { action: "notes.restore.v1", input: { id: "n1" }, title: "Take “Standup” out of Trash" } };
  // r1, the second turn, moved "Standup" to Trash (no file copy kept, but Notes named its way back) and pinned another note (no way back).
  const runs = (o: { output?: unknown } = {}) => [
    run("r0"),
    run("r1", [
      tool("d1", "notes.delete.v1", { title: "Move Standup to Trash", risk: "destructive", input: { id: "n1" }, output: o.output ?? trashed }),
      tool("p1", "notes.update.v1", { title: "Pin Groceries", risk: "write_local", input: { id: "n2", pinned: true }, output: { note: { id: "n2" } } }),
    ]),
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Notes", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Hello"), runItem("i1", "r0"), user("m2", "Tidy my notes"), runItem("i2", "r1")],
    history, lastRunId: "r1", lastStatus: "done",
    checkpoints: [{ id: "cp_1", runId: "r1", label: "Before “Tidy my notes”", itemCount: 3, historyLength: 2, createdAt: 2, files: [] }],
    ...o,
  });

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[] } = {}) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const show = async (c: Controller) => { await act(() => render(<Chat c={c} />, env.root)); };
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };

  const world = () => env.root.querySelector<HTMLElement>(".ag-replay-world");
  const heading = () => world()?.querySelector("#ag-replay-world-h")?.textContent ?? "";
  const steps = () => [...(world()?.querySelectorAll<HTMLButtonElement>(".ag-replay-world-step") ?? [])];
  const marks = () => [...(world()?.querySelectorAll(".ag-replay-world-mark") ?? [])].map((m) => m.textContent?.trim());
  const panel = () => world()?.querySelector<HTMLElement>(".ag-replay-inverse");
  const inPanel = (text: string) => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text));
  /** Opens Replay, at the last turn, where r1's steps are. */
  const open = async () => {
    await pickMore("Replay");
    await settleUntil(() => steps().some((s) => s.textContent?.includes("Move Standup to Trash")));
  };
  const pickStep = async (title: string) => {
    await click(steps().find((s) => s.textContent?.includes(title)));
    await settleUntil(() => heading().includes(title));
  };

  describe("Replay: take back a step through its app", () => {
    it("marks the step, checks first, runs the app's own way back on the second press, and Undo runs its answer's", async () => {
      const { c, note, calls } = await setup();
      await show(c);
      await open();
      // Notes named a way back for the move to Trash; the pin has none, so it stays "No copy kept".
      expect(marks()).toEqual(["Its app can take it back", "No copy kept"]);
      expect(world()?.textContent).toContain("Move Standup to Trash: no copy kept. Notes can take it back from its step.");

      await pickStep("Move Standup to Trash");
      expect(world()?.querySelector(".ag-replay-takeback:not(.ag-replay-inverse)")).toBeFalsy();
      const start = inPanel("Take back this step");
      expect(start).toBeTruthy();
      expect(panel()?.textContent).toContain("No copy was kept, but Notes named its own way back.");
      await click(start);
      await settleUntil(() => !!inPanel("Take it back"));
      expect(panel()?.tagName).toBe("FIELDSET");
      expect(panel()?.textContent).toContain("Notes takes it back with its own action, Take a note out of Trash: Take “Standup” out of Trash.");
      expect(document.activeElement).toBe(inPanel("Take it back"));
      // The check only read.
      expect(calls).toEqual([]);
      expect(note.trashed).toBe(true);

      await click(inPanel("Take it back"));
      await settleUntil(() => !!panel()?.textContent?.includes("Taken back by Notes."));
      expect(calls).toEqual([["notes.restore.v1", { id: "n1" }]]);
      expect(note.trashed).toBe(false);
      // The chat is untouched.
      expect(must(c.state.conv, "conv").items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
      // The agent is told with the next message, by the step's title, turn and app only (core/replay-tell.ts).
      expect(c.state.conv?.fileNotes).toEqual(["The person took back these steps of yours through their apps: “Move Standup to Trash” in turn 2 (Notes)."]);
      expect(document.activeElement).toBe(inPanel("Undo"));

      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
      expect(panel()?.textContent).toContain("Undone through Notes: Move “Standup” back to Trash.");
      expect(calls.at(-1)).toEqual(["notes.delete.v1", { id: "n1", expectedUpdatedAt: 5 }]);
      expect(note.trashed).toBe(true);
      // Undone exactly: nothing is left to tell the agent.
      expect(c.state.conv?.fileNotes).toBeUndefined();
      await click(inPanel("Done"));
      await settleUntil(() => !!inPanel("Take back this step"));
    });

    it("Cancel runs nothing, and the app's refusal is shown and nothing else is tried", async () => {
      const { c, calls, note } = await setup();
      await show(c);
      await open();
      await pickStep("Move Standup to Trash");
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Cancel"));
      await click(inPanel("Cancel"));
      await settleUntil(() => !!inPanel("Take back this step"));
      expect(calls).toEqual([]);

      // Taken back once, then Undo finds the note edited since: Notes refuses and the note stays out of Trash.
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      await click(inPanel("Take it back"));
      await settleUntil(() => !!inPanel("Undo"));
      note.updatedAt = 9;
      await click(inPanel("Undo"));
      await settleUntil(() => !!panel()?.querySelector('[role="alert"]'));
      expect(panel()?.textContent).toContain("That note changed since, so it was left as it is.");
      expect(note.trashed).toBe(false);
    });

    it("retires an old app take-back on Cancel and starts fresh take-back and Undo only once", async () => {
      const { c, calls, note } = await setup();
      const takeBack = vi.spyOn(c, "replayInverseRun");
      const undo = vi.spyOn(c, "replayInverseUndo");
      await show(c);
      await open();
      await pickStep("Move Standup to Trash");
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      const old = must(inPanel("Take it back"), "old review");
      const cancel = must(inPanel("Cancel"), "Cancel");
      await act(() => { cancel.click(); old.click(); });
      expect(takeBack).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
      expect(note.trashed).toBe(true);
      await click(inPanel("Take back this step"));
      await settleUntil(() => !!inPanel("Take it back"));
      const fresh = must(inPanel("Take it back"), "fresh review");
      await act(() => { fresh.click(); fresh.click(); });
      expect(takeBack).toHaveBeenCalledTimes(1);
      await settleUntil(() => !!inPanel("Undo"));
      expect(note.trashed).toBe(false);
      const putBack = must(inPanel("Undo"), "Undo");
      await act(() => { putBack.click(); putBack.click(); });
      expect(undo).toHaveBeenCalledTimes(1);
      await settleUntil(() => !!panel()?.textContent?.includes("Undone"));
      expect(note.trashed).toBe(true);
      expect(calls).toEqual([["notes.restore.v1", { id: "n1" }], ["notes.delete.v1", { id: "n1", expectedUpdatedAt: 5 }]]);
    });

    it("offers nothing for a way back that belongs to another app, and refuses one that sends data out", async () => {
      const other = await setup(undefined, { runs: runs({ output: { deleted: true, undo: { action: "mail.send.v1", input: { to: "a@b.c" } } } }) });
      await show(other.c);
      await open();
      expect(marks()).toEqual(["No copy kept", "No copy kept"]);
      await pickStep("Move Standup to Trash");
      expect(panel()).toBeFalsy();
      const conv = must(other.c.state.conv, "conv");
      expect(await other.c.replayInverseCheck(conv, "r1:d1")).toEqual({ ok: false, reason: "Notes gave no way to take this step back." });

      const out = await setup(undefined, { runs: runs({ output: { deleted: true, undo: { action: "notes.share.v1", input: { id: "n1" } } } }) });
      expect(await out.c.replayInverseRun(must(out.c.state.conv, "conv"), "r1:d1")).toEqual({ ok: false, reason: "That way back would send data out of Mini, so it is not offered." });
      expect(out.calls).toEqual([]);
    });

    it("is refused by the controller when Replay is off or a run is going", async () => {
      const off = await setup({});
      const conv = must(off.c.state.conv, "conv");
      expect(await off.c.replayInverseCheck(conv, "r1:d1")).toEqual({ ok: false, reason: "Replay is off." });
      expect(await off.c.replayInverseRun(conv, "r1:d1")).toEqual({ ok: false, reason: "Replay is off." });
      const on = await setup();
      on.c.state.sessions[must(on.c.state.conv, "conv").id] = { running: true } as never;
      expect(await on.c.replayInverseRun(must(on.c.state.conv, "conv"), "r1:d1")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
      expect(on.calls).toEqual([]);
      expect(on.note.trashed).toBe(true);
    });
  });
});

describe("Replay · kept-before", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });

  // Turn 1 rewrites src/a.ts; turn 2 rewrites it again (copies out of band) and makes src/new.ts; turn 3 rewrites src/b.ts.
  const SNAPS: Record<string, string> = { "snap:r2:1:before": "v1\n", "snap:r2:1:after": "v2\n", "snap:r2:2:after": "made\n", "snap:r3:1:before": "b0\n" };
  const cp1 = (): FileSnapshot[] => [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v0\n", afterContent: "v1\n", afterSha256: "h1", at: 10 }];
  const cp2 = (): FileSnapshot[] => [
    { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, contentRef: "snap:r2:1:before", afterRef: "snap:r2:1:after", sha256: "h1", afterSha256: "h2", size: 3, at: 20 },
    { action: "editor.write.v1", app: "dev.mini.editor", path: "src/new.ts", existed: false, afterRef: "snap:r2:2:after", afterContent: "made\n", afterSha256: "h3", at: 21 },
  ];
  const cp3 = (): FileSnapshot[] => [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, contentRef: "snap:r3:1:before", afterContent: "b1\n", sha256: "hb0", afterSha256: "hb1", at: 30 }];
  const runs = (): Run[] => [run("r1", [write("w0", "src/a.ts")]), run("r2", [write("w1", "src/a.ts"), write("w2", "src/new.ts")]), run("r3", [write("w3", "src/b.ts")])];
  const history: ModelMessage[] = [
    { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
    { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
    { role: "user", content: "Fix b" }, { role: "assistant", content: [{ type: "text", text: "Fixed." }] },
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Fix b"), runItem("i3", "r3")],
    history, lastRunId: "r3", lastStatus: "done",
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "Before “Start the doc”", itemCount: 1, historyLength: 0, createdAt: 1, files: cp1() },
      { id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: cp2() },
      { id: "cp_3", runId: "r3", label: "Before “Fix b”", itemCount: 5, historyLength: 4, createdAt: 3, files: cp3() },
    ],
    ...o,
  });
  const undoR2 = { itemId: "m2", branchId: "b2", parentBranchId: "b1", hadBranches: false, itemCount: 2, runIds: ["r2"], text: "Rewrite it", at: 3 };

  function memStore(seed: Record<string, string> = SNAPS) {
    const data = new Map<string, unknown>(Object.entries(seed));
    const store: KvStore = { get: async <T,>(k: string) => data.get(k) as T | undefined, set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
    return { data, store };
  }
  function host(conv: Conversation, store: KvStore): CopyHost & { conv: () => Conversation } {
    let cur = structuredClone(conv);
    return {
      store,
      conv: () => cur,
      edit: async (fn) => {
        const next = structuredClone(cur);
        if (fn(next) === false) return cur;
        cur = next;
        return cur;
      },
    };
  }

  describe("Replay: let go of everything before a turn", () => {
    it("says first what every earlier run's copies cost, reading only", async () => {
      const { data, store } = memStore();
      const r = await letGoBeforeScope(store, chat(), 3);
      if (!r.ok) throw new Error(r.reason);
      expect(r.scope.runs.map((x) => x.checkpointId)).toEqual(["cp_1", "cp_2"]);
      expect(r.scope).toMatchObject({ before: 3, copies: 5, lost: ["src/a.ts"], made: ["src/new.ts"], kept: [] });
      expect(Object.fromEntries(data)).toEqual(SNAPS);
      expect(await letGoBeforeScope(store, chat(), 1)).toEqual({ ok: false, reason: "Pick a turn after the first." });
      expect(await letGoBeforeScope(store, chat(), 4)).toEqual({ ok: false, reason: "Pick a turn after the first." });
      const two = await letGoBeforeScope(store, chat(), 2);
      expect(two.ok && two.scope.runs.map((x) => x.checkpointId)).toEqual(["cp_1"]);
    });

    it("leaves out and names a run Undo rewind still needs", async () => {
      const { store } = memStore();
      const r = await letGoBeforeScope(store, chat({ replayUndo: undoR2 }), 3);
      if (!r.ok) throw new Error(r.reason);
      expect(r.scope.runs.map((x) => x.checkpointId)).toEqual(["cp_1"]);
      expect(r.scope.kept).toEqual([{ turn: 2, reason: "Undo rewind still needs these copies." }]);
      const h = host(chat({ replayUndo: { ...undoR2, runIds: ["r1", "r2"] } }), store);
      expect(await letGoBeforeScope(store, h.conv(), 3)).toEqual({ ok: false, reason: "Nothing can be let go from before turn 3: Undo rewind still needs those copies." });
    });

    it("lets go of every earlier run's copies in one change, keeps the later turn's, and Undo puts all of them back", async () => {
      const { data, store } = memStore();
      const h = host(chat(), store);
      const r = await letGoCopiesBefore(h, chat(), 3, ["cp_2", "cp_1"], 99);
      if (!r.ok) throw new Error(r.reason);
      expect(r.done).toMatchObject({ before: 3, copies: 5 });
      expect(r.done.undos.map((u) => [u.checkpointId, u.turn])).toEqual([["cp_1", 1], ["cp_2", 2]]);
      const cps = must(h.conv().checkpoints);
      expect(cps.slice(0, 2).every((cp) => cp.files.every((f) => f.letGoAt === 99 && !f.contentRef && !f.afterRef && f.beforeContent === undefined && f.afterContent === undefined))).toBe(true);
      expect(cps[2]?.files).toEqual(cp3());
      expect([...data.keys()]).toEqual(["snap:r3:1:before"]);
      expect(h.conv().items.length).toBe(6);
      const k = await keptCopies(store, h.conv());
      expect(k.runs.map((x) => [x.checkpointId, x.copies])).toEqual([["cp_1", 0], ["cp_2", 0], ["cp_3", 2]]);

      expect(await undoLetGoAll(h, r.done.undos)).toEqual({ ok: true });
      expect(h.conv().checkpoints?.map((cp) => cp.files)).toEqual([cp1(), cp2(), cp3()]);
      expect(Object.fromEntries(data)).toEqual(SNAPS);
    });

    it("refuses when the runs are not the ones the person was shown", async () => {
      const { data, store } = memStore();
      const h = host(chat(), store);
      expect(await letGoCopiesBefore(h, chat(), 3, ["cp_1"], 99)).toEqual({ ok: false, reason: "What is kept changed since it was checked. Look again." });
      expect(Object.fromEntries(data)).toEqual(SNAPS);
      expect(h.conv().checkpoints?.map((cp) => cp.files)).toEqual([cp1(), cp2(), cp3()]);
    });

    it("is all or nothing: a stale run lets nothing go, and an Undo with one checkpoint gone puts nothing back", async () => {
      const { data, store } = memStore();
      const h = host(chat(), store);
      const stale = chat();
      must(must(stale.checkpoints?.[1]).files[0]).at = 19;
      expect(await letGoCopiesBefore(h, stale, 3, ["cp_1", "cp_2"], 99)).toEqual({ ok: false, reason: "Some of these copies changed since they were read. Look again." });
      expect(Object.fromEntries(data)).toEqual(SNAPS);
      expect(h.conv().checkpoints?.[0]?.files).toEqual(cp1());

      const r = await letGoCopiesBefore(h, chat(), 3, ["cp_1", "cp_2"], 99);
      if (!r.ok) throw new Error(r.reason);
      await h.edit((c) => { c.checkpoints = must(c.checkpoints).filter((x) => x.id !== "cp_2"); });
      expect(await undoLetGoAll(h, r.done.undos)).toEqual({ ok: false, reason: "A run's checkpoint is no longer kept, so these copies can't come back." });
      // cp_1 was not put back either, and the texts written back were taken out again.
      expect(h.conv().checkpoints?.[0]?.files.every((f) => f.letGoAt === 99)).toBe(true);
      expect([...data.keys()]).toEqual(["snap:r3:1:before"]);
    });
  });

  // ---------------------------------------------------------------- end to end, through the controller and the Chat

  const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];
  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const calls: string[] = [];
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const invoke = async (action: string) => { calls.push(action); return { status: "ok", output: {} }; };
    const mini = {
      context: { workspace: "test" }, settings,
      on(ev: string, cb: (v: unknown) => void) {
        let set = listeners.get(ev);
        if (!set) { set = new Set(); listeners.set(ev, set); }
        set.add(cb);
        return () => must(listeners.get(ev), "listeners").delete(cb);
      },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as KvSwap;
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") return invoke((raw as { action: string }).action);
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    return { mini, data, calls };
  }

  async function setup(settings: Record<string, unknown> = { labsReplay: true }) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    for (const [k, v] of Object.entries(SNAPS)) s.data.set(k, v);
    await c.store.saveConversation(chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const kept = () => env.root.querySelector<HTMLElement>(".ag-replay-kept");
  const keptText = () => kept()?.textContent ?? "";
  const snapsLeft = (data: Map<string, unknown>) => [...data.keys()].filter((k) => k.startsWith("snap:")).sort();

  async function openKept(c: Controller) {
    await act(() => render(<Chat c={c} />, env.root));
    await pickMore("Replay");
    await settleUntil(() => !!btn("Show what this chat keeps"));
  }

  describe("Replay: everything before a turn, in the world view", () => {
    it("checks on a press, lets go on a second, and Undo outlasts closing Replay until another message", async () => {
      const { c, data, calls } = await setup();
      await openKept(c);
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!btn("Let go of everything before turn 3…"));
      // The picker offers turn 2 on and turn 3, the last.
      const sel = must(kept()?.querySelector<HTMLSelectElement>(".ag-replay-kept-before select"));
      expect([...sel.options].map((o) => o.textContent)).toEqual(["turn 2 on", "turn 3, the last"]);
      expect(sel.value).toBe("3");

      await click(btn("Let go of everything before turn 3…"));
      await settleUntil(() => keptText().includes("Let go of every copy from before turn 3?"));
      expect(keptText()).toContain("from 2 runs. Copies from turn 3 on stay.");
      expect(keptText()).toContain("src/a.ts: a rewind to before turn 3 could no longer put it back.");
      expect(keptText()).toContain("src/new.ts: a rewind still removes it, since a run made it.");
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

      await click(btn("Let go of 5 copies"));
      await settleUntil(() => keptText().includes("freed"));
      expect(keptText()).toContain("Let go of 5 copies from before turn 3,");
      expect(keptText()).toContain("Undo keeps them again until you send another message or close the Agent.");
      expect(snapsLeft(data)).toEqual(["snap:r3:1:before"]);
      expect(must(c.state.conv).checkpoints?.[2]?.files).toEqual(cp3());

      // Close the view entirely and open it again: Undo is still offered.
      await act(() => render(null, env.root));
      await openKept(c);
      await settleUntil(() => keptText().includes("freed"));
      expect(keptText()).toContain("Let go of 5 copies from before turn 3,");
      btn("Undo")?.focus();
      await click(btn("Undo"));
      await settleUntil(() => keptText().includes("kept again"));
      expect(keptText()).toContain("The copies from before turn 3 are kept again.");
      // Undo is gone: the keyboard is on the button beside it, not on the page.
      await settleUntil(() => document.activeElement === btn("Show what this chat keeps"));
      expect(document.activeElement).toBe(btn("Show what this chat keeps"));
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(must(c.state.conv).checkpoints?.map((cp) => cp.files)).toEqual([cp1(), cp2(), cp3()]);
      expect(c.replayLetGoHeld(must(c.state.conv))).toBeUndefined();
      expect(calls).toEqual([]);
    });

    it("drops the held Undo once another message is in the chat or for another chat", async () => {
      const { c } = await setup();
      const r = await c.replayLetGoBefore(must(c.state.conv), 2, ["cp_1"]);
      if (!r.ok) throw new Error(r.reason);
      const conv = must(c.state.conv);
      expect(c.replayLetGoHeld(conv)?.before).toBe(2);
      expect(c.replayLetGoHeld({ ...conv, items: [...conv.items, user("m4", "More")] })).toBeUndefined();
      expect(c.replayLetGoHeld({ ...conv, id: "conv_2" })).toBeUndefined();
    });

    it("Cancel lets nothing go, and a one-run let-go's Undo also outlasts the view", async () => {
      const { c, data } = await setup();
      await openKept(c);
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!btn("Let go of everything before turn 3…"));
      await click(btn("Let go of everything before turn 3…"));
      await settleUntil(() => !!btn("Cancel"));
      await click(btn("Cancel"));
      expect(kept()?.querySelector(".ag-replay-kept-ask")).toBeFalsy();
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

      await click(btn("Let go of the copies from turn 2…"));
      await settleUntil(() => !!btn("Let go of 3 copies"));
      await click(btn("Let go of 3 copies"));
      await settleUntil(() => keptText().includes("freed"));
      await act(() => render(null, env.root));
      await openKept(c);
      await settleUntil(() => keptText().includes("freed"));
      expect(keptText()).toContain("Let go of 3 copies from turn 2,");
      await click(btn("Undo"));
      await settleUntil(() => keptText().includes("kept again"));
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
    });

    it("refuses with the lab off and while a run is going", async () => {
      const off = await setup({ labsReplay: false });
      expect(await off.c.replayLetGoBefore(must(off.c.state.conv), 3, ["cp_1", "cp_2"])).toEqual({ ok: false, reason: "Replay is off." });
      expect(await off.c.replayLetGoBeforeCheck(must(off.c.state.conv), 3)).toEqual({ ok: false, reason: "Replay is off." });
      const on = await setup();
      on.c.set({ conv: { ...must(on.c.state.conv), lastStatus: "running" } });
      expect(await on.c.replayLetGoBefore(must(on.c.state.conv), 3, ["cp_1", "cp_2"])).toEqual({ ok: false, reason: "Wait for the run to finish first." });
      expect(snapsLeft(on.data)).toEqual(Object.keys(SNAPS).sort());
    });
  });

  it.each(["held", "rejected", "shown"] as const)(
    "reopens bulk Replay with no old preview or notice (%s)",
    async oldState => {
      const conv = chat();
      const { store, data } = memStore();
      const inventory = await keptCopies(store, conv);
      const previous = await letGoBeforeScope(store, conv, 3);
      const fresh = await letGoBeforeScope(store, conv, 2);
      let finish!: () => void;
      const preview = vi.fn<NonNullable<KeptSource["replayLetGoBeforeCheck"]>>()
        .mockImplementationOnce(() => new Promise((resolve, reject) => {
          finish = () => oldState === "rejected" ? reject(new Error("Old review failed")) : resolve(previous);
        }))
        .mockResolvedValueOnce(fresh);
      const release = vi.fn<NonNullable<KeptSource["replayLetGoBefore"]>>();
      const undo = vi.fn<KeptSource["replayUndoLetGo"]>();
      const c: KeptSource = {
        replayKept: async () => inventory,
        replayLetGoCheck: vi.fn(), replayLetGo: vi.fn(), replayUndoLetGo: undo,
        replayLetGoBeforeCheck: preview, replayLetGoBefore: release,
      };
      await act(() => render(<ReplayKept c={c} conv={conv} />, env.root));
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!btn("Let go of everything before turn 3…"));
      await click(btn("Let go of everything before turn 3…"));
      if (oldState === "shown") {
        await act(async () => { finish(); });
        expect(keptText()).toContain("Let go of every copy from before turn 3?");
      }
      await click(btn("Hide what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!kept()?.querySelector(".ag-replay-kept-before select"));
      if (oldState !== "shown") await act(async () => { finish(); });
      expect(kept()?.querySelector(".ag-replay-kept-ask")).toBeNull();
      expect(keptText()).not.toContain("Old review failed");
      const picker = must(kept()?.querySelector<HTMLSelectElement>(".ag-replay-kept-before select"));
      await act(() => { picker.value = "2"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
      await click(btn("Let go of everything before turn 2…"));
      expect(keptText()).toContain("Let go of every copy from before turn 2?");
      expect(preview.mock.calls).toEqual([[conv, 3], [conv, 2]]);
      expect(release).not.toHaveBeenCalled();
      expect(undo).not.toHaveBeenCalled();
      expect(Object.fromEntries(data)).toEqual(SNAPS);
    },
  );
});

describe("Replay · kept", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });

  // Turn 1 rewrites src/a.ts ("v0" → "v1"); turn 2 rewrites it again ("v1" → "v2", the before copy kept out of band) and
  // makes src/new.ts.
  const SNAPS: Record<string, string> = { "snap:r2:1:before": "v1\n", "snap:r2:1:after": "v2\n", "snap:r2:2:after": "made\n" };
  const cp1 = (): FileSnapshot[] => [{ action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v0\n", afterContent: "v1\n", afterSha256: "h1", at: 10 }];
  const cp2 = (): FileSnapshot[] => [
    { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, contentRef: "snap:r2:1:before", afterRef: "snap:r2:1:after", sha256: "h1", afterSha256: "h2", size: 3, at: 20 },
    { action: "editor.write.v1", app: "dev.mini.editor", path: "src/new.ts", existed: false, afterRef: "snap:r2:2:after", afterContent: "made\n", afterSha256: "h3", at: 21 },
  ];
  const runs = (): Run[] => [run("r1", [write("w0", "src/a.ts")]), run("r2", [write("w1", "src/a.ts"), write("w2", "src/new.ts")])];
  const runMap = () => Object.fromEntries(runs().map((r) => [r.id, r]));
  const history: ModelMessage[] = [
    { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
    { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
    history, lastRunId: "r2", lastStatus: "done",
    checkpoints: [
      { id: "cp_1", runId: "r1", label: "Before “Start the doc”", itemCount: 1, historyLength: 0, createdAt: 1, files: cp1() },
      { id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: cp2() },
    ],
    ...o,
  });

  function memStore(seed: Record<string, string> = SNAPS) {
    const data = new Map<string, unknown>(Object.entries(seed));
    const store: KvStore = { get: async <T,>(k: string) => data.get(k) as T | undefined, set: async (k, v) => void data.set(k, v), delete: async (k) => void data.delete(k) };
    return { data, store };
  }
  /** A host whose chat lives in memory: `edit` applies the change to a copy and keeps it, as the store would. */
  function host(conv: Conversation, store: KvStore): CopyHost & { conv: () => Conversation } {
    let cur = structuredClone(conv);
    return {
      store,
      conv: () => cur,
      edit: async (fn) => {
        const next = structuredClone(cur);
        if (fn(next) === false) return cur;
        cur = next;
        return cur;
      },
    };
  }

  describe("Replay: what this chat keeps", () => {
    it("counts each run's copies and their size, reading only", async () => {
      const { store } = memStore();
      const k = await keptCopies(store, chat());
      expect(k.runs.map((r) => [r.checkpointId, r.turn, r.copies, r.labels])).toEqual([
        ["cp_1", 1, 2, ["src/a.ts"]],
        ["cp_2", 2, 3, ["src/a.ts", "src/new.ts"]],
      ]);
      // The made file's inline preview is the same text as its full copy: counted once as a copy, both in the size.
      expect(must(k.runs[1]).bytes).toBe(3 + 3 + 5 + 5);
      expect(k.copies).toBe(5);
      expect(k.runs.every((r) => !r.held)).toBe(true);
      expect(sizeText(10)).toBe("10 bytes");
      expect(sizeText(120 * 1024)).toBe("120 KB");
      expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
    });

    it("holds a run's copies while Undo rewind needs them", async () => {
      const { store } = memStore();
      const conv = chat({ replayUndo: { itemId: "m2", branchId: "b2", parentBranchId: "b1", hadBranches: false, itemCount: 2, runIds: ["r2"], text: "Rewrite it", at: 3 } });
      const k = await keptCopies(store, conv);
      expect(must(k.runs[1]).held).toBe("Undo rewind still needs these copies.");
      expect(await letGoScope(store, conv, "cp_2")).toEqual({ ok: false, reason: "Undo rewind still needs these copies." });
      const h = host(conv, store);
      expect(await letGoCopies(h, conv, "cp_2", 99)).toEqual({ ok: false, reason: "Undo rewind still needs these copies." });
      expect(h.conv().checkpoints?.[1]?.files).toEqual(cp2());
    });

    it("says first what letting go would cost", async () => {
      const { store } = memStore();
      const r = await letGoScope(store, chat(), "cp_2");
      if (!r.ok) throw new Error(r.reason);
      expect(r.scope).toMatchObject({ checkpointId: "cp_2", runId: "r2", turn: 2, copies: 3, lost: ["src/a.ts"], made: ["src/new.ts"] });
      expect((await letGoScope(store, chat(), "cp_9")).ok).toBe(false);
    });

    it("lets go of the texts only: a rewind can't put a changed file back but still removes a made one, and Undo keeps them again", async () => {
      const { data, store } = memStore();
      const h = host(chat(), store);
      const r = await letGoCopies(h, chat(), "cp_2", 99);
      if (!r.ok) throw new Error(r.reason);
      expect(r.copies).toBe(3);
      const files = must(h.conv().checkpoints?.[1]).files;
      expect(files.map((f) => [f.path, f.existed, f.letGoAt, f.contentRef, f.afterRef, f.afterContent, f.afterSha256])).toEqual([
        ["src/a.ts", true, 99, undefined, undefined, undefined, "h2"],
        ["src/new.ts", false, 99, undefined, undefined, undefined, "h3"],
      ]);
      expect([...data.keys()]).toEqual([]);
      // The other run's copies are untouched.
      expect(h.conv().checkpoints?.[0]?.files).toEqual(cp1());

      // A rewind of turn 2 now skips src/a.ts with a plain reason and still plans to remove src/new.ts.
      const p = { store, invoke: async () => ({ status: "ok", output: { content: "v2\n" } }) as never };
      const plan = await rewindFiles(p, h.conv(), "cp_2", { dryRun: true, reviewed: [{ path: "src/new.ts", action: "editor.delete.v1", sha256: await contentHash("v2\n") }] });
      expect(plan.plan.map((s) => [s.path, s.op, s.reason])).toEqual([
        ["src/new.ts", "delete", undefined],
        ["src/a.ts", "skip", "No copy of how it was is kept."],
      ]);
      // Its step is marked as having no copy; the step that made a file can still go back.
      const marks = worldSteps(h.conv(), runMap()).map((s) => [s.stepId, s.undo]);
      expect(marks).toEqual([["w0", "back"], ["w1", "uncopied"], ["w2", "back"]]);
      const k = await keptCopies(store, h.conv());
      expect(must(k.runs[1])).toMatchObject({ copies: 0, letGo: 2, held: "Nothing is kept from this run." });

      const u = await undoLetGo(h, r.undo);
      expect(u).toEqual({ ok: true });
      expect(h.conv().checkpoints?.[1]?.files).toEqual(cp2());
      expect(Object.fromEntries(data)).toEqual(SNAPS);
    });

    it("leaves a key another checkpoint still names", async () => {
      const { data, store } = memStore();
      // A resumed run's later checkpoint names the same out-of-band copy.
      const conv = chat();
      must(conv.checkpoints).push({ id: "cp_3", runId: "r3", label: "Later", itemCount: 4, historyLength: 4, createdAt: 3, files: [{ ...must(cp2()[0]), at: 30 }] });
      const h = host(conv, store);
      const r = await letGoCopies(h, conv, "cp_2", 99);
      expect(r.ok).toBe(true);
      expect([...data.keys()].sort()).toEqual(["snap:r2:1:after", "snap:r2:1:before"]);
      if (!r.ok) return;
      expect(await undoLetGo(h, r.undo)).toEqual({ ok: true });
      expect(Object.fromEntries(data)).toEqual(SNAPS);
    });

    it("refuses when the copies changed since they were read, and Undo writes nothing once the checkpoint is gone", async () => {
      const { data, store } = memStore();
      const h = host(chat(), store);
      const stale = chat();
      must(must(stale.checkpoints?.[1]).files[0]).at = 19;
      expect(await letGoCopies(h, stale, "cp_2", 99)).toEqual({ ok: false, reason: "This run's copies changed since they were read. Look again." });
      expect(data.size).toBe(3);

      const r = await letGoCopies(h, chat(), "cp_2", 99);
      if (!r.ok) throw new Error(r.reason);
      await h.edit((c) => { c.checkpoints = must(c.checkpoints).filter((x) => x.id !== "cp_2"); });
      expect(await undoLetGo(h, r.undo)).toEqual({ ok: false, reason: "This run's checkpoint is no longer kept, so its copies can't come back." });
      expect(data.size).toBe(0);
    });
  });

  // ---------------------------------------------------------------- end to end, through the controller and the Chat

  const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];
  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const calls: string[] = [];
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const invoke = async (action: string) => { calls.push(action); return { status: "ok", output: {} }; };
    const mini = {
      context: { workspace: "test" }, settings,
      on(ev: string, cb: (v: unknown) => void) {
        let set = listeners.get(ev);
        if (!set) { set = new Set(); listeners.set(ev, set); }
        set.add(cb);
        return () => must(listeners.get(ev), "listeners").delete(cb);
      },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as KvSwap;
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") return invoke((raw as { action: string }).action);
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
      invoke,
    };
    return { mini, data, calls };
  }

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, conversation = chat()) {
    const s = stub(settings);
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of runs()) await c.store.saveRun(r);
    for (const [k, v] of Object.entries(SNAPS)) s.data.set(k, v);
    await c.store.saveConversation(conversation, { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };
  const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
  const btn = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const kept = () => env.root.querySelector<HTMLElement>(".ag-replay-kept");
  const keptText = () => kept()?.textContent ?? "";
  const snapsLeft = (data: Map<string, unknown>) => [...data.keys()].filter((k) => k.startsWith("snap:")).sort();

  describe("Replay: What this chat keeps, in the world view", () => {

    it.each(["Cancel", "Hide what this chat keeps"])("retires the single-run confirmation immediately on %s", async retire => {
      const { c, data, calls } = await setup();
      const release = vi.spyOn(c, "replayLetGo");
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await vi.waitFor(() => expect(btn("Show what this chat keeps")).toBeDefined());
      await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
      await click(btn("Let go of the copies from turn 2…"));
      await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
      const stale = must(btn("Let go of 3 copies"), "stale confirmation");
      const pendingDismissal = must(btn(retire), retire);
      const before = structuredClone(c.state.conv?.checkpoints);

      await act(() => { pendingDismissal.click(); stale.click(); });
      expect(release).not.toHaveBeenCalled();
      expect(c.state.conv?.checkpoints).toEqual(before);
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

      if (retire !== "Cancel") await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
      expect(btn("Let go of 3 copies")).toBeUndefined();
      await click(btn("Let go of the copies from turn 2…"));
      await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
      const fresh = must(btn("Let go of 3 copies"), "fresh confirmation");
      await act(() => { fresh.click(); fresh.click(); });
      await vi.waitFor(() => expect(keptText()).toContain("about 16 bytes freed"));
      expect(release).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "conv_1" }), "cp_2");
      expect(snapsLeft(data)).toEqual([]);
      expect(calls).toEqual([]);
    });

    it("drops a single-run check still pending when the copy list is hidden and reopened", async () => {
      const { c, data, calls } = await setup();
      let finish!: () => void;
      const gate = new Promise<void>(resolve => { finish = resolve; });
      const check = c.replayLetGoCheck.bind(c);
      const hold = vi.spyOn(c, "replayLetGoCheck").mockImplementationOnce(async (conv, id) => {
        const outcome = await check(conv, id);
        await gate;
        return outcome;
      });
      const release = vi.spyOn(c, "replayLetGo");
      try {
        await act(() => render(<Chat c={c} />, env.root));
        await pickMore("Replay");
        await vi.waitFor(() => expect(btn("Show what this chat keeps")).toBeDefined());
        await click(btn("Show what this chat keeps"));
        await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
        await click(btn("Let go of the copies from turn 2…"));
        expect(hold).toHaveBeenCalledTimes(1);
        await click(btn("Hide what this chat keeps"));
        await click(btn("Show what this chat keeps"));
        await vi.waitFor(() => expect(keptText()).toContain("from 2 runs."));
        await act(async () => { finish(); await hold.mock.results[0].value; });
        expect(btn("Let go of 3 copies")).toBeUndefined();
        expect(release).not.toHaveBeenCalled();
        expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
        expect(calls).toEqual([]);

        await click(btn("Let go of the copies from turn 2…"));
        await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
        expect(hold).toHaveBeenCalledTimes(2);
        expect(release).not.toHaveBeenCalled();
      } finally {
        finish();
        hold.mockRestore();
      }
    });

    it("keeps the confirmed single-run Undo if the copy list is hidden during its release", async () => {
      const { c, data, calls } = await setup();
      let finish!: () => void;
      const gate = new Promise<void>(resolve => { finish = resolve; });
      const release = c.replayLetGo.bind(c);
      const hold = vi.spyOn(c, "replayLetGo").mockImplementationOnce(async (conv, id) => {
        await gate;
        return release(conv, id);
      });
      try {
        await act(() => render(<Chat c={c} />, env.root));
        await pickMore("Replay");
        await vi.waitFor(() => expect(btn("Show what this chat keeps")).toBeDefined());
        await click(btn("Show what this chat keeps"));
        await vi.waitFor(() => expect(btn("Let go of the copies from turn 2…")).toBeDefined());
        await click(btn("Let go of the copies from turn 2…"));
        await vi.waitFor(() => expect(btn("Let go of 3 copies")).toBeDefined());
        await click(btn("Let go of 3 copies"));
        await click(btn("Hide what this chat keeps"));
        expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

        await act(async () => { finish(); await hold.mock.results[0].value; });
        await vi.waitFor(() => expect(keptText()).toContain("about 16 bytes freed"));
        expect(hold).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "conv_1" }), "cp_2");
        expect(snapsLeft(data)).toEqual([]);
        await click(btn("Undo"));
        await vi.waitFor(() => expect(keptText()).toContain("kept again"));
        expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
        expect(calls).toEqual([]);
      } finally {
        finish();
        hold.mockRestore();
      }
    });

    it("lists the copies on a press, lets go of one run's only on a second press, and Undo keeps them again", async () => {
      const { c, data, calls } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!btn("Show what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => keptText().includes("from 2 runs"));
      expect(keptText()).toContain("5 copies, about 22 bytes, from 2 runs.");
      expect(keptText()).toContain("Turn 2");

      await click(btn("Let go of the copies from turn 2…"));
      await settleUntil(() => !!kept()?.querySelector(".ag-replay-kept-ask"));
      const ask = must(kept()?.querySelector(".ag-replay-kept-ask")).textContent ?? "";
      expect(ask).toContain("src/a.ts: a rewind to turn 2 or earlier could no longer put it back.");
      expect(ask).toContain("src/new.ts: a rewind still removes it, since this run made it.");
      // The check changed nothing.
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());

      await click(btn("Let go of 3 copies"));
      await settleUntil(() => keptText().includes("freed"));
      expect(keptText()).toContain("Let go of 3 copies from turn 2, about 16 bytes freed.");
      expect(snapsLeft(data)).toEqual([]);
      expect(must(c.state.conv).checkpoints?.[1]?.files.every((f) => f.letGoAt !== undefined && !f.afterRef && !f.contentRef)).toBe(true);
      expect(must(c.state.conv).items.map((i) => i.id)).toEqual(["m1", "i1", "m2", "i2"]);
      await settleUntil(() => keptText().includes("already let go"));
      expect(keptText()).toContain("2 changes already let go");

      await click(btn("Undo"));
      await settleUntil(() => keptText().includes("kept again"));
      expect(keptText()).toContain("The copies from turn 2 are kept again.");
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(must(c.state.conv).checkpoints?.[1]?.files).toEqual(cp2());
      // Nothing on disk was touched at any point.
      expect(calls).toEqual([]);
    });

    it.each([
      { name: "every copy", all: true, total: "2 copies, about 6 bytes, from 1 run." },
      { name: "one copy", all: false, total: "5 copies, about 22 bytes, from 2 runs." },
    ])("shows a failed inventory for $name and checks it again without letting go", async ({ all, total }) => {
      const source = chat();
      if (all) {
        const cp = must(source.checkpoints?.[1]);
        source.checkpoints = [{ ...cp, files: [must(cp.files[0])] }];
      }
      const { c, data, calls, mini } = await setup(undefined, source);
      const readInventory = c.replayKept.bind(c);
      const inventory = vi.spyOn(c, "replayKept");
      let releaseRetry!: () => void;
      const heldRetry = new Promise<void>(resolve => { releaseRetry = resolve; });
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!btn("Show what this chat keeps"));

      const snapshots = Object.fromEntries(data);
      const read = mini.kv.get.bind(mini.kv);
      let unavailable = true;
      const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
        if (unavailable && (key === "snap:r2:1:before" || (all && key === "snap:r2:1:after"))) {
          throw new Error("Fixture copy read unavailable");
        }
        return read(key);
      });
      const set = vi.spyOn(mini.kv, "set");
      const del = vi.spyOn(mini.kv, "delete");
      try {
        await click(btn("Show what this chat keeps"));
        await vi.waitFor(() => {
          expect(inventory).toHaveBeenCalledTimes(1);
          expect(kept()?.getAttribute("aria-busy")).toBe("false");
        });
        expect(keptText()).toContain("Mini could not read what this chat keeps.");
        expect(keptText()).not.toContain("No copies are kept");
        expect(kept()?.querySelector(".ag-replay-kept-run")).toBeNull();

        unavailable = false;
        inventory.mockImplementationOnce(async conv => { await heldRetry; return readInventory(conv); });
        const retry = must(btn("Retry reading copies"), "retry copies");
        await act(() => { retry.click(); retry.click(); });
        await vi.waitFor(() => expect(kept()?.getAttribute("aria-busy")).toBe("true"));
        expect(keptText()).toContain("Checking what this chat keeps…");
        expect(kept()?.querySelector('[role="alert"]')).toBeNull();
        expect(keptText()).not.toContain("No copies are kept");
        expect(kept()?.querySelector(".ag-replay-kept-run")).toBeNull();
        expect(inventory).toHaveBeenCalledTimes(2);
        await act(async () => { releaseRetry(); await heldRetry; });
        await vi.waitFor(() => expect(keptText()).toContain(total));
        expect(inventory).toHaveBeenCalledTimes(2);
        expect(kept()?.querySelector('[role="alert"]')).toBeNull();
        expect(c.state.conv?.checkpoints).toEqual(source.checkpoints);
        expect(Object.fromEntries(data)).toEqual(snapshots);
        expect(set).not.toHaveBeenCalled();
        expect(del).not.toHaveBeenCalled();
        expect(calls).toEqual([]);
      } finally {
        releaseRetry();
        readSpy.mockRestore(); inventory.mockRestore(); set.mockRestore(); del.mockRestore();
      }
    });

    it("still reports an empty inventory when reads confirm the copies are missing", async () => {
      const source = chat();
      const cp = must(source.checkpoints?.[1]);
      source.checkpoints = [{ ...cp, files: [must(cp.files[0])] }];
      const { c, data, calls } = await setup(undefined, source);
      for (const key of snapsLeft(data)) data.delete(key);
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!btn("Show what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await vi.waitFor(() => expect(keptText()).toContain("No copies are kept in this chat."));
      expect(kept()?.querySelector('[role="alert"]')).toBeNull();
      expect(btn("Retry reading copies")).toBeUndefined();
      expect(calls).toEqual([]);
    });

    it("refuses to let go of a copy it cannot keep for Undo", async () => {
      const { c, data, calls, mini } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!btn("Show what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!btn("Let go of the copies from turn 2…"));
      await click(btn("Let go of the copies from turn 2…"));
      await settleUntil(() => !!btn("Let go of 3 copies"));

      const undoCopies = () => [...(kept()?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === "Undo");
      const ref = "snap:r2:1:before";
      const before = structuredClone(c.state.conv?.checkpoints);
      const read = mini.kv.get.bind(mini.kv);
      let reads = 0;
      const failure = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
        if (key === ref && ++reads === 2) throw new Error("Fixture copy read unavailable while preparing Undo");
        return read(key);
      });
      try {
        await click(btn("Let go of 3 copies"));
        await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
        await settleUntil(() => keptText().includes("Nothing was let go.") || keptText().includes("freed"), 30);
        // The earlier read measured this copy. The failed read was the one needed to keep Undo complete.
        expect(c.state.conv?.checkpoints).toEqual(before);
        expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
        expect(keptText()).toContain("Nothing was let go.");
        expect(undoCopies()).toBeUndefined();
        expect(calls).toEqual([]);

        failure.mockRestore();
        await click(btn("Let go of 3 copies"));
        await settleUntil(() => !!undoCopies());
        expect(snapsLeft(data)).toEqual([]);
        await click(undoCopies());
        await settleUntil(() => keptText().includes("kept again"));
        expect(c.state.conv?.checkpoints).toEqual(before);
        expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
        expect(calls).toEqual([]);
      } finally { failure.mockRestore(); }
    });

    it.each(["unreadable", "different"] as const)("Undo preserves a still-named Replay copy when its saved bytes are %s", async (fault) => {
      const source = chat();
      const shared = "snap:r2:1:before";
      const cp = must(cp2()[0]);
      must(source.checkpoints).push({
        id: "cp_retained", runId: "r_retained", label: "Retained copy", itemCount: 4, historyLength: 4,
        createdAt: 7, files: [{ ...cp, afterRef: undefined }],
      });
      const { c, data, calls, mini } = await setup(undefined, source);
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!btn("Show what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!btn("Let go of the copies from turn 2…"));
      await click(btn("Let go of the copies from turn 2…"));
      await settleUntil(() => !!btn("Let go of 3 copies"));
      const list = c.replayKept.bind(c);
      let releaseInventory!: () => void;
      const inventoryBarrier = new Promise<void>((resolve) => { releaseInventory = resolve; });
      const inventoryRead = vi.spyOn(c, "replayKept").mockImplementationOnce(async (conv) => {
        await inventoryBarrier;
        return list(conv);
      });
      await click(btn("Let go of 3 copies"));
      const undoCopies = () => [...(kept()?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === "Undo");
      await settleUntil(() => !!undoCopies());
      expect(snapsLeft(data)).toEqual([shared]);
      const released = structuredClone(c.state.conv?.checkpoints);
      const existing = fault === "different" ? "bytes retained by the other checkpoint" : SNAPS[shared];
      data.set(shared, existing);

      const read = mini.kv.get.bind(mini.kv);
      const write = mini.kv.set.bind(mini.kv);
      const readSpy = vi.spyOn(mini.kv, "get").mockImplementation(async (key) => {
        if (fault === "unreadable" && key === shared) throw new Error("Fixture read unavailable");
        return read(key);
      });
      const writeSpy = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => {
        if (fault === "unreadable" && key === "snap:r2:1:after") throw new Error("Fixture second write unavailable");
        return write(key, value);
      });
      const deleteSpy = vi.spyOn(mini.kv, "delete");
      try {
        await click(undoCopies());
        await settleUntil(() => !!kept()?.querySelector('[role="alert"]') || keptText().includes("kept again"), 30);
        expect(data.get(shared)).toBe(existing);
        expect(c.state.conv?.checkpoints).toEqual(released);
        expect(keptText()).toContain("Nothing was restored.");
        expect(writeSpy.mock.calls.filter(([key]) => key.startsWith("snap:"))).toEqual([]);
        expect(deleteSpy.mock.calls.filter(([key]) => key.startsWith("snap:"))).toEqual([]);
        expect(calls).toEqual([]);
        await act(async () => { releaseInventory(); });
        if (fault === "unreadable") {
          // A failed inventory and the refused Undo are separate; refresh only the list without retrying Undo.
          await vi.waitFor(() => expect(keptText()).toContain("Mini could not read what this chat keeps."));
          expect(keptText()).toContain("Nothing was restored.");
          expect(undoCopies()).toBeTruthy();
          readSpy.mockRestore();
          await click(btn("Retry reading copies"));
        }
        await vi.waitFor(() => expect(keptText()).toContain("changes already let go"));
        expect(keptText()).toContain("Nothing was restored.");
        expect(c.state.conv?.checkpoints).toEqual(released);

        readSpy.mockRestore();
        writeSpy.mockRestore();
        data.set(shared, SNAPS[shared]); // Later the original bytes are readable again in the fixture.
        await click(undoCopies());
        await settleUntil(() => keptText().includes("kept again"));
        expect(c.state.conv?.checkpoints).toEqual(source.checkpoints);
        expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
        expect(calls).toEqual([]);
      } finally {
        releaseInventory(); inventoryRead.mockRestore();
        readSpy.mockRestore(); writeSpy.mockRestore(); deleteSpy.mockRestore();
      }
    });

    it("Cancel lets nothing go", async () => {
      const { c, data } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      await pickMore("Replay");
      await settleUntil(() => !!btn("Show what this chat keeps"));
      await click(btn("Show what this chat keeps"));
      await settleUntil(() => !!btn("Let go of the copies from turn 1…"));
      await click(btn("Let go of the copies from turn 1…"));
      await settleUntil(() => !!btn("Cancel"));
      await click(btn("Cancel"));
      expect(kept()?.querySelector(".ag-replay-kept-ask")).toBeFalsy();
      expect(snapsLeft(data)).toEqual(Object.keys(SNAPS).sort());
      expect(must(c.state.conv).checkpoints?.[0]?.files).toEqual(cp1());
    });

    it("refuses with the lab off and while a run is going", async () => {
      const off = await setup({ labsReplay: false });
      expect(await off.c.replayLetGo(must(off.c.state.conv), "cp_2")).toEqual({ ok: false, reason: "Replay is off." });
      expect(await off.c.replayLetGoCheck(must(off.c.state.conv), "cp_2")).toEqual({ ok: false, reason: "Replay is off." });
      const on = await setup();
      const conv = must(on.c.state.conv);
      on.c.set({ conv: { ...conv, lastStatus: "running" } });
      expect(await on.c.replayLetGo(must(on.c.state.conv), "cp_2")).toEqual({ ok: false, reason: "Wait for the run to finish first." });
      expect(snapsLeft(on.data)).toEqual(Object.keys(SNAPS).sort());
    });
  });
});

describe("Replay · leash", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  /** The parts of a capability call's argument this stub reads. */
  interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
  interface EditorInput { path: string; content: string }
  interface InvokeArg { action: string; input: EditorInput }

  const ACTIONS = [{ id: "editor.read.v1", appId: "dev.mini.editor" }, { id: "editor.write.v1", appId: "dev.mini.editor" }];

  /** A shell whose Editor holds `files`: reads and writes through it, with or without a mode. */
  /** What the host answers to `actions.invoke/rewound`: set per test. */
  let trustAnswer: (body: LeashRewoundBody) => unknown = () => ({ shortened: [], touched: [] });

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const files = new Map<string, string>();
    const writes: [string, unknown][] = [];
    const rewound: LeashRewoundBody[] = [];
    const opened: unknown[] = [];
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const invoke = async (action: string, input: EditorInput) => {
      if (action === "editor.read.v1") return files.has(input.path) ? { status: "ok", output: { content: files.get(input.path) } } : { status: "denied", error: { code: "not_found", message: "no such file" } };
      if (action === "editor.write.v1") { writes.push([action, input]); files.set(input.path, input.content); return { status: "ok", output: {} }; }
      return { status: "ok", output: {} };
    };
    const mini = {
      context: { workspace: "test" }, settings,
      on(ev: string, cb: (v: unknown) => void) {
        let set = listeners.get(ev);
        if (!set) { set = new Set(); listeners.set(ev, set); }
        set.add(cb);
        return () => must(listeners.get(ev), "listeners").delete(cb);
      },
      kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
      model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
      cap: async (cap: string, op: string, raw: unknown) => {
        if (cap === "storage.kv" && op === "compareExchange") {
          const arg = raw as KvSwap;
          const expected = arg.expected.present ? arg.expected.value : undefined;
          if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
          return { swapped: true };
        }
        if (cap === "actions.invoke" && op === "invoke") { const arg = raw as InvokeArg; return invoke(arg.action, arg.input); }
        if (cap === "actions.invoke" && op === "rewound") { rewound.push(raw as LeashRewoundBody); return trustAnswer(raw as LeashRewoundBody); }
        return { actions: ACTIONS };
      },
      capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
      actions: { list: async () => ACTIONS },
      activity: { list: async () => [] },
      ui: { setTitle() {}, island() {}, toast() {}, openView(spec: unknown) { opened.push(spec); } },
      invoke,
    };
    return { mini, files, writes, rewound, opened };
  }

  const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1000, endedAt: 1500, ...o });
  const run = (id: string, steps: Step[] = []): Run => ({
    id, conversationId: "conv_1", title: `Run ${id}`, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps, segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
  });
  const history: ModelMessage[] = [
    { role: "user", content: "Start the doc" }, { role: "assistant", content: [{ type: "text", text: "Started." }] },
    { role: "user", content: "Rewrite it" }, { role: "assistant", content: [{ type: "text", text: "Rewritten." }] },
  ];
  // r2 rewrote src/a.ts ("v1" → "v2") in w1, then src/b.ts ("b1" → "b2") in w2.
  const snapA = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/a.ts", existed: true, beforeContent: "v1", afterContent: "v2", at: 10 };
  const snapB = { action: "editor.write.v1", app: "dev.mini.editor", path: "src/b.ts", existed: true, beforeContent: "b1", afterContent: "b2", at: 20 };
  const runs = () => [
    run("r1"),
    run("r2", [
      tool("w1", "editor.write.v1", { title: "Edit a.ts", risk: "write_local", input: { path: "src/a.ts" } }),
      tool("w2", "editor.write.v1", { title: "Edit b.ts", risk: "write_local", input: { path: "src/b.ts" }, startedAt: 2000, endedAt: 2500 }),
    ]),
  ];
  const chat = (o: Partial<Conversation> = {}): Conversation => ({
    id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5,
    items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2")],
    history, lastRunId: "r2", lastStatus: "done",
    checkpoints: [{ id: "cp_2", runId: "r2", label: "Before “Rewrite it”", itemCount: 3, historyLength: 2, createdAt: 2, files: [snapA, snapB] }],
    ...o,
  });

  async function setup(settings: Record<string, unknown> = { labsReplay: true }, opts: { runs?: Run[]; conv?: Conversation } = {}) {
    const s = stub(settings);
    s.files.set("src/a.ts", "v2");
    s.files.set("src/b.ts", "b2");
    const c = new Controller(s.mini as never, init);
    env.controllers.push(c);
    await c.load();
    for (const r of opts.runs ?? runs()) await c.store.saveRun(r);
    await c.store.saveConversation(opts.conv ?? chat(), { raw: true });
    c.set({ convs: await c.store.listConversations() });
    await act(async () => { await c.open("conv_1"); });
    return { c, ...s };
  }
  const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  /** Settles until `ready` holds (a fixed wait flakes when the full suite loads the machine). */
  const settleUntil = async (ready: () => boolean, tries = 100) => { for (let i = 0; i < tries && !ready(); i++) await settle(); };

  const toasts = () => document.querySelector<HTMLElement>(".mini-toasts");
  beforeEach(() => { trustAnswer = () => ({ shortened: [], touched: [] }); });

  describe("Replay tells Trust: the pure parts", () => {
    it("groups the steps by run, names each action once, and leaves out what is not a plain action", () => {
      const bodies = rewoundBodies([
        { task: "r2", action: "editor.write.v1" }, { task: "r2", action: "editor.write.v1" }, { task: "r2", action: "notes.create.v1" },
        { task: "r1", action: "notes.delete.v1" }, { task: "r1", action: "local_agent.edit" }, { task: "", action: "x.y.v1" },
        { task: "r3", action: "bad action id" }, { task: "x".repeat(201), action: "a.b.v1" },
      ]);
      expect(bodies).toEqual([{ task: "r2", actions: ["editor.write.v1", "notes.create.v1"] }, { task: "r1", actions: ["notes.delete.v1"] }]);
      const many = rewoundBodies(Array.from({ length: LEASH_TASKS_MAX + 5 }, (_, i) => ({ task: `r${i}`, action: "a.b.v1" })));
      expect(many).toHaveLength(LEASH_TASKS_MAX);
    });

    it("finds the run of each copy that went back from the chat's checkpoints, and never guesses one", () => {
      const conv = chat();
      const stray = { ...snapA, at: 99 };
      expect(stepsOfFiles(conv, [snapA, snapB, stray], ["src/a.ts"], snapshotLabel)).toEqual([{ task: "r2", action: "editor.write.v1" }]);
      expect(stepsOfFiles(conv, [snapA, snapB], [], snapshotLabel)).toEqual([]);
      expect(stepsOfFiles(conv, [stray], ["src/a.ts"], snapshotLabel)).toEqual([]);
    });

    it("names a step taken back through its app by the action it called, never a dry run", () => {
      const rs = { r2: run("r2", [tool("n1", "notes.create.v1"), tool("n2", "notes.create.v1", { simulated: true })]) };
      expect(stepsOfApps(rs, [{ scope: { step: { runId: "r2", stepId: "n1" } } }, { scope: { step: { runId: "r2", stepId: "n2" } } }, { scope: { step: { runId: "rX", stepId: "n1" } } }]))
        .toEqual([{ task: "r2", action: "notes.create.v1" }]);
    });

    it("counts each line once, and says nothing when every call failed or there was nothing to tell", async () => {
      const calls: LeashRewoundBody[] = [];
      const r = await reportRewound(async (b) => { calls.push(b); return b.task === "r1" ? { shortened: ["rule:a"], touched: ["req:t"] } : { shortened: ["rule:a"], touched: ["rule:b"] }; },
        [{ task: "r1", action: "a.b.v1" }, { task: "r2", action: "a.b.v1" }]);
      expect(calls.map((c) => c.task)).toEqual(["r1", "r2"]);
      expect(r).toEqual({ shortened: 1, touched: 2, lines: ["rule:a"] });
      expect(await reportRewound(async () => { throw new Error("no such op"); }, [{ task: "r1", action: "a.b.v1" }])).toBeUndefined();
      expect(await reportRewound(async () => ({}), [])).toBeUndefined();
      // One run failing does not lose what another run's call said.
      expect(await reportRewound(async (b) => { if (b.task === "r1") throw new Error("x"); return { shortened: ["rule:z"] }; }, [{ task: "r1", action: "a.b.v1" }, { task: "r2", action: "a.b.v1" }]))
        .toEqual({ shortened: 1, touched: 0, lines: ["rule:z"] });
    });

    it("speaks plainly, in sentence case, without dashes", () => {
      expect(leashHeadline({ shortened: 0, touched: 3, lines: [] })).toBeUndefined();
      expect(leashHeadline({ shortened: 1, touched: 0, lines: [] })).toBe("A lasting yes now asks every time again");
      expect(leashHeadline({ shortened: 2, touched: 0, lines: [] })).toBe("2 lasting yeses now ask every time again");
      const texts = [LEASH_BEFORE, leashSub({ shortened: 1 }), leashSub({ shortened: 2 }), leashSub({ shortened: 1, lines: ["rule:a"] }), leashOpenLabel({ shortened: 1 }), leashOpenLabel({ shortened: 2 })];
      for (const t of texts) expect(t).not.toMatch(/[—–]/);
      // With a line to open, the note's button leads there; without one, the words say where to look.
      expect(leashSub({ shortened: 1, lines: ["rule:a"] })).toBe("It let a step you took back run without asking. Undo does not change this.");
      expect(leashSub({ shortened: 2, lines: [] })).toContain("you can see them in What you've allowed in Settings");
    });

    it("keeps only the host's own line ids for the link, and opens the first in What you've allowed", async () => {
      const r = await reportRewound(async () => ({ shortened: ["rule:a", "bad id", "req:t_1", "http://x", 7], touched: [] }), [{ task: "r1", action: "a.b.v1" }]);
      // Every line the host named counts in the headline; only well-formed ids are kept to open.
      expect(r).toEqual({ shortened: 4, touched: 0, lines: ["rule:a", "req:t_1"] });
      expect(leashLedgerParams(r)).toEqual({ section: "agent", row: "trust", line: "rule:a" });
      expect(leashLedgerParams({ lines: ["javascript:x", ""] })).toBeUndefined();
      expect(leashLedgerParams(undefined)).toBeUndefined();
      expect(leashOpenLabel({ shortened: 1 })).toBe("Show it in What you've allowed");
      expect(leashOpenLabel({ shortened: 3 })).toBe("Show them in What you've allowed");
    });
  });

  describe("Replay tells Trust: in the Agent", () => {
    it("Take back this step names the step's run and action, and the note under the chat says a lasting yes asks again", async () => {
      trustAnswer = (b) => (b.task === "r2" ? { shortened: ["rule:edit"], touched: [] } : { shortened: [], touched: [] });
      const { c, rewound, files } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      const r = await c.replayTakeBackStep(must(c.state.conv), "r2:w1");
      expect(r.ok).toBe(true);
      expect(files.get("src/a.ts")).toBe("v1");
      await settleUntil(() => !!c.state.replayLeash);
      expect(rewound).toEqual([{ task: "r2", actions: ["editor.write.v1"] }]);
      expect(c.state.replayLeash).toMatchObject({ convId: "conv_1", shortened: 1 });
      await settleUntil(() => !!toasts()?.textContent?.includes("A lasting yes now asks every time again"));
      expect(toasts()?.textContent).toContain("Undo does not change this");
      // Dismissing puts the note away; Trust keeps the change.
      c.dismissReplayLeash();
      await settle();
      expect(toasts()?.textContent ?? "").not.toContain("A lasting yes now asks every time again");
    });

    it("the note's button opens the Trust ledger at the yes the take-back shortened, and changes nothing in Trust", async () => {
      trustAnswer = () => ({ shortened: ["rule:edit"], touched: [] });
      const { c, rewound, opened } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      expect((await c.replayTakeBackStep(must(c.state.conv), "r2:w1")).ok).toBe(true);
      await settleUntil(() => !!c.state.replayLeash);
      expect(c.state.replayLeash?.lines).toEqual(["rule:edit"]);
      const btn = () => [...(toasts()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Show it in What you've allowed");
      await settleUntil(() => !!btn());
      expect(toasts()?.textContent).toContain("Undo does not change this.");
      await act(async () => { must(btn(), "the ledger button").click(); });
      await settle();
      expect(opened).toEqual([{ app: "core", view: "settings", params: { section: "agent", row: "trust", line: "rule:edit" } }]);
      // Only a page opened: Trust was told once, by the take-back, and the note stays until dismissed.
      expect(rewound).toHaveLength(1);
      expect(toasts()?.textContent).toContain("A lasting yes now asks every time again");
    });

    it("offers no button when the host named no line the ledger could find, and opens nothing for another chat", async () => {
      trustAnswer = () => ({ shortened: ["not a line"], touched: [] });
      const { c, opened } = await setup();
      await act(() => render(<Chat c={c} />, env.root));
      expect((await c.replayTakeBackStep(must(c.state.conv), "r2:w1")).ok).toBe(true);
      await settleUntil(() => !!toasts()?.textContent?.includes("A lasting yes now asks every time again"));
      expect(toasts()?.textContent).toContain("you can see it in What you've allowed in Settings");
      expect([...(toasts()?.querySelectorAll("button") ?? [])].some((b) => /Trust ledger/.test(b.textContent ?? ""))).toBe(false);
      expect(c.openReplayLeash()).toBe(false);
      c.set({ replayLeash: { convId: "conv_other", shortened: 1, touched: 0, lines: ["rule:x"], n: 9 } });
      expect(c.openReplayLeash()).toBe(false);
      expect(opened).toEqual([]);
    });

    it("says nothing when Trust only ended a streak, or the host has no such op, and the take-back stands either way", async () => {
      trustAnswer = () => ({ shortened: [], touched: ["rule:ask"] });
      const a = await setup();
      expect((await a.c.replayTakeBackStep(must(a.c.state.conv), "r2:w1")).ok).toBe(true);
      await settleUntil(() => a.rewound.length > 0);
      await settle();
      expect(a.c.state.replayLeash).toBeUndefined();

      trustAnswer = () => { throw new Error("not_found"); };
      const b = await setup();
      expect((await b.c.replayTakeBackStep(must(b.c.state.conv), "r2:w2")).ok).toBe(true);
      expect(b.files.get("src/b.ts")).toBe("b1");
      await settleUntil(() => b.rewound.length > 0);
      await settle();
      expect(b.c.state.replayLeash).toBeUndefined();
    });

    it("names nothing when nothing went back: a file changed since is left alone and its step is not told", async () => {
      const { c, files, rewound } = await setup();
      files.set("src/a.ts", "edited by hand");
      const r = await c.replayTakeBackStep(must(c.state.conv), "r2:w1");
      expect(r.ok && r.result.changed).toEqual([]);
      await settle(40);
      expect(rewound).toEqual([]);
    });

    it("going back tells Trust about the files of the run that left the chat; with the lab off it tells nothing", async () => {
      trustAnswer = () => ({ shortened: ["rule:edit", "req:task"], touched: [] });
      const a = await setup();
      const r = await a.c.rewindToMessage("m2");
      expect(r.ok).toBe(true);
      await settleUntil(() => !!a.c.state.replayLeash);
      expect(a.rewound).toEqual([{ task: "r2", actions: ["editor.write.v1"] }]);
      expect(a.c.state.replayLeash?.shortened).toBe(2);

      const b = await setup({ labsReplay: false });
      expect((await b.c.goBack("m2")).ok).toBe(true);
      await settle(40);
      expect(b.files.get("src/a.ts")).toBe("v1");
      expect(b.rewound).toEqual([]);
      expect(b.c.state.replayLeash).toBeUndefined();
    });

    it("Rewind files to here tells Trust about the later steps that went back", async () => {
      trustAnswer = () => ({ shortened: ["rule:edit"], touched: [] });
      const { c, rewound } = await setup();
      const r = await c.replayToStep(must(c.state.conv), "r2:w1");
      expect(r.ok).toBe(true);
      await settleUntil(() => rewound.length > 0);
      expect(rewound).toEqual([{ task: "r2", actions: ["editor.write.v1"] }]);
    });

    it("tells nothing with the lab off, where every take-back is refused", async () => {
      const { c, rewound } = await setup({ labsReplay: false });
      const r = await c.replayTakeBackStep(must(c.state.conv), "r2:w1");
      expect(r.ok).toBe(false);
      await settle(40);
      expect(rewound).toEqual([]);
    });

    it("the Go back window says before the press that a lasting yes will ask again, and with the lab off it does not", async () => {
      const a = await setup();
      await act(() => render(<GoBackDialog c={a.c} itemId="m2" locked={false} onClose={() => {}} />, env.root));
      await settleUntil(() => !!document.querySelector("[data-leash-before]"));
      expect(document.querySelector("[data-leash-before]")?.textContent).toBe(LEASH_BEFORE);
      await act(() => render(null, env.root));
      const b = await setup({ labsReplay: false });
      await act(() => render(<GoBackDialog c={b.c} itemId="m2" locked={false} onClose={() => {}} />, env.root));
      await settleUntil(() => !!document.querySelector('[aria-label="What changes"]'));
      expect(document.querySelector("[data-leash-before]")).toBeNull();
    });
  });
});
