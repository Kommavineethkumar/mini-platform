// @vitest-environment happy-dom
// Decision records in the task sheet (docs/PORTAL_API.md § Decision records): the current decision and its history,
// suggest / approve / supersede, read-only readers, evidence a reader can no longer open, and the version a piece of
// work was reviewed under. The portal is a fake BoardApi; the server rules themselves are tested in service::decisions.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

import { DecisionRecordPanel, WorkDecisionsPanel } from "../src/DecisionPanel";
import type { Task } from "../src/core";
import { boardApi, type PortalClient } from "../src/portal";
import type { DecisionRecord, DecisionVersion, DecisionVersionIn, WorkDecision } from "../src/decisions";
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};


const impactHost = vi.hoisted(() => ({
  context: undefined as { account: string; org: string; workspace: string; project: string } | undefined,
  request: vi.fn(),
  contextListeners: new Set<() => void>(),
}));
vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return { ...sdk, mini: new Proxy(sdk.mini, {
    get(m, key, receiver) {
      if (key === "context") return impactHost.context;
      if (key === "request") return impactHost.request;
      if (key === "on") return (event: string, cb: () => void) => {
        if (event === "context") impactHost.contextListeners.add(cb);
        return () => { impactHost.contextListeners.delete(cb); };
      };
      return Reflect.get(m, key, receiver);
    },
  }) };
});

const host = document.createElement("div");
document.body.append(host);
afterEach(() => {
  render(null, host);
  impactHost.context = undefined;
  impactHost.contextListeners.clear();
  impactHost.request.mockReset();
  vi.clearAllMocks();
});
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const btn = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = async (b: HTMLElement | undefined) => { expect(b).toBeTruthy(); await act(async () => { must(b, "button").click(); }); await flush(); };

const rahul = { id: "rahul", name: "Rahul" };
const priya = { id: "priya", name: "Priya" };
const people = [{ id: "rahul", name: "Rahul", email: "", role: "member" }, { id: "priya", name: "Priya", email: "", role: "member" }];

const mkTask = (id: string, title: string, labels: string[] = []): Task => ({
  id, boardId: "b", orgId: "org1", workspaceId: "ws1", projectId: "p1", title, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels, fields: {}, createdBy: rahul, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
} as unknown as Task);
const decision = mkTask("dec", "Storage engine", ["Decision"]);
const workA = mkTask("wa", "Ship sync v1");
const workB = mkTask("wb", "Ship export");

const ver = (n: number, o: Partial<DecisionVersion> = {}): DecisionVersion => ({
  taskId: "dec", version: n, baseVersion: n > 1 ? n - 1 : null, status: "approved", current: false, superseded: false,
  owner: rahul, outcome: `Outcome ${n}`, rationale: `Because ${n}`, evidence: [], reviewDate: null, reviewDue: false,
  createdBy: rahul, createdAt: n, decidedBy: rahul, decidedAt: n, ...o,
});

/** The fixture: v1 approved, two tasks reviewed under it, then v2 approved by Priya supersedes it. */
const v1 = ver(1, { superseded: true, outcome: "Use SQLite", evidence: [{ kind: "task", id: "bench", readable: true, title: "Benchmark SQLite vs files" }, { kind: "snapshot", id: "snap1", readable: false }] });
const v2 = ver(2, { current: true, outcome: "Use SQLite with WAL", decidedBy: priya });
const record = (o: Partial<DecisionRecord> = {}): DecisionRecord => ({
  decision: { taskId: "dec", title: "Storage engine", workspaceId: "ws1", projectId: "p1" },
  current: v2, versions: [v2, v1],
  reviewedWork: [
    { kind: "task", id: "wa", title: "Ship sync v1", version: 1, stillApplies: false, reviewedBy: rahul, reviewedAt: 1 },
    { kind: "task", id: "wb", title: "Ship export", version: 1, stillApplies: false, reviewedBy: rahul, reviewedAt: 1 },
  ],
  canSuggest: true, ...o,
});

const suggestionReply = async (taskId: string, draft: DecisionVersionIn) => ({
  version: ver((draft.baseVersion ?? 0) + 1, {
    taskId, status: "suggested", baseVersion: draft.baseVersion, decidedBy: null, decidedAt: null,
    owner: { id: draft.ownerId, name: draft.ownerId }, outcome: draft.outcome.trim(), rationale: draft.rationale.trim(),
    reviewDate: draft.reviewDate ?? null, evidence: draft.evidence.map(e => ({ ...e, readable: true })),
  }),
});

const api = (o: Record<string, unknown> = {}) => ({
  decision: vi.fn(async () => record()),
  suggestDecision: vi.fn(suggestionReply),
  decideDecision: vi.fn(async () => ({})),
  recordDecisionReview: vi.fn(async (_decision: string, kind: string, id: string) => ({
    review: { kind, id, title: id === workA.id ? workA.title : workB.title, version: v2.version, added: true },
  })),
  taskDecisions: vi.fn(async (): Promise<WorkDecision[]> => []),
  ...o,
});
const showRecord = async (a: ReturnType<typeof api>, meId = "rahul") => {
  await act(async () => { render(h(DecisionRecordPanel, { task: decision, api: a as never, meId, people: people as never, tasks: [decision, workA, workB] }), host); });
  await flush();
};
const text = () => host.textContent ?? "";

describe("the decision record on a decision task", () => {
  it("shows the version that applies now, the superseded history and the work reviewed under the old version", async () => {
    await showRecord(api());
    expect(text()).toContain("Applies now · version 2");
    expect(text()).toContain("Use SQLite with WAL");
    expect(text()).toContain("Superseded");
    expect(text()).toContain("Ship sync v1 · version 1 · superseded since");
    expect(text()).toContain("Ship export · version 1 · superseded since");
  });

  it("never shows or approves a decision from the previous task after switching", async () => {
    const prior = ver(3, { status: "suggested", canDecide: true, outcome: "Old task proposal" });
    const next = { ...v2, taskId: "next", outcome: "Current task decision" };
    const nextTask = mkTask("next", "Backup policy", ["Decision"]);
    let finish = (_record: DecisionRecord) => {};
    const held = new Promise<DecisionRecord>((resolve) => { finish = resolve; });
    const a = api({ decision: vi.fn(async (id: string) => id === "dec" ? held : record({
      decision: { taskId: "next", title: nextTask.title, workspaceId: "ws1", projectId: "p1" },
      current: next, versions: [next], reviewedWork: [],
    })) });
    const panel = (task: Task) => h(DecisionRecordPanel, { task, api: a as never, meId: "rahul", people: people as never, tasks: [decision, nextTask] });
    await act(async () => { render(panel(decision), host); });
    await vi.waitFor(() => expect(a.decision).toHaveBeenCalledWith("dec"));
    await act(async () => { render(panel(nextTask), host); });
    await vi.waitFor(() => expect(text()).toContain("Current task decision"));
    await act(async () => { finish(record({ versions: [prior, v2] })); });
    await flush();
    expect(text()).toContain("Current task decision");
    expect(text()).not.toContain("Old task proposal");
    expect(btn("Approve")).toBeUndefined();
    expect(a.decideDecision).not.toHaveBeenCalled();
  });

  it("names evidence the reader can still open and says only that the rest exists", async () => {
    await showRecord(api());
    expect(text()).toContain("Benchmark SQLite vs files");
    expect(text()).toContain("A snapshot you can no longer open");
    expect(text()).not.toContain("snap1");
  });

  it("writes a suggestion against the current version and leaves the applied version alone", async () => {
    const a = api();
    await showRecord(a);
    await click(btn("Suggest a change"));
    const outcome = host.querySelector("#dr-outcome") as HTMLInputElement;
    await act(async () => { outcome.value = "Use Postgres"; outcome.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(btn("Suggest"));
    expect(a.suggestDecision).toHaveBeenCalledWith("dec", expect.objectContaining({ outcome: "Use Postgres", baseVersion: 2, ownerId: "rahul" }));
    // The unreadable snapshot was on v1 only; the draft carries the current version's readable evidence.
    expect((a.suggestDecision.mock.calls[0] as unknown[])[1]).toMatchObject({ evidence: [] });
  });

  it("submits the latest suggestion once and keeps its review date locked until refusal", async () => {
    let refuse!: (error: Error) => void;
    const held = new Promise<never>((_, reject) => { refuse = reject; });
    const suggest = vi.fn().mockReturnValueOnce(held).mockImplementation(suggestionReply);
    await showRecord(api({ suggestDecision: suggest }));
    await click(btn("Suggest a change"));
    const form = host.querySelector<HTMLFormElement>(".dr-form") as HTMLFormElement;
    const outcome = form.querySelector<HTMLInputElement>("#dr-outcome") as HTMLInputElement;
    const rationale = form.querySelector<HTMLTextAreaElement>("#dr-rationale") as HTMLTextAreaElement;
    const reviewDate = must(form.querySelector<HTMLInputElement>('input[type="date"]'), "review date");
    const setReviewDate = (date: string) => {
      reviewDate.value = date;
      reviewDate.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const post = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      outcome.value = "Use Postgres";
      outcome.dispatchEvent(new Event("input", { bubbles: true }));
      rationale.value = "The team reviewed the scale tests.";
      rationale.dispatchEvent(new Event("input", { bubbles: true }));
      setReviewDate("2028-10-10");
      post(); btn("Cancel")?.click(); post();
      setReviewDate("2028-10-20"); // A queued date input from before disabled controls repaint.
    });
    const reviewed = expect.objectContaining({ outcome: "Use Postgres", rationale: "The team reviewed the scale tests.", baseVersion: 2, reviewDate: "2028-10-10" });
    expect(suggest).toHaveBeenCalledExactlyOnceWith("dec", reviewed);
    expect(btn("Cancel")?.disabled).toBe(true);
    expect(reviewDate.disabled).toBe(true);
    expect(reviewDate.value).toBe("2028-10-10");
    await act(async () => { refuse(new Error("Suggested decision not recorded")); await held.catch(() => {}); });
    await flush();
    expect(text()).toContain("Suggested decision not recorded");
    expect(outcome.value).toBe("Use Postgres");
    expect(rationale.value).toBe("The team reviewed the scale tests.");
    expect(reviewDate.disabled).toBe(false);
    expect(reviewDate.value).toBe("2028-10-10");
    await act(() => setReviewDate("2028-10-22"));
    await click(btn("Suggest"));
    expect(suggest).toHaveBeenCalledTimes(2);
    expect(suggest).toHaveBeenLastCalledWith("dec", expect.objectContaining({
      outcome: "Use Postgres", rationale: "The team reviewed the scale tests.", baseVersion: 2, reviewDate: "2028-10-22",
    }));
    expect(host.querySelector(".dr-form")).toBeNull();
  });

  it("offers Approve and Decline only to someone who may decide, and only Decline on a stale suggestion", async () => {
    const pending = ver(3, { status: "suggested", current: false, baseVersion: 2, decidedBy: null, decidedAt: null, canDecide: true, outcome: "Use Postgres" });
    const stale = ver(4, { status: "suggested", current: false, baseVersion: 1, decidedBy: null, decidedAt: null, canDecide: true, stale: true });
    const a = api({ decision: vi.fn(async () => record({ versions: [stale, pending, v2, v1] })) });
    await showRecord(a);
    const approves = [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Approve");
    const declines = [...host.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Decline");
    expect(approves).toHaveLength(1);
    expect(declines).toHaveLength(2);
    expect(text()).toContain("Suggested against version 1, which has since been replaced");
    await click(approves[0]);
    expect(a.decideDecision).toHaveBeenCalledWith("dec", 3, "approve");
  });

  it("is read-only for a reader who cannot suggest or decide", async () => {
    const pending = ver(3, { status: "suggested", current: false, decidedBy: null, decidedAt: null, canDecide: false });
    await showRecord(api({ decision: vi.fn(async () => record({ canSuggest: false, versions: [pending, v2, v1] })) }), "guest");
    expect(btn("Suggest a change")).toBeUndefined();
    expect(btn("Approve")).toBeUndefined();
    expect(btn("Decline")).toBeUndefined();
    expect(text()).toContain("Use SQLite with WAL");
  });

  it("says plainly when no version has been approved yet", async () => {
    await showRecord(api({ decision: vi.fn(async () => record({ current: null, versions: [], reviewedWork: [] })) }));
    expect(text()).toContain("No version has been approved yet.");
    expect(btn("Suggest the decision")).toBeTruthy();
  });
});


const previewButton = "Preview affected work";
const scopedHost = { account: "acct_fixture", org: "org1", workspace: "acct_fixture/ws1", project: "p1" };
const pendingDecision = ver(3, { status: "suggested", canDecide: true, stale: false, decidedBy: null, decidedAt: null });
const pendingAlternative = ver(4, { ...pendingDecision, version: 4, outcome: "Fourth proposal", createdAt: 4 });
const displayedRecord = () => record({ versions: [pendingDecision, v2, v1] });
const visibleReview = { ...record().reviewedWork[0]!, id: "visible_b", title: "Review B", version: 2, stillApplies: true };
const oldReview = { ...visibleReview, id: "earlier_a", title: "Review B", version: 1, stillApplies: false };
const preview = () => host.querySelector('[aria-label="Affected work preview"]');
const previewTitles = () => [...(preview()?.querySelectorAll("li") ?? [])].map(row => row.textContent);
const affected = (rows: DecisionRecord["reviewedWork"]) => ({ ...displayedRecord(), reviewedWork: rows });
const showScoped = (a: ReturnType<typeof api>) => {
  impactHost.context = scopedHost;
  return showRecord(a);
};
const held = <T,>() => {
  let finish!: (value: T) => void;
  const result = new Promise<T>(resolve => { finish = resolve; });
  return { finish, result };
};
const switchImpactScope = (ctx: typeof scopedHost) => {
  impactHost.context = ctx;
  impactHost.contextListeners.forEach(report => { report(); });
};

it("previews only unique visible task reviews on the exact approved base, without changing the draft or writing", async () => {
  const a = api({ decision: vi.fn(async () => ({ ...displayedRecord(), reviewedWork: [{ ...visibleReview, id: "no_longer_visible", title: "Only in the earlier read" }] })) });
  await showScoped(a);
  await click(btn("Suggest a change"));
  const draft = must(host.querySelector<HTMLInputElement>("#dr-outcome"), "outcome field");
  await act(() => { draft.value = "Private edits kept"; draft.dispatchEvent(new Event("input", { bubbles: true })); });
  const oldSnapshot = { ...visibleReview, id: "reviewed_snapshot", title: "An accessible snapshot", kind: "snapshot" as const };
  const hidden = { ...visibleReview, id: "id_no_title", title: "Not in visible impact", readable: false };
  impactHost.request.mockResolvedValueOnce(affected([oldReview, visibleReview, { ...visibleReview }, oldSnapshot, hidden]));
  await click(btn(previewButton));
  expect(preview()?.textContent).toContain("Approving version 3 would supersede version 2.");
  expect(previewTitles()).toEqual(["Review B"]);
  expect(preview()?.textContent).not.toContain("Only in the earlier read");
  expect(preview()?.textContent).not.toContain("An accessible snapshot");
  expect(preview()?.textContent).not.toContain("Not in visible impact");
  expect(host.querySelector("#dr-outcome")).toBe(draft);
  expect(draft.value).toBe("Private edits kept");
  expect(a.decision).toHaveBeenCalledExactlyOnceWith("dec");
  expect(impactHost.request).toHaveBeenCalledExactlyOnceWith("GET", "/api/v1/portal/acct_fixture/tasks/dec/decision", undefined, { cache: "no-store" });
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decideDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
});

it.each(["empty", "refused", "wrong project", "no review data", "no decision permission", "replaced candidate", "base changed"] as const)("distinguishes confirmed empty from %s", async result => {
  const a = api({ decision: vi.fn(async () => displayedRecord()) });
  await showScoped(a);
  const clean = affected([]);
  if (result === "refused") impactHost.request.mockRejectedValueOnce(new Error("No read access"));
  else {
    const response = result === "wrong project" ? { ...clean, decision: { ...clean.decision, projectId: "other" } }
      : result === "no review data" ? { ...clean, reviewedWork: undefined }
      : result === "no decision permission" ? { ...clean, versions: [{ ...pendingDecision, canDecide: false }, v2, v1] }
      : result === "replaced candidate" ? { ...clean, versions: [{ ...pendingDecision, outcome: "Different suggestion under the same number" }, v2, v1] }
      : result === "base changed" ? { ...clean, current: { ...v2, version: 4 } }
      : clean;
    impactHost.request.mockResolvedValueOnce(response);
  }
  await click(btn(previewButton));
  expect(preview()?.textContent).toContain(result === "empty" ? "No visible task reviews on this version." : "Affected work is unavailable for this suggestion.");
  expect(preview()?.textContent?.includes("No visible task reviews on this version.")).toBe(result === "empty");
  expect(impactHost.request).toHaveBeenCalledTimes(1);
  expect(a.decideDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
});

it("never shows a previous candidate's held preview when another eligible version is picked", async () => {
  const both = record({ versions: [pendingAlternative, pendingDecision, v2, v1] });
  const a = api({ decision: vi.fn(async () => both) });
  await showScoped(a);
  const first = held<DecisionRecord>();
  const second = held<DecisionRecord>();
  impactHost.request.mockReturnValueOnce(first.result).mockReturnValueOnce(second.result);
  const buttonFor = (n: number) => [...host.querySelectorAll(".dr-version")]
    .filter(row => row.textContent?.trim().startsWith(`Version ${n}`))
    .flatMap(row => [...row.querySelectorAll("button")]).find(button => button.textContent?.trim() === previewButton);
  const v3 = buttonFor(3), v4 = buttonFor(4);
  if (!v3 || !v4) throw new Error("Expected both visible eligible suggestions");
  await act(() => { v3.click(); v3.click(); v4.click(); });
  expect(impactHost.request).toHaveBeenCalledTimes(2);
  await act(async () => { first.finish({ ...both, reviewedWork: [{ ...visibleReview, title: "Stale first preview" }] }); await first.result; });
  expect(preview()?.textContent).not.toContain("Stale first preview");
  await act(async () => { second.finish({ ...both, reviewedWork: [visibleReview] }); await second.result; });
  expect(preview()?.textContent).toContain("Approving version 4 would supersede version 2.");
  expect(previewTitles()).toEqual(["Review B"]);
  expect(a.decideDecision).not.toHaveBeenCalled();
});

it.each(["foreign workspace prefix", "wrong organization", "wrong project", "no project", "unknown actor"] as const)("does not offer decision impact without the exact active context (%s)", async condition => {
  impactHost.context = condition === "foreign workspace prefix" ? { ...scopedHost, workspace: "acct_other/ws1" }
    : condition === "wrong organization" ? { ...scopedHost, org: "org_other" }
    : condition === "wrong project" ? { ...scopedHost, project: "p_other" }
    : condition === "no project" ? { ...scopedHost, project: "" } : scopedHost;
  const a = api({ decision: vi.fn(async () => displayedRecord()) });
  await showRecord(a, condition === "unknown actor" ? "" : "rahul");
  expect(btn(previewButton)).toBeUndefined();
  expect(impactHost.request).not.toHaveBeenCalled();
  expect(a.decideDecision).not.toHaveBeenCalled();
});

it("does not reopen a closed preview when its exact read completes later", async () => {
  const a = api({ decision: vi.fn(async () => displayedRecord()) });
  await showScoped(a);
  const pending = held<DecisionRecord>();
  impactHost.request.mockReturnValueOnce(pending.result);
  await click(btn(previewButton));
  await click(btn("Close preview"));
  await act(async () => { pending.finish(affected([visibleReview])); await pending.result; });
  expect(preview()).toBeNull();
  expect(impactHost.request).toHaveBeenCalledTimes(1);
  expect(a.decideDecision).not.toHaveBeenCalled();
});

it.each(["account", "same account returns", "org", "task"] as const)("retires an in-flight decision preview on %s change", async change => {
  const a = api({ decision: vi.fn(async () => displayedRecord()) });
  await showScoped(a);
  const pending = held<DecisionRecord>();
  impactHost.request.mockReturnValueOnce(pending.result);
  await click(btn(previewButton));
  expect(impactHost.request).toHaveBeenCalledTimes(1);
  if (change === "task") {
    const next = mkTask("dec_next", "Other decision", ["Decision"]);
    const nextVersion = { ...v2, taskId: next.id, outcome: "Different record" };
    const nextApi = api({ decision: vi.fn(async () => record({
      decision: { taskId: next.id, title: next.title, workspaceId: next.workspaceId, projectId: next.projectId },
      current: nextVersion, versions: [nextVersion], reviewedWork: [],
    })) });
    await act(() => { render(h(DecisionRecordPanel, { task: next, api: nextApi as never, meId: "rahul", people: people as never, tasks: [next] }), host); });
  } else {
    await act(() => {
      switchImpactScope(change === "org" ? { ...scopedHost, org: "other_org" } :
        { ...scopedHost, account: "acct_other", workspace: "acct_other/ws1" });
      if (change === "same account returns") switchImpactScope(scopedHost);
    });
  }
  await act(async () => { pending.finish(affected([visibleReview])); await pending.result; });
  expect(preview()).toBeNull();
  expect(text()).not.toContain("Review B");
  expect(a.decideDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
});

const checkButton = "Check current decision";
const freshDecisionPath = "/api/v1/portal/acct_fixture/tasks/dec/decision";
const nextDecision = () => {
  const current = ver(3, { current:true, outcome:"Priya’s newly approved version", decidedBy:priya });
  return record({ current, versions:[current, { ...v2, current:false, superseded:true }, v1] });
};
const typeDecisionDraft = async () => {
  await click(btn("Suggest a change"));
  const outcome = must(host.querySelector<HTMLInputElement>("#dr-outcome"), "outcome field");
  const rationale = must(host.querySelector<HTMLTextAreaElement>("#dr-rationale"), "rationale field");
  const owner = must(host.querySelector<HTMLSelectElement>("#dr-owner"), "owner field");
  await act(() => {
    outcome.value = "My proposed outcome";
    outcome.dispatchEvent(new Event("input", { bubbles:true }));
    rationale.value = "Keep my private rationale";
    rationale.dispatchEvent(new Event("input", { bubbles:true }));
    owner.value = "priya";
    owner.dispatchEvent(new Event("change", { bubbles:true }));
  });
  return { outcome, rationale, owner, submit:() => act(() => {
    must(outcome.closest("form"), "form").dispatchEvent(new Event("submit", { bubbles:true, cancelable:true }));
  }) };
};

it("can explicitly remove selected decision evidence that is no longer on the board", async () => {
  const current = ver(2, { current: true, evidence: [
    { kind: "snapshot", id: "keep-snapshot", title: "Keep this snapshot", readable: true },
  ] });
  const a = api({ decision: vi.fn(async () => record({ current, versions: [current] })) });
  const show = async (tasks: Task[]) => {
    await act(() => render(h(DecisionRecordPanel, {
      task: decision, api: a as never, meId: "rahul", people: people as never, tasks,
    }), host));
    await flush();
  };
  const checkbox = (title: string) => {
    const label = must([...host.querySelectorAll(".dr-pick label")].find(row => row.textContent === title), title);
    return must(label.querySelector<HTMLInputElement>('input[type="checkbox"]'), title);
  };
  const decoy = mkTask("same-title", workA.title);
  await show([decision, workA, workB]);
  const draft = await typeDecisionDraft();
  await act(() => { checkbox(workA.title).click(); checkbox(workB.title).click(); });
  expect(checkbox(workA.title).checked).toBe(true);
  expect(checkbox(workB.title).checked).toBe(true);

  await show([decision, decoy, workB]);
  expect(checkbox(decoy.title).checked).toBe(false);
  expect(checkbox(workB.title).checked).toBe(true);
  const unavailable = must(btn("Remove unavailable task evidence"), "explicit unavailable evidence removal");
  expect(unavailable.type).toBe("button");
  expect(host.querySelector(".dr-pick")?.textContent).toContain("A selected task is no longer listed on this board.");
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decision).toHaveBeenCalledTimes(1);
  expect(impactHost.request).not.toHaveBeenCalled();

  await act(() => { unavailable.click(); unavailable.click(); });
  await flush();
  expect(btn("Remove unavailable task evidence")).toBeUndefined();
  expect(checkbox(decoy.title).checked).toBe(false);
  expect(checkbox(workB.title).checked).toBe(true);
  expect(draft.rationale.value).toBe("Keep my private rationale");
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decision).toHaveBeenCalledTimes(1);
  expect(impactHost.request).not.toHaveBeenCalled();

  await draft.submit();
  expect(a.suggestDecision).toHaveBeenCalledExactlyOnceWith("dec", expect.objectContaining({
    outcome: "My proposed outcome", rationale: "Keep my private rationale", ownerId: "priya", baseVersion: 2,
    evidence: [{ kind: "snapshot", id: "keep-snapshot" }, { kind: "task", id: workB.id }],
  }));
});

it.each(["empty", "different rationale", "different evidence", "already known", "exact"] as const)(
  "needs the exact new suggestion receipt before clearing the draft (%s)", async mode => {
    const version = ver(mode === "already known" ? 2 : 4, {
      baseVersion: 2, status: "suggested", decidedBy: null, decidedAt: null,
      owner: priya, outcome: "My proposed outcome",
      rationale: mode === "different rationale" ? "Another draft rationale" : "Keep my private rationale",
      reviewDate: "2028-10-10",
      evidence: [{ kind: "task", id: mode === "different evidence" ? "wb" : "wa", readable: true, title: "Ship sync v1" }],
    });
    const read = vi.fn(async () => record()).mockResolvedValueOnce(record());
    if (mode === "exact") read.mockResolvedValueOnce(record({ versions: [version, v2, v1] }));
    const suggest = vi.fn(async () => mode === "empty" ? {} : { version });
    const a = api({ decision: read, suggestDecision: suggest });
    await showRecord(a);
    const draft = await typeDecisionDraft();
    const reviewBy = must(host.querySelector<HTMLInputElement>('.dr-form input[type="date"]'), "review-by date");
    const evidenceLabel = must([...host.querySelectorAll<HTMLLabelElement>(".dr-pick label")].find(x => x.textContent?.includes("Ship sync v1")), "Ship sync v1 label");
    const evidence = must(evidenceLabel.querySelector<HTMLInputElement>('input[type="checkbox"]'), "evidence checkbox");
    expect(reviewBy).toBeTruthy();
    expect(evidence).toBeTruthy();
    await act(() => {
      draft.rationale.value = "  Keep my private rationale  ";
      draft.rationale.dispatchEvent(new Event("input", { bubbles: true }));
      reviewBy.value = "2028-10-10";
      reviewBy.dispatchEvent(new Event("input", { bubbles: true }));
      evidence.click();
    });
    await draft.submit();
    await flush();

    expect(suggest).toHaveBeenCalledExactlyOnceWith("dec", {
      baseVersion: 2, ownerId: "priya", outcome: "My proposed outcome", rationale: "  Keep my private rationale  ",
      reviewDate: "2028-10-10", evidence: [{ kind: "task", id: "wa" }],
    });
    expect(read.mock.calls).toHaveLength(2);
    if (mode === "exact") {
      expect(host.querySelector(".dr-form")).toBeNull();
      expect(text()).toContain("Version 4");
      expect(text()).not.toContain("could not confirm your suggestion");
    } else {
      expect(host.querySelector("#dr-outcome")).toBe(draft.outcome);
      expect(draft.outcome.value).toBe("My proposed outcome");
      expect(draft.rationale.value).toBe("  Keep my private rationale  ");
      expect(draft.owner.value).toBe("priya");
      expect(reviewBy.value).toBe("2028-10-10");
      expect(evidence.checked).toBe(true);
      expect(text()).toContain("could not confirm your suggestion");
    }
  },
);

it("checks the approved decision before posting an open draft and adopts no version automatically", async () => {
  const a = api();
  await showScoped(a);
  const draft = await typeDecisionDraft();
  const request = held<DecisionRecord>();
  impactHost.request.mockReturnValueOnce(request.result);
  const check = btn(checkButton);
  expect(check).toBeTruthy();
  const checkNow = must(check, "check button");
  await act(() => { checkNow.click(); checkNow.click(); });
  expect(impactHost.request).toHaveBeenCalledExactlyOnceWith("GET", freshDecisionPath, undefined, { cache:"no-store" });
  expect(a.decision).toHaveBeenCalledExactlyOnceWith("dec");
  expect(btn("Suggest")?.disabled).toBe(true);
  await draft.submit();
  expect(a.suggestDecision).not.toHaveBeenCalled();

  await act(async () => { request.finish(nextDecision()); await request.result; });
  await vi.waitFor(() => expect(text()).toContain("Priya’s newly approved version"));
  expect(host.querySelector("#dr-outcome")).toBe(draft.outcome);
  expect(draft.outcome.value).toBe("My proposed outcome");
  expect(draft.rationale.value).toBe("Keep my private rationale");
  expect(draft.owner.value).toBe("priya");
  expect(btn("Suggest")?.disabled).toBe(true);
  await draft.submit();
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decideDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();

  await click(btn("Use version 3 as draft base"));
  expect(impactHost.request).toHaveBeenCalledTimes(1);
  expect(a.suggestDecision).not.toHaveBeenCalled();
  await click(btn("Suggest"));
  expect(a.suggestDecision).toHaveBeenCalledExactlyOnceWith("dec", expect.objectContaining({
    baseVersion:3, outcome:"My proposed outcome", rationale:"Keep my private rationale", ownerId:"priya",
  }));
});

it.each(["refused", "other task", "wrong project", "retired visit"] as const)
("leaves the decision draft unconfirmed after an explicit check is %s", async outcome => {
  const a = api();
  await showScoped(a);
  const draft = await typeDecisionDraft();
  const request = held<DecisionRecord>();
  const remote = nextDecision();
  if (outcome === "refused") impactHost.request.mockRejectedValueOnce(new Error("Fixture decision read refused"));
  else if (outcome === "other task") impactHost.request.mockResolvedValueOnce({
    ...remote, decision:{ ...remote.decision, taskId:"another_decision" },
  });
  else if (outcome === "wrong project") impactHost.request.mockResolvedValueOnce({
    ...remote, decision:{ ...remote.decision, projectId:"another_project" },
  });
  else impactHost.request.mockReturnValueOnce(request.result);
  await click(btn(checkButton));
  if (outcome === "retired visit") {
    await act(() => {
      switchImpactScope({ ...scopedHost, account:"acct_other", workspace:"acct_other/ws1" });
      switchImpactScope(scopedHost);
    });
    await act(async () => { request.finish(remote); await request.result; });
  }
  await vi.waitFor(() => expect(text()).toContain("Last confirmed decision record."));
  expect(text()).not.toContain("Priya’s newly approved version");
  expect(btn("Use version 3 as draft base")).toBeUndefined();
  expect(draft.outcome.value).toBe("My proposed outcome");
  expect(draft.rationale.value).toBe("Keep my private rationale");
  expect(draft.owner.value).toBe("priya");
  expect(btn("Suggest")?.disabled).toBe(true);
  await draft.submit();
  expect(impactHost.request).toHaveBeenCalledTimes(1);
  expect(a.decision).toHaveBeenCalledTimes(1);
  expect(a.suggestDecision).not.toHaveBeenCalled();

  if (outcome === "refused") {
    impactHost.request.mockResolvedValueOnce(remote);
    await click(btn(checkButton));
    expect(text()).toContain("Priya’s newly approved version");
    expect(btn("Suggest")?.disabled).toBe(true);
    expect(impactHost.request).toHaveBeenNthCalledWith(2, "GET", freshDecisionPath, undefined, { cache:"no-store" });
    expect(a.suggestDecision).not.toHaveBeenCalled();
  }
});

describe("decisions on ordinary work", () => {
  const showWork = async (a: ReturnType<typeof api>, canEdit = true) => {
    await act(async () => { render(h(WorkDecisionsPanel, { task: workA, api: a as never, tasks: [decision, workA, workB], canEdit }), host); });
    await flush();
  };

  it("shows the version that applied when the work was reviewed and the one that applies now", async () => {
    const a = api({ taskDecisions: vi.fn(async (): Promise<WorkDecision[]> => [{ decision: { taskId: "dec", title: "Storage engine" }, reviewedUnder: v1, current: v2, stillApplies: false, reviewedAt: 1 }]) });
    await showWork(a);
    expect(text()).toContain("Storage engine");
    expect(text()).toContain("Changed");
    expect(text()).toContain("Reviewed under version 1; superseded by version 2");
    expect(text()).toContain("Use SQLite");
    expect(text()).toContain("Use SQLite with WAL");
  });

  it.each(["updated", "temporarily unavailable", "left and returned"] as const)(
    "checks linked task review history without recording: %s", async scenario => {
      const applying: WorkDecision = { decision: record().decision, reviewedUnder: v2, current: v2, stillApplies: true, reviewedAt: 1 };
      const newer = { ...applying, stillApplies: false, current: ver(3, { current: true, outcome: "Teammate approved this update" }) };
      const initial = vi.fn(async () => [applying]);
      const a = api({ taskDecisions: initial });
      const ctx = { account: "acct", org: "acct/org1", workspace: "acct/ws1", project: "acct/p1" };
      impactHost.context = ctx;
      const get = ["GET", "/api/v1/portal/acct/tasks/wa/decisions", undefined, { cache: "no-store" }];
      let finish!: (reply: object) => void, refuse!: (error: Error) => void;
      const held = new Promise((resolve, reject) => { finish = resolve; refuse = reject; });
      impactHost.request.mockReturnValueOnce(held).mockResolvedValue({ decisions: [newer] });
      try {
        await showWork(a, false);
        expect(text()).toContain("Still applies (version 2)");
        const check = must(btn("Check review history"), "read-only review history check on the open task");
        await act(() => { check.click(); check.click(); });
        expect(impactHost.request.mock.calls).toEqual([get]);
        expect(text()).toContain("Last confirmed");
        expect(text()).not.toContain("Still applies (version 2)");
        expect(btn("Record review")).toBeUndefined();

        if (scenario === "temporarily unavailable") {
          await act(() => { refuse(new Error("Synthetic review history unavailable")); });
          await vi.waitFor(() => expect(text()).toContain("Synthetic review history unavailable"));
        } else if (scenario === "left and returned") {
          await act(() => {
            impactHost.context = { ...ctx, project: "acct/other" };
            for (const listener of impactHost.contextListeners) listener();
            impactHost.context = ctx;
            for (const listener of impactHost.contextListeners) listener();
            finish({ decisions: [{ ...newer, current: ver(99, { current: true, outcome: "Obsolete result from prior visit" }) }] });
          });
          await vi.waitFor(() => expect(btn("Retry review history")).toBeDefined());
          expect(text()).not.toContain("Obsolete result from prior visit");
        } else {
          await act(() => finish({ decisions: [newer] }));
        }
        if (scenario !== "updated") {
          expect(text()).toContain("Last confirmed");
          expect(text()).not.toContain("Still applies (version 2)");
          const retry = must(btn("Retry review history"), "existing review history Retry");
          await act(() => { retry.click(); retry.click(); });
        }
        await vi.waitFor(() => expect(text()).toContain("Reviewed under version 2; superseded by version 3"));
        expect(text()).toContain("Teammate approved this update");
        expect(text()).not.toContain("Last confirmed");
        expect(impactHost.request.mock.calls).toEqual(scenario === "updated" ? [get] : [get, get]);
        expect(initial.mock.calls).toEqual([[workA.id]]);
        expect(a.recordDecisionReview).not.toHaveBeenCalled();
        expect(a.decideDecision).not.toHaveBeenCalled();
      } finally {
        finish({ decisions: [newer] });
      }
    },
  );

  it.each(["first review", "temporary failure"] as const)(
    "checks a confirmed empty history for a teammate's first review: %s", async scenario => {
      impactHost.context = { account:"acct", org:"acct/org1", workspace:"acct/ws1", project:"acct/p1" };
      const initial = vi.fn(async (): Promise<WorkDecision[]> => []);
      const a = api({ taskDecisions:initial });
      const decoy = mkTask("decoy-decision", decision.title, ["Decision"]);
      const recordedByTeammate: WorkDecision = {
        decision:record().decision, reviewedUnder:v2, current:v2, stillApplies:true, reviewedAt:2,
      };
      const exactRead = ["GET", "/api/v1/portal/acct/tasks/wa/decisions", undefined, { cache:"no-store" }];
      let observed!: (result: { decisions: WorkDecision[] }) => void;
      let failed!: (error: Error) => void;
      const held = new Promise<{ decisions: WorkDecision[] }>((resolve, reject) => { observed = resolve; failed = reject; });
      impactHost.request.mockReturnValueOnce(held).mockResolvedValue({ decisions:[recordedByTeammate] });
      try {
        await act(() => render(h(WorkDecisionsPanel, { task:workA, api:a as never, tasks:[workA, decision, decoy], canEdit:true }), host));
        await flush();
        expect(initial).toHaveBeenCalledExactlyOnceWith(workA.id);
        const pick = must(host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]'));
        await act(() => { pick.value = decoy.id; pick.dispatchEvent(new Event("change", { bubbles:true })); });
        expect(btn("Record review")?.disabled).toBe(false);
        expect(impactHost.request).not.toHaveBeenCalled();
        expect(text()).not.toContain("Still applies (version 2)");
        const check = must(btn("Check review history"), "visible Check after the confirmed empty editable history");
        await act(() => { check.click(); check.click(); });
        expect(impactHost.request.mock.calls).toEqual([exactRead]);
        expect(text()).toContain("Checking review history…");
        expect(text()).not.toContain("Showing the last confirmed reviews.");
        expect(btn("Record review")?.disabled).toBe(true);
        expect(pick.value).toBe(decoy.id);

        if (scenario === "temporary failure") {
          await act(() => failed(new Error("Synthetic first review unavailable")));
          await vi.waitFor(() => expect(text()).toContain("Synthetic first review unavailable"));
          expect(btn("Record review")?.disabled).toBe(true);
          expect(pick.value).toBe(decoy.id);
          const retry = must(btn("Retry review history"));
          await act(() => { retry.click(); retry.click(); });
        } else {
          await act(() => observed({ decisions:[recordedByTeammate] }));
        }
        await vi.waitFor(() => expect(text()).toContain("Still applies (version 2)"));
        expect(pick.value).toBe(decoy.id);
        expect(btn("Record review")?.disabled).toBe(false);
        expect(impactHost.request.mock.calls).toEqual(scenario === "temporary failure" ? [exactRead, exactRead] : [exactRead]);
        expect(initial).toHaveBeenCalledExactlyOnceWith(workA.id);
        expect(a.recordDecisionReview).not.toHaveBeenCalled();
        expect(a.decideDecision).not.toHaveBeenCalled();
      } finally {
        observed({ decisions:[recordedByTeammate] });
      }
    },
  );

  it.each(["read-only", "no eligible decision", "initial read pending"] as const)(
    "does not expose a first-review history check for an empty %s work view", async scenario => {
      impactHost.context = { account:"acct", org:"acct/org1", workspace:"acct/ws1", project:"acct/p1" };
      let observed!: (items: WorkDecision[]) => void;
      const held = new Promise<WorkDecision[]>(resolve => { observed = resolve; });
      const a = api({ taskDecisions:vi.fn(async () => scenario === "initial read pending" ? held : []) });
      const tasks = scenario === "no eligible decision" ? [workA] : [workA, decision];
      try {
        await act(() => render(h(WorkDecisionsPanel, { task:workA, api:a as never, tasks, canEdit:scenario !== "read-only" }), host));
        await flush();
        expect(btn("Check review history")).toBeUndefined();
        expect(host.querySelector('[aria-label="Decisions this work follows"]') !== null).toBe(scenario === "initial read pending");
        expect(impactHost.request).not.toHaveBeenCalled();
        expect(a.recordDecisionReview).not.toHaveBeenCalled();
      } finally {
        await act(() => observed([]));
      }
    },
  );

  it("shows work decision history without claiming it is current during a held or failed refresh", async () => {
    const applying: WorkDecision = { decision: record().decision, reviewedUnder: v2, current: v2, stillApplies: true, reviewedAt: 1 };
    const changed: WorkDecision = {
      decision: { ...record().decision, taskId: "dec2", title: "Release checklist" },
      reviewedUnder: { ...v1, taskId: "dec2" }, current: { ...v2, taskId: "dec2" }, stillApplies: false, reviewedAt: 1,
    };
    let refuse = () => {};
    const held = new Promise<WorkDecision[]>((_, reject) => { refuse = () => reject(new Error("Fixture decision refresh failed")); });
    const history = vi.fn<(id: string) => Promise<WorkDecision[]>>()
      .mockResolvedValueOnce([applying, changed])
      .mockReturnValueOnce(held)
      .mockResolvedValue([{ ...applying, stillApplies: false, current: ver(3, { current: true, outcome: "Teammate’s updated storage decision" }) }, changed]);
    const a = api({ taskDecisions: history });
    const assertHistorical = () => {
      expect.soft(text()).toContain("Last confirmed");
      expect.soft(text()).toContain("Version that applied when reviewed");
      expect.soft(text()).not.toContain("Still applies (version 2)");
      expect.soft(text()).not.toContain("superseded by version 2");
      expect.soft(text()).not.toContain("Applies now:");
    };
    try {
      await showWork(a);
      expect(text()).toContain("Still applies (version 2)");
      expect(text()).toContain("Applies now:");
      const selector = host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]');
      if (!selector) throw new Error("Expected decision selector");
      await act(() => { selector.value = decision.id; selector.dispatchEvent(new Event("change", { bubbles: true })); });
      await click(btn("Record review"));
      expect(history).toHaveBeenCalledTimes(2);
      expect(a.recordDecisionReview).toHaveBeenCalledExactlyOnceWith(decision.id, "task", workA.id);
      expect.soft(text()).toContain("Review recorded under decision “Storage engine”, version 2.");
      expect(btn("Record review")?.disabled).toBe(true);
      assertHistorical();

      await act(async () => { refuse(); await held.catch(() => {}); });
      expect(text()).toContain("Fixture decision refresh failed");
      expect.soft(text()).toContain("Review recorded under decision “Storage engine”, version 2.");
      expect(btn("Record review")?.disabled).toBe(true);
      assertHistorical();
      await click(btn("Retry review history"));
      expect(history.mock.calls).toEqual([[workA.id], [workA.id], [workA.id]]);
      expect(a.recordDecisionReview).toHaveBeenCalledTimes(1);
      expect(text()).toContain("Reviewed under version 2; superseded by version 3");
      expect.soft(text()).toContain("Review recorded under decision “Storage engine”, version 2.");
      expect(text()).not.toContain("Review recorded under decision “Storage engine”, version 3.");
      expect(text()).toContain("Teammate’s updated storage decision");
      expect(text()).toContain("Applies now:");
      expect(text()).not.toContain("Last confirmed");
    } finally {
      refuse();
      await held.catch(() => {});
    }
  });

  it("names the selected teammate decision in the confirmed receipt while history is unavailable", async () => {
    const release = mkTask("release-decision", "Release checklist", ["Decision"]);
    const initial: WorkDecision = { decision: record().decision, reviewedUnder: v2, current: v2, stillApplies: true, reviewedAt: 1 };
    let refuse!: (error: Error) => void;
    const refresh = new Promise<WorkDecision[]>((_, reject) => { refuse = reject; });
    const history = vi.fn<(id: string) => Promise<WorkDecision[]>>()
      .mockResolvedValueOnce([initial])
      .mockReturnValueOnce(refresh);
    const action = held<{ review: { kind: string; id: string; version: number; added: boolean } }>();
    const confirm = vi.fn(() => action.result);
    const a = api({ taskDecisions: history, recordDecisionReview: confirm });
    const show = (candidate: Task) => act(() => render(h(WorkDecisionsPanel, {
      task: workA, api: a as never, tasks: [decision, candidate, workA], canEdit: true,
    }), host));
    const receipt = () => [...host.querySelectorAll('[role="status"]')]
      .find(row => row.textContent?.startsWith("Review recorded"))?.textContent;
    await show(release);
    await flush();
    try {
      const picker = must(host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]'));
      await act(() => { picker.value = release.id; picker.dispatchEvent(new Event("change", { bubbles: true })); });
      const save = must(btn("Record review"));
      await act(() => { save.click(); save.click(); });
      expect(confirm).toHaveBeenCalledExactlyOnceWith(release.id, "task", workA.id);
      expect(receipt()).toBeUndefined();

      // The same decision can be renamed while the exact action is pending.
      await show({ ...release, title: "Renamed release checklist" });
      await act(async () => { action.finish({ review: { kind: "task", id: workA.id, version: 2, added: true } }); await action.result; });
      await vi.waitFor(() => expect(history).toHaveBeenCalledTimes(2));
      expect(text()).toContain("Checking review history");
      expect.soft(receipt()).toBe("Review recorded under decision “Release checklist”, version 2.");

      await act(async () => { refuse(new Error("Synthetic history unavailable")); await refresh.catch(() => {}); });
      expect(text()).toContain("Synthetic history unavailable");
      expect.soft(receipt()).toBe("Review recorded under decision “Release checklist”, version 2.");
      expect(btn("Record review")?.disabled).toBe(true);
      expect(history.mock.calls).toEqual([[workA.id], [workA.id]]);
      expect(confirm).toHaveBeenCalledTimes(1);
    } finally {
      refuse(new Error("Fixture cleanup"));
      await refresh.catch(() => {});
    }
  });

  it("requires a fresh decision selection after switching work and records just once", async () => {
    const a = api();
    const panel = (task: Task) => h(WorkDecisionsPanel, { task, api: a as never, tasks: [decision, workA, workB], canEdit: true });
    const pick = () => {
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]');
      if (!select) throw new Error("Missing decision picker");
      select.value = "dec";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(async () => { render(panel(workA), host); });
    await act(async () => { pick(); });
    expect(btn("Record review")?.disabled).toBe(false);
    await act(async () => { render(panel(workB), host); });
    expect(btn("Record review")?.disabled).toBe(true);
    await act(async () => { btn("Record review")?.click(); });
    expect(a.recordDecisionReview).not.toHaveBeenCalled();

    await act(async () => { pick(); });
    const recordReview = btn("Record review");
    await act(async () => { recordReview?.click(); recordReview?.click(); });
    expect(a.recordDecisionReview).toHaveBeenCalledExactlyOnceWith("dec", "task", "wb");
    expect.soft(text()).toContain("Review recorded under decision “Storage engine”, version 2.");
    await act(async () => { render(panel(workA), host); });
    expect(text()).not.toContain("Review recorded under decision");
    expect(a.recordDecisionReview).toHaveBeenCalledTimes(1);
  });

  it("requires a new work review choice when a teammate removes the selected decision", async () => {
    const a = api();
    const decoy = mkTask("other-decision", decision.title, ["Decision"]);
    const show = (tasks: Task[]) => act(() => render(h(WorkDecisionsPanel, {
      task: workA, api: a as never, tasks: [...tasks, workA], canEdit: true,
    }), host));
    await show([decision, decoy]);
    await flush();
    const input = host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]');
    if (!input) throw new Error("Missing work decision selector");
    const pick = (id: string) => act(() => { input.value = id; input.dispatchEvent(new Event("change", { bubbles: true })); });
    await pick(decision.id);
    expect(btn("Record review")?.disabled).toBe(false);

    // A board refresh can deliver a renamed decision without changing its identity.
    await show([{ ...decision, title: "Updated decision", updatedAt: 2 }, decoy]);
    expect(input.value).toBe(decision.id);
    expect(btn("Record review")?.disabled).toBe(false);

    // Another actor unmarked the original as a decision; the same-title option is not a substitute.
    await show([{ ...decision, labels: [], updatedAt: 3 }, decoy]);
    expect.soft(input.value).toBe("");
    expect.soft(btn("Record review")?.disabled).toBe(true);
    await act(() => btn("Record review")?.click());
    expect(a.recordDecisionReview).not.toHaveBeenCalled();

    // Becoming a decision again is not a fresh selection by this reviewer.
    await show([{ ...decision, updatedAt: 4 }, decoy]);
    expect.soft(input.value).toBe("");
    expect.soft(btn("Record review")?.disabled).toBe(true);
    expect(a.recordDecisionReview).not.toHaveBeenCalled();
    expect(a.taskDecisions).toHaveBeenCalledExactlyOnceWith(workA.id);

    await pick(decoy.id);
    await click(btn("Record review"));
    expect(a.recordDecisionReview).toHaveBeenCalledExactlyOnceWith(decoy.id, "task", workA.id);
    expect(a.taskDecisions).toHaveBeenCalledTimes(2);
  });

  it.each(["missing initial list", "null list after recording"] as const)(
    "requires a confirmed decision-history list from the ordinary task read: %s", async scenario => {
      const afterRecording = scenario === "null list after recording";
      const decoy = mkTask("other-decision", decision.title, ["Decision"]);
      const firstHistory: WorkDecision = { decision: record().decision, reviewedUnder: v2, current: v2, stillApplies: true, reviewedAt: 1 };
      const changed = { ...firstHistory, current: ver(3, { current: true, outcome: "Teammate’s approved update" }), stillApplies: false };
      const path = "/tasks/wa/decisions";
      let reads = 0;
      const request = vi.fn(async (method: string, dest: string, body?: unknown): Promise<unknown> => {
        if (method === "GET" && dest === path) {
          reads++;
          if (!afterRecording) return reads === 1 ? {} : { decisions: [] };
          if (reads === 1) return { decisions: [firstHistory] };
          if (reads === 2) return { decisions: null };
          return { decisions: [changed] };
        }
        if (method === "POST" && (dest === "/tasks/dec/decision/reviews" || dest === "/tasks/other-decision/decision/reviews")) {
          expect(body).toEqual({ kind: "task", id: "wa" });
          return { review: { kind: "task", id: "wa", version: 2, added: true } };
        }
        throw new Error(`Unexpected fixture request ${method} ${dest}`);
      });
      const a = boardApi({ request: request as PortalClient["request"] }, { account: "acct", org: "org1", workspace: "ws1", project: "p1" });
      await act(() => render(h(WorkDecisionsPanel, { task: workA, api: a, tasks: [decision, decoy, workA], canEdit: true }), host));
      await flush();
      const selector = must(host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]'));
      const choose = (id: string) => act(() => { selector.value = id; selector.dispatchEvent(new Event("change", { bubbles: true })); });
      const recorded = () => request.mock.calls.filter(([method]) => method === "POST").map(([, dest]) => dest);
      if (afterRecording) {
        expect(text()).toContain("Still applies (version 2)");
        await choose(decision.id);
        await click(btn("Record review"));
      }

      const wanted = afterRecording ? decoy : decision;
      await choose(wanted.id);
      const earlier = afterRecording ? ["/tasks/dec/decision/reviews"] : [];
      const recordButton = must(btn("Record review"));
      await act(() => { recordButton.click(); recordButton.click(); });
      expect(recorded(), "an incomplete GET must not permit recording a review").toEqual(earlier);
      expect(recordButton.disabled).toBe(true);
      expect(text()).toContain("Portal did not return the task’s review history.");
      expect(selector.value).toBe(wanted.id);
      if (afterRecording) {
        expect(text()).toContain("Last confirmed");
        expect(text()).toContain("Review recorded under decision “Storage engine”, version 2.");
        expect(text()).not.toContain("Still applies (version 2)");
      }

      const retry = must(btn("Retry review history"));
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(recordButton.disabled).toBe(false));
      expect(request.mock.calls.filter(([method]) => method === "GET")).toEqual(Array.from({ length: afterRecording ? 3 : 2 }, () => ["GET", path]));
      expect(recorded()).toEqual(earlier);
      expect(selector.value).toBe(wanted.id);
      expect(text()).not.toContain("Last confirmed");
      if (afterRecording) expect(text()).toContain("Teammate’s approved update");
      await click(recordButton);
      expect(recorded()).toEqual([...earlier, `/tasks/${wanted.id}/decision/reviews`]);
    },
  );

  it("records a review under a decision on the board", async () => {
    const a = api();
    await showWork(a);
    const sel = host.querySelector('select[aria-label="Decision this work was reviewed under"]') as HTMLSelectElement;
    await act(async () => { sel.value = "dec"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await click(btn("Record review"));
    expect(a.recordDecisionReview).toHaveBeenCalledWith("dec", "task", "wa");
    expect(a.taskDecisions).toHaveBeenCalledTimes(2);
  });

  it("stays out of the way when there is nothing to show, and a failed load is a quiet status, not an alert", async () => {
    await showWork(api(), false);
    expect(host.querySelector('[aria-label="Decisions this work follows"]')).toBeNull();
    await act(async () => { render(null, host); });
    await showWork(api({ taskDecisions: vi.fn(async () => { throw new Error("offline"); }) }), false);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Decisions could not be loaded");
  });
});

it("retries an unreadable Team Board decision without recording one", async () => {
  const get = vi.fn<(id: string) => Promise<DecisionRecord>>()
    .mockRejectedValueOnce(new Error("Synthetic decision read unavailable"))
    .mockResolvedValue(record());
  const a = api({ decision: get });
  await showRecord(a);
  expect(text()).toContain("Synthetic decision read unavailable");
  expect(text()).not.toContain("No version has been approved");
  expect(btn("Suggest a change")).toBeUndefined();
  const retry = btn("Retry decision record");
  if (!retry) throw new Error("Missing read-only Retry");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(text()).toContain("Use SQLite with WAL"));
  expect(get.mock.calls).toEqual([["dec"], ["dec"]]);
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decideDecision).not.toHaveBeenCalled();
});

it("labels linked work as last confirmed until the exact decision read recovers", async () => {
  const reviewedWork = [
    { ...record().reviewedWork[0]!, version: 2, stillApplies: true },
    record().reviewedWork[1]!,
  ];
  const a = api({ decision: vi.fn(async () => record({ reviewedWork })) });
  await showScoped(a);
  const rows = () => [...host.querySelectorAll(".dr-work > ul > li")].map(row => row.textContent);
  expect(rows()).toEqual([
    "Ship sync v1 · version 2 · still applies",
    "Ship export · version 1 · superseded since",
  ]);

  let refuse!: (error: Error) => void;
  const pending = new Promise<DecisionRecord>((_, reject) => { refuse = reject; });
  impactHost.request.mockReturnValueOnce(pending);
  const check = must(btn(checkButton), "Check current decision");
  await act(() => { check.click(); check.click(); });
  expect(impactHost.request).toHaveBeenCalledExactlyOnceWith("GET", freshDecisionPath, undefined, { cache: "no-store" });
  expect(text()).toContain("Checking decision record");
  const lastConfirmed = [
    "Ship sync v1 · version 2 · Last confirmed: applied",
    "Ship export · version 1 · Last confirmed: superseded",
  ];
  expect.soft(rows()).toEqual(lastConfirmed);

  await act(() => refuse(new Error("Synthetic refresh unavailable")));
  await vi.waitFor(() => expect(text()).toContain("Last confirmed decision record"));
  expect.soft(rows()).toEqual(lastConfirmed);
  expect(btn("Suggest a change")?.disabled).toBe(true);

  impactHost.request.mockResolvedValueOnce({
    ...nextDecision(),
    reviewedWork: [
      { ...reviewedWork[0]!, stillApplies: false },
      reviewedWork[1]!,
      { ...reviewedWork[1]!, version: 3, stillApplies: true },
    ],
  });
  await click(btn("Retry decision record"));
  expect(text()).toContain("Applies now · version 3");
  expect(rows()).toEqual([
    "Ship sync v1 · version 2 · superseded since",
    "Ship export · version 1 · superseded since",
    "Ship export · version 3 · still applies",
  ]);
  expect(impactHost.request.mock.calls).toEqual(Array.from({ length: 2 }, () => [
    "GET", freshDecisionPath, undefined, { cache: "no-store" },
  ]));
  expect(a.decision).toHaveBeenCalledExactlyOnceWith("dec");
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decideDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
});

it("blocks decisions from a last-confirmed record until the exact read recovers", async () => {
  const proposal = ver(3, { status: "suggested", canDecide: true });
  const get = vi.fn<(id: string) => Promise<DecisionRecord>>()
    .mockResolvedValueOnce(record({ versions: [proposal, v2] }))
    .mockRejectedValueOnce(new Error("Synthetic refresh unavailable"))
    .mockResolvedValue(record());
  const a = api({ decision: get });
  await showRecord(a);
  await click(btn("Approve"));
  await vi.waitFor(() => expect(text()).toContain("Last confirmed decision record"));
  expect(btn("Approve")?.disabled).toBe(true);
  expect(btn("Decline")?.disabled).toBe(true);
  expect(btn("Suggest a change")?.disabled).toBe(true);
  await act(() => { btn("Approve")?.click(); btn("Decline")?.click(); });
  expect(a.decideDecision).toHaveBeenCalledExactlyOnceWith("dec", 3, "approve");
  await click(btn("Retry decision record"));
  expect(get.mock.calls).toEqual([["dec"], ["dec"], ["dec"]]);
  expect(btn("Approve")).toBeUndefined();
  expect(text()).not.toContain("Last confirmed decision record");
  expect(a.decideDecision).toHaveBeenCalledTimes(1);
});

it.each(["missing current", "contradictory current", "incomplete versions", "incomplete reviewed work", "wrong task", "wrong workspace", "wrong project"] as const)(
  "does not trust an unconfirmed ordinary decision record: %s", async issue => {
    const valid = record();
    const reply = issue === "missing current" ? { ...valid, current: undefined }
      : issue === "contradictory current" ? { ...valid, current: null }
      : issue === "incomplete versions" ? { ...valid, versions: { length: 0 } }
      : issue === "incomplete reviewed work" ? { ...valid, reviewedWork: { length: 0 } }
      : { ...valid, decision: { ...valid.decision,
        ...(issue === "wrong task" ? { taskId: "other" } :
          issue === "wrong workspace" ? { workspaceId: "other" } : { projectId: "other" }) } };
    const a = api({ decision: vi.fn(async () => reply) });
    await showRecord(a);
    expect.soft(text(), "incomplete ordinary decision record must never become ready")
      .toContain("Mini could not confirm the current version for this decision.");
    expect.soft(text()).not.toContain("No version has been approved yet.");
    expect.soft(text()).not.toContain("Applies now");
    expect.soft(btn("Retry decision record")).toBeDefined();
    expect.soft(btn("Suggest a change") ?? btn("Suggest the decision")).toBeUndefined();
    expect(a.decideDecision).not.toHaveBeenCalled();
    expect(a.suggestDecision).not.toHaveBeenCalled();
    expect(impactHost.request).not.toHaveBeenCalled();
  },
);

it("keeps an ordinary decision record last confirmed after an incomplete post-action read", async () => {
  const proposal = ver(3, { status: "suggested", canDecide: true });
  const first = record({ versions: [proposal, v2, v1] });
  const get = vi.fn().mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ ...first, current: undefined }).mockResolvedValue(nextDecision());
  const a = api({ decision: get });
  await showRecord(a);
  await click(btn("Approve"));
  expect.soft(text(), "the incomplete ordinary post-action read keeps the last confirmed decision record")
    .toContain("Last confirmed · version 2");
  expect.soft(text()).toContain("Ship sync v1 · version 1 · Last confirmed: superseded");
  expect.soft(text()).not.toContain("No version has been approved yet.");
  expect.soft(btn("Approve")?.disabled).toBe(true);
  expect.soft(btn("Decline")?.disabled).toBe(true);
  expect.soft(btn("Suggest a change")?.disabled).toBe(true);
  expect(get.mock.calls).toEqual([["dec"], ["dec"]]);
  expect(a.decideDecision).toHaveBeenCalledExactlyOnceWith("dec", 3, "approve");
  const retry = btn("Retry decision record");
  expect.soft(retry).toBeDefined();
  if (!retry) return;
  await act(() => { btn("Approve")?.click(); btn("Decline")?.click(); retry.click(); retry.click(); });
  await vi.waitFor(() => expect(text()).toContain("Applies now · version 3"));
  expect(text()).toContain("Priya’s newly approved version");
  expect(text()).not.toContain("Last confirmed decision record");
  expect(get.mock.calls).toEqual([["dec"], ["dec"], ["dec"]]);
  expect(a.decideDecision).toHaveBeenCalledExactlyOnceWith("dec", 3, "approve");
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
  expect(impactHost.request).not.toHaveBeenCalled();
});

it("admits an explicit empty ordinary decision record on a task without a project", async () => {
  const task = { ...decision, projectId: null };
  const a = api({ decision: vi.fn(async () => record({
    decision: { ...record().decision, projectId: null }, current: null, versions: [], reviewedWork: [],
  })) });
  await act(() => render(h(DecisionRecordPanel, { task, api: a as never, meId: "rahul", people: people as never, tasks: [task] }), host));
  await vi.waitFor(() => expect(text()).toContain("No version has been approved yet."));
  expect(btn("Retry decision record")).toBeUndefined();
  expect(btn("Suggest the decision")?.disabled).toBe(false);
  expect(a.decision).toHaveBeenCalledExactlyOnceWith("dec");
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(impactHost.request).not.toHaveBeenCalled();
});

it("checks Team Board work review history before accepting a record action", async () => {
  const get = vi.fn<(id: string) => Promise<WorkDecision[]>>()
    .mockRejectedValueOnce(new Error("Synthetic work review unavailable"))
    .mockResolvedValue([]);
  const a = api({ taskDecisions: get });
  await act(() => render(h(WorkDecisionsPanel, { task: workA, api: a as never, tasks: [decision, workA], canEdit: true }), host));
  await vi.waitFor(() => expect(text()).toContain("Synthetic work review unavailable"));
  const selector = host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]');
  if (!selector) throw new Error("Expected decision selector");
  await act(() => { selector.value = "dec"; selector.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(btn("Record review")?.disabled).toBe(true);
  await act(() => btn("Record review")?.click());
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
  const retry = btn("Retry review history");
  if (!retry) throw new Error("Missing review history Retry");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(btn("Record review")?.disabled).toBe(false));
  expect(get.mock.calls).toEqual([["wa"], ["wa"]]);
  expect(selector.value).toBe("dec");
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
  await click(btn("Record review"));
  expect(a.recordDecisionReview).toHaveBeenCalledExactlyOnceWith("dec", "task", "wa");
});

it.each(["outcome", "rationale"] as const)("only suggests a decision with a completed %s", async field => {
  const a = api();
  await showRecord(a);
  await click(btn("Suggest a change"));
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#dr-${field}`);
  if (!input) throw new Error("Expected decision input");
  const form = host.querySelector<HTMLFormElement>(".dr-form");
  if (!form) throw new Error("Expected decision form");
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "ka";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    submit();
  });
  expect(a.suggestDecision).not.toHaveBeenCalled();
  await act(() => {
    input.value = "確認";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(a.suggestDecision).not.toHaveBeenCalled();
    submit(); submit();
  });
  expect(a.suggestDecision).toHaveBeenCalledExactlyOnceWith("dec", expect.objectContaining({ [field]: "確認", baseVersion: 2 }));
});

it("keeps a decision draft after its base is superseded and only submits on an explicitly reviewed new base", async () => {
  const current = ver(3, { current: true, outcome: "Teammates approved a newer policy" });
  const read = vi.fn(async () => record({ current, versions: [current, v2, v1] })).mockResolvedValueOnce(record());
  const suggest = vi.fn()
    .mockRejectedValueOnce(new Error("This decision changed since you opened it."))
    .mockImplementationOnce(suggestionReply);
  await showRecord(api({ decision: read, suggestDecision: suggest }));
  await click(btn("Suggest a change"));
  const outcome = host.querySelector<HTMLInputElement>("#dr-outcome");
  const reason = host.querySelector<HTMLTextAreaElement>("#dr-rationale");
  if (!outcome || !reason) throw new Error("Missing decision draft");
  await act(() => {
    outcome.value = "My proposed outcome";
    outcome.dispatchEvent(new Event("input", { bubbles: true }));
    reason.value = "Keep this rationale";
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(btn("Suggest"));
  expect(text()).toContain("Teammates approved a newer policy");
  expect(outcome.value).toBe("My proposed outcome");
  expect(reason.value).toBe("Keep this rationale");
  await click(btn("Suggest"));
  const form = outcome.closest("form");
  if (!form) throw new Error("Missing decision form");
  await act(() => { form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })); });
  expect(suggest).toHaveBeenCalledExactlyOnceWith("dec", expect.objectContaining({ baseVersion: 2 }));
  await click(btn("Use version 3 as draft base"));
  expect(suggest).toHaveBeenCalledTimes(1);
  await click(btn("Suggest"));
  expect(suggest).toHaveBeenNthCalledWith(2, "dec", expect.objectContaining({
    baseVersion: 3, outcome: "My proposed outcome", rationale: "Keep this rationale",
  }));
});

it.each(["empty", "unnumbered", "existing", "added"] as const)("requires a usable confirmation before clearing a chosen work decision: %s", async outcome => {
  const c = outcome === "existing" || outcome === "added";
  const receipt = { kind: "task", id: workA.id, title: workA.title, version: v2.version, added: outcome === "added" };
  const reply = outcome === "empty" ? {} : { review: { ...receipt, version: outcome === "unnumbered" ? undefined : receipt.version } };
  let settle = () => {};
  const held = new Promise<typeof reply>(resolve => { settle = () => resolve(reply); });
  const action = vi.fn(() => held);
  const review: WorkDecision = { decision: record().decision, reviewedUnder: v2, current: v2, reviewedAt: 10, stillApplies: true };
  const history = vi.fn(async () => [] as WorkDecision[]).mockResolvedValueOnce([]).mockResolvedValue(c ? [review] : []);
  const a = api({ taskDecisions: history, recordDecisionReview: action });
  try {
    await act(() => render(h(WorkDecisionsPanel, { task: workA, api: a as never, tasks: [decision, workA, workB], canEdit: true }), host));
    await flush();
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Decision this work was reviewed under"]');
    if (!select) throw new Error("Expected decision selector");
    await act(() => { select.value = decision.id; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(() => { btn("Record review")?.click(); btn("Record review")?.click(); });
    expect(action).toHaveBeenCalledExactlyOnceWith(decision.id, "task", workA.id);
    expect(select.value).toBe(decision.id);
    expect(text()).not.toMatch(/Review (?:already )?recorded under decision/);
    await act(async () => { settle(); await held; });
    await flush();
    expect(history.mock.calls).toEqual([[workA.id], [workA.id]]);
    expect(action).toHaveBeenCalledTimes(1);
    if (c) {
      expect(select.value).toBe("");
      expect(text()).toContain("Still applies (version 2)");
      expect(text()).toContain(outcome === "added" ? "Review recorded under decision “Storage engine”, version 2."
        : "Review already recorded under decision “Storage engine”, version 2.");
      expect(text()).not.toContain("Team Board could not confirm this review.");
    } else {
      expect(select.value).toBe(decision.id);
      expect(text()).toContain("Team Board could not confirm this review.");
      expect(text()).not.toMatch(/Review (?:already )?recorded under decision/);
      expect(text()).not.toContain("Still applies");
    }
  } finally { settle(); }
});

it.each(["same view", "left and returned"] as const)("lets a reader without a draft recheck the decision in place: %s", async visit => {
  const a = api({ decision: vi.fn(async () => record({ canSuggest: false })) });
  impactHost.context = scopedHost;
  await showRecord(a, "fixture_reader");
  const pane = host.querySelector('[aria-label="Decision record"]');
  expect(text()).toContain("Applies now · version 2");
  expect(host.querySelector("#dr-outcome")).toBeNull();
  const reply = held<DecisionRecord>();
  impactHost.request.mockReturnValueOnce(reply.result);
  const check = btn(checkButton);
  expect(check).toBeTruthy();
  const checkNow = must(check, "check button");
  await act(() => { checkNow.click(); checkNow.click(); });
  expect(impactHost.request).toHaveBeenCalledExactlyOnceWith("GET", freshDecisionPath, undefined, { cache: "no-store" });
  expect(text()).toContain("Last confirmed decision record");
  expect(text()).not.toContain("Applies now · version 2");
  expect(text()).not.toContain("Priya’s newly approved version");
  expect(btn("Suggest a change")).toBeUndefined();

  const latest = { ...nextDecision(), canSuggest: false };
  if (visit === "left and returned") {
    await act(() => {
      switchImpactScope({ ...scopedHost, account:"acct_other", workspace:"acct_other/ws1" });
      switchImpactScope(scopedHost);
    });
  }
  await act(async () => { reply.finish(latest); await reply.result; });
  if (visit === "left and returned") {
    expect(text()).not.toContain("Priya’s newly approved version");
    expect(text()).toContain("The decision view changed while checking.");
    impactHost.request.mockResolvedValueOnce(latest);
    await click(btn("Retry decision record"));
    expect(impactHost.request.mock.calls).toEqual(Array.from({ length: 2 }, () => ["GET", freshDecisionPath, undefined, { cache:"no-store" }]));
  }
  expect(host.querySelector('[aria-label="Decision record"]')).toBe(pane);
  expect(text()).toContain("Applies now · version 3");
  expect(text()).toContain("Priya’s newly approved version");
  expect(a.decision).toHaveBeenCalledExactlyOnceWith("dec");
  expect(a.suggestDecision).not.toHaveBeenCalled();
  expect(a.decideDecision).not.toHaveBeenCalled();
  expect(a.recordDecisionReview).not.toHaveBeenCalled();
});

it("waits for the exact suggestion receipt while its review date is locked", async () => {
  const accepted = ver(3, {
    status: "suggested", decidedBy: null, decidedAt: null, owner: priya,
    outcome: "My proposed outcome", rationale: "Keep my private rationale", reviewDate: "2028-10-10",
  });
  const pending = held<{ version: DecisionVersion }>();
  const suggest = vi.fn(() => pending.result);
  const read = vi.fn(async () => record({ versions: [accepted, v2, v1] })).mockResolvedValueOnce(record());
  await showRecord(api({ decision: read, suggestDecision: suggest }));
  const draft = await typeDecisionDraft();
  const reviewDate = must(host.querySelector<HTMLInputElement>('.dr-form input[type="date"]'), "review-by date");
  await act(() => {
    reviewDate.value = "2028-10-10";
    reviewDate.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await draft.submit();
  expect(suggest).toHaveBeenCalledExactlyOnceWith("dec", expect.objectContaining({ reviewDate: "2028-10-10", baseVersion: 2 }));
  expect(reviewDate.disabled).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => { pending.finish({ version: accepted }); await pending.result; });
  await vi.waitFor(() => expect(host.querySelector(".dr-form")).toBeNull());
  expect(read).toHaveBeenCalledTimes(2);
  expect(suggest).toHaveBeenCalledTimes(1);
  expect(text()).toContain("Version 3");
  expect(text()).not.toContain("could not confirm your suggestion");
});
