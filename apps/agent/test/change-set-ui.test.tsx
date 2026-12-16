// @vitest-environment happy-dom
// Prompt 27: the change set card says the apply is not atomic and shows each file's outcome after a partial failure.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSet, RunChangeSet } from "../src/core/change-set";
import { AgentStore } from "../src/core/store";
import { decideRunChangeSet, proposeRunChangeSet, type ChangeSetActionResult, type ChangeSetDeps } from "../src/ui/changeSetActions";
import { FakePlatform } from "./fake";
import type { Run } from "../src/core/types";
import { ChangeSetCard } from "../src/ui/ChangeSetCard";
import { changeCell, changeSetSummary } from "../src/ui/changeSetRows";
import type { Controller } from "../src/ui/controller";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const file = (path: string, existed = true) => ({ path, existed, before: existed ? "a\n" : "", after: "b\n", diff: { additions: 1, deletions: existed ? 1 : 0 } });

function ctl() {
  const r = async () => ({ ok: true as const, run: {} as Run });
  return { changeSetBusy: new Set<string>(), changeSetOwner: "me", proposeRunChangeSet: vi.fn(r), decideRunChangeSet: vi.fn(r), revertRunChangeSet: vi.fn(r) };
}

function show(changeSet: RunChangeSet | undefined, c = ctl()) {
  const run = { id: "r1", dryRun: true, status: "done", steps: [], changeSet } as unknown as Run;
  act(() => render(<ChangeSetCard c={c as unknown as Controller} run={run} />, root));
  return c;
}

const proposal = { id: "cs_r1", runId: "r1", createdAt: 1, files: [file("src/greet.ts"), file("README.md"), file("docs/USAGE.md", false)] } as unknown as RunChangeSet["proposal"];

describe("ChangeSetCard", () => {
  it("says it is not atomic and lists the exact write set before a decision", () => {
    const c = show({ proposal });
    expect(root.textContent).toContain("Not atomic");
    expect(root.textContent).toContain("not as one transaction");
    expect([...root.querySelectorAll("table[aria-label='Write set'] code")].map((e) => e.textContent)).toEqual(["src/greet.ts", "README.md", "docs/USAGE.md"]);
    const approve = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Approve"))!;
    act(() => approve.click());
    expect(c.decideRunChangeSet).toHaveBeenCalledWith("r1", "approved", proposal);
  });

  it("takes only the first decision when both review buttons are clicked before paint", async () => {
    const c = show({ proposal });
    const button = (label: string) => {
      const decision = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
      if (!decision) throw new Error(`Missing review button for ${label}`);
      return decision;
    };
    await act(async () => {
      button("Don’t allow").click();
      button("Approve and write").click();
    });
    expect(c.decideRunChangeSet.mock.calls).toEqual([["r1", "rejected", proposal]]);
  });

  it.each(["Approve and write", "Don’t allow"] as const)("does not let %s decide a rebuilt change set from another pane", async action => {
    let disk = "Original fixture notes.\n";
    const writes: string[] = [];
    const file = "notes.txt", extra = "Append the verified conclusion.\n";
    const p = new FakePlatform({
      invoke: (id, input) => {
        const args = input as { path: string; content?: string };
        if (args.path !== file) throw Error("Not the fixture file");
        if (id === "editor.read.v1") return { status: "ok", output: { content: disk }, invocation: "read" };
        if (id === "editor.write.v1" && typeof args.content === "string") {
          writes.push(args.content); disk = args.content;
          return { status: "ok", output: {}, invocation: "write" };
        }
        if (id === "editor.open.v1") return { status: "ok", output: { opened: true, review: "shown" }, invocation: "preview" };
        throw Error("Unexpected fixture action");
      },
    });
    const mini = { invoke: (id: string, args: unknown) => p.invokeImpl(id, args, 0) } as ChangeSetDeps["mini"];
    const deps = (owner: string): ChangeSetDeps => ({ mini, store: new AgentStore(p.store), platform: p, busy: new Set(), owner, now: () => 50 });
    const w1 = deps("first"), w2 = deps("other");
    await w1.store.saveConversation({ id: "c1", title: "Fixture", createdAt: 1, updatedAt: 1, items: [], history: [] });
    await w1.store.saveRun({
      id: "r1", conversationId: "c1", title: "Fixture", prompt: "Append a note", status: "done", dryRun: true,
      mode: "ask", research: false, maxSteps: 1, startedAt: 1, endedAt: 2, grantsUsed: [], tokens: {inputTokens: 0, outputTokens: 0},
      sources: [], origin: "ui", segments: [], steps: [{
        id: "w", kind: "tool", title: "Append note", status: "ok", simulated: true, action: "editor.write.v1", startedAt: 1,
        input: { path: file, content: extra, append: true },
      }],
    });
    const prior = await proposeRunChangeSet(w1, "r1");
    if (!prior.ok || !prior.run.changeSet) throw Error("No earlier preview");
    let completed: ChangeSetActionResult | undefined;
    const c = ctl();
    const bridge = vi.fn(async (id: string, choice: "approved" | "rejected", shown?: ChangeSet) => {
      completed = await decideRunChangeSet(w1, id, choice, shown);
      return completed;
    });
    Object.assign(c, { decideRunChangeSet: bridge });
    show(prior.run.changeSet, c);
    const button = (label: string) => {
      const found = [...root.querySelectorAll("button")].find(b => b.textContent === label);
      if (!found) throw Error(`Missing ${label}`);
      return found;
    };
    const previousChoice = button(action);
    disk = "A teammate edited the file.\n";
    const renewed = await proposeRunChangeSet(w2, "r1");
    if (!renewed.ok || !renewed.run.changeSet) throw Error("No rebuilt preview");
    expect(renewed.run.changeSet.proposal).toMatchObject({
      id: prior.run.changeSet.proposal.id, createdAt: prior.run.changeSet.proposal.createdAt,
    });
    expect(renewed.run.changeSet.proposal.files[0]?.after).not.toBe(prior.run.changeSet.proposal.files[0]?.after);
    await act(() => previousChoice.click());
    await vi.waitFor(() => expect(completed).toBeDefined());
    expect(writes, "approving the earlier view must not write its replacement").toEqual([]);
    const beforeRefresh = (await w1.store.getRun("r1"))?.changeSet;
    expect(beforeRefresh?.record, "the rebuilt review must remain undecided").toBeUndefined();
    expect(beforeRefresh?.applyingSince).toBeUndefined();
    expect(root.textContent).toContain("The change set changed. Review the current files before deciding.");
    show(renewed.run.changeSet, c);
    await act(() => button("Approve and write").click());
    await vi.waitFor(() => expect(writes).toEqual([`A teammate edited the file.\n${extra}`]));
    await vi.waitFor(async () => expect((await w1.store.getRun("r1"))?.changeSet?.record?.status).toBe("applied"));
  });

  it("shows each file's outcome after a partial failure", () => {
    show({
      proposal,
      record: {
        id: "cs_r1", runId: "r1", status: "partial", atomic: false, at: 2, written: [],
        files: [
          { path: "src/greet.ts", outcome: "reverted" },
          { path: "README.md", outcome: "failed", reason: "disk full" },
          { path: "docs/USAGE.md", outcome: "untouched" },
        ],
        summary: "Not fully applied. Applied one file at a time, not as one transaction.",
      },
    });
    const rows = [...root.querySelectorAll("table[aria-label='Write set'] tbody tr")].map((li) => li.textContent);
    expect(rows[0]).toContain("Reverted");
    expect(rows[1]).toContain("Failed");
    expect(rows[1]).toContain("disk full");
    expect(rows[2]).toContain("Untouched");
    expect(root.textContent).toContain("Not fully applied");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Approve"))).toBe(false);
  });

  it("warns when an apply was cut off, and lets the person go on once they have checked", () => {
    show({ proposal, applyingSince: 3 });
    expect(root.querySelector('.mini-banner-text[aria-live="assertive"]')?.textContent).toContain("cut off");
    const approve = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Approve")) as HTMLButtonElement;
    expect(approve.disabled).toBe(false); // the claim has expired; going on re-checks every file
  });

  it("says another window is applying while that window's claim is fresh, and offers no action", () => {
    show({ proposal, applyingSince: Date.now(), applyingOwner: "other", applyingHeartbeat: Date.now() });
    expect(root.textContent).toContain("Another window is applying this change set");
    const buttons = [...root.querySelectorAll("button")].filter((b) => /Approve|Don’t allow|Revert/.test(b.textContent ?? ""));
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(root.textContent).not.toContain("cut off");
  });

  it("treats a claim whose window stopped refreshing it as cut off", () => {
    show({ proposal, applyingSince: 1, applyingOwner: "other", applyingHeartbeat: 1 });
    expect(root.textContent).not.toContain("Another window is applying");
    expect(root.querySelector('.mini-banner-text[aria-live="assertive"]')?.textContent).toMatch(/cut off/);
  });

  const outcomeCells = () => [...root.querySelectorAll("table[aria-label='Write set'] tbody td:last-child")].map((td) => td.textContent);
  const phases = ["local attempt", "fresh other window", "cut-off attempt"] as const;
  function claimed(phase: typeof phases[number], record?: RunChangeSet["record"]) {
    const c = ctl();
    const now = Date.now();
    if (phase === "local attempt") c.changeSetBusy.add("r1");
    const attempt = phase === "fresh other window" ? { applyingSince: now, applyingHeartbeat: now, applyingOwner: "other" }
      : phase === "cut-off attempt" ? { applyingSince: record?.at ?? 1 }
      : {};
    show({ proposal, record, ...attempt }, c);
    return c;
  }

  it.each(phases)("states that no file outcome is confirmed during a %s", (phase) => {
    const c = claimed(phase);
    expect(outcomeCells()).toEqual(Array(3).fill("Outcome not confirmed"));
    expect(root.textContent).not.toContain("Not written yet");
    expect(c.proposeRunChangeSet).not.toHaveBeenCalled();
    expect(c.decideRunChangeSet).not.toHaveBeenCalled();
    expect(c.revertRunChangeSet).not.toHaveBeenCalled();
  });

  it.each(phases)("labels prior file outcomes and summary as last recorded during a %s", (phase) => {
    const record = {
      id: "cs_r1", runId: "r1", status: "applied", atomic: false, at: 2,
      files: proposal.files.map(({ path }) => ({ path, outcome: "applied" })),
      written: proposal.files.map(({ path, existed, before, after }, index) => ({
        path, existed, beforeContent: before, afterContent: after, action: "editor.write.v1", app: "dev.mini.editor", at: index + 1,
      })),
      summary: "Applied all 3 files.",
    } satisfies NonNullable<RunChangeSet["record"]>;
    const c = claimed(phase, record);
    expect(outcomeCells()).toEqual(Array(3).fill("Last recorded: Applied"));
    expect([...root.querySelectorAll("[role='status']")].map((el) => el.textContent)).toContain("Last recorded: Applied all 3 files.");
    expect(c.proposeRunChangeSet).not.toHaveBeenCalled();
    expect(c.decideRunChangeSet).not.toHaveBeenCalled();
    expect(c.revertRunChangeSet).not.toHaveBeenCalled();

    c.changeSetBusy.clear();
    show({ proposal, record }, c);
    expect(outcomeCells()).toEqual(Array(3).fill("Applied"));
    expect([...root.querySelectorAll("[role='status']")].map((el) => el.textContent)).toContain("Applied all 3 files.");
  });

  it("shows the write set as a File / Change / Outcome table under a one-line summary (AGT-20)", () => {
    show({ proposal });
    const table = root.querySelector("table[aria-label='Write set']");
    expect([...(table?.querySelectorAll("th") ?? [])].map((th) => th.textContent)).toEqual(["File", "Change", "Outcome"]);
    const cells = [...(table?.querySelectorAll("tbody tr") ?? [])].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(cells).toEqual([
      ["src/greet.ts", "Edit +1 −1", "Not written yet"],
      ["README.md", "Edit +1 −1", "Not written yet"],
      ["docs/USAGE.md", "Create +1", "Not written yet"],
    ]);
    expect(root.textContent).toContain("Create 1 file and edit 2 files");
    // Today's actions, with the vision's word where the meaning is the same.
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Show in Editor", "Approve and write", "Don’t allow"]);
  });

  it("rejects the change set from Don’t allow, as Reject did", () => {
    const c = show({ proposal });
    const deny = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Don’t allow");
    expect(deny).toBeDefined();
    act(() => deny?.click());
    expect(c.decideRunChangeSet).toHaveBeenCalledWith("r1", "rejected", proposal);
  });
});

describe("changeSetSummary and changeCell", () => {
  it("says the whole set in one line, the verb first", () => {
    const edit = { existed: true }, create = { existed: false };
    expect(changeSetSummary([edit, edit, edit])).toBe("Edit 3 files");
    expect(changeSetSummary([create])).toBe("Create 1 file");
    expect(changeSetSummary([create, edit])).toBe("Create 1 file and edit 1 file");
    expect(changeSetSummary([])).toBe("No files to write");
  });

  it("says what each row does to its file with its line counts", () => {
    expect(changeCell({ existed: true, diff: { additions: 4, deletions: 4 } } as never)).toBe("Edit +4 −4");
    expect(changeCell({ existed: false, diff: { additions: 12, deletions: 0 } } as never)).toBe("Create +12");
  });
});
