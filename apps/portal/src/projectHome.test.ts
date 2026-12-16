// @vitest-environment happy-dom
import { takeProjectPin } from "./projectScope";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HOME_LIMIT, canPin, isReviewColumn, pinCandidates, projectHome, reviewNeedsMe } from "./projectHome";
import type { Milestone, OrgTask, SnapshotMeta } from "./types";

import { setAccount } from "./portal";
import { ToastHost } from "./kitx";
import { ProjectHome } from "./sections/ProjectHome";
import { ProjectSheet } from "./sections/ProjectSheet";
import { rollupProjects } from "./projects";

const must = <T>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const { read, pin, fresh, pinReply, go, session, milestoneRead } = vi.hoisted(() => ({
  milestoneRead: vi.fn(), read: vi.fn(), pin: vi.fn(), fresh: vi.fn(), pinReply: vi.fn(), go: vi.fn(), session: { account: "fixture-account", actor: "u_me" },
}));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  snapshots: read,
  milestones: milestoneRead,
  pinSnapshot: pin,
  portfolios: async () => [],
}));
vi.mock("./session", () => ({ useSession: () => ({ account: session.account, org: { id: "fixture" }, me: { user: { id: session.actor } }, go }) }));
vi.mock("./host", async original => {
  const actual = await original<typeof import("./host")>();
  return { ...actual, mini: { request: fresh, portal: { request: pinReply } } };
});
beforeEach(() => {
  session.account = "fixture-account"; session.actor = "u_me";
  setAccount(session.account); go.mockClear();
  fresh.mockReset().mockResolvedValue({ portfolios: [] });
});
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
    expect(must(h.next.find((x) => x.task.title === "late"), "late task").overdue).toBe(true);
    expect(must(h.next.find((x) => x.task.title === "mine"), "mine task").mine).toBe(true);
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
    expect(must(member.reviews.find((r) => r.task.title === "approve run"), "approval review").kind).toBe("approval");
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
    expect(pin).toHaveBeenCalledExactlyOnceWith("fixture", "latest", true, "p");
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
    pin.mockReset();
  }
});

it.each(["missing-change", "wrong-snapshot"] as const)("does not show a false pin receipt after a %s reply", async scenario => {
  const [row] = rollupProjects({
    workspaces: [{ id: "ws", name: "Team", role: "admin", projects: [{ id: "p", name: "Project", role: "manager" }] }],
    tasks: [], meId: ME, today: TODAY, orgAdmin: true,
  });
  const root = document.body.appendChild(document.createElement("div"));
  const entry = snap({ id: "evidence", title: "Launch proof", authorName: "Fixture teammate" });
  read.mockReset().mockResolvedValueOnce([entry]).mockResolvedValue([{ ...entry, pinnedAt: 22 }]);
  pin.mockImplementation((await vi.importActual<typeof import("./portal")>("./portal")).pinSnapshot);
  pinReply.mockReset().mockResolvedValue(scenario === "missing-change" ? { snapshot: { ...entry, pinnedAt: 22 } } :
    { snapshot: { ...entry, id: "different", pinnedAt: 22 }, changed: true });
  try {
    await act(() => render(h("div", {}, h(ProjectHome, { row: must(row, "row"), tasks: [], today: TODAY }), h(ToastHost, {})), root));
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
    await act(() => {
      const select = must(root.querySelector("select"), "select");
      select.value = "evidence";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => {
      for (const dismiss of [...root.querySelectorAll("button")].filter(b => b.textContent?.trim() === "Dismiss")) dismiss.click();
    });
    const button = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Pin"), "button");
    await act(() => { button.click(); button.click(); });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(root.textContent, "withholds a false pin confirmation").toContain("Portal did not confirm the pin change.");
    expect(root.textContent).not.toContain("Already pinned.");
    expect(root.textContent).not.toContain("Pinned to the project home.");
    expect(root.querySelector('[aria-label="Open Launch proof in Shared"]')).not.toBeNull();
    expect(pinReply).toHaveBeenCalledExactlyOnceWith("fixture-account", "POST", "/orgs/fixture/snapshots/evidence/pin", { pinned: true });
  } finally {
    for (const dismiss of [...root.querySelectorAll<HTMLButtonElement>('button')].filter(button => button.textContent?.trim() === "Dismiss")) dismiss.click();
    await act(() => render(null, root));
    root.remove();
    read.mockReset(); pin.mockReset(); pinReply.mockReset();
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

it("retires expired project evidence and blocks stale actions at the expiry boundary", async () => {
  const row = must(rollupProjects({
    workspaces: [{ id: "ws", name: "Team", role: "admin", projects: [{ id: "p", name: "Project", role: "manager" }] }],
    tasks: [], meId: ME, today: TODAY, orgAdmin: true,
  })[0], "project row");
  const root = document.body.appendChild(document.createElement("div"));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const now = Date.now();
  const expiry = now + 1000;
  read.mockResolvedValue([
    snap({ id: "old-pin", title: "Earlier pinned evidence", authorName: "Teammate", pinnedAt: 5, expiresAt: expiry }),
    snap({ id: "old-candidate", title: "Earlier candidate", expiresAt: expiry }),
    snap({ id: "other-pin", title: "Still-readable pin", authorName: "Teammate", pinnedAt: 4 }),
    snap({ id: "other-candidate", title: "Still-readable candidate" }),
  ]);
  pin.mockResolvedValue({ changed: true });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(async () => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root));
    await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
    const oldOpen = must(root.querySelector<HTMLButtonElement>('[aria-label="Open Earlier pinned evidence in Shared"]'), "oldOpen");
    const select = must(root.querySelector("select"), "select");
    await act(() => { select.value = "old-candidate"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const oldPin = must(button("Pin"), "oldPin");
    expect(oldOpen).not.toBeNull();
    expect(oldPin.disabled).toBe(false);
    await act(() => { vi.setSystemTime(expiry); oldOpen.click(); oldPin.click(); });
    expect(go).not.toHaveBeenCalled();
    expect(pin).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(root.textContent).not.toContain("Earlier pinned evidence");
    expect(root.textContent).not.toContain("Earlier candidate");
    expect(root.textContent).toContain("Still-readable pin");
    expect(root.textContent).toContain("Still-readable candidate");
    expect(button("Pin")?.disabled).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    await act(() => root.querySelector<HTMLButtonElement>('[aria-label="Open Still-readable pin in Shared"]')?.click());
    expect(go).toHaveBeenCalledExactlyOnceWith("shared", {
      tab: "snapshots", snapshotAccount: "fixture-account", snapshotOrg: "fixture", snapshotWorkspace: "ws", snapshotProject: "p",
    });
    const params = go.mock.calls[0]?.[1];
    expect(takeProjectPin(params)).toMatchObject({ id: "other-pin", scope: { viewer: "u_me", project: "p" } });
    expect(takeProjectPin(params)).toBeUndefined();
  } finally {
    await act(() => render(null, root));
    vi.useRealTimers();
    root.remove();
    read.mockReset(); pin.mockReset();
  }
});

const linkedProject = () => must(rollupProjects({
  workspaces: [{ id: "ws", name: "Team", role: "admin", projects: [{ id: "p", name: "Project", role: "manager" }] }],
  tasks: [], meId: ME, today: TODAY, orgAdmin: true,
})[0], "linked project row");
const listed = "/api/v1/portal/fixture-account/orgs/fixture/portfolios";
const fixtureLink = (id: string, title: string) => ({
  portfolio: { id, name: "Release portfolio" }, projects: [{ id: "p", name: "Project" }, { id: "other", name: "A different project" }],
  items: [{ shareId: "dependency", projectId: "other", kind: "task", itemId: "source", title }],
  dependencies: [{ id: "link", dependentProjectId: "p", shareId: "dependency", dependentKind: "task", dependentId: "task", state: "waiting" }],
  view: "limited",
});

it("shows already confirmed linked work and retries using the same bounded, uncached Portal reads", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = linkedProject();
  let available = false;
  const ids = ["ready", "recover", "different", "four", "five", "six", "seven", "eight", "outside-cap"];
  read.mockResolvedValue([]);
  fresh.mockImplementation(async (_method, path) => {
    if (path === listed) return { portfolios: ids.map(id => ({ id })) };
    const id = path.split("/").pop();
    if (id === "recover" && !available) throw new Error("Could not read this portfolio");
    if (id === "different") return fixtureLink("wrong", "Unconfirmed portfolio link");
    if (id === "ready" || id === "recover") return fixtureLink(id, id === "ready" ? "Already visible link" : "Recovered portfolio link");
    return { ...fixtureLink(id, "Unrelated"), projects: [] };
  });
  try {
    await act(() => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Already visible link"));
    expect(root.textContent).toContain("Some linked work could not be checked.");
    expect(root.textContent).toContain("This view checks at most the first 8 portfolios.");
    expect(root.textContent).not.toContain("Unconfirmed portfolio link");
    expect(root.textContent).not.toContain("Recovered portfolio link");
    const retry = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry linked work"), "retry");
    available = true;
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Recovered portfolio link"));
    expect(root.textContent).toContain("Already visible link");
    expect(root.textContent).not.toContain("Unconfirmed portfolio link");
    const paths = [listed, ...ids.slice(0, 8).map(id => `/api/v1/portal/fixture-account/portfolios/${id}`)];
    expect(fresh.mock.calls.map(([method, path, body, options]) => [method, path, body, options.cache]))
      .toEqual([...paths, ...paths].map(path => ["GET", path, undefined, "no-store"]));
    expect(pin).not.toHaveBeenCalled();
  } finally { await act(() => render(null, root)); root.remove(); read.mockReset(); }
});

it("keeps the first failed linked work check visible while retrying it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = linkedProject();
  const directory = { portfolios: [{ id: "recover" }] };
  let release!: (value: typeof directory) => void;
  const held = new Promise<typeof directory>(resolve => { release = resolve; });
  let lists = 0;
  read.mockResolvedValue([]);
  fresh.mockImplementation(async (_method, path) => {
    if (path === listed) {
      if (++lists === 1) throw new Error("Temporary fixture directory failure");
      return held;
    }
    if (path === "/api/v1/portal/fixture-account/portfolios/recover") return fixtureLink("recover", "Recovered linked work");
    throw new Error("Unexpected fixture read");
  });
  const find = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry linked work");
  try {
    await act(() => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root));
    const retry = await vi.waitFor(() => {
      const button = find();
      if (!button) throw new Error("Missing linked work Retry");
      return button;
    });
    retry.focus();
    await act(() => { retry.click(); retry.click(); });
    expect(root.textContent, "Retrying the first linked work check must not hide its progress").toContain("Checking linked work");
    expect(find()).toBe(retry);
    expect(retry.disabled).toBe(true);
    expect(fresh.mock.calls.map(([, path]) => path)).toEqual([listed, listed]);
    await act(async () => release(directory));
    await vi.waitFor(() => expect(root.textContent).toContain("Recovered linked work"));
    expect(root.textContent).not.toContain("Checking linked work");
    expect(find()).toBeUndefined();
    expect(fresh.mock.calls.map(([method, path, body, options]) => [method, path, body, options.cache])).toEqual(
      [listed, listed, "/api/v1/portal/fixture-account/portfolios/recover"].map(path => ["GET", path, undefined, "no-store"]));
    expect(pin).not.toHaveBeenCalled();
  } finally {
    await act(() => { render(null, root); release(directory); });
    root.remove();
    read.mockReset();
  }
});

it.each(["list", "detail"] as const)("drops a benign held %s read across a reviewer change on the same account", async stage => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = linkedProject();
  let complete!: (v: unknown) => void;
  read.mockResolvedValue([]);
  fresh.mockImplementation(async (_method, path) => {
    if (session.actor !== "u_me") return { portfolios: [] };
    if (path === listed && stage === "detail") return { portfolios: [{ id: "held" }] };
    return new Promise(resolve => { complete = resolve; });
  });
  const draw = () => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root);
  try {
    await act(draw);
    await vi.waitFor(() => expect(complete).toBeDefined());
    session.actor = "other-reviewer";
    await act(draw);
    await vi.waitFor(() => expect(fresh.mock.calls.filter(([, path]) => path === listed)).toHaveLength(2));
    await act(async () => complete(stage === "list" ? { portfolios: [{ id: "held" }] } : fixtureLink("held", "Late harmless link")));
    const detail = fresh.mock.calls.filter(([, path]) => path.endsWith("/portfolios/held"));
    expect(detail).toHaveLength(stage === "list" ? 0 : 1);
    expect(fresh.mock.calls[0][3].signal.aborted).toBe(true);
    expect(root.textContent).not.toContain("Late harmless link");
    expect(pin).not.toHaveBeenCalled();
  } finally { await act(() => render(null, root)); root.remove(); read.mockReset(); }
});

it.each([false, true])("does not describe a cached empty evidence read as current during refresh or error (already shared: %s)", async shared => {
  const [row] = rollupProjects({
    workspaces: [{ id: "ws", name: "Team", role: "admin", projects: [{ id: "p", name: "Project", role: "manager" }] }],
    tasks: [], meId: ME, today: TODAY, orgAdmin: true,
  });
  if (!row) throw new Error("Missing project fixture");
  const root = document.body.appendChild(document.createElement("div"));
  let fail!: (cause: Error) => void;
  const held = new Promise<SnapshotMeta[]>((_resolve, reject) => { fail = reject; });
  const refreshed = snap({ id: "newly-pinned", title: "Teammate evidence", authorName: "Fixture teammate", pinnedAt: 4 });
  read.mockReset().mockResolvedValueOnce(shared ? [snap({})] : []).mockReturnValueOnce(held).mockResolvedValueOnce([refreshed]);
  const section = () => [...root.querySelectorAll("section")].find(el => el.querySelector("h3")?.textContent === "Pinned evidence");
  const empty = shared ? "Nothing pinned yet" : "Nothing has been shared";
  try {
    await act(() => render(h(ProjectHome, { row, tasks: [], today: TODAY }), root));
    await vi.waitFor(() => expect(section()?.textContent).toContain(empty));
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["snapshots"] } })); });
    expect(section()?.querySelector('[role="status"]')?.textContent).toBe("Checking pinned evidence…");
    expect(section()?.textContent).not.toContain(empty);
    await act(async () => { fail(new Error("Fixture evidence read failed")); await held.catch(() => undefined); });
    expect(section()?.textContent).toContain("Fixture evidence read failed");
    expect(section()?.textContent).not.toContain(empty);
    const retry = [...(section()?.querySelectorAll("button") ?? [])].find(b => b.textContent?.trim() === "Try again");
    if (!retry) throw new Error("Missing evidence retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(section()?.textContent).toContain("Teammate evidence"));
    expect(read).toHaveBeenCalledTimes(3);
    expect(pin).not.toHaveBeenCalled();
  } finally {
    fail(new Error("fixture closed"));
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
  }
});

function holdMilestoneRead<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((r, j) => { resolve = r; reject = j; });
  return { promise, resolve, reject };
}
it("requires a fresh empty milestone result, but keeps confirmed items through another refresh", async () => {
  const root = document.createElement("div");
  milestoneRead.mockReset();
  const count = (n: number) => vi.waitFor(() => expect(milestoneRead).toHaveBeenCalledTimes(n));
  const has = (s: string) => root.textContent?.includes(s);
  const refresh = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
  const staleEmpty = holdMilestoneRead<Milestone[]>(), freshEmpty = holdMilestoneRead<Milestone[]>(), freshItems = holdMilestoneRead<Milestone[]>(), retainItems = holdMilestoneRead<Milestone[]>();
  const item: Milestone = { id: "checkpoint", title: "Reference checkpoint", projectId: "atlas", dueDate: null,
    status: "open", totalTasks: 0, doneTasks: 0, createdAt: 1, updatedAt: 1 };
  milestoneRead.mockResolvedValueOnce([]).mockReturnValueOnce(staleEmpty.promise)
    .mockReturnValueOnce(freshEmpty.promise).mockReturnValueOnce(freshItems.promise).mockReturnValueOnce(retainItems.promise);
  const [row] = rollupProjects({
    workspaces: [{ id: "reference", name: "Reference", role: "member", projects: [{ id: "atlas", name: "Atlas Review", role: "viewer" }] }],
    tasks: [], meId: "recipient", today: "2026-12-16", orgAdmin: false,
  });
  if (!row) throw new Error("Missing fixture project");
  document.body.append(root);
  try {
    await act(async () => render(h(ProjectSheet,{ row, tasks: [], today: "2026-12-16", initialTab: "milestones", onClose: () => {}, onChanged: async () => {} }),root));
    const empty = "No milestones yet";
    await vi.waitFor(() => expect(has(empty)).toBe(true));

    await refresh(); await count(2);
    expect(has(empty)).toBe(false);
    expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
    await act(async () => { staleEmpty.reject({ code: "upstream_error", status: 503, message: "Fixture milestones are unavailable." }); await staleEmpty.promise.catch(() => undefined); });
    expect(has("Fixture milestones are unavailable.")).toBe(true);
    expect(has(empty)).toBe(false);

    const retry = [...root.querySelectorAll("button")].find(button => button.textContent === "Try again");
    if (!retry) throw new Error("Missing milestone retry");
    await act(() => retry.click()); await count(3);
    expect(has(empty)).toBe(false);
    await act(async () => { freshEmpty.resolve([]); await freshEmpty.promise; });
    expect(has(empty)).toBe(true);

    await refresh(); await count(4);
    await act(async () => { freshItems.resolve([item]); await freshItems.promise; });
    expect(has(item.title)).toBe(true);
    expect(has(empty)).toBe(false);
    await refresh(); await count(5);
    expect(has(item.title)).toBe(true);
    await act(async () => { retainItems.reject({ code: "upstream_error", status: 503, message: "Fixture milestones are unavailable." }); await retainItems.promise.catch(() => undefined); });
    expect(has("Fixture milestones are unavailable.")).toBe(true);
    expect(has(item.title)).toBe(true);
    expect(milestoneRead.mock.calls).toEqual(Array.from({ length: 5 }, () => ["atlas"]));
  } finally {
    await act(() => render(null, root));
    root.remove();
    milestoneRead.mockReset();
  }
});
