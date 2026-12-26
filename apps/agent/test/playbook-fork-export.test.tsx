// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forkPlaybookDraft,
  makePlaybookFile,
  parsePlaybookFile,
  PLAYBOOK_FILE_FORMAT,
  PLAYBOOK_FILE_VERSION,
} from "../src/core/playbookFile";
import { capturePlaybook, listPlaybooks, loadPlaybook, publishPlaybook, schemaHash } from "../src/core/playbooks";
import type { ActionInfo, KvStore, Run } from "../src/core/types";
import { PlaybookActions } from "../src/ui/controllerPlaybooks";
import { PlaybookRunForm } from "../src/ui/Playbooks";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); document.body.innerHTML = ""; vi.restoreAllMocks(); });

function memKv(): KvStore {
  const m = new Map<string, unknown>();
  return {
    get: async <T,>(k: string) => m.get(k) as T | undefined,
    set: async (k: string, v: unknown) => { m.set(k, v); },
    delete: async (k: string) => { m.delete(k); },
    list: async (p = "") => [...m.keys()].filter((k) => k.startsWith(p)),
  };
}

const CATALOG_V1: ActionInfo[] = [
  { id: "notes.create.v1", title: "Create note", description: "Creates a note", appId: "dev.mini.notes", appName: "Notes", sideEffect: "local", handler: "worker", input: { type: "object", properties: { title: { type: "string" } } } },
];

const CATALOG_V2: ActionInfo[] = [
  { id: "notes.create.v1", title: "Create note", description: "Creates a note", appId: "dev.mini.notes", appName: "Notes", sideEffect: "local", handler: "worker", input: { type: "object", properties: { title: { type: "string" }, tags: { type: "array" } } } },
];

function finishedRun(): Run {
  return {
    id: "run_secret_1",
    conversationId: "conv_1",
    title: "Weekly digest",
    status: "done",
    startedAt: 1000,
    finishedAt: 2000,
    plan: {
      id: "plan_secret_1",
      title: "Weekly digest",
      summary: "Summarise Acme updates",
      status: "completed",
      createdAt: 1000,
      approvedAt: 1001,
      steps: [
        { id: "s1", text: "Read updates for Acme", status: "done" },
        { id: "s2", text: "Write draft note for Acme", status: "done" },
      ],
    },
    steps: [
      { id: "st1", kind: "tool", action: "notes.create.v1", status: "ok", startedAt: 1100, finishedAt: 1200 },
    ],
  } as unknown as Run;
}

async function seedRevision(kv: KvStore, projectId = "proj_a") {
  const draft = capturePlaybook(finishedRun(), {
    author: "author_alice",
    params: [{ name: "team", type: "text", label: "Team", required: true, value: "Acme" }],
    reviewPoints: [{ id: "rp1", name: "Review draft", afterStep: "s1", holds: ["local"] }],
    catalog: CATALOG_V1,
    title: "Weekly digest",
  });
  return publishPlaybook(kv, draft, { projectId, role: "owner", note: "private note", now: 5000 });
}

describe("Playbook standalone export, import, and fork", () => {
  it("exports method-only .mini-playbook.json without project/author/run/plan ids and imports cleanly into another project", async () => {
    const kvA = memKv();
    const rev = await seedRevision(kvA, "proj_a");

    const exported = makePlaybookFile(rev);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.name).toBe("Weekly digest.mini-playbook.json");

    const parsedJson = JSON.parse(exported.text);
    expect(parsedJson.format).toBe(PLAYBOOK_FILE_FORMAT);
    expect(parsedJson.version).toBe(PLAYBOOK_FILE_VERSION);
    expect(exported.text).not.toContain("proj_a");
    expect(exported.text).not.toContain("author_alice");
    expect(exported.text).not.toContain("run_secret_1");
    expect(exported.text).not.toContain("plan_secret_1");
    expect(exported.text).not.toContain("private note");

    const imported = parsePlaybookFile(exported.text);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.draft.title).toBe("Weekly digest");
    expect(imported.draft.steps).toHaveLength(2);
    expect(imported.draft.reviewPoints).toHaveLength(1);

    // Import into a completely different project (proj_b) with updated tool catalog (re-pins tool contract!).
    const kvB = memKv();
    const actionsB = new PlaybookActions({
      mini: { context: { workspace: "local:ws", project: "proj_b" } } as never,
      store: { getRun: async () => undefined },
      kv: kvB,
      catalog: () => CATALOG_V2,
      mode: () => "ask",
    });

    const saved = await actionsB.importDraft(imported.draft, { title: "Ops Weekly Digest", repinTools: true });
    expect(saved.projectId).toBe("proj_b");
    expect(saved.title).toBe("Ops Weekly Digest");
    expect(saved.tools[0]!.schemaHash).toBe(schemaHash(CATALOG_V2[0]!.input));
    expect((await listPlaybooks(kvB, "proj_b")).map((p) => p.title)).toEqual(["Ops Weekly Digest"]);
  });

  it("rejects tampered methodHash, credentials, wrong format, and oversized files", async () => {
    const kv = memKv();
    const rev = await seedRevision(kv);
    const exported = makePlaybookFile(rev);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;

    const tampered = JSON.parse(exported.text);
    tampered.playbook.title = "Tampered title";
    expect(parsePlaybookFile(JSON.stringify(tampered)).ok).toBe(false);

    const withCred = JSON.parse(exported.text);
    delete withCred.methodHash;
    withCred.playbook.summary = "Use key sk-1234567890abcdefghij";
    expect(parsePlaybookFile(JSON.stringify(withCred)).ok).toBe(false);

    expect(parsePlaybookFile(JSON.stringify({ format: "wrong", version: 1, playbook: {} })).ok).toBe(false);
    expect(parsePlaybookFile("x".repeat(260 * 1024)).ok).toBe(false);
  });

  it("forks a playbook into a new editable copy without modifying the original and refuses bad placeholders or viewers", async () => {
    const kv = memKv();
    const rev = await seedRevision(kv, "proj_a");

    // Bad placeholder refused
    expect(() =>
      forkPlaybookDraft(rev, {
        author: "bob",
        steps: [{ id: "s1", text: "Read {{undeclared}}" }],
      }),
    ).toThrow(/undeclared/);

    // Read-only viewer cannot fork into the project
    const viewerActions = new PlaybookActions({
      mini: {
        context: { workspace: "acct/ws", project: "proj_a" },
        collab: { scope: () => ({ kind: "project", key: "k", projectId: "proj_a", role: "viewer", label: { project: "A" }, self: { id: "v1" } }) },
      } as never,
      store: { getRun: async () => undefined },
      kv,
      catalog: () => CATALOG_V2,
      mode: () => "ask",
    });
    await expect(viewerActions.fork(rev)).rejects.toThrow(/viewer/i);

    // Owner forks with edits and refreshed tool schema
    const ownerActions = new PlaybookActions({
      mini: { context: { workspace: "local:ws", project: "proj_a" } } as never,
      store: { getRun: async () => undefined },
      kv,
      catalog: () => CATALOG_V2,
      mode: () => "ask",
    });
    const forked = await ownerActions.fork(rev, {
      title: "Custom digest",
      steps: [
        { id: "s1", text: "Gather highlights for {{team}}" },
        { id: "s2", text: "Draft crisp memo for {{team}}" },
      ],
      repinTools: true,
    });
    expect(forked.id).not.toBe(rev.id);
    expect(forked.title).toBe("Custom digest");
    expect(forked.tools[0]!.schemaHash).toBe(schemaHash(CATALOG_V2[0]!.input));
    // Original stays intact
    const original = await loadPlaybook(kv, "proj_a", rev.id, 1);
    expect(original.title).toBe("Weekly digest");
    expect(original.tools[0]!.schemaHash).toBe(schemaHash(CATALOG_V1[0]!.input));
  });

  it("renders Export and Fork inside PlaybookRunForm and saves a fork through the UI", async () => {
    const kv = memKv();
    const rev = await seedRevision(kv, "proj_a");
    const playbooks = new PlaybookActions({
      mini: { context: { workspace: "local:ws", project: "proj_a" } } as never,
      store: { getRun: async () => undefined },
      kv,
      catalog: () => CATALOG_V2,
      mode: () => "ask",
    });
    const onForked = vi.fn();

    await act(async () => {
      render(
        <PlaybookRunForm
          c={{ playbooks, startPlaybook: vi.fn(async () => "conv_2") }}
          index={{ projectId: "proj_a", id: rev.id, title: rev.title, latest: 1, updatedAt: rev.publishedAt }}
          onForked={onForked}
        />,
        root,
      );
    });
    // Allow revision load effect to settle
    await act(async () => { await Promise.resolve(); });

    const buttons = () => [...root.querySelectorAll("button")];
    await vi.waitFor(() => expect(buttons().some((b) => b.textContent?.trim() === "Export")).toBe(true));
    const forkBtn = buttons().find((b) => b.textContent?.trim() === "Fork");
    expect(forkBtn).toBeTruthy();

    await act(async () => { forkBtn!.click(); });
    expect(root.textContent).toContain("Fork Weekly digest");

    const saveForkBtn = buttons().find((b) => b.textContent?.trim() === "Save fork");
    expect(saveForkBtn).toBeTruthy();
    await act(async () => { saveForkBtn!.click(); });
    await vi.waitFor(() => expect(onForked).toHaveBeenCalledTimes(1));
    expect(onForked.mock.calls[0]![0].title).toBe("Weekly digest (copy)");
    expect((await listPlaybooks(kv, "proj_a")).length).toBe(2);
  });
});
