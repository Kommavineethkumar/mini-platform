import { describe, expect, it, vi } from "vitest";
import { fileAgentsBlock, loadFileAgents, parseFileAgent } from "../src/core/file-agents";
import { resolveRole } from "../src/core/roles";
import { runTurn } from "../src/core/loop";
import type { AgentPlatform } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const md = (fields = "", body = "Investigate the workspace carefully.") => `---\nname: scout\ndescription: A project scout\n${fields}---\n${body}`;
const context = { mode: "full" as const, task: "run", scope: { workspace: "test", project: "proj" } };
const profile = (p: FakePlatform, content = md()) => Object.assign(p, { fileAgentSettings: async () => JSON.stringify([{ filename: "scout.md", content }]) });
const project = (names = ["scout.md"], content = md()) => new FakePlatform({
  actions: [action("files.list.v1"), action("editor.read.v1")],
  invoke: (id) => ({ status: "ok", output: id === "files.list.v1" ? { entries: names.map((name) => ({ name, kind: "file", size: 100 })) } : { content } }),
});

describe("agent Markdown", () => {
  it("maps all frontmatter fields and the body", () => {
    expect(parseFileAgent(md('model: "provider:model"\nmode: read\nmaxSteps: 12\nallowedActions: [files.*, editor.read.v1]\nskills:\n  - research\n'))).toMatchObject({ id: "scout", model: "provider:model", mode: "read", maxSteps: 12, allowedActions: ["files.*", "editor.read.v1"], skills: ["research"], instructions: "Investigate the workspace carefully." });
  });
  it.each(["mode: bad\n", "maxSteps: 0\n", "maxSteps: 51\n", "maxSteps: NaN\n", "unknown: x\n", "skills: nope\n", "model: ''\n", "description: duplicate\n"])("rejects invalid fields %s", (fields) => expect(() => parseFileAgent(md(fields))).toThrow());
  it("rejects missing headers, empty prompts, reserved names and oversized Unicode", () => {
    for (const content of ["plain", md("", ""), md().replace("scout", "worker"), md().replace("scout", "../scout"), md("", "界".repeat(30_000))]) expect(() => parseFileAgent(content)).toThrow();
  });
  it("resolves file roles without replacing builtins and copies lists", () => {
    const role = parseFileAgent(md("skills: [research]\n"));
    const found = resolveRole(" SCOUT ", [role]);
    found?.skills?.push("other");
    expect(role.skills).toEqual(["research"]);
    expect(resolveRole("worker", [{ ...role, id: "worker" }])?.label).toBe("Worker");
    expect(fileAgentsBlock([role])).toContain("scout: A project scout");
  });
});

describe("bounded agent loading", () => {
  it("loads profile files without project capabilities", async () => {
    const out = await loadFileAgents(profile(new FakePlatform()), { mode: "read", task: "r" });
    expect(out.roles.map((r) => r.id)).toEqual(["scout"]);
    expect(out.warnings).toEqual([]);
  });
  it("loads project files through scoped reader actions and project wins", async () => {
    const p = profile(project(), md("", "Profile prompt"));
    const out = await loadFileAgents(p, context);
    expect(out.roles[0].instructions).toBe("Investigate the workspace carefully.");
    expect(p.invocations.map((i) => i.input)).toEqual([{ path: ".mini/agents" }, { path: ".mini/agents/scout.md", maxBytes: 65_536 }]);
    expect(p.contexts).toEqual([context.scope, context.scope]);
  });
  it("ignores traversal, nested paths and non Markdown files", async () => {
    const p = project(["../evil.md", "nested/evil.md", "evil.txt", "scout.md"]);
    expect((await loadFileAgents(p, context)).roles).toHaveLength(1);
    expect(p.invocations).toHaveLength(2);
  });
  it("honors deny and ask rules", async () => {
    const p = project();
    const denied = await loadFileAgents(p, { ...context, rules: [{ id: "deny-list", actionPattern: "files.list.v1", decision: "deny", scope: "workspace", createdAt: 0 }] });
    expect(denied.warnings.length).toBeGreaterThan(0);
    expect(p.invocations).toHaveLength(0);
    await loadFileAgents(p, { ...context, rules: [{ id: "ask-read", actionPattern: "editor.read.v1", decision: "ask", scope: "workspace", createdAt: 0 }] });
    expect(p.modes).toEqual(["full", "ask"]);
  });
  it("bounds directory reads and reports malformed or oversized settings", async () => {
    const p = project(Array.from({ length: 70 }, (_, i) => `agent${i}.md`));
    const out = await loadFileAgents(p, context);
    expect(p.invocations).toHaveLength(65);
    expect(out.warnings).toContain("Project agents limited to 64 files");
    const invalid: AgentPlatform = Object.assign(new FakePlatform(), { fileAgentSettings: async () => "[invalid" });
    expect((await loadFileAgents(invalid, context)).warnings.length).toBeGreaterThan(0);
  });
  it("bounds a hung setting read", async () => {
    vi.useFakeTimers();
    try {
      const p = Object.assign(new FakePlatform(), { fileAgentSettings: () => new Promise<unknown>(() => {}) });
      const loading = loadFileAgents(p, { mode: "read", task: "r" });
      await vi.advanceTimersByTimeAsync(5001);
      expect((await loading).warnings.join()).toMatch(/timed out/i);
    } finally { vi.useRealTimers(); }
  });
});

it("delegates with file prompt, model, skills and narrowed permissions", async () => {
  const p = profile(new FakePlatform({ actions: [action("notes.create.v1", "local"), action("files.delete.v1", "local")], script: [
    [tool("d", "delegate", { task: "Scout", role: "scout" }), done("tool_use")],
    [text("Child report"), done()],
    [text("Done"), done()],
  ] }), md("model: test::scout-model\nmode: read\nmaxSteps: 2\nallowedActions: [notes.*]\nskills: [research]\n"));
  p.skills = [{ id: "research", name: "research", description: "", source: "profile", body: "Always cite evidence." }];
  const result = await runTurn(p, { text: "Delegate scouting", options: opts() });
  expect(result.run.status).toBe("done");
  expect(p.requests[0].system).toContain("File-defined delegate roles");
  expect(p.requests[1].system).toContain("Investigate the workspace carefully.");
  expect(p.requests[1].system).toContain("Always cite evidence.");
  expect(p.requests[1].model).toBe("scout-model");
  expect(p.requests[1].tools?.some((t) => t.description.includes("files.delete"))).toBe(false);
});

it("intersects a file allowlist with the parent's allowlist", async () => {
  const p = profile(new FakePlatform({ actions: [action("notes.create.v1", "local"), action("files.delete.v1", "destructive")], script: [
    [tool("d", "delegate", { task: "Work", role: "scout" }), done("tool_use")],
    [done()], [done()],
  ] }), md("mode: full\nallowedActions: [files.*]\n"));
  await runTurn(p, { text: "Work", options: opts({ allowedActions: ["notes.*"] }) });
  expect(p.requests[1].tools?.filter((t) => /notes|files/.test(t.name))).toEqual([]);
});

it("resolves file roles for parallel delegation", async () => {
  const p = profile(new FakePlatform({ actions: [action("notes.list.v1"), action("files.read.v1")], script: [
    [tool("d", "delegate_parallel", { tasks: [{ id: "a", task: "Find A", role: "scout" }, { id: "b", task: "Find B", role: "scout" }] }), done("tool_use")],
    [text("A"), done()], [text("B"), done()], [text("Done"), done()],
  ] }), md("mode: read\n"));
  const result = await runTurn(p, { text: "Find both", options: opts() });
  expect(result.run.status).toBe("done");
  expect(p.requests.filter((r) => r.system.includes("Investigate the workspace carefully."))).toHaveLength(2);
});

it("reports denied reads and pending approval without reading more files", async () => {
  const p = project();
  p.invokeImpl = () => ({ status: "pending", request: "request", expiresAt: 100, invocation: "inv" });
  const out = await loadFileAgents(p, context);
  expect(out.roles).toEqual([]);
  expect(out.warnings.join()).toContain("pending approval");
  expect(p.invocations).toHaveLength(1);
});

it("rejects oversized profile lists and leaves builtins available", async () => {
  const p = Object.assign(new FakePlatform(), { fileAgentSettings: async () => Array.from({ length: 65 }, () => ({ filename: "scout.md", content: md() })) });
  expect((await loadFileAgents(p, context)).roles).toEqual([]);
  expect(resolveRole("worker")?.id).toBe("worker");
});

it("does not invoke readers after cancellation", async () => {
  const p = project();
  const abort = new AbortController();
  abort.abort();
  const out = await loadFileAgents(p, { ...context, signal: abort.signal });
  expect(out.roles).toEqual([]);
  expect(p.invocations).toEqual([]);
});

it("offers only permitted writes to a full-access file agent", async () => {
  const p = profile(new FakePlatform({ actions: [action("notes.create.v1", "local"), action("files.delete.v1", "destructive")], script: [
    [tool("d", "delegate", { task: "Write notes", role: "scout", mode: "full" }), done("tool_use")], [done()], [done()],
  ] }), md("mode: full\nallowedActions: [notes.*]\n"));
  await runTurn(p, { text: "Work", options: opts() });
  const names = p.requests[1].tools?.map((t) => t.name);
  expect(names).toContain("notes__create__v1");
  expect(names).not.toContain("files__delete__v1");
});

it("caps the child's steps using the file definition", async () => {
  const p = profile(new FakePlatform({ actions: [action("notes.list.v1")], script: [
    [tool("d", "delegate", { task: "Find notes", role: "scout", maxSteps: 20 }), done("tool_use")],
    [tool("r", "notes__list__v1", {}), done("tool_use")],
    // At its limit the child has one reply left, without tools.
    [text("One note"), done()],
    [text("Parent done"), done()],
  ] }), md("maxSteps: 1\n"));
  await runTurn(p, { text: "Work", options: opts() });
  expect(p.requests).toHaveLength(4);
  expect(p.invocations.map((i) => i.action)).toEqual(["notes.list.v1"]);
});


it("reads the Files app's Markdown preview response", async () => {
  const p = new FakePlatform({ actions: [action("files.list.v1"), action("files.read.v1")], invoke: (id) => ({ status: "ok", output: id === "files.list.v1" ? { entries: [{ name: "scout.md", kind: "file", size: 200 }] } : { preview: { kind: "markdown", content: md(), size: 200 } } }) });
  expect((await loadFileAgents(p, context)).roles[0].id).toBe("scout");
  expect(p.invocations[1].input).toEqual({ path: ".mini/agents/scout.md", maxBytes: 65_536 });
});
