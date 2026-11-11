import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import type { ContentBlock, Conversation, ModelMessage } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const blocks = (message: ModelMessage): ContentBlock[] => typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
const results = (message: ModelMessage) => blocks(message).filter((block): block is Extract<ContentBlock, { type: "tool_result" }> => block.type === "tool_result");
const bot = (id: string, history: ModelMessage[] = []) => ({ id, title: "Harness bot", bot: true, createdAt: 1, updatedAt: 1, history, items: [] });

describe("agent harness upgrades", () => {
  it("keeps todo context out of the stable system prompt and saved transcript", async () => {
    const p = new FakePlatform({ script: [
      [tool("todo-1", "todo", { items: [{ text: "Check inbox", status: "in_progress" }] }), done("tool_use")],
      [text("Nothing needs attention."), done()],
    ] });
    const result = await runTurn(p, { text: "Check the inbox", options: opts() });
    expect(p.requests[0].system).toBe(p.requests[1].system);
    expect(JSON.stringify(p.requests[1].messages.at(-1)?.content)).toContain("Your checklist from earlier in this chat");
    expect(JSON.stringify(result.conversation.history)).not.toContain("Your checklist from earlier in this chat");
  });

  it("runs contiguous reads concurrently up to five and returns results in tool call order", async () => {
    const actions = Array.from({ length: 7 }, (_, i) => action(`notes.read${i}.v1`));
    const uses = actions.map((a, i) => ({ type: "tool_use" as const, id: `read-${i}`, name: a.id.replaceAll(".", "__"), input: {} }));
    const p = new FakePlatform({ actions, script: [[...uses, done("tool_use")], [text("Read all seven."), done()]] });
    let active = 0;
    let peak = 0;
    p.invokeImpl = async (id) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, id.endsWith("0.v1") ? 15 : 2));
      active--;
      return { status: "ok", output: { action: id } };
    };
    await runTurn(p, { text: "Read these", options: opts() });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(5);
    expect(results(p.requests[1].messages.at(-1)!).map((result) => result.toolUseId)).toEqual(uses.map((use) => use.id));
  });

  it("keeps mutating tool calls between read waves in their original order", async () => {
    const actions = [action("notes.read.v1"), action("notes.create.v1", "local"), action("tasks.read.v1")];
    const p = new FakePlatform({ actions, script: [[
      tool("before", "notes__read__v1", {}),
      tool("write", "notes__create__v1", {}),
      tool("after", "tasks__read__v1", {}),
      done("tool_use"),
    ], [text("Finished in order."), done()]] });
    const invoked: string[] = [];
    p.invokeImpl = async (id) => { invoked.push(id); return { status: "ok", output: { action: id } }; };
    await runTurn(p, { text: "Read, write, read", options: opts() });
    expect(invoked).toEqual(["notes.read.v1", "notes.create.v1", "tasks.read.v1"]);
  });

  it("returns malformed tool JSON as an actionable error without invoking it", async () => {
    const p = new FakePlatform({ actions: [action("notes.create.v1", "local")], script: [
      [
        { type: "tool_use_start", id: "bad-json", name: "notes__create__v1" },
        { type: "input_json_delta", partialJson: '{"text":' },
        done("max_tokens"),
      ],
      [text("I will retry in smaller pieces."), done()],
    ] });
    const result = await runTurn(p, { text: "Create a note", options: opts() });
    expect(p.invocations).toHaveLength(0);
    expect(result.run.steps.find((step) => step.toolUseId === "bad-json")).toMatchObject({ status: "error" });
    expect(results(p.requests[1].messages.at(-1)!)[0]).toMatchObject({ isError: true, content: expect.stringContaining("max_tokens") });
  });

  it("loads progressive tool schemas only after activate_tools names their namespace", async () => {
    const actions = Array.from({ length: 52 }, (_, i) => action(`app${i}.read.v1`));
    const p = new FakePlatform({ actions, script: [
      [tool("activate", "activate_tools", { namespaces: ["app0"] }), done("tool_use")],
      [text("Loaded the requested schema."), done()],
    ] });
    await runTurn(p, { text: "Find a tool", options: opts() });
    expect(p.requests[0].tools?.map((spec) => spec.name)).toContain("activate_tools");
    expect(p.requests[0].tools?.map((spec) => spec.name)).not.toContain("app0__read__v1");
    expect(JSON.stringify(p.requests[0].messages.at(-1)?.content)).toContain("Additional tool namespaces:");
    expect(p.requests[1].tools?.map((spec) => spec.name)).toContain("app0__read__v1");
    expect(p.requests[1].tools?.map((spec) => spec.name)).not.toContain("app1__read__v1");
  });

  it("keeps previously used tools active while listing unused tools in the same namespace", async () => {
    const actions = [action("notes.list.v1"), action("notes.create.v1", "local"), ...Array.from({ length: 50 }, (_, i) => action(`app${i}.read.v1`))];
    const history: ModelMessage[] = [
      { role: "assistant", content: [{ type: "tool_use", id: "old", name: "notes__list__v1", input: {} }] },
      { role: "user", content: [{ type: "tool_result", toolUseId: "old", content: "Previously read." }] },
      { role: "assistant", content: "Earlier reply." },
    ];
    const p = new FakePlatform({ actions, script: [[text("Ready."), done()]] });
    await new AgentStore(p.store).saveConversation({ id: "prior-tool", title: "Earlier", createdAt: 1, updatedAt: 1, items: [], history });
    await runTurn(p, { conversationId: "prior-tool", text: "Continue", options: opts() });
    const names = p.requests[0].tools?.map((spec) => spec.name) ?? [];
    expect(names).toContain("notes__list__v1");
    expect(names).not.toContain("notes__create__v1");
    expect(JSON.stringify(p.requests[0].messages.at(-1)?.content)).toContain("notes (1)");
  });

  it("keeps bot reads available, filters writes by allowlist, and releases after a failed read", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1"), action("notes.create.v1", "local"), action("tasks.delete.v1", "destructive")],
      script: [[tool("read", "notes__list__v1", {}), done("tool_use")], [text("The read timed out safely."), done()]],
    });
    await new AgentStore(p.store).saveConversation({ ...bot("bot"), botMode: "full", botAllowedActions: ["notes.create.v1"] });
    p.invokeImpl = async () => { throw new Error("read timed out"); };
    const result = await runTurn(p, { conversationId: "bot", text: "List notes", options: opts({ mode: "full" }) });
    const names = p.requests[0].tools?.map((spec) => spec.name) ?? [];
    expect(names).toContain("notes__list__v1");
    expect(names).toContain("notes__create__v1");
    expect(names).not.toContain("tasks__delete__v1");
    expect(result.run.status).toBe("done");
    expect(results(p.requests[1].messages.at(-1)!)[0]).toMatchObject({ isError: true, content: expect.stringContaining("read timed out") });
    expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  });

  it("carries the Bot action allowlist into delegated runs", async () => {
    const p = new FakePlatform({
      actions: [action("notes.create.v1", "local"), action("tasks.delete.v1", "destructive")],
      script: [
        [tool("delegate", "delegate", { task: "Inspect available tools", mode: "full" }), done("tool_use")],
        [text("Only the allowed write was visible."), done()],
        [text("Done."), done()],
      ],
    });
    await new AgentStore(p.store).saveConversation({ ...bot("bot"), botMode: "full", botAllowedActions: ["notes.create.v1"] });
    await runTurn(p, { conversationId: "bot", text: "Delegate inspection", options: opts({ mode: "full" }) });
    const childNames = p.requests[1].tools?.map((spec) => spec.name) ?? [];
    expect(childNames).toContain("notes__create__v1");
    expect(childNames).not.toContain("tasks__delete__v1");
  });

  it("clamps delegate settings, includes the requested skill, and streams child-step summaries", async () => {
    const p = new FakePlatform({ actions: [action("notes.list.v1"), action("agent.skill.read.v1", "none", "agent")], script: [
      [tool("delegate", "delegate", { task: "List the notes", mode: "read", maxSteps: 4, skill: "/triage" }), done("tool_use")],
      [tool("child-read", "notes__list__v1", {}), done("tool_use")],
      [text("There are two notes."), done()],
      [text("The child found two notes."), done()],
    ] });
    p.skills = [{ id: "profile:triage", name: "triage", description: "Check the notes carefully.", source: "profile", body: "Compare titles and report counts." }];
    const result = await runTurn(p, { text: "Delegate a read", options: opts() });
    const delegateStep = result.run.steps.find((step) => step.virtual === "delegate")!;
    const child = await new AgentStore(p.store).getRun(delegateStep.subRunId!);
    expect(delegateStep.input).toMatchObject({ mode: "read", maxSteps: 4, skill: "/triage" });
    expect(child).toMatchObject({ mode: "read", maxSteps: 4 });
    expect(JSON.stringify(p.requests[1].messages[0].content)).toContain("Compare titles and report counts.");
    expect(p.events.some((event) => event.type === "run" && event.run.id === result.run.id && event.run.steps.some((step) => step.virtual === "delegate" && step.summary?.includes("notes.list.v1")))).toBe(true);
  });

  it("retains a bot claim and notifies the user after an ambiguous write failure", async () => {
    const p = new FakePlatform({ actions: [action("notes.create.v1", "local")], script: [[tool("write", "notes__create__v1", {}), done("tool_use")]] });
    await new AgentStore(p.store).saveConversation({ ...bot("bot"), botMode: "full", botAllowedActions: ["notes.*"] });
    p.invokeImpl = async () => { throw new Error("connection lost"); };
    await runTurn(p, { conversationId: "bot", text: "Create note", options: opts({ mode: "full" }) });
    expect(await p.store.get("conv-lock:bot")).toBeTruthy();
    expect(p.events.some((event) => event.type === "island" && event.state === "needs")).toBe(true);
  });

  it("releases a bot claim when a mutating action is rejected before execution", async () => {
    const p = new FakePlatform({ actions: [action("notes.create.v1", "local")], script: [
      [tool("rejected", "notes__create__v1", {}), done("tool_use")],
      [text("The input was rejected."), done()],
    ] });
    await new AgentStore(p.store).saveConversation({ ...bot("bot"), botMode: "full", botAllowedActions: ["notes.create.v1"] });
    p.invokeImpl = async () => { throw Object.assign(new Error("invalid note"), { code: "invalid_input" }); };
    const result = await runTurn(p, { conversationId: "bot", text: "Create note", options: opts({ mode: "full" }) });
    expect(result.run.status).toBe("done");
    expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  });

  it("saves bot state and finishes quiet checks without changing conversation history", async () => {
    const history: ModelMessage[] = [{ role: "user", content: "Earlier" }, { role: "assistant", content: "Already checked." }];
    const p = new FakePlatform({ script: [[
      tool("quiet", "finish_quiet_check", { summary: "No changes found", statePatch: { lastSeen: 12 } }),
      done("tool_use"),
    ]] });
    await new AgentStore(p.store).saveConversation({ ...bot("bot", history) });
    await p.store.set("bot-state:bot", { cursor: 11, retained: true });
    const result = await runTurn(p, { conversationId: "bot", text: "Check for updates", options: opts() });
    expect(result.run).toMatchObject({ status: "done", reason: "quiet_check" });
    expect(result.conversation.history).toEqual(history);
    expect(result.conversation.quietChecks).toMatchObject({ count: 1, lastSummary: "No changes found" });
    expect(await p.store.get("bot-state:bot")).toEqual({ cursor: 11, retained: true, lastSeen: 12 });
    expect(blocks(p.requests[0].messages.at(-1)!).map((block) => block.type === "text" ? block.text : "").join("\n")).toContain('<bot_state>{"cursor":11,"retained":true}</bot_state>');
    expect(await p.store.get("conv-lock:bot")).toBeUndefined();
  });

  it("offers a two-stage model escalation from triage to the bot's primary model", async () => {
    const p = new FakePlatform({ script: [
      [tool("escalate", "escalate_model", { reason: "The task needs deeper reasoning." }), done("tool_use")],
      [text("Completed with the primary model."), done()],
    ] });
    await new AgentStore(p.store).saveConversation({ ...bot("bot"), botModel: "primary-model", botTriageModel: "triage-model" });
    await runTurn(p, { conversationId: "bot", text: "Complex question", options: opts({ model: "triage-model" }) });
    expect(p.requests[0].model).toBe("triage-model");
    expect(p.requests[0].tools?.map((spec) => spec.name)).toContain("escalate_model");
    expect(p.requests[1].model).toBe("primary-model");
    expect(p.requests[1].tools?.map((spec) => spec.name)).not.toContain("escalate_model");
  });

  it("adds expected schema keys to invalid-input tool results and raises large-window output defaults", async () => {
    const create = { ...action("notes.create.v1", "local"), input: { type: "object", required: ["title"], properties: { title: { type: "string" }, body: { type: "string" } } } };
    const p = new FakePlatform({ actions: [create], script: [
      [tool("invalid", "notes__create__v1", {}), done("tool_use")],
      [text("I will retry with the schema."), done()],
    ] });
    p.invokeImpl = async () => { throw Object.assign(new Error("title is required"), { code: "invalid_input" }); };
    await runTurn(p, { text: "Create", options: opts({ contextWindow: 64_000 }) });
    expect(p.requests[0].maxTokens).toBe(8192);
    expect(results(p.requests[1].messages.at(-1)!)[0].content).toContain("required keys [title]; properties [title, body]");
  });

  it("creates and persists a Bot conversation through agent.bot.create.v1", async () => {
    const data = new Map<string, unknown>();
    const ctx = {
      context: { workspace: "local:workspace" },
      async cap(cap: string, op: string, args: Record<string, any>) {
        if (cap !== "storage.kv") throw new Error(`unexpected ${cap}/${op}`);
        if (op === "get") return { value: data.get(args.key!) };
        if (op === "set") { data.set(args.key!, args.value); return {}; }
        if (op === "compareExchange") {
          const expected = args.expected.present ? args.expected.value : undefined;
          if (JSON.stringify(data.get(args.key)) !== JSON.stringify(expected)) return { swapped: false };
          if (args.replacement.present) data.set(args.key, args.replacement.value);
          else data.delete(args.key);
          return { swapped: true };
        }
        throw new Error(`unexpected storage.kv/${op}`);
      },
    };
    const created = await worker["agent.bot.create.v1"]({ title: "Inbox scout", botRole: "Researcher", botMode: "ask", botModel: "primary", botAllowedActions: ["notes.*"] }, ctx as never);
    expect(created).toMatchObject({ title: "Inbox scout", bot: true });
    expect(data.get(`conv:${created.conversationId}`)).toMatchObject({ bot: true, botRole: "Researcher", botMode: "ask", botModel: "primary", botAllowedActions: ["notes.*"] });
    expect(data.get("conversations")).toEqual([expect.objectContaining({ id: created.conversationId, bot: true, botRole: "Researcher", botMode: "ask" })]);
  });

  it("accepts image blocks in user messages and image-bearing tool results", () => {
    const message: ModelMessage = { role: "user", content: [
      { type: "text", text: "Describe this." },
      { type: "image", mediaType: "image/png", data: "aW1hZ2U=" },
      { type: "tool_result", toolUseId: "call_1", content: [
        { type: "text", text: "Attached result:" },
        { type: "image", mediaType: "image/webp", data: "d2VicA==" },
      ] },
    ] };
    expect(JSON.stringify(message)).toContain("image/webp");
  });

  it("preserves bot schedule hints and prunes oldest saved image payloads before the KV size cap", async () => {
    const store = new AgentStore(new FakePlatform().store);
    const oldData = "A".repeat(220_000);
    const latestData = "B".repeat(220_000);
    const conversation: Conversation = {
      id: "image-size", title: "Images", bot: true, botScheduleHint: "Check every morning", createdAt: 1, updatedAt: 1,
      items: [
        { kind: "user", id: "old", text: "old", at: 1, attachments: [{ kind: "image", label: "Old", mediaType: "image/png", data: oldData }] },
        { kind: "user", id: "latest", text: "latest", at: 2, attachments: [{ kind: "image", label: "Latest", mediaType: "image/jpeg", data: latestData }] },
      ],
      history: [
        { role: "user", content: [{ type: "image", mediaType: "image/png", data: oldData }, { type: "text", text: "old" }] },
        { role: "assistant", content: "Seen." },
        { role: "user", content: [{ type: "image", mediaType: "image/jpeg", data: latestData }, { type: "text", text: "latest" }] },
      ],
    };
    await store.saveConversation(conversation);
    const saved = await store.getConversation(conversation.id);
    expect(saved?.items[0]).toMatchObject({ attachments: [{ kind: "image", label: "Old" }] });
    expect(saved?.items[1]).toMatchObject({ attachments: [{ kind: "image", label: "Latest", data: latestData }] });
    expect(saved?.botScheduleHint).toBe("Check every morning");
    const summary = (await store.listConversations()).find((item) => item.id === conversation.id);
    expect(summary?.botScheduleHint).toBe("Check every morning");
    expect(JSON.stringify(saved).length).toBeLessThanOrEqual(750_000);

    const historyStore = new AgentStore(new FakePlatform().store);
    const historyConversation: Conversation = {
      id: "history-images", title: "Old images", createdAt: 1, updatedAt: 1, items: [],
      history: [
        { role: "user", content: [{ type: "image", mediaType: "image/png", data: "C".repeat(400_000) }] },
        { role: "assistant", content: "Seen." },
        { role: "user", content: [{ type: "image", mediaType: "image/png", data: "D".repeat(400_000) }] },
      ],
    };
    await historyStore.saveConversation(historyConversation);
    const historySaved = await historyStore.getConversation(historyConversation.id);
    expect(historySaved?.history[0].content).toEqual([{ type: "text", text: "[earlier image]" }]);
    expect(JSON.stringify(historySaved?.history)).toContain("D".repeat(400_000));
    expect(JSON.stringify(historySaved).length).toBeLessThanOrEqual(750_000);
  });
});
