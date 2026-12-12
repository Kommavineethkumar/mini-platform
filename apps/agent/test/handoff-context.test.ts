import { expect, it } from "vitest";
import { handoffPayload } from "../src/core/handoff";
import { runTurn } from "../src/core/loop";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine } from "../src/core/memory";
import { AgentStore } from "../src/core/store";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

it("keeps intentional summaries and passes on only a directly quoted message when requested", () => {
  const original = { task: "Plan pickup", contextSummary: "Use the west gate" };
  expect(handoffPayload("Send the delivery details to Logistics", original.task, original.contextSummary, () => [])).toEqual(original);
  expect(handoffPayload("Ask Logistics about pickup. Only give me the ETA.", original.task, original.contextSummary, () => [])).toEqual(original);
  expect(handoffPayload("Only provide me the ETA.", original.task, original.contextSummary, () => [])).toEqual(original);
  expect(handoffPayload("Send only BOX-42.", original.task, original.contextSummary, () => []))
    .toEqual({ task: "BOX-42", contextSummary: "" });
  expect(handoffPayload('Share only "Please confirm pickup."', original.task, original.contextSummary, () => []))
    .toEqual({ task: "Please confirm pickup.", contextSummary: "" });
});

it.each([
  "Only provide the bot SHIP-22.",
  "Only share with them SHIP-22.",
  "Only tell the assistant SHIP-22.",
])("respects the exact reference in %s", prompt => {
  expect(handoffPayload(prompt, "Review SHIP-22 for Nora", "Private note", () => []))
    .toEqual({ task: "SHIP-22", contextSummary: "" });
});

it.each([
  "Send only the order ID and a request for its status to the bot.",
  "Pass along just the order ID and a request for its status.",
  "Only pass along the order ID and the request for its status.",
  "Only provide the order ID and a request for its status.",
  "Only tell the bot the order ID and a request for its status.",
  "Only share with them the order ID and a request for its status.",
  "Only give it the order ID and a request for its status.",
  "Send the bot only the order ID and a request for its status.",
  "Share with the bot only the order ID and a request for its status.",
  "Forward to them just the order ID and a request for its status.",
])("does not forward extra context with %s", prompt => {
  const payload = handoffPayload(prompt, "Get status for SHIP-22, customer Nora", "Review pending", () => [
    { role: "user", content: "Check SHIP-22." },
  ]);
  expect(payload).toEqual({ task: "Provide its status for SHIP-22.", contextSummary: "" });
});

it("recognizes a trailing bot recipient without broadening the permitted reference", () => {
  const history = () => [{ role: "user" as const, content: "Track SHIP-22." }];
  const expected = { task: "SHIP-22", contextSummary: "" };
  expect(handoffPayload("Share only the order ID with the bot.", "SHIP-22", "Customer Nora", history)).toEqual(expected);
  expect(handoffPayload("Send only SHIP-22 to the agent.", "Customer Nora", "", history)).toEqual(expected);
  expect(handoffPayload("Share only the order ID with the bot and Nora.", "SHIP-22", "", history)).toBeUndefined();
  expect(handoffPayload("Share only the order ID with the bot.", "SHIP-23", "", history)).toBeUndefined();
});

it("limits sharing to one verified reference, including when only the summary mentions it", () => {
  const history = () => [{ role: "assistant" as const, content: "Dispatch reference SHIP-22" }];
  expect(handoffPayload("Only share the order ID.", "Look this up", "SHIP-22, customer Nora", history))
    .toEqual({ task: "SHIP-22", contextSummary: "" });
  expect(handoffPayload("Only share the order ID. Do not send INV-18.", "INV-18", "", history)).toBeUndefined();
  expect(handoffPayload("Only share 129.45.", "129", "", history)).toBeUndefined();
  expect(handoffPayload("Only share the order ID.", "SHIP-22", "INV-18", history)).toBeUndefined();
  expect(handoffPayload("Only share the order ID.", "INV-18", "", history)).toBeUndefined();
  expect(handoffPayload("Only share the order ID.", "SHIP-22", "", () => [...history(), { role: "user", content: "SHIP-31" }])).toBeUndefined();
  expect(handoffPayload("Only share the order ID.", "SHIP-22", "", () => [{ role: "assistant", content: [
    { type: "thinking", thinking: "SHIP-22", signature: "s" },
    { type: "tool_use", name: "search", id: "k", input: { text: "SHIP-22" } },
  ] }])).toBeUndefined();
});

it.each([
  { task: "Get the review code for ZETA-391." },
  { task: "Asha wants the review code for ZETA-391, awaiting usability review.", delegate: true },
  { task: "Get the review code for ZETA-391.", contextSummary: "Awaiting usability review by Asha." },
  { task: "Asha wants the review code for ZETA-391, awaiting usability review. Mascot Sequoia." },
])("keeps an explicitly limited handoff free of extra details from either field or chat (%#)", async (payload) => {
  const context = { workspace: "w", project: "p" };
  const p = Object.assign(new FakePlatform({
    actions: [action("release.lookup.v1"), action("release.publish.v1", "external")],
    script: [
      [tool("h", "delegate" in payload ? "delegate" : "handoff_to_bot", { botId: "desk", task: payload.task, contextSummary: payload.contextSummary }), done("tool_use")],
      [text("CYPRESS-814"), done()],
      [text("CYPRESS-814"), done()],
    ],
  }), { promptLabels: () => ({ person: "Asha", workspace: "Research" }) });
  const memory = new MemoryEngine({ kv: p.store, config: DEFAULT_MEMORY_CONFIG, now: () => p.now() });
  await memory.save({ scope: "workspace", type: "fact", text: "Our mascot is Sequoia", pinned: true }, context, { author: "person" });
  const store = new AgentStore(p.store);
  const base = { createdAt: 1, updatedAt: 1, items: [] };
  await store.saveConversation({ ...base, id: "source", title: "Release",
    history: [{ role: "user", content: "ZETA-391 is awaiting usability review." }] });
  await store.saveConversation({ ...base, id: "desk", title: "Release reference desk", bot: true, botMode: "full",
    history: [{ role: "user", content: "The old ticket is QUARTZ-593." }] });
  await runTurn(p, { conversationId: "source", text: "Give the bot only the ticket number and the request for its review code.",
    options: opts({ typed: true, context, mode: "read" }) });
  expect(p.requests).toHaveLength(3);
  const [parent, child] = p.requests;
  expect(parent.system).toContain("Asha");
  expect(parent.system).toContain("Sequoia");
  expect(JSON.stringify(parent.messages)).toContain("awaiting usability review");
  expect(child.system).toContain("Release reference desk");
  expect(child.tools?.some(t => ["delegate", "delegate_parallel", "handoff_to_bot"].includes(t.name))).toBe(false);
  expect(child.messages[0].content).toContain("ZETA-391");
  expect(child.messages[0].content).toContain("review code");
  expect(JSON.stringify(child)).not.toMatch(/Asha|Sequoia|awaiting usability review|QUARTZ-593|release__publish__v1/i);
});

it("keeps the tool catalog before the request so the bot response stays last", async () => {
  const p = new FakePlatform({
    actions: Array.from({ length: 52 }, (_, i) => action(`files.read${i}.v1`)),
    script: [
      [tool("h", "handoff_to_bot", { botId: "desk", task: "Review SHIP-22" }), done("tool_use")],
      [text("Code CYPRESS-814"), done()],
      [text("CYPRESS-814"), done()],
    ],
  });
  await new AgentStore(p.store).saveConversation({ id: "desk", title: "Review desk", bot: true,
    createdAt: 1, updatedAt: 1, items: [], history: [] });
  const prompt = "Ask the Review desk bot for the code for SHIP-22.";
  const turn = await runTurn(p, { text: prompt, options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  const last = p.requests[2].messages;
  expect(last.at(-1)?.content).toEqual([expect.objectContaining({ type: "tool_result", content: expect.stringContaining("CYPRESS-814") })]);
  expect(last[0].content).toEqual([
    expect.objectContaining({ type: "text", text: expect.stringContaining("Additional tool namespaces:") }),
    expect.objectContaining({ type: "text", text: prompt }),
  ]);
  expect(JSON.stringify(turn.conversation.history)).not.toContain("Additional tool namespaces:");
});

it("keeps recovered tool results ahead of the catalog and the new request", async () => {
  const p = new FakePlatform({ actions: Array.from({ length: 52 }, (_, i) => action(`files.read${i}.v1`)),
    script: [[text("Ready."), done()]] });
  await new AgentStore(p.store).saveConversation({ id: "interrupted", title: "Open", createdAt: 1, updatedAt: 1, items: [],
    history: [{ role: "user", content: "Look up the ticket" },
      { role: "assistant", content: [{ type: "tool_use", name: "files__read1__v1", id: "pending", input: {} }] }] });
  await runTurn(p, { conversationId: "interrupted", text: "Continue", options: opts() });
  expect(p.requests[0].messages.at(-1)?.content).toEqual([
    expect.objectContaining({ type: "tool_result", toolUseId: "pending" }),
    expect.objectContaining({ type: "text", text: expect.stringContaining("Additional tool namespaces:") }),
    expect.objectContaining({ type: "text", text: "Continue" }),
  ]);
});

it.each(["unique", "duplicate", "archived", "other project", "other workspace", "ordinary chat", "background"])(
  "only identifies a uniquely named local bot to the parent model (%s)", async kind => {
    const p = new FakePlatform({ script: [[text("OK"), done()]] });
    const store = new AgentStore(p.store);
    const base = { createdAt: 1, updatedAt: 1, items: [], history: [], bot: true };
    await store.saveConversation({ ...base, id: "unrelated_bot", title: "Unrelated helper" });
    const desk = { ...base, id: "desk_273", title: "Release reference desk", archived: kind === "archived",
      bot: kind !== "ordinary chat", projectId: kind === "other project" ? "another" : "p",
      projectWorkspace: kind === "other workspace" ? "elsewhere" : "w" };
    await store.saveConversation(desk);
    if (kind === "duplicate") await store.saveConversation({ ...desk, id: "duplicate_bot" });
    await runTurn(p, { text: "Ask the Release reference desk bot for the review code.",
      options: opts({ typed: kind !== "background", context: { workspace: "w", project: "p" }, mode: "read" }) });
    expect(p.requests).toHaveLength(1);
    const system = p.requests[0].system;
    expect(system?.includes("desk_273")).toBe(kind === "unique");
    expect(system?.includes("one matching reference in this chat")).toBe(kind === "unique");
    expect(system).not.toMatch(/unrelated_bot|Unrelated helper|duplicate_bot/);
  },
);

it.each(["delegate", "delegate_parallel"])("keeps a limited named bot request out of generic %s runs", async method => {
  const task = "Get SHIP-22 for Asha in Launch.";
  const p = new FakePlatform({ actions: [action("calendar.read.v1"), action("notes.read.v1")], script: [
    [tool("h", method, method === "delegate" ? { task } : { tasks: [{ task }, { task: "Find Asha" }] }), done("tool_use")],
    [text("Please clarify."), done()],
    [text("Unexpected child"), done()],
    [text("Unexpected child"), done()],
  ] });
  await new AgentStore(p.store).saveConversation({ id: "desk", title: "Review desk", bot: true,
    createdAt: 1, updatedAt: 1, items: [], history: [] });
  const result = await runTurn(p, { text: "Ask the Review desk bot for the review code. Share only SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  expect(p.requests).toHaveLength(2);
  expect(result.run.steps.some(s => s.subRunId || s.children?.length)).toBe(false);
  const names = p.requests[0].tools?.map(t => t.name);
  expect(names).toContain("handoff_to_bot");
  expect(names).not.toContain(method);
});

it.each(["delegate", "handoff_to_bot"])("allows follow-up app actions but keeps the restricted bot from forwarding via %s", async method => {
  const p = new FakePlatform({ actions: [action("release.lookup.v1"), action("notes.read.v1")], script: [
    [tool("guess", "release__lookup__v1", { text: "SHIP-22" }), done("tool_use")],
    [tool("h", "handoff_to_bot", { botId: "desk", task: "SHIP-22" }), tool("same-batch", "release__lookup__v1", { text: "SHIP-22" }), done("tool_use")],
    [tool("relay", method, { botId: "other", task: "Review SHIP-22" }),
      tool("child", "release__lookup__v1", { text: "SHIP-22" }), done("tool_use")],
    [text("Reviewed."), done()],
    [tool("follow", "notes__read__v1", {}), done("tool_use")],
    [text("Reviewed, notes checked."), done()],
  ] });
  await new AgentStore(p.store).saveConversation({ id: "desk", title: "Review desk", bot: true,
    createdAt: 1, updatedAt: 1, items: [], history: [] });
  await new AgentStore(p.store).saveConversation({ id: "other", title: "Other desk", bot: true,
    createdAt: 1, updatedAt: 1, items: [], history: [] });
  const turn = await runTurn(p, { text: "Ask the Review desk bot for a review. Only provide the bot SHIP-22. Then check my notes.",
    options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  const childId = turn.run.steps.find(s => s.virtual === "handoff")?.subRunId;
  expect(childId).toBeTruthy();
  expect(p.invocations.map(i => [i.task, i.action])).toEqual([[childId, "release.lookup.v1"], [turn.run.id, "notes.read.v1"]]);
  expect(p.requests[0].tools?.some(t => t.name === "release__lookup__v1")).toBe(false);
  expect(p.requests[0].tools?.find(t => t.name === "handoff_to_bot")?.inputSchema).toMatchObject({
    properties: { botId: { enum: ["desk"] } },
  });
  expect(p.requests[4].tools?.some(t => t.name === "notes__read__v1")).toBe(true);
  expect(p.requests[2].tools?.some(t => t.name === method)).toBe(false);
  expect(p.requests[2].tail ?? "").not.toContain("lookup succeeded");
  expect(p.requests[3].tail).toContain("lookup succeeded");
  expect(p.requests[3].tools?.some(t => t.name === "release__lookup__v1")).toBe(true);
  expect(p.requests[4].tail ?? "").not.toContain("lookup succeeded");
  expect(p.requests).toHaveLength(6);
  expect(turn.text).toBe("Reviewed, notes checked.");
  for (const request of [p.requests[0], p.requests[2]]) {
    expect(request.system).toContain("Use the available read-only tools");
    expect(request.system).toContain("Do not change data");
  }
  expect(p.requests[0].system).toContain('handoff_to_bot with botId "desk"');
  expect(p.requests[2].system).not.toContain('botId "desk"');
});

it.each(["same reply", "next reply"])("does not repeat a successful restricted read-only bot request in the %s", async when => {
  const ask = (id: string) => tool(id, "handoff_to_bot", { botId: "desk", task: "SHIP-22" });
  const p = new FakePlatform({ script: [
    [ask("first"), ...(when === "same reply" ? [ask("again")] : []), done("tool_use")],
    [text("Approved."), done()],
    ...(when === "next reply" ? [[ask("again"), done("tool_use")]] : []),
    [text("Approved."), done()],
    [text("Unexpected follow-up."), done()],
  ] });
  await new AgentStore(p.store).saveConversation({ id: "desk", title: "Review desk", bot: true,
    createdAt: 1, updatedAt: 1, items: [], history: [] });
  const turn = await runTurn(p, { text: "Ask the Review desk bot for a review. Share only SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  expect(turn.run.steps.filter(s => s.virtual === "handoff")).toHaveLength(1);
  expect(p.requests[2].tools?.some(t => t.name === "handoff_to_bot") ?? false).toBe(false);
  expect(p.requests[2].tail).toContain("The requested bot already ran");
  expect(p.requests[2].system).toBe(p.requests[0].system);
  expect(turn.text).toBe("Approved.");
});

it("still offers a restricted handoff after invalid arguments are corrected", async () => {
  const p = new FakePlatform({ script: [
    [tool("incomplete", "handoff_to_bot", { botId: "desk" }), done("tool_use")],
    [tool("corrected", "handoff_to_bot", { botId: "desk", task: "SHIP-22" }), done("tool_use")],
    [text("Approved."), done()],
    [text("Approved."), done()],
  ] });
  await new AgentStore(p.store).saveConversation({ id: "desk", title: "Review desk", bot: true,
    createdAt: 1, updatedAt: 1, items: [], history: [] });
  const turn = await runTurn(p, { text: "Ask the Review desk bot for a review. Share only SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  expect(p.requests[1].tools?.some(t => t.name === "handoff_to_bot")).toBe(true);
  expect(p.requests[1].tail ?? "").not.toContain("already ran");
  expect(turn.run.steps.filter(s => s.virtual === "handoff" && s.status === "ok")).toHaveLength(1);
  expect(turn.text).toBe("Approved.");
});

it.each(["recovers", "still missing", "question", "ambiguous"])("nudges a skipped read-only handoff at most once (%s)", async kind => {
  const p = new FakePlatform({ script: [
    [text(kind === "question" ? "Which ticket should I use?" : "No review code available."), done()],
    kind === "recovers" ? [tool("h", "handoff_to_bot", { botId: "desk", task: "SHIP-22" }), done("tool_use")] : [text("Still unavailable."), done()],
    [text("Approved."), done()],
    [text("Approved."), done()],
  ] });
  const store = new AgentStore(p.store);
  const desk = { id: "desk", title: "Review desk", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] };
  await store.saveConversation(desk);
  if (kind === "ambiguous") await store.saveConversation({ ...desk, id: "other" });
  const turn = await runTurn(p, { text: "Ask the Review desk bot for a review. Share only SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  expect(p.requests).toHaveLength(kind === "recovers" ? 4 : kind === "still missing" ? 2 : 1);
  expect(turn.run.steps.filter(s => s.virtual === "handoff")).toHaveLength(kind === "recovers" ? 1 : 0);
  if (kind === "recovers" || kind === "still missing") {
    expect(JSON.stringify(p.requests[1].messages)).not.toContain("No review code available.");
    expect(p.requests[1].tail).toContain("has not been contacted");
    const saved = await store.getConversation(turn.conversation.id);
    expect(JSON.stringify(saved?.history)).toContain("Share only SHIP-22");
    expect(JSON.stringify(saved?.history)).not.toMatch(/No review code available|has not been contacted/);
  }
  if (kind === "recovers") {
    expect(turn.text).toBe("Approved.");
    expect(p.requests[3].tail).toContain("The requested bot already ran");
    expect(JSON.stringify(p.requests[3].messages)).toContain("Approved.");
  }
});

it.each(["wrong recipient", "duplicate title", "outside workspace"])("does not let a model guess a named bot (%s)", async kind => {
  const p = new FakePlatform({ script: [
    [tool("h", "handoff_to_bot", { botId: "guess", task: "Review SHIP-22" }), done("tool_use")],
    [text("Please clarify the intended recipient."), done()],
    [text("Unexpected child"), done()],
  ] });
  const store = new AgentStore(p.store);
  const base = { createdAt: 1, updatedAt: 1, items: [], history: [], bot: true };
  await store.saveConversation({ ...base, id: "desk", title: "Review desk" });
  await store.saveConversation({ ...base, id: "guess", title: kind === "wrong recipient" ? "Other" : "Review desk",
    projectWorkspace: kind === "outside workspace" ? "w2" : "w" });
  await runTurn(p, { text: "Ask the Review desk bot to review SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w" }, mode: "read" }) });
  expect(p.requests).toHaveLength(2);
  expect(JSON.stringify(p.requests[1].messages)).toContain("recipient");
});

it.each(["delegate", "handoff_to_bot"])("keeps a pinned chat outside the local bot directory even if the model guesses an ID via %s", async method => {
  const p = new FakePlatform({ script: [
    [tool("h", method, { botId: "desk", task: "Review SHIP-22" }), done("tool_use")],
    [text("Please clarify the recipient."), done()],
    [text("Unexpected child"), done()],
  ] });
  const store = new AgentStore(p.store);
  const base = { createdAt: 1, updatedAt: 1, items: [], history: [] };
  await store.saveConversation({ ...base, id: "desk", title: "Local desk", bot: true, botInstructions: "LOCAL-DESK-ONLY" });
  await store.saveConversation({ ...base, id: "remote", title: "Pinned", projectWorkspace: "w2", projectId: "p2" });
  const result = await runTurn(p, { conversationId: "remote", text: "Get a bot to review SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w", project: "p" }, mode: "read" }) });
  expect(result.run.steps.some(s => s.subBotId || s.subRunId)).toBe(false);
  expect(p.requests).toHaveLength(2);
  expect(JSON.stringify(p.requests)).not.toContain("LOCAL-DESK-ONLY");
  expect(p.requests[0].tools?.some(t => t.name === "handoff_to_bot")).toBe(false);
});

it.each(["delegate", "handoff_to_bot"].flatMap(method =>
  ["other project", "other workspace", "archived"].map(reason => ({ method, reason })),
))("rejects $method to an unavailable bot even without a named recipient ($reason)", async ({ method, reason }) => {
  const p = new FakePlatform({ script: [
    [tool("h", method, { botId: "elsewhere", task: "Review SHIP-22" }), done("tool_use")],
    [text("Please clarify the recipient."), done()],
    [text("Unexpected child"), done()],
  ] });
  const store = new AgentStore(p.store);
  await store.saveConversation({ id: "elsewhere", title: "Other desk", createdAt: 1, updatedAt: 1,
    items: [], history: [], bot: true, archived: reason === "archived",
    projectWorkspace: reason === "other workspace" ? "w2" : "w", projectId: reason === "other project" ? "other" : "p" });
  await runTurn(p, { text: "Get a bot to review SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w", project: "p" }, mode: "read" }) });
  expect(p.requests).toHaveLength(2);
  expect(JSON.stringify(p.requests[1].messages)).toContain("recipient");
});

it.each(["delegate", "handoff_to_bot"].flatMap(method =>
  ["duplicate", "moved", "archived", "different project"].map(change => ({ method, change })),
))("rechecks the named recipient after the model responds ($method, $change)", async ({ method, change }) => {
  const p = new FakePlatform({ script: [
    [tool("h", method, { botId: "desk", task: "Review SHIP-22" }), done("tool_use")],
    [text("Review"), done()],
    [text("Done"), done()],
  ] });
  const store = new AgentStore(p.store);
  const desk = await store.saveConversation({ id: "desk", title: "Review desk", bot: true,
    projectWorkspace: "w", projectId: "p", createdAt: 1, updatedAt: 1, items: [], history: [] });
  p.gate = async () => {
    p.gate = undefined;
    if (change === "moved") await store.updateConversation(desk.id, { projectId: "elsewhere" });
    else if (change === "archived") await store.updateConversation(desk.id, { archived: true });
    else await store.saveConversation({ ...desk, id: "second", projectId: change === "duplicate" ? "p" : "elsewhere" });
  };
  await runTurn(p, { text: "Ask the Review desk bot to review SHIP-22.",
    options: opts({ typed: true, context: { workspace: "w", project: "p" }, mode: "read" }) });
  const eligible = change === "different project";
  expect(p.requests).toHaveLength(eligible ? 3 : 2);
  if (!eligible) expect(JSON.stringify(p.requests[1].messages)).toContain("recipient");
});
