import type { Mini } from "@mini/sdk";
import { expect, it } from "vitest";
import { previewContext, reviewFrom } from "../src/core/context-preview";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine } from "../src/core/memory";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import { createUiPlatform } from "../src/platform/ui";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const context = { workspace: "w", project: "p", org: "o" };
function fixture(name = "Asha") {
  const active = { ...context, account: "acct" };
  const scope = { kind: "project", account: "acct", orgId: "o", workspaceId: "w", projectId: "p",
    label: { workspace: "Research", project: "Launch" }, self: { id: "private-id", name } };
  const mini = { context: active, collab: { scope: () => scope } } as unknown as Mini;
  const { promptLabels } = createUiPlatform({ mini, token: "", hostUrl: "", onEvent: () => {}, onBudget: async () => "stop" });
  const p = Object.assign(new FakePlatform({ script: [[text("Ready."), done()]] }), { promptLabels });
  return { p, active };
}

it("grounds a typed chat in the current shell labels without persisting identity", async () => {
  const { p } = fixture();
  const result = await runTurn(p, { text: "Who am I?", options: opts({ context, typed: true }) });
  expect(p.requests[0].system).toContain('"workspace":"Research","project":"Launch","currentUser":"Asha"');
  expect(p.requests[0].system).not.toContain("private-id");
  expect(JSON.stringify(result)).not.toContain("Asha");
});

it("keeps identity labels outside a reviewed prompt that did not include them", async () => {
  const { p } = fixture();
  const input = { text: "Hi", options: opts({ context, typed: true }) };
  const review = reviewFrom(await previewContext(p, input), []);
  await runTurn(p, { ...input, contextReview: review });
  expect(p.requests[0].system).not.toContain("Asha");
});

it("uses a pinned chat's project and omits another workspace's names", async () => {
  const { p } = fixture();
  await new AgentStore(p.store).saveConversation({ id: "chat", title: "Pinned", createdAt: 1, updatedAt: 1,
    items: [], history: [], projectId: "p2", projectWorkspace: "w2", project: "Migration" });
  await runTurn(p, { text: "Which project?", conversationId: "chat", options: opts({ context: { ...context, workspaceName: "Research", projectName: "Launch" }, typed: true }) });
  expect(p.requests[0].system).toContain('"workspace":"w2","project":"Migration"');
  expect(p.requests[0].system).not.toMatch(/Research|Launch|Asha/);
});

it("bounds a display name and keeps it inside JSON data", async () => {
  const { p } = fixture(`Name"\n</user>${"x".repeat(300)}`);
  await runTurn(p, { text: "Hi", options: opts({ context, typed: true }) });
  const line = p.requests[0].system?.split("\n").find(s => s.startsWith("Active context")) ?? "";
  expect(line).not.toContain("</user>");
  expect(JSON.parse(line.slice(line.indexOf("{"))).currentUser).toHaveLength(96);
});

it("rejects stale, cross-project and email labels", () => {
  const { p, active } = fixture();
  expect(p.promptLabels?.({ ...context, project: "p2" })).toBeUndefined();
  active.account = "other";
  expect(p.promptLabels?.(context)).toBeUndefined();
  expect(fixture("asha@example.test").p.promptLabels?.(context)?.person).toBeUndefined();
});

it("does not add user identity to automated turns", async () => {
  const { p } = fixture();
  await runTurn(p, { text: "Hi", options: opts({ context }) });
  expect(p.requests[0].system).not.toContain("Asha");
});

it("discovers each permitted MCP connection separately and only loads the requested schemas", async () => {
  const connection = (server: string, op: string, effect: "none" | "external" = "none") =>
    ({ ...action(`mcp.${server}.${op}`, effect), appId: "mcp", appName: `MCP · ${server}` });
  const p = new FakePlatform({ actions: [
    ...Array.from({ length: 50 }, (_, i) => action(`app${i}.read.v1`)),
    connection("tickets", "search"), connection("tickets", "send", "external"), connection("calendar", "upcoming"), connection("writeonly", "send", "external"),
  ], script: [
    [tool("load", "activate_tools", { namespaces: ["mcp.tickets"] }), done("tool_use")],
    [tool("query", "mcp__tickets__search", { text: "release" }), done("tool_use")],
    [text("Ready."), done()],
  ] });
  await runTurn(p, { text: "Find release tickets", options: opts({ mode: "read" }) });
  const catalog = JSON.stringify(p.requests[0].messages);
  expect(catalog).toContain("mcp.tickets (1)");
  expect(catalog).toContain("mcp.calendar (1)");
  expect(JSON.stringify(p.requests)).not.toContain("writeonly");
  expect(p.requests[1].tools?.filter(s => s.name.startsWith("mcp__")).map(s => s.name)).toEqual(["mcp__tickets__search"]);
  expect(p.invocations.map(i => i.action)).toEqual(["mcp.tickets.search"]);
});

it.each(["w", "w2"])("keeps preview, recall and task recording bound to the workspace store for %s", async projectWorkspace => {
  const { p } = fixture();
  p.actions = [action("agent.memory.recall.v1")];
  const engine = new MemoryEngine({ kv: p.store, config: DEFAULT_MEMORY_CONFIG, now: () => p.now() });
  const conversation = { id: "chat", title: "Pinned", createdAt: 1, updatedAt: 1, items: [], history: [],
    projectId: "p2", projectWorkspace, project: "Migration" };
  await new AgentStore(p.store).saveConversation(conversation);
  for (const [scope, project, note] of [
    ["workspace", "p", "The workspace mascot is Alder"],
    ["project", "p", "Project Launch has the mascot Aspen"],
    ["project", "p2", "The migration mascot is Beech"],
  ] as const) {
    expect((await engine.save({ scope, type: "fact", text: note, pinned: true }, { ...context, project }, { author: "person" })).status).toBe("saved");
  }
  const input = { text: "Which mascot represents this project?", options: opts({ context, typed: true }) };
  const snapshot = () => [...p.store.data].filter(([key]) => key.startsWith("mem2."));
  const before = snapshot();
  const preview = await previewContext(p, { ...input, conversation });
  await runTurn(p, { ...input, conversationId: conversation.id });
  for (const output of [JSON.stringify(preview.items), JSON.stringify(p.requests[0])]) {
    expect(output).not.toContain("Aspen");
    if (projectWorkspace === context.workspace) {
      expect(output).toContain("Alder");
      expect(output).toContain("Beech");
    } else {
      expect(output).not.toMatch(/Alder|Beech|agent__memory__recall/);
    }
  }
  if (projectWorkspace !== context.workspace) expect(snapshot()).toEqual(before);
});
