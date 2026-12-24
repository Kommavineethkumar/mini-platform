// Setups (`core/setups.ts`): the choices for one kind of work under a name, and what they do to a run.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { readLimit, readSetup, readSetups, setupOf, withSetup, type Setup } from "../src/core/setups";
import { AgentStore } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const SUPPORT: Setup = { id: "su_1", name: "Support", maxSteps: 3, costBudgetUsd: 2, apps: ["mail.*"] };

describe("a stored setup", () => {
  it("keeps only fields it could have been saved with", () => {
    expect(readSetup({ id: "a", name: "  Deep \n work ", model: "p::m", effort: "max", mode: "root", interactionMode: "plan", research: true, maxSteps: 0, costBudgetUsd: -1, apps: ["notes.*", "bad scope!", "notes.*"], extra: 1 }))
      .toEqual({ id: "a", name: "Deep work", model: "p::m", effort: "max", interactionMode: "plan", research: true, apps: ["notes.*"] });
    for (const bad of [null, "x", {}, { id: "a" }, { id: "a", name: "  " }]) expect(readSetup(bad)).toBeUndefined();
  });

  it("is dropped, never opened to every app, when its app list can no longer be read", () => {
    expect(readSetup({ id: "a", name: "A", apps: ["no good!"] })).toBeUndefined();
    expect(readSetup({ id: "a", name: "A", apps: [] })).toEqual({ id: "a", name: "A" });
  });

  it("reads a list once per id", () => {
    expect(readSetups([{ id: "a", name: "A" }, null, { id: "a", name: "B" }, { id: "b", name: "B" }]).map((s) => s.name)).toEqual(["A", "B"]);
    expect(readSetups({ not: "a list" })).toEqual([]);
  });

  it("reads its limits' boxes: empty is the setting, and a wrong number is said", () => {
    expect(readLimit("steps", " ")).toEqual({ ok: true });
    expect(readLimit("steps", "40")).toEqual({ ok: true, value: 40 });
    expect(readLimit("cost", "$2.50")).toEqual({ ok: true, value: 2.5 });
    for (const [kind, t] of [["steps", "0"], ["steps", "2.5"], ["steps", "201"], ["cost", "0"], ["cost", "lots"]] as const) expect(readLimit(kind, t).ok, `${kind} ${t}`).toBe(false);
  });
});

describe("which setup holds", () => {
  it("is the one a new chat starts with, else the chat's, and never on a bot or a sub-agent", () => {
    const conv = { setup: SUPPORT };
    const other = { id: "b", name: "B" };
    expect(setupOf(conv, {})).toBe(SUPPORT);
    // A chat that exists has its own, or none; what a new chat was sent with is only for a chat that did not exist.
    expect(setupOf(conv, { setup: other })).toBe(SUPPORT);
    expect(setupOf({}, { setup: other })).toBeUndefined();
    expect(setupOf(undefined, { setup: other })).toBe(other);
    expect(setupOf(undefined, {})).toBeUndefined();
    expect(setupOf({ ...conv, bot: true }, { setup: other })).toBeUndefined();
    expect(setupOf(conv, { parent: {} as never })).toBeUndefined();
  });

  it("fills in the limits it names and leaves the rest", () => {
    expect(withSetup(opts({ maxSteps: 25 }), SUPPORT)).toMatchObject({ maxSteps: 3, costBudgetUsd: 2 });
    const o = opts({ maxSteps: 25 });
    expect(withSetup(o, { id: "a", name: "A" })).toBe(o);
  });

  it("never raises the step limit of a bot that answers in the chat", () => {
    const roleSpec = { maxSteps: 5 } as never;
    expect(withSetup(opts({ maxSteps: 5, roleSpec }), { id: "a", name: "A", maxSteps: 200 }).maxSteps).toBe(5);
    expect(withSetup(opts({ maxSteps: 5, roleSpec }), { id: "a", name: "A", maxSteps: 2 }).maxSteps).toBe(2);
  });

  it("makes a run asked for from elsewhere as strict as the setup, and never looser", () => {
    const look: Setup = { id: "a", name: "A", mode: "read" };
    expect(withSetup(opts({ mode: "full" }), look).mode).toBe("read");
    expect(withSetup(opts({ mode: "ask" }), { ...look, mode: "full" }).mode).toBe("ask");
    // What the person picked in the chat since is their own later choice.
    expect(withSetup(opts({ mode: "full", modePicked: true }), look).mode).toBe("full");
  });
});

describe("a run with a setup", () => {
  const platform = () => new FakePlatform({
    actions: [action("mail.draft.v1", "local"), action("notes.create.v1", "local"), action("notes.list.v1", "none")],
    script: [[text("Hi."), done()], [text("Again."), done()]],
  });
  const names = (p: FakePlatform, i: number) => (p.requests[i]?.tools ?? []).map((t) => t.name).filter((n) => /^(mail|notes)__/.test(n)).sort();
  // Prices, so a cost limit can be kept.
  const modelPrices = { m: { input: 1, output: 1 } };

  it("may change things only in its apps, still reads everywhere, and stays on the chat", async () => {
    const p = platform();
    const setup = { id: "a", name: "Mail only", apps: ["mail.*"] };
    const r = await runTurn(p, { text: "go", options: opts({ setup, modelPrices }) });
    expect(names(p, 0)).toEqual(["mail__draft__v1", "notes__list__v1"]);
    expect((await new AgentStore(p.store).getConversation(r.conversation.id))?.setup).toEqual(setup);
    // The next run of the chat, wherever it starts from, has it too.
    await runTurn(p, { conversationId: r.conversation.id, text: "more", options: opts({ modelPrices }) });
    expect(names(p, 1)).toEqual(["mail__draft__v1", "notes__list__v1"]);
  });

  it("never widens what the caller allows", async () => {
    const p = platform();
    await runTurn(p, { text: "go", options: opts({ setup: { id: "a", name: "A", apps: ["*"] }, allowedActions: ["notes.*"] }) });
    expect(names(p, 0)).toEqual(["notes__create__v1", "notes__list__v1"]);
  });

  it("stops at its own step limit", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1", "none")],
      script: Array.from({ length: 5 }, (_, i) => [tool(`t${i}`, "notes__list__v1", { page: i }), done("tool_use")]),
      invoke: (_a, input) => ({ status: "ok", output: input }),
    });
    const r = await runTurn(p, { text: "go", options: opts({ maxSteps: 25, setup: { id: "a", name: "Short", maxSteps: 2 } }) });
    expect(r.run.maxSteps).toBe(2);
    expect(p.invocations).toHaveLength(2);
  });

  it("does nothing in a bot's chat", async () => {
    const p = platform();
    const store = new AgentStore(p.store);
    const bot = { id: "bot_1", title: "B", createdAt: 1, updatedAt: 1, items: [], history: [], bot: true } as Conversation;
    await store.saveConversation(bot);
    const r = await runTurn(p, { conversationId: "bot_1", text: "go", options: opts({ setup: SUPPORT }) });
    expect(r.conversation.setup).toBeUndefined();
    expect(names(p, 0)).toContain("notes__create__v1");
  });
});
