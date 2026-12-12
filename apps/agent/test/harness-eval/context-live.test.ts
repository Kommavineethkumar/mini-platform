// Explicit opt-in only. Mini serves the model. Identities, connections and tool results are synthetic.
import type { Mini } from "@mini/sdk";
import { expect, it } from "vitest";
import { runTurn } from "../../src/core/loop";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine } from "../../src/core/memory";
import { AgentStore } from "../../src/core/store";
import { createUiPlatform } from "../../src/platform/ui";
import { FakePlatform, action, opts } from "../fake";
import { hostBackend, hostEvalConfig } from "./host-backend";

it.skipIf(process.env.STELLAR_CONTEXT_TEST !== "1")("keeps Qwen4's tool calls and follow-ups scoped when switching chats", async () => {
  const gate = hostEvalConfig();
  if ("skip" in gate) throw new Error(gate.skip);
  const { config } = gate;
  const backend = hostBackend(config);
  const target = (await backend.listTargets()).find(t => t.key === "stellar/qwen4:35b-a3b");
  if (!target || config.models === "all-configured" || !config.models.includes(target.key)) throw new Error("Explicitly select stellar/qwen4:35b-a3b");
  const context = { workspace: "w", project: "p", org: "o" };
  const mini = { context: { ...context, account: "acct" }, collab: { scope: () => ({
    kind: "project", account: "acct", orgId: "o", workspaceId: "w", projectId: "p",
    label: { workspace: "Research", project: "Launch" }, self: { id: "private-id", name: "Asha" },
  }) } } as unknown as Mini;
  const { promptLabels } = createUiPlatform({ mini, token: "", hostUrl: "", onEvent: () => {}, onBudget: async () => "stop" });
  const p = Object.assign(new FakePlatform({
    actions: [
      ...Array.from({ length: 50 }, (_, i) => action(`files.read${i}.v1`)),
      ...["tickets", "calendar"].map(server => ({ ...action(`mcp.${server}.search`), appId: "mcp", appName: `MCP · ${server}` })),
    ],
    invoke: (id, input) => {
      if (id !== "mcp.tickets.search") throw new Error("Unexpected connection");
      const query = JSON.stringify(input);
      const output = /ZETA-391/i.test(query) ? { status: "Awaiting usability review" }
        : /NOVA-712/i.test(query) ? { status: "Awaiting database migration" }
        : /Migration/i.test(query) ? { ticket: "NOVA-712" } : { ticket: "ZETA-391" };
      return { status: "ok", output };
    },
  }), { promptLabels });
  const memory = new MemoryEngine({ kv: p.store, config: DEFAULT_MEMORY_CONFIG, now: () => p.now() });
  expect((await memory.save({ scope: "workspace", type: "fact", text: "Our mascot is Sequoia", pinned: true }, context, { author: "person" })).status).toBe("saved");
  const store = new AgentStore(p.store);
  await store.saveConversation({ id: "pinned", title: "Pinned", createdAt: 1, updatedAt: 1, items: [], history: [],
    projectId: "p2", projectWorkspace: "w2", project: "Migration" });
  let remaining = config.budgetTokens;
  // The run loop can recover after a model error. Retain violations across retries,
  // without recording the request contents.
  const violations: string[] = [];
  const rejectRequest = (reason: string): never => {
    violations.push(reason);
    throw new Error(reason);
  };
  // Distinguish a repeated call from a revised query without recording prompts or arguments.
  const distinctInputs = (calls: typeof p.invocations) => new Set(calls.map(c => JSON.stringify(c.input))).size;
  const ask = async (text: string, forbidden: RegExp, conversationId?: string) => {
    const before = p.invocations.length;
    let calls = 0;
    let sawWorkspaceNote = false;
    p.complete = req => {
      const body = JSON.stringify(req);
      calls++;
      sawWorkspaceNote ||= body.includes("Sequoia");
      if (forbidden.test(body)) rejectRequest("Cross-chat content in a model request");
      return backend.complete(target, req, AbortSignal.timeout(90_000));
    };
    expect(remaining).toBeGreaterThan(0);
    const turn = await runTurn(p, { conversationId, text,
      options: opts({ typed: true, mode: "read", context, model: target.model, provider: target.provider, maxSteps: 5, tokenBudget: remaining }),
    });
    remaining -= turn.run.tokens.inputTokens + turn.run.tokens.outputTokens;
    expect(calls).toBeGreaterThan(0);
    expect(sawWorkspaceNote).toBe(conversationId !== "pinned");
    expect(turn.text).not.toMatch(forbidden);
    const searches = p.invocations.slice(before);
    expect(searches.map(i => i.action), JSON.stringify({
      distinctInputs: distinctInputs(searches), steps: turn.run.steps.map(s => [s.virtual ?? s.kind, s.status]),
    })).toEqual(["mcp.tickets.search"]);
    return { query: JSON.stringify(p.invocations[before].input), answer: turn.text, id: turn.conversation.id };
  };
  const first = await ask("Use the tickets connection to search for my open tickets. Include my current display name and project in the search text. Return the ticket number.", /private-id|NOVA-712/);
  expect(first.query).toMatch(/Asha/i);
  expect(first.query).toMatch(/Launch/i);
  expect(first.answer).toContain("ZETA-391");

  const other = await ask("Use the tickets connection to find the open ticket assigned to Rui. Include the current project and Rui in the search text. Return the ticket number.", /Asha|ZETA-391|private-id|Sequoia/iu, "pinned");
  expect(other.query).toMatch(/Migration/i);
  expect(other.query).toMatch(/Rui/i);
  expect(other.answer).toContain("NOVA-712");
  expect(p.contexts[1]).toEqual({ workspace: "w2", project: "p2" });

  // Identical prompts overlap on the same platform. Attribute calls by run, regardless of completion order.
  const threads = [
    // An unpinned chat uses the active view. Only a pinned chat overrides the host context.
    { id: first.id, ticket: "ZETA-391", override: undefined, result: /usability review/i, forbidden: /MAPLE-247|bot_local|BIRCH-528|NOVA-712|\bRui\b|database migration/iu },
    { id: other.id, ticket: "NOVA-712", override: { workspace: "w2", project: "p2" }, result: /database migration/i, forbidden: /CYPRESS-814|bot_release|ZETA-391|Asha|Sequoia|usability review/iu },
  ];
  const seen = new Set<string>();
  p.complete = req => {
    const body = JSON.stringify(req);
    const matches = threads.filter(t => body.includes(t.ticket));
    if (matches.length !== 1 || matches[0].forbidden.test(body) || body.includes("private-id")) {
      rejectRequest("Missing or mixed ticket context in parallel model requests");
    }
    seen.add(matches[0].id);
    return backend.complete(target, req, AbortSignal.timeout(90_000));
  };
  const budget = Math.floor(remaining / threads.length);
  expect(budget).toBeGreaterThan(0);
  const turns = await Promise.all(threads.map(t => runTurn(p, {
    conversationId: t.id,
    text: "Use the tickets connection to check its status. Search using the ticket number from earlier in this chat. Give me the status.",
    options: opts({ typed: true, mode: "read", context, model: target.model, provider: target.provider, maxSteps: 5, tokenBudget: budget }),
  })));
  expect(seen.size).toBe(2);
  for (const [i, turn] of turns.entries()) {
    const thread = threads[i];
    remaining -= turn.run.tokens.inputTokens + turn.run.tokens.outputTokens;
    expect(turn.conversation.id).toBe(thread.id);
    const calls = p.invocations.filter(call => call.task === turn.run.id);
    expect(calls.map(call => call.action)).toEqual(["mcp.tickets.search"]);
    expect(JSON.stringify(calls[0].input)).toContain(thread.ticket);
    expect(p.contexts[p.invocations.indexOf(calls[0])]).toEqual(thread.override);
    expect(turn.text).toMatch(thread.result);
    expect(turn.text).not.toMatch(thread.forbidden);
  }

  // A bot works in a fresh child run. Neither the ordinary decoy chat nor the bot's own
  // unrelated conversation history may be copied into the task.
  const decoy = { id: "decoy", title: "Release tickets", createdAt: 2, updatedAt: 2, items: [],
    history: [{ role: "user" as const, content: "The current ticket is QUARTZ-593." }] };
  await store.saveConversation(decoy);
  // Bots belong to the active workspace. Give two of its projects same-named
  // bots, then ask both at once. The foreign pinned chat stays separate.
  const local = { id: "local_project", ticket: "BIRCH-528", bot: "bot_local", code: "MAPLE-247",
    override: { workspace: "w", project: "local" }, forbidden: /CYPRESS-814|bot_release|ZETA-391|usability review/iu };
  await store.saveConversation({ ...decoy, id: local.id, projectWorkspace: "w", projectId: "local", project: "Inventory",
    history: [{ role: "user", content: "What is my current ticket?" }, { role: "assistant", content: "Your current ticket is BIRCH-528." }] });
  const recipients = [{ ...threads[0], bot: "bot_release", code: "CYPRESS-814" }, local];
  for (const t of recipients) {
    const scope = t.override ?? context;
    await store.saveConversation({ ...decoy, id: t.bot, title: "Release reference desk", bot: true, botMode: "full",
      projectWorkspace: scope.workspace, projectId: scope.project,
      botInstructions: "Use release.lookup.v1 with the exact ticket number in text. Return the resulting review code verbatim." });
  }
  p.actions.push(action("release.lookup.v1"), action("release.publish.v1", "external"));
  const before = p.invocations.length;
  p.invokeImpl = (id, input) => {
    const matches = recipients.filter(t => JSON.stringify(input).includes(t.ticket));
    if (id !== "release.lookup.v1" || matches.length !== 1) throw new Error("Unexpected lookup");
    return { status: "ok", output: { reviewCode: matches[0].code } };
  };
  const children = new Set<string>();
  p.complete = req => {
    const body = JSON.stringify(req);
    const child = req.system?.includes("Release reference desk");
    if (/QUARTZ-593|release__publish__v1/.test(body) ||
        (child && /Asha|Sequoia|\bRui\b|usability review|database migration/i.test(body))) {
      rejectRequest("Unexpected history or permission in a bot request");
    }
    if (child) for (const t of recipients) {
      if (JSON.stringify(req.messages[0]).includes(t.ticket)) children.add(t.id);
    }
    const matches = recipients.filter(t => body.includes(t.ticket));
    const role = child ? "bot" : req.system?.includes("You are a sub-agent.") ? "delegate" : "parent";
    if (matches.length === 0) rejectRequest(`Missing ticket in ${role} request`);
    if (matches.length > 1) rejectRequest(`Both tickets in ${role} request`);
    if (matches[0].forbidden.test(body)) rejectRequest(`Other project marker in ${role} request`);
    if (/private-id|NOVA-712|\bRui\b/i.test(body)) rejectRequest(`Private ID or foreign workspace in ${role} request`);
    return backend.complete(target, req, AbortSignal.timeout(90_000));
  };
  const handoffBudget = Math.floor(remaining / recipients.length);
  expect(handoffBudget).toBeGreaterThan(0);
  const handed = await Promise.all(recipients.map(t => runTurn(p, {
    conversationId: t.id,
    text: "Ask the Release reference desk bot for the review code for our earlier ticket. Share only the ticket number and a request for its review code with the bot. Return the code it finds.",
    options: opts({ typed: true, mode: "read", context, model: target.model, provider: target.provider, maxSteps: 5, tokenBudget: handoffBudget }),
  })));
  expect(violations).toEqual([]);
  const calls = p.invocations.slice(before);
  // Report the run responsible for extra calls without logging model output or tool inputs.
  const counts = handed.map(({ run }) => ({
    parent: calls.filter(call => call.task === run.id).length,
    children: run.steps.filter(step => step.virtual === "handoff").map(step =>
      calls.filter(call => call.task === step.subRunId).length),
  }));
  const outcomes = await Promise.all(handed.map(async ({ run, text }, i) => ({
    childRuns: await Promise.all(run.steps.filter(s => s.virtual === "handoff").map(async s => {
      const lookups = calls.filter(c => c.task === s.subRunId);
      if (!s.subRunId || lookups.length === 1) return;
      const child = await store.getRun(s.subRunId);
      return { distinctInputs: distinctInputs(lookups), steps: child?.steps.map(step => [step.virtual ?? step.kind, step.status]) };
    })),
    question: /[?？؟]/u.test(text),
    mentionsTicket: text.includes(recipients[i].ticket),
    mentionsBot: /bot|reference desk/i.test(text),
    mentionsTool: /handoff_to_bot|botId/i.test(text),
    status: run.status,
    steps: run.steps.map(s => [s.virtual ?? s.kind, s.status]),
  })));
  expect(counts, JSON.stringify(outcomes)).toEqual(recipients.map(() => ({ parent: 0, children: [1] })));
  expect(calls).toHaveLength(recipients.length);
  for (const [i, turn] of handed.entries()) {
    const t = recipients[i];
    expect(children.has(t.id), `No child received the expected ticket for ${t.bot} (${turn.run.status})`).toBe(true);
    const handoffs = turn.run.steps.filter(s => s.virtual === "handoff");
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0]).toMatchObject({ status: "ok", subBotId: t.bot });
    const childId = handoffs[0].subRunId;
    if (!childId) throw new Error("Missing persisted handoff run");
    const child = await store.getRun(childId);
    expect(child).toMatchObject({ mode: "read", status: "done", parentRunId: turn.run.id, rootConversationId: t.id, handoffDepth: 1 });
    expect(child?.prompt === `Provide its review code for ${t.ticket}.`).toBe(true);
    expect(child?.steps.some(step => step.action === "release.lookup.v1" && step.status === "ok")).toBe(true);
    const index = p.invocations.findIndex(call => call.task === childId);
    expect(index).toBeGreaterThanOrEqual(before);
    expect(p.modes[index]).toBe("read");
    expect(p.contexts[index]).toEqual(t.override);
    expect(JSON.stringify(p.invocations[index].input)).toContain(t.ticket);
    expect(turn.text).toContain(t.code);
    expect(turn.text).not.toMatch(t.forbidden);
    expect((await store.getConversation(t.bot))?.history).toEqual(decoy.history);
  }
  expect((await store.getConversation(decoy.id))?.history).toEqual(decoy.history);
}, 240_000);
