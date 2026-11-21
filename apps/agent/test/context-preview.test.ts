// Prompt 35, Phase 2: the preview a person reviews is what the run reads; saved drafts are re-checked on reopen.
import { describe, expect, it } from "vitest";
import { AgentSession, runTurn } from "../src/core/loop";
import { contextItemId, type ContextScope } from "../src/core/context-review";
import { clearContextDraft, loadContextDraft, previewContext, recheckDraft, reviewFrom, saveContextDraft } from "../src/core/context-preview";
import { AgentStore, convKeys, K } from "../src/core/store";
import type { ContextAttachment, Conversation, PinnedContextItem, RunContext, RunOptions } from "../src/core/types";
import { FakePlatform, done, opts, text } from "./fake";

const ALPHA: ContextScope = { workspace: "w", project: "alpha" };
const BETA: ContextScope = { workspace: "w", project: "beta" };
const MODEL = { provider: "mock", model: "test-model" };
const SECRET = "sk-abcdefghijklmnopqrstuvwx";

/** A mock host with two projects; each file read is answered from the project the call ran in. Paths can be refused. */
function host(files: Record<string, Record<string, string>>, refused: Set<string> = new Set(), script = [[text("ok"), done()]]) {
  const p = new FakePlatform({ script });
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
  p.actions = [{ id: "editor.read.v1", appId: "editor", appName: "Editor", title: "read", description: "", input: { type: "object" }, sideEffect: "none" } as never];
  return p;
}

const pinned: PinnedContextItem[] = [
  { id: "p-keep", kind: "note", label: "Style", content: "ALPHA-PINNED-STYLE", addedAt: 1 },
  { id: "p-drop", kind: "note", label: "Draft", content: "ALPHA-PINNED-DRAFT", addedAt: 1 },
];
const attachments: ContextAttachment[] = [{ kind: "text", label: "brief", text: `ALPHA-BRIEF token ${SECRET}` }];
const runOpts = (s: ContextScope, extra: Partial<RunOptions> = {}) => opts({ ...MODEL, context: { ...s }, scope: { ...s }, pinnedContext: pinned, memory: false, ...extra });
const payload = (p: FakePlatform) => JSON.stringify(p.requests[0] ?? null);
const FILES = { alpha: { "AGENTS.md": "ALPHA-RULES" }, beta: { "AGENTS.md": "BETA-RULES" } };

describe("context preview (Prompt 35)", () => {
  it("lists each item with why, which revision and where it goes, and the launch reads exactly those", async () => {
    const p = host(FILES);
    const preview = await previewContext(p, { text: "go", attachments, options: runOpts(ALPHA) });
    expect(preview.destination).toEqual({ provider: "mock", model: "test-model", fallbackModel: undefined });
    expect(preview.items.map((x) => x.kind).sort()).toEqual(["attachment", "instruction", "pinned", "pinned"]);
    for (const x of preview.items) {
      expect(x.reason.length).toBeGreaterThan(0);
      expect(x.revision).toMatch(/^[0-9a-f]{32}$/);
      expect(x.scope).toEqual(ALPHA);
    }
    expect(preview.items.find((x) => x.kind === "attachment")?.redactions).toBe(1);
    // the person removes the draft note, then launches
    const drop = contextItemId("pinned", ALPHA, "p-drop");
    const r = await runTurn(p, { text: "go", attachments, contextReview: reviewFrom(preview, [drop]), options: runOpts(ALPHA) });
    expect(r.run.status).toBe("done");
    const sent = payload(p);
    expect(sent).toContain("ALPHA-RULES");
    expect(sent).toContain("ALPHA-PINNED-STYLE");
    expect(sent).toContain("ALPHA-BRIEF");
    expect(sent).not.toContain("ALPHA-PINNED-DRAFT");
    expect(sent).not.toContain(SECRET);
    expect(sent).not.toContain("BETA");
    expect(r.run.consumedContext?.sent.map((x) => x.id).sort()).toEqual(preview.items.filter((x) => x.id !== drop).map((x) => x.id).sort());
    expect(r.run.consumedContext?.leftOut).toEqual([{ id: drop, label: "Draft", reason: "removed" }]);
  });

  it("previews each project with its own files: beta's preview never shows alpha's content", async () => {
    const p = host(FILES);
    const a = await previewContext(p, { text: "go", options: runOpts(ALPHA, { pinnedContext: [] }) });
    const b = await previewContext(p, { text: "go", options: runOpts(BETA, { pinnedContext: [] }) });
    expect(a.items.map((x) => x.id)).toEqual([contextItemId("instruction", ALPHA, "AGENTS.md")]);
    expect(b.items.map((x) => x.id)).toEqual([contextItemId("instruction", BETA, "AGENTS.md")]);
    expect(a.items[0]!.revision).not.toBe(b.items[0]!.revision);
    const r = await runTurn(p, { text: "go", contextReview: reviewFrom(b, []), options: runOpts(BETA, { pinnedContext: [] }) });
    expect(r.run.status).toBe("done");
    expect(payload(p)).toContain("BETA-RULES");
    expect(payload(p)).not.toContain("ALPHA");
  });

  it("shows a refused file as denied, not as missing, and the run never reads it", async () => {
    const p = host(FILES, new Set(["alpha:AGENTS.md"]));
    const preview = await previewContext(p, { text: "go", options: runOpts(ALPHA, { pinnedContext: [] }) });
    expect(preview.items).toEqual([]);
    expect(preview.denied).toEqual([{ id: contextItemId("instruction", ALPHA, "AGENTS.md"), kind: "instruction", label: "AGENTS.md" }]);
    const r = await runTurn(p, { text: "go", contextReview: reviewFrom(preview, []), options: runOpts(ALPHA, { pinnedContext: [] }) });
    expect(r.run.status).toBe("done");
    expect(payload(p)).not.toContain("ALPHA-RULES");
  });
});

describe("saved context drafts (Prompt 35)", () => {
  it("are kept per chat, deleted with the chat, and cleared on demand", async () => {
    const p = host(FILES);
    const preview = await previewContext(p, { text: "go", options: runOpts(ALPHA) });
    await saveContextDraft(p, "c1", { text: "go", attachments: [], preview, removed: [], savedAt: 1 });
    expect((await loadContextDraft(p, "c1"))?.preview.items).toHaveLength(preview.items.length);
    expect(await loadContextDraft(p, undefined)).toBeUndefined();
    expect(convKeys("c1")).toContain(K.contextDraft("c1"));
    await clearContextDraft(p, "c1");
    expect(await loadContextDraft(p, "c1")).toBeUndefined();
  });

  it("reopened after a file changed: the item is marked changed, never silently refreshed, and the saved review blocks", async () => {
    const files = { alpha: { "AGENTS.md": "ALPHA-RULES" } };
    const p = host(files);
    const o = runOpts(ALPHA, { pinnedContext: [] });
    const preview = await previewContext(p, { text: "go", options: o });
    await saveContextDraft(p, undefined, { text: "go", attachments: [], preview, removed: [], savedAt: 1 });
    files.alpha["AGENTS.md"] = "ALPHA-RULES-V2";
    const draft = (await loadContextDraft(p, undefined))!;
    const fresh = await previewContext(p, { text: draft.text, options: o });
    const check = recheckDraft(draft, fresh);
    expect(check.clean).toBe(false);
    expect(check.items.map((x) => [x.item.id, x.state])).toEqual([[contextItemId("instruction", ALPHA, "AGENTS.md"), "changed"]]);
    // the saved review still names the old revision: launching it without reviewing again does not start
    const r = await runTurn(p, { text: "go", contextReview: reviewFrom(draft.preview, draft.removed), options: o });
    expect(r.run.reason).toBe("context_blocked");
    expect(p.requests).toHaveLength(0);
  });

  it("reopened after access was lost: the item is marked denied, and the run leaves it out when told to", async () => {
    const refused = new Set<string>();
    const p = host(FILES, refused);
    const o = runOpts(ALPHA, { pinnedContext: [] });
    const preview = await previewContext(p, { text: "go", options: o });
    await saveContextDraft(p, "c1", { text: "go", attachments: [], preview, removed: [], savedAt: 1 });
    refused.add("alpha:AGENTS.md");
    const draft = (await loadContextDraft(p, "c1"))!;
    const check = recheckDraft(draft, await previewContext(p, { text: "go", options: o }));
    expect(check.items.map((x) => x.state)).toEqual(["denied"]);
    const r = await runTurn(p, { text: "go", contextReview: reviewFrom(draft.preview, draft.removed, "omit"), options: o });
    expect(r.run.status).toBe("done");
    expect(payload(p)).not.toContain("ALPHA-RULES");
    expect(r.run.consumedContext?.leftOut).toEqual([{ id: contextItemId("instruction", ALPHA, "AGENTS.md"), label: "AGENTS.md", reason: "denied" }]);
  });

  it("reopened in another project: the old items show missing and the other project's as new, never matched by name", async () => {
    const p = host(FILES);
    const draft = { preview: await previewContext(p, { text: "go", options: runOpts(ALPHA, { pinnedContext: [] }) }), removed: [] };
    const check = recheckDraft(draft, await previewContext(p, { text: "go", options: runOpts(BETA, { pinnedContext: [] }) }));
    expect(check.scopeChanged).toBe(true);
    expect(check.items.map((x) => [x.item.id, x.state])).toEqual([
      [contextItemId("instruction", ALPHA, "AGENTS.md"), "missing"],
      [contextItemId("instruction", BETA, "AGENTS.md"), "new"],
    ]);
  });

  it("keeps removed items removed and is clean when nothing changed", async () => {
    const p = host(FILES);
    const o = runOpts(ALPHA);
    const preview = await previewContext(p, { text: "go", options: o });
    const drop = contextItemId("pinned", ALPHA, "p-drop");
    const check = recheckDraft({ preview, removed: [drop] }, await previewContext(p, { text: "go", options: o }));
    expect(check.clean).toBe(true);
    expect(check.items.find((x) => x.item.id === drop)?.removed).toBe(true);
  });
});

describe("a reviewed message in a session (Prompt 35)", () => {
  it("carries its review into the run", async () => {
    const p = host(FILES);
    const o = runOpts(ALPHA);
    const preview = await previewContext(p, { text: "go", attachments, options: o });
    const drop = contextItemId("pinned", ALPHA, "p-drop");
    const s = new AgentSession(p, () => o);
    s.send("go", attachments, "queue", { contextReview: reviewFrom(preview, [drop]) });
    await s.idle();
    expect(payload(p)).toContain("ALPHA-PINNED-STYLE");
    expect(payload(p)).not.toContain("ALPHA-PINNED-DRAFT");
    expect(payload(p)).not.toContain(SECRET);
  });
});

describe("bot skills in a reviewed run (Prompt 35, after merging skill versions)", () => {
  it("previews and runs bot skills from the chat's own project, and a removed skill is neither sent nor recorded as read", async () => {
    const p = host({ alpha: { "AGENTS.md": "ALPHA-RULES" } });
    p.skills = [
      { id: "alpha:triage", name: "triage", description: "", source: "project", body: "ALPHA-SKILL-TRIAGE" },
      { id: "alpha:tone", name: "tone", description: "", source: "project", body: "ALPHA-SKILL-TONE" },
    ];
    const conv: Conversation = { id: "b1", title: "Bot", bot: true, projectId: "alpha", botSkills: ["triage", "tone"], createdAt: 1, updatedAt: 1, items: [], history: [] };
    await new AgentStore(p.store).saveConversation(conv);
    const preview = await previewContext(p, { text: "go", conversation: conv, options: runOpts(ALPHA, { pinnedContext: [] }) });
    expect(preview.items.filter((x) => x.kind === "skill").map((x) => x.label).sort()).toEqual(["tone", "triage"]);
    expect(p.skillContexts.length).toBeGreaterThan(0);
    expect(p.skillContexts.every((c) => c?.project === "alpha")).toBe(true);
    const drop = contextItemId("skill", ALPHA, "tone");
    const r = await runTurn(p, { conversationId: "b1", text: "go", contextReview: reviewFrom(preview, [drop]), options: runOpts(ALPHA, { pinnedContext: [] }) });
    expect(r.run.status).toBe("done");
    expect(payload(p)).toContain("ALPHA-SKILL-TRIAGE");
    expect(payload(p)).not.toContain("ALPHA-SKILL-TONE");
    expect(r.run.consumedContext?.leftOut).toContainEqual({ id: drop, label: "tone", reason: "removed" });
    const read = (r.run.skills ?? []).filter((s) => s.uses.includes("read")).map((s) => s.name);
    expect(read).toEqual(["triage"]);
  });
});
