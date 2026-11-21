// Prompt 35, Phase 1: a reviewed run sends exactly the reviewed fixtures to the mock provider, or does not start.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { contextItemId, contextItems, type ContextReview, type ContextScope } from "../src/core/context-review";
import type { ContextAttachment, PinnedContextItem, ProjectContextInfo, RunContext } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

const ALPHA: ContextScope = { workspace: "w", project: "alpha" };
const BETA: ContextScope = { workspace: "w", project: "beta" };
const MODEL = { provider: "mock", model: "test-model" };
const SECRET = "sk-abcdefghijklmnopqrstuvwx";

/** Two projects, each with its own AGENTS.md. Files are served per project; a path can be refused. */
function host(files: Record<string, Record<string, string>>, refused: Set<string> = new Set()) {
  const p = new FakePlatform({ script: [[text("ok"), done()]] });
  let lastProject = "";
  const invoke = p.invoke.bind(p);
  p.invoke = async (action: string, input: unknown, task: string, mode?: Parameters<FakePlatform["invoke"]>[3], context?: RunContext) => {
    lastProject = context?.project ?? "";
    return invoke(action, input, task, mode, context);
  };
  p.invokeImpl = (_a, input) => {
    const path = (input as { path: string }).path.replace(/^.*?(AGENTS\.md|\.mini\/AGENT\.md|CLAUDE\.md)$/, "$1");
    if (refused.has(`${lastProject}:${path}`)) return { status: "denied", error: { code: "forbidden", message: "no access" }, invocation: "i" } as never;
    const body = files[lastProject]?.[path];
    return body === undefined
      ? ({ status: "denied", error: { code: "not_found", message: "missing" }, invocation: "i" } as never)
      : { status: "ok", output: { content: body } };
  };
  return p;
}

const pinned: PinnedContextItem[] = [
  { id: "p-keep", kind: "note", label: "Style", content: "ALPHA-PINNED-STYLE", addedAt: 1 },
  { id: "p-drop", kind: "note", label: "Draft", content: "ALPHA-PINNED-DRAFT", addedAt: 1 },
];
const attachments: ContextAttachment[] = [{ kind: "text", label: "brief", text: `ALPHA-BRIEF token ${SECRET}` }];
const context = (s: ContextScope) => ({ workspace: s.workspace, project: s.project });
const runOpts = (s: ContextScope) => opts({ ...MODEL, context: context(s), scope: context(s), pinnedContext: pinned, memory: false });

/** The preview a person saw: the same items the run will collect, as of now. */
async function review(scope: ContextScope, project: ProjectContextInfo, keep: (id: string) => boolean = () => true, extra: Partial<ContextReview> = {}): Promise<ContextReview> {
  const items = await contextItems({ scope, attachments, pinned, project });
  return { scope, destination: MODEL, items: items.filter((x) => keep(x.id)).map((x) => ({ id: x.id, revision: x.revision })), removed: items.filter((x) => !keep(x.id)).map((x) => x.id), ...extra };
}
const alphaInfo = (body: string): ProjectContextInfo => ({ files: [{ path: "AGENTS.md", bytes: body.length, loadedAt: 0 }], text: `## AGENTS.md\n${body}` });
const payload = (p: FakePlatform) => JSON.stringify(p.requests[0] ?? null);
const withReader = (p: FakePlatform) => { p.actions = [{ id: "editor.read.v1", appId: "editor", appName: "Editor", title: "read", description: "", input: { type: "object" }, sideEffect: "none" } as never]; return p; };

describe("reviewed run (Prompt 35)", () => {
  const FILES = { alpha: { "AGENTS.md": "ALPHA-RULES" }, beta: { "AGENTS.md": "BETA-RULES" } };

  it("sends exactly the reviewed items, minus the one the person removed, with secrets redacted", async () => {
    const p = withReader(host(FILES));
    const drop = contextItemId("pinned", ALPHA, "p-drop");
    const r = await runTurn(p, { text: "go", attachments, contextReview: await review(ALPHA, alphaInfo("ALPHA-RULES"), (id) => id !== drop), options: runOpts(ALPHA) });
    const sent = payload(p);
    expect(sent).toContain("ALPHA-RULES");
    expect(sent).toContain("ALPHA-PINNED-STYLE");
    expect(sent).toContain("ALPHA-BRIEF");
    expect(sent).not.toContain("ALPHA-PINNED-DRAFT");
    expect(sent).not.toContain(SECRET);
    expect(sent).not.toContain("BETA");
    expect(r.run.consumedContext?.sent.map((x) => x.id).sort()).toEqual([
      contextItemId("attachment", ALPHA, "0:brief"), contextItemId("instruction", ALPHA, "AGENTS.md"), contextItemId("pinned", ALPHA, "p-keep"),
    ].sort());
    expect(r.run.consumedContext?.leftOut).toEqual([{ id: drop, label: "Draft", reason: "removed" }]);
    expect(r.run.consumedContext?.sent.find((x) => x.kind === "attachment")?.redactions).toBe(1);
  });

  it("never substitutes the other project's same-named file: a review of alpha does not launch in beta", async () => {
    const p = withReader(host(FILES));
    const r = await runTurn(p, { text: "go", attachments, contextReview: await review(ALPHA, alphaInfo("ALPHA-RULES")), options: runOpts(BETA) });
    expect(p.requests).toHaveLength(0);
    expect(r.run.status).toBe("error");
    expect(r.run.reason).toBe("context_blocked");
    expect(r.run.consumedContext?.blocked?.problems.map((x) => x.reason)).toContain("scope_changed");
  });

  it("blocks when a reviewed file changed between preview and launch", async () => {
    const p = withReader(host({ ...FILES, alpha: { "AGENTS.md": "ALPHA-RULES v2" } }));
    const r = await runTurn(p, { text: "go", attachments, contextReview: await review(ALPHA, alphaInfo("ALPHA-RULES")), options: runOpts(ALPHA) });
    expect(p.requests).toHaveLength(0);
    expect(r.run.consumedContext?.blocked?.problems).toEqual([{ id: contextItemId("instruction", ALPHA, "AGENTS.md"), label: "AGENTS.md", reason: "changed" }]);
    expect(r.run.error).toMatch(/AGENTS\.md changed/);
  });

  it("leaves out a file the person lost access to when told to, and records it as denied", async () => {
    const p = withReader(host(FILES, new Set(["alpha:AGENTS.md"])));
    const r = await runTurn(p, { text: "go", attachments, contextReview: await review(ALPHA, alphaInfo("ALPHA-RULES"), undefined, { onProblem: "omit" }), options: runOpts(ALPHA) });
    expect(p.requests).toHaveLength(1);
    expect(payload(p)).not.toContain("RULES");
    expect(r.run.consumedContext?.leftOut).toContainEqual({ id: contextItemId("instruction", ALPHA, "AGENTS.md"), label: "AGENTS.md", reason: "denied" });
  });

  it("blocks by default when access was lost", async () => {
    const p = withReader(host(FILES, new Set(["alpha:AGENTS.md"])));
    const r = await runTurn(p, { text: "go", attachments, contextReview: await review(ALPHA, alphaInfo("ALPHA-RULES")), options: runOpts(ALPHA) });
    expect(p.requests).toHaveLength(0);
    expect(r.run.consumedContext?.blocked?.problems.map((x) => x.reason)).toEqual(["denied"]);
  });

  it("blocks when the model changed after the review", async () => {
    const p = withReader(host(FILES));
    const r = await runTurn(p, { text: "go", attachments, contextReview: await review(ALPHA, alphaInfo("ALPHA-RULES")), options: { ...runOpts(ALPHA), model: "other-model" } });
    expect(p.requests).toHaveLength(0);
    expect(r.run.consumedContext?.blocked?.problems.map((x) => x.reason)).toEqual(["destination_changed"]);
  });

  it("leaves unreviewed runs as they were: no record, no redaction", async () => {
    const p = withReader(host(FILES));
    const r = await runTurn(p, { text: "go", attachments, options: runOpts(ALPHA) });
    expect(r.run.consumedContext).toBeUndefined();
    expect(payload(p)).toContain(SECRET);
    expect(payload(p)).toContain("ALPHA-PINNED-DRAFT");
  });
});
