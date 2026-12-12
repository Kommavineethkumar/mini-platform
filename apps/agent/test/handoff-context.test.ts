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
  expect(handoffPayload("Send only BOX-42.", original.task, original.contextSummary, () => []))
    .toEqual({ task: "BOX-42", contextSummary: "" });
  expect(handoffPayload('Share only "Please confirm pickup."', original.task, original.contextSummary, () => []))
    .toEqual({ task: "Please confirm pickup.", contextSummary: "" });
});

it.each([
  "Send only the order ID and a request for its status to the bot.",
  "Pass along just the order ID and a request for its status.",
  "Only pass along the order ID and the request for its status.",
  "Send the bot only the order ID and a request for its status.",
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
  { task: "Get the review code for ZETA-391.", contextSummary: "Awaiting usability review by Asha." },
  { task: "Asha wants the review code for ZETA-391, awaiting usability review. Mascot Sequoia." },
])("keeps an explicitly limited handoff free of extra details from either field or chat (%#)", async (payload) => {
  const context = { workspace: "w", project: "p" };
  const p = Object.assign(new FakePlatform({
    actions: [action("release.lookup.v1"), action("release.publish.v1", "external")],
    script: [
      [tool("h", "handoff_to_bot", { botId: "desk", ...payload }), done("tool_use")],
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
  expect(child.messages[0].content).toContain("ZETA-391");
  expect(child.messages[0].content).toContain("review code");
  expect(JSON.stringify(child)).not.toMatch(/Asha|Sequoia|awaiting usability review|QUARTZ-593|release__publish__v1/i);
});
