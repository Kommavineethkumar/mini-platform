// @vitest-environment happy-dom
// Prompt 27: the change set card says the apply is not atomic and shows each file's outcome after a partial failure.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunChangeSet } from "../src/core/change-set";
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
    expect(c.decideRunChangeSet).toHaveBeenCalledWith("r1", "approved");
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
    expect(c.decideRunChangeSet.mock.calls).toEqual([["r1", "rejected"]]);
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
    expect(c.decideRunChangeSet).toHaveBeenCalledWith("r1", "rejected");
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
