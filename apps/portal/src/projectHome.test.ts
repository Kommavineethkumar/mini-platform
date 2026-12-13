// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { HOME_LIMIT, canPin, isReviewColumn, pinCandidates, projectHome, reviewNeedsMe } from "./projectHome";
import type { OrgTask, SnapshotMeta } from "./types";

import { ProjectHome } from "./sections/ProjectHome";
import { rollupProjects } from "./projects";

const { read, pin } = vi.hoisted(() => ({ read: vi.fn(), pin: vi.fn() }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  snapshots: read,
  pinSnapshot: pin,
  portfolios: async () => [],
}));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture" }, me: { user: { id: "u_me" } }, go: vi.fn() }) }));
vi.mock("./sections/DocumentReviews", () => ({ DocumentReviews: () => null }));
vi.mock("./sections/Projects", () => ({ openBoard: vi.fn() }));

const TODAY = "2026-11-21";
const ME = "acct/u_me";
let n = 0;
const task = (o: Partial<OrgTask>): OrgTask => ({
  id: `t${++n}`, title: `Task ${n}`, workspaceId: "ws", projectId: "p", done: false, assignee: null, due: null,
  columnName: "To do", blocked: false, approvalStatus: null, ...o,
} as OrgTask);
const snap = (o: Partial<SnapshotMeta>): SnapshotMeta => ({ id: `s${++n}`, kind: "report", title: `Snap ${n}`, authorId: "u_other", projectId: "p", createdAt: n, pinnedAt: null, ...o });
const home = (tasks: OrgTask[], snapshots: SnapshotMeta[] | null = [], meId = ME, manages = false) => projectHome({ projectId: "p", tasks, snapshots, meId, today: TODAY, manages });

describe("isReviewColumn", () => {
  it("matches the same review-ish names Team Board hands work back to", () => {
    for (const c of ["Review", "In review", "QA", "Verify", "Code-review"]) expect(isReviewColumn(c)).toBe(true);
    for (const c of ["To do", "Doing", "Done", undefined, "Preview build"]) expect(isReviewColumn(c)).toBe(c === "Preview build");
  });
});

describe("projectHome: next tasks", () => {
  it("lists open work that is not waiting for review — startable first, then yours, then by due date", () => {
    const blockedMine = task({ title: "blocked", blocked: true, assignee: "user:u_me" as never });
    const mine = task({ title: "mine", assignee: "user:u_me" as never, due: "2026-12-01" });
    const soon = task({ title: "soon", due: "2026-11-22" });
    const late = task({ title: "late", due: "2026-11-01" });
    const done = task({ title: "done", done: true });
    const inReview = task({ title: "in review", columnName: "Review" });
    const h = home([blockedMine, mine, soon, late, done, inReview]);
    expect(h.next.map((x) => x.task.title)).toEqual(["mine", "late", "soon", "blocked"]);
    expect(h.next.find((x) => x.task.title === "late")!.overdue).toBe(true);
    expect(h.next.find((x) => x.task.title === "mine")!.mine).toBe(true);
    expect(h.nextTotal).toBe(4);
  });

  it("shows a few and counts the rest", () => {
    const h = home(Array.from({ length: HOME_LIMIT + 3 }, () => task({})));
    expect(h.next).toHaveLength(HOME_LIMIT);
    expect(h.nextTotal).toBe(HOME_LIMIT + 3);
  });
});

describe("projectHome: pending reviews", () => {
  it("collects agent-run approval requests and cards in a Review column, marking the ones that need the caller", () => {
    const approval = task({ title: "approve run", approvalStatus: "pending", updatedAt: 5 });
    const myBotBack = task({ title: "my bot finished", columnName: "Review", assignee: "bot:u_me/b1" as never, updatedAt: 9 });
    const handedOff = task({ title: "I assigned it", columnName: "Review", assignee: "user:u_x" as never, assignedBy: "user:u_me", updatedAt: 8 });
    const someoneElses = task({ title: "theirs", columnName: "Review", assignee: "bot:u_x/b1" as never, assignedBy: "user:u_x", updatedAt: 1 });
    const member = home([approval, myBotBack, handedOff, someoneElses]);
    expect(member.reviewTotal).toBe(4);
    expect(member.reviewsForMe).toBe(2);
    expect(member.reviews.map((r) => r.task.title)).toEqual(["I assigned it", "my bot finished", "theirs", "approve run"]);
    expect(member.reviews.find((r) => r.task.title === "approve run")!.kind).toBe("approval");
    // A manager is the one who decides approvals.
    const manager = home([approval, someoneElses], [], ME, true);
    expect(manager.reviews[0]).toMatchObject({ kind: "approval", needsMe: true });
  });

  it("does not count a finished review", () => {
    expect(home([task({ columnName: "Review", done: true })]).reviewTotal).toBe(0);
  });

  it("reviewNeedsMe ignores a remote user with the same id", () => {
    expect(reviewNeedsMe(task({ assignedBy: "user:u_me@other.example" }), "review", ME, false)).toBe(false);
  });
});

describe("projectHome: pinned evidence", () => {
  it("shows only pinned items, most recently pinned first", () => {
    const a = snap({ title: "a", pinnedAt: 10 }), b = snap({ title: "b", pinnedAt: 20 }), c = snap({ title: "c" });
    const h = home([], [a, b, c]);
    expect(h.pinned.map((p) => p.snapshot.title)).toEqual(["b", "a"]);
    expect(h.pinned.every((p) => p.pinned)).toBe(true);
    expect(h.missing).toEqual([]);
  });

  it("two members of the same project get the same shared context; only the needs-you marks differ", () => {
    const tasks = [task({ title: "x", columnName: "Review", assignedBy: "user:u_me" }), task({ title: "y" })];
    const snaps = [snap({ pinnedAt: 3 })];
    const me = home(tasks, snaps, ME), mate = home(tasks, snaps, "acct/u_mate");
    const strip = (h: ReturnType<typeof home>) => ({ next: h.next.map((x) => x.task.id), reviews: h.reviews.map((r) => r.task.id), pinned: h.pinned.map((p) => p.snapshot.id) });
    expect(strip(mate)).toEqual(strip(me));
    expect(me.reviewsForMe).toBe(1);
    expect(mate.reviewsForMe).toBe(0);
  });

  it("an outsider, whose portal returns nothing for the project, sees an empty home", () => {
    const h = home([], []);
    expect(h).toMatchObject({ next: [], reviews: [], pinned: [], nextTotal: 0, reviewTotal: 0 });
  });

  it("keeps only this project's records, whatever the portal returned (the snapshot list ignores ?project=)", () => {
    const mine = task({ title: "ours" });
    const tasks = [mine, task({ title: "other project", projectId: "q" }), task({ title: "workspace only", projectId: null })];
    const ours = snap({ title: "ours", pinnedAt: 5 });
    const snaps = [ours, snap({ title: "other pinned", projectId: "q", pinnedAt: 9 }), snap({ title: "org-wide", projectId: null })];
    const h = home(tasks, snaps);
    expect(h.next.map((n) => n.task.id)).toEqual([mine.id]);
    expect(h.pinned.map((p) => p.snapshot.id)).toEqual([ours.id]);
    const old = home(tasks, snaps.map(({ pinnedAt: _, ...s }) => s as SnapshotMeta));
    expect(old.pinned.map((p) => p.snapshot.id)).toEqual([ours.id]);
  });
});

describe("projectHome: an older portal explains what it cannot show", () => {
  it("without a snapshots route", () => {
    expect(home([], null).missing.join(" ")).toMatch(/cannot share snapshots/);
  });

  it("from before pins: the latest shared items stand in, marked as not pinned", () => {
    const old = [{ id: "s_a", kind: "report", title: "older", authorId: "u", projectId: "p", createdAt: 1 }, { id: "s_b", kind: "note", title: "newer", authorId: "u", projectId: "p", createdAt: 2 }];
    const h = home([], old);
    expect(h.pinned.map((p) => [p.snapshot.title, p.pinned])).toEqual([["newer", false], ["older", false]]);
    expect(h.missing.join(" ")).toMatch(/predates pinning/);
  });

  it("from before approvals and dependencies", () => {
    const bare = { id: "t_old", title: "old", workspaceId: "ws", projectId: "p", done: false, columnName: "Review" } as OrgTask;
    const h = home([bare]);
    expect(h.reviewTotal).toBe(1);
    expect(h.missing.join(" ")).toMatch(/approval requests/);
    expect(h.missing.join(" ")).toMatch(/dependencies/);
  });
});

describe("pins", () => {
  it("candidates are the unpinned items, newest first", () => {
    const a = snap({ title: "a", createdAt: 1 }), b = snap({ title: "b", createdAt: 2, pinnedAt: 5 }), c = snap({ title: "c", createdAt: 3 });
    expect(pinCandidates([a, b, c]).map((s) => s.title)).toEqual(["c", "a"]);
  });
  it("the sharer or a project manager may pin", () => {
    const s = snap({ authorId: "u_me" });
    expect(canPin(s, ME, false)).toBe(true);
    expect(canPin(snap({}), ME, false)).toBe(false);
    expect(canPin(snap({}), ME, true)).toBe(true);
  });
});

it("pins the latest picked evidence once when selection and Pin happen before repaint", async () => {
  const [row] = rollupProjects({
    workspaces: [{ id: "ws", name: "Team", role: "admin", projects: [{ id: "p", name: "Project", role: "manager" }] }],
    tasks: [], meId: ME, today: TODAY, orgAdmin: true,
  });
  const root = document.body.appendChild(document.createElement("div"));
  read.mockResolvedValue([snap({ id: "earlier" }), snap({ id: "latest" })]);
  pin.mockResolvedValue({ changed: true });
  try {
    if (!row) throw new Error("Missing project fixture");
    await act(() => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root));
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
    const pick = root.querySelector("select");
    const submit = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Pin");
    if (!pick || !submit) throw new Error("Missing evidence picker or Pin button");
    const choose = (id: string) => { pick.value = id; pick.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(() => choose("earlier"));
    await act(() => { choose("latest"); submit.click(); submit.click(); });
    expect(pin).toHaveBeenCalledExactlyOnceWith("fixture", "latest", true);
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
    pin.mockReset();
  }
});

it("does not let members change pins until a failed evidence refresh is retried successfully", async () => {
  const [row] = rollupProjects({
    workspaces: [{ id: "ws", name: "Team", role: "admin", projects: [{ id: "p", name: "Project", role: "manager" }] }],
    tasks: [], meId: ME, today: TODAY, orgAdmin: true,
  });
  if (!row) throw new Error("Missing project fixture");
  const root = document.body.appendChild(document.createElement("div"));
  const list = [snap({ id: "existing-pin", title: "Last verified evidence", authorName: "Fixture reviewer", pinnedAt: 4 }), snap({ id: "candidate" })];
  read.mockResolvedValue(list);
  pin.mockResolvedValue({ changed: true });
  const action = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const refresh = () => act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
  try {
    await act(() => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root));
    await vi.waitFor(() => expect(action("Unpin")).toBeDefined());
    const staleUnpin = action("Unpin");
    if (!staleUnpin) throw new Error("Missing original Unpin button");
    read.mockRejectedValueOnce(new Error("Evidence refresh failed"));
    await refresh();
    await vi.waitFor(() => expect(root.textContent).toContain("Evidence refresh failed"));
    expect(root.textContent).toContain("Last verified evidence");
    await act(() => staleUnpin.click());
    expect(pin).not.toHaveBeenCalled();
    expect(action("Unpin")).toBeUndefined();
    expect(action("Pin")).toBeUndefined();
    await refresh();
    await vi.waitFor(() => expect(action("Unpin")).toBeDefined());
    expect(action("Pin")).toBeDefined();
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
    pin.mockReset();
  }
});
