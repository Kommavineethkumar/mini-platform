// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { agenda, buildRoadmap, dayNum, dayOf, markWords, moveFocus, pctAt, scrollToToday, todayOutside } from "./roadmap";
import { rollupProjects, type ProjectRow } from "./projects";
import type { MeWorkspace, Milestone, Project } from "./types";

import { Roadmap } from "./sections/Roadmap";
import { ProjectSheet } from "./sections/ProjectSheet";
import { SessionProvider, type Session } from "./session";

const must = <T>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const { loadMilestones } = vi.hoisted(() => ({ loadMilestones: vi.fn() }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), milestones: loadMilestones }));

const TODAY = "2026-11-11";
const tree: MeWorkspace[] = [{ id: "acct/ws_eng", name: "Engineering", role: "admin", projects: [
  { id: "acct/p_a", name: "Alpha", role: "manager" }, { id: "acct/p_b", name: "Beta", role: "member" }, { id: "acct/p_c", name: "Gamma", role: "member" },
] }];
const extra = new Map<string, Project>([
  ["p_a", { id: "p_a", slug: "a", name: "Alpha", targetDate: "2027-01-15", health: "at_risk" }],
  ["p_b", { id: "p_b", slug: "b", name: "Beta", targetDate: "2026-10-30" }],
]);
const ms = (id: string, dueDate: string | null, status = "open", done = 1, total = 4): Milestone => ({ id, title: id.toUpperCase(), dueDate, status, doneTasks: done, totalTasks: total });
const rows = rollupProjects({ workspaces: tree, tasks: [{ id: "t1", title: "x", workspaceId: "ws_eng", projectId: "p_b", done: false }], meId: "u", today: TODAY, orgAdmin: true, extra });
const miles = new Map<string, Milestone[]>([["p_a", [ms("m1", "2026-12-01"), ms("m0", "2026-11-01", "open"), ms("mx", null)]], ["p_b", [ms("m2", "2026-10-01", "closed", 4, 4)]]]);

describe("buildRoadmap", () => {
  const r = buildRoadmap(rows, miles, TODAY, "en-GB");
  it("places projects with a target date or a dated milestone, and lists the rest", () => {
    expect(r.lanes.map((l) => l.row.key)).toEqual(["p_a", "p_b"]);
    expect(r.unplaced.map((x) => x.key)).toEqual(["p_c"]);
  });
  it("sorts marks by day and keeps undated open milestones aside", () => {
    const a = must(r.lanes[0], "a");
    expect(a.marks.map((m) => m.id)).toEqual(["m0", "m1", "target:p_a"]);
    expect(a.undated.map((m) => m.id)).toEqual(["mx"]);
    expect(a.tone).toBe("warn");
  });
  it("marks overdue milestones and a passed target date with open work", () => {
    const a = must(r.lanes[0], "a");
    expect(a.marks.find((m) => m.id === "m0")).toMatchObject({ overdue: true, tone: "danger", pct: 25 });
    expect(a.marks.find((m) => m.id === "m1")).toMatchObject({ overdue: false, tone: "progress" });
    const b = must(r.lanes[1], "b");
    expect(b.marks.find((m) => m.kind === "target")).toMatchObject({ overdue: true, tone: "danger" });
    expect(b.marks.find((m) => m.id === "m2")).toMatchObject({ closed: true, overdue: false, tone: "ok" });
  });
  it("draws the bar from the first mark (or today) to the target", () => {
    expect(r.lanes[0]!.bar).toEqual({ from: dayNum("2026-11-01"), to: dayNum("2027-01-15") });
  });
  it("spans whole months around every mark, at least three months", () => {
    expect(dayOf(r.start)).toBe("2026-09-01");
    expect(dayOf(r.end)).toBe("2027-03-01");
    expect(r.months.map((m) => m.day)).toEqual(["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    expect(r.months.filter((m) => m.year).map((m) => m.day)).toEqual(["2026-09-01", "2027-01-01"]);
    expect(pctAt(r, r.start)).toBe(0);
    expect(pctAt(r, r.end + 40)).toBe(100);
    const empty = buildRoadmap([], new Map(), TODAY);
    expect(empty.end - empty.start).toBeGreaterThanOrEqual(90);
  });
});

describe("agenda", () => {
  it("lists every mark in date order, grouped by month", () => {
    const g = agenda(buildRoadmap(rows, miles, TODAY), "en-GB");
    expect(g.map((x) => x.month)).toEqual(["2026-10", "2026-11", "2026-12", "2027-01"]);
    expect(g[0]!.marks.map((m) => m.id)).toEqual(["m2", "target:p_b"]);
  });
});

describe("markWords and keyboard movement", () => {
  const r = buildRoadmap(rows, miles, TODAY, "en-GB");
  it("says what, when and how far along", () => {
    expect(markWords(r.lanes[0]!.marks[0]!, TODAY, "en-GB")).toBe("Alpha: milestone M0, 1 Nov 2026, 10 days overdue, 1 of 4 tasks done");
    expect(markWords(r.lanes[0]!.marks[2]!, TODAY, "en-GB")).toMatch(/^Alpha: target date, 15 Jan 2027, in 65 days/);
  });
  it("moves within a lane and to the nearest mark in the next lane", () => {
    expect(moveFocus(r, { lane: 0, mark: 0 }, "ArrowRight")).toEqual({ lane: 0, mark: 1 });
    expect(moveFocus(r, { lane: 0, mark: 0 }, "ArrowLeft")).toBeNull();
    expect(moveFocus(r, { lane: 0, mark: 2 }, "Home")).toEqual({ lane: 0, mark: 0 });
    expect(moveFocus(r, { lane: 0, mark: 0 }, "ArrowDown")).toEqual({ lane: 1, mark: 1 });
    expect(moveFocus(r, { lane: 1, mark: 0 }, "ArrowDown")).toBeNull();
    expect(moveFocus(r, { lane: 0, mark: 0 }, "x")).toBeNull();
  });
});

it("names distinct known workspaces for duplicate Roadmap projects without changing the exact milestone target", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const open = vi.fn();
  const design = { ...must(rows[0], "Design project"), name: "Pilot", workspaceName: "Design" };
  const research = { ...must(rows[1], "Research project"), name: "Pilot", workspaceId: "ws_scoped_research", workspaceName: "Research", targetDate: design.targetDate };
  const duplicates = [design, research];
  const draw = (projects: ProjectRow[]) => act(() => render(h(Roadmap, { rows: projects, today: TODAY, onOpen: open }), root));
  const marks = () => [...root.querySelectorAll<HTMLButtonElement>("button.portal-roadmap-mark")];
  loadMilestones.mockReset().mockImplementation(async (id: string) => [ms(id, "2026-12-01")]);
  try {
    await draw(duplicates);
    await vi.waitFor(() => expect(marks()).toHaveLength(4));
    const target = marks().find(b => b.getAttribute("aria-label")?.startsWith("Pilot · Research: milestone"));
    expect(marks().some(b => b.getAttribute("aria-label")?.startsWith("Pilot · Design: milestone"))).toBe(true);
    expect(root.textContent).not.toContain("ws_scoped_research");
    await act(() => must(target, "exact Research milestone").click());
    expect(open.mock.calls).toEqual([["p_b", "milestones", "p_b"]]);
    await draw([design, { ...research, workspaceName: "Design" }]);
    expect(marks().every(b => b.getAttribute("aria-label")?.startsWith("Pilot:"))).toBe(true);
    expect(loadMilestones.mock.calls).toEqual([["p_a"], ["p_b"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it("does not call a roadmap empty while milestone reads failed", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const undated = rows.filter(row => row.key === "p_c");
  loadMilestones.mockRejectedValueOnce(new Error("Fixture offline")).mockResolvedValueOnce([ms("restored", "2026-12-01")]);
  try {
    await act(() => render(h(Roadmap, { rows: undated, today: TODAY, onOpen: vi.fn() }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not load every project’s milestones"));
    expect(root.textContent).not.toContain("No project here has a target date");
    expect(root.textContent).not.toContain("Not on the roadmap yet");
    const retry = must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry milestones"), "retry");
    await act(() => retry.click());
    await vi.waitFor(() => expect(root.querySelector('[aria-label*="RESTORED"]')).not.toBeNull());
    expect(root.textContent).not.toContain("Could not load every project’s milestones");
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it("starts one Roadmap milestone scan on rapid Retry and shows the pending check", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const shown = rows.filter(row => row.key === "p_b" || row.key === "p_c");
  let recovering = false;
  let finish!: (value: Milestone[]) => void;
  const held = new Promise<Milestone[]>(resolve => { finish = resolve; });
  loadMilestones.mockReset().mockImplementation(async id => {
    if (id === "p_b") return miles.get(id);
    if (id === "p_c" && recovering) return held;
    throw new Error("One project’s milestones are temporarily unavailable");
  });
  try {
    await act(() => render(h(Roadmap, { rows: shown, today: TODAY, onOpen: vi.fn() }), root));
    const retry = await vi.waitFor(() => {
      const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry milestones");
      expect(found).toBeDefined();
      return found!;
    });
    expect(root.querySelector('[aria-label*="M2"]')).not.toBeNull();
    const initial = loadMilestones.mock.calls.length;
    recovering = true;
    await act(() => { retry.click(); retry.click(); });
    expect(loadMilestones.mock.calls.slice(initial), "One deliberate retry runs a single milestone scan").toEqual([["p_b"], ["p_c"]]);
    expect(retry.disabled).toBe(true);
    expect(retry.textContent).toContain("Checking milestones");
    expect(root.querySelector('[aria-label*="M2"]')).not.toBeNull();
    await act(async () => { finish([ms("current fixture", "2026-12-01")]); await held; });
    await vi.waitFor(() => expect(root.querySelector('[aria-label*="CURRENT FIXTURE"]')).not.toBeNull());
    expect(root.textContent).not.toContain("Could not load every project’s milestones");
    expect(loadMilestones.mock.calls.slice(initial)).toEqual([["p_b"], ["p_c"]]);
  } finally {
    finish([]);
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it.each([false, true])("still loads later visible milestones after first-batch failures (all 404: %s)", async allMissing => {
  const root = document.body.appendChild(document.createElement("div"));
  const workspaces = [{ ...tree[0], projects: Array.from({ length: 7 }, (_, n) => ({
    id: `acct/p_${n}`, name: `Project ${n}`, role: "member" as const,
  })) }];
  const all = rollupProjects({ workspaces, tasks: [], meId: "u", today: TODAY, orgAdmin: true });
  const onOpen = vi.fn();
  let active = 0, maxActive = 0;
  loadMilestones.mockReset().mockImplementation(async (id: string) => {
    maxActive = Math.max(maxActive, ++active);
    await Promise.resolve();
    active--;
    if (id === "p_6") return [ms("served later", "2026-12-01")];
    if (id === "p_0" || allMissing) throw { code: "not_found", status: 404, message: "Project not found" };
    throw { code: "unavailable", status: 503, message: "Temporarily unavailable" };
  });
  try {
    await act(() => render(h(Roadmap, { rows: all, today: TODAY, onOpen }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not load every project’s milestones"));
    expect(loadMilestones.mock.calls, "Project-local 404s must not skip later visible milestones")
      .toEqual(Array.from({ length: 7 }, (_, n) => [`p_${n}`]));
    expect(maxActive).toBe(6);
    expect(root.textContent).toContain("Project 6");
    expect(root.textContent).not.toContain("Not on the roadmap yet");
    expect(root.textContent).not.toContain("No project here has a target date");
    const mark = root.querySelector<HTMLButtonElement>('[aria-label*="SERVED LATER"]');
    expect(mark).not.toBeNull();
    await act(() => mark?.click());
    expect(onOpen.mock.calls).toEqual([["p_6", "milestones", "served later"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it("keeps a confirmed undated project visible while a same-name project’s milestones are unavailable", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const workspaces: MeWorkspace[] = [
    { id: "acct/ws_design", name: "Design", role: "admin", projects: [{ id: "acct/p_confirmed", name: "Launch", role: "manager" }] },
    { id: "acct/ws_product", name: "Product", role: "admin", projects: [{ id: "acct/p_unknown", name: "Launch", role: "manager" }] },
  ];
  const projects = rollupProjects({ workspaces, tasks: [], meId: "u", today: TODAY, orgAdmin: true });
  const open = vi.fn();
  let recovered = false;
  loadMilestones.mockReset().mockImplementation(async (id: string) => {
    if (id === "p_confirmed") return [];
    if (id === "p_unknown") {
      if (recovered) return [ms("restored target", "2026-12-01")];
      throw new Error("Milestones unavailable");
    }
    throw new Error("Unexpected project read");
  });
  const named = (label: string) => [...root.querySelectorAll("button")].filter(b => b.textContent?.trim() === label);
  try {
    await act(() => render(h(Roadmap, { rows: projects, today: TODAY, onOpen: open }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Could not load every project’s milestones"));
    expect(root.textContent).toContain("Not on the roadmap yet:");
    expect(root.textContent).not.toContain("No project here has a target date");
    expect(named("Launch")).toHaveLength(1);
    await act(() => named("Launch")[0].click());
    expect(open.mock.calls).toEqual([["p_confirmed"]]);
    expect(loadMilestones.mock.calls).toEqual([["p_confirmed"], ["p_unknown"]]);

    recovered = true;
    await act(() => named("Retry milestones")[0].click());
    const restored = await vi.waitFor(() => {
      const button = root.querySelector<HTMLButtonElement>('[aria-label*="RESTORED TARGET"]');
      expect(button).not.toBeNull();
      return button!;
    });
    await act(() => restored.click());
    expect(open.mock.calls).toEqual([["p_confirmed"], ["p_unknown", "milestones", "restored target"]]);
    expect(named("Launch")).toHaveLength(1);
    expect(root.textContent).not.toContain("Could not load every project’s milestones");
    expect(loadMilestones.mock.calls).toEqual([["p_confirmed"], ["p_unknown"], ["p_confirmed"], ["p_unknown"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it("applies each rapid Roadmap arrow to the latest logical date", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const onOpen = vi.fn();
  loadMilestones.mockReset().mockResolvedValue(miles.get("p_a"));
  const marks = () => [...root.querySelectorAll<HTMLButtonElement>(".portal-roadmap-mark")];
  const press = (...keys: string[]) => act(() => {
    for (const key of keys) {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
  });
  const expectFocus = (index: number) => {
    expect(document.activeElement).toBe(marks()[index]);
    expect(marks().map(mark => mark.tabIndex)).toEqual(marks().map((_, i) => i === index ? 0 : -1));
  };
  try {
    await act(() => render(h(Roadmap, { rows: rows.filter(row => row.key === "p_a"), today: TODAY, onOpen }), root));
    await vi.waitFor(() => expect(marks()).toHaveLength(3));
    await act(() => marks()[0]?.focus());
    await press("ArrowRight");
    expectFocus(1);
    await press("End");
    expectFocus(2);
    await press("Home");
    expectFocus(0);
    await press("ArrowRight", "ArrowRight");
    expectFocus(2);
    expect(loadMilestones.mock.calls).toEqual([["p_a"]]);
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it("keeps one logical Roadmap tab stop when dates are re-ordered", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const update = (list: typeof rows) => act(() => render(h(Roadmap, { rows: list, today: TODAY, onOpen: vi.fn() }), root));
  const mark = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label^="${name}"]`)!;
  const right = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  loadMilestones.mockReset().mockImplementation(async (id: string) => miles.get(id) ?? []);
  try {
    await update(rows);
    await vi.waitFor(() => expect(mark("Alpha: milestone M0")).toBeTruthy());
    const milestone = mark("Alpha: milestone M0");
    await act(() => milestone.focus());
    expect(milestone.tabIndex).toBe(0);
    await update(rows.map(row => row.key === "p_a" ? { ...row, targetDate: "2026-10-15" } : row));
    expect(mark("Alpha: milestone M0")).toBe(milestone);
    expect(milestone.tabIndex, "the same milestone keeps its Roadmap tab stop").toBe(0);
    expect(mark("Alpha: target date").tabIndex).toBe(-1);
    await act(() => { milestone.focus(); right(milestone); });
    const next = mark("Alpha: milestone M1");
    expect(document.activeElement).toBe(next);
    expect(next.tabIndex).toBe(0);
    const label = must(root.querySelector<HTMLButtonElement>('button[aria-label$="Open details"]'), "label");
    await act(() => { label.focus(); label.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(document.activeElement).toBe(label);
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});

it("opens a known project target before its milestone read finishes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const open = vi.fn();
  let finish!: (list: Milestone[]) => void;
  const held = new Promise<Milestone[]>(resolve => { finish = resolve; });
  loadMilestones.mockReset().mockReturnValue(held);
  const mark = (word: RegExp) => [...root.querySelectorAll<HTMLButtonElement>(".portal-roadmap-mark")]
    .find(b => word.test(b.getAttribute("aria-label") ?? ""));
  try {
    await act(() => render(h(Roadmap, { rows: rows.filter(r => r.key === "p_a"), today: TODAY, onOpen: open }), root));
    const target = must(mark(/target date/i), "known project target during milestone loading");
    expect(root.textContent).toContain("Showing project target dates while milestones load");
    expect(root.textContent).not.toContain("No project here");
    expect(root.textContent).not.toContain("Not on the roadmap yet");
    await act(() => target.click());
    expect(open.mock.calls).toEqual([["p_a", "overview"]]);
    await act(async () => { finish([ms("release review", "2027-01-08")]); await held; });
    const milestone = must(await vi.waitFor(() => { const m = mark(/RELEASE REVIEW/); expect(m).toBeDefined(); return m; }), "fresh milestone");
    expect(mark(/target date/i)).toBeDefined();
    expect(root.textContent).not.toContain("while milestones load");
    await act(() => milestone.click());
    expect(open.mock.calls).toEqual([["p_a", "overview"], ["p_a", "milestones", "release review"]]);
    expect(loadMilestones.mock.calls).toEqual([["p_a"]]);
  } finally {
    finish([]); await act(() => render(null, root)); root.remove(); loadMilestones.mockReset();
  }
});

it("does not present a previously empty roadmap as still empty during a fresh milestone check", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (list: Milestone[]) => void;
  const held = new Promise<Milestone[]>(resolve => { finish = resolve; });
  loadMilestones.mockReset().mockResolvedValueOnce([]).mockReturnValueOnce(held);
  try {
    await act(() => render(h(Roadmap, { rows: rows.filter(r => r.key === "p_c"), today: TODAY, onOpen: vi.fn() }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("No project here has a target date"));
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await vi.waitFor(() => expect(loadMilestones).toHaveBeenCalledTimes(2));
    expect(root.textContent).not.toContain("No project here has a target date");
    expect(root.textContent).not.toContain("Not on the roadmap yet");
    expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
    await act(async () => { finish([ms("new milestone", "2027-02-03")]); await held; });
    await vi.waitFor(() => expect(root.querySelector('[aria-label*="NEW MILESTONE"]')).not.toBeNull());
    expect(loadMilestones.mock.calls).toEqual([["p_c"], ["p_c"]]);
  } finally {
    finish([]); await act(() => render(null, root)); root.remove(); loadMilestones.mockReset();
  }
});

it("shows the exact linked milestone before same-title siblings, and preserves keyboard focus when restoring the usual order", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const row = must(rows.find(r => r.key === "p_a"), "project");
  const session = { account: "acct", me: { user: { id: "u" } }, org: { id: "org", workspaces: tree }, role: "member" } as Session;
  const early = { ...ms("earlier", "2027-01-01"), title: "Launch", description: "Early review" };
  const later = { ...ms("later", "2027-01-20", "closed"), title: "Launch", description: "Final review" };
  const mount = (id?: string) => act(() => render(h(SessionProvider, { session }, h(ProjectSheet, { key: id ?? "ordinary", row,
    initialTab: "milestones", initialMilestone: id, today: TODAY, tasks: [], onClose() {}, onChanged: async () => {} })), root));
  const list = () => [...root.querySelectorAll('ul[aria-label="Milestones for Alpha"] > li')];
  const selected = () => list().filter(li => li.textContent?.includes("From roadmap"));
  loadMilestones.mockReset().mockResolvedValue([early, later]);
  try {
    await mount("later");
    await vi.waitFor(() => expect(list()).toHaveLength(2));
    expect(selected()).toEqual([list()[0]]);
    expect(list()[0]?.textContent).toContain("Final review");
    expect(list()[0]?.textContent).toContain("Closed");
    expect(list()[1]?.textContent).toContain("Early review");
    const toggle = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Selected milestone first");
    const order = must(toggle(), "ordering control");
    expect(order.getAttribute("aria-pressed")).toBe("true");
    order.focus();
    await act(() => order.click());
    expect(document.activeElement).toBe(order);
    expect(order.getAttribute("aria-pressed")).toBe("false");
    expect(selected()).toEqual([list()[1]]);
    expect(list()[0]?.textContent).toContain("Early review");
    await act(() => order.click());
    expect(selected()).toEqual([list()[0]]);

    let finish!: (value: typeof early[]) => void;
    loadMilestones.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await mount("no-longer-listed");
    expect(root.textContent).not.toContain("isn't in this list");
    expect(toggle()).toBeUndefined();
    await act(() => finish([early, later]));
    await vi.waitFor(() => expect(root.textContent).toContain("isn't in this list"));
    expect(selected()).toEqual([]);
    expect(list()).toHaveLength(2);
    await mount();
    await vi.waitFor(() => expect(list()).toHaveLength(2));
    expect(selected()).toEqual([]);
    expect(root.textContent).not.toContain("isn't in this list");
    expect(toggle()).toBeUndefined();
  } finally {
    await act(() => render(null, root)); root.remove(); loadMilestones.mockReset();
  }
});

describe("opening at today", () => {
  it("puts today a quarter into the months beside the project names, and never before the start", () => {
    expect(scrollToToday(900, 200, 1000)).toBe(500);
    expect(scrollToToday(260, 200, 1000)).toBe(0);
  });
  it("says which way today is once it is off screen or under the names", () => {
    expect(todayOutside(900, 200, 1000, 500)).toBeNull();
    expect(todayOutside(900, 200, 1000, 750)).toBe("earlier");
    expect(todayOutside(1300, 200, 1000, 0)).toBe("later");
  });
  it("offers Today only while it is out of view, and goes there", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    loadMilestones.mockReset().mockImplementation(async (id: string) => miles.get(id) ?? []);
    const rect = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 0, height: 0, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    const boxOf = () => must(root.querySelector<HTMLElement>(".portal-roadmap"), "timeline");
    // Laid out by hand: a box of 1000, names of 200, and today 900 from the content's start.
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const scrolled = this.closest(".portal-roadmap")?.scrollLeft ?? 0;
      return this.matches(".portal-roadmap-todaylabel") ? rect(890 - scrolled, 910 - scrolled) : this.matches(".portal-roadmap-name") ? rect(0, 200) : rect(0, 1000);
    });
    const wide = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    const today = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Today");
    try {
      await act(() => render(h(Roadmap, { rows, today: TODAY, onOpen: vi.fn() }), root));
      expect(boxOf().scrollLeft).toBe(500);
      expect(today()).toBeUndefined();
      await act(() => { boxOf().scrollLeft = 850; boxOf().dispatchEvent(new Event("scroll")); });
      await act(() => must(today(), "Today button").click());
      await vi.waitFor(() => expect(boxOf().scrollLeft).toBe(500));
      await act(() => { boxOf().dispatchEvent(new Event("scroll")); });
      expect(today()).toBeUndefined();
    } finally {
      spy.mockRestore(); wide.mockRestore();
      await act(() => render(null, root));
      root.remove();
      loadMilestones.mockReset();
    }
  });
});

it("calls nothing on a closed project's lane late or off track", async () => {
  const closed = (status: ProjectRow["status"]) => rows.map((r) => r.key === "p_a" ? { ...r, status, health: "off_track" as const, targetDate: "2026-11-05", open: 3 } : r).filter((r) => r.key === "p_a");
  for (const status of ["completed", "archived"] as const) {
    const lane = must(buildRoadmap(closed(status), miles, TODAY).lanes[0], "lane");
    expect(lane.marks.some((m) => m.overdue || m.tone === "danger")).toBe(false);
    expect(lane.tone).not.toBe("danger");
  }
  const root = document.body.appendChild(document.createElement("div"));
  loadMilestones.mockReset().mockResolvedValue([]);
  try {
    await act(() => render(h(Roadmap, { rows: closed("completed"), today: TODAY, onOpen: vi.fn() }), root));
    const name = must(root.querySelector(".portal-roadmap-name button"), "name");
    expect(name.textContent).toContain("Completed");
    expect(name.textContent).not.toContain("Off track");
    expect(name.getAttribute("aria-label")).toBe("Alpha, Completed. Open details");
  } finally {
    await act(() => render(null, root));
    root.remove();
    loadMilestones.mockReset();
  }
});
