// @vitest-environment happy-dom
// Run health: the Issues tab (grouped rows, one action per choice, a two-step Clear that works while health is off).
import { ago } from "@mini/kit";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ISSUES_KEY } from "../src/core/run-health-store";
import type { IssueView } from "../src/core/run-health-view";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { HealthActions } from "../src/ui/controllerHealth";
import { Inspector } from "../src/ui/Inspector";
import { IssuesTab } from "../src/ui/IssuesTab";
import { CHANGE_HINTS } from "../src/ui/runHealth";
import type { HealthViewState } from "../src/ui/uiState";

const must = <T,>(value: T | null | undefined, what = "element"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const TITLE = "Fetch page keeps failing inside a run";
const view = (o: Partial<IssueView> = {}): IssueView => ({
  fp: "fp1", subject: "chats", signal: "repeated_tool_error", key: "web.fetch.v1", group: "open", openedAt: 1000, lastSeenAt: Date.now() - 60_000,
  count: 2, cameBack: false, cleanSince: 0, recent: { hit: 2, of: 5 }, runIds: ["r1", "r2"], ...o,
});
const fake = (over: Record<string, unknown> = {}) => ({
  healthOn: () => true, loadIssues: vi.fn(async () => {}), changeIssue: vi.fn(async () => "changed" as const),
  clearHealthData: vi.fn(async () => true), toggleInspector: vi.fn(), state: { actions: [{ id: "web.fetch.v1", title: "Fetch page" }] }, ...over,
});
const state = (issues: IssueView[], over: Partial<HealthViewState> = {}, extra: Record<string, unknown> = {}) =>
  ({ health: { loading: false, on: true, issues, ...over }, convs: [{ id: "b1", title: "Scout", bot: true }], actions: [{ id: "web.fetch.v1", title: "Fetch page" }], ...extra }) as unknown as UiState;

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const draw = (c: ReturnType<typeof fake>, s: UiState) => act(() => render(<IssuesTab c={c as unknown as Controller} s={s} />, root));
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const named = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = (name: string) => {
  const b = named(name);
  if (!b) throw new Error(`Missing button: ${name}`);
  return act(() => { b.click(); });
};
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const NOT_ON = "Run health is off. Turn it on in Settings.";

it("shows an Issue in plain words with where, the facts and when it was last seen", async () => {
  const v = view();
  await draw(fake(), state([v]));
  const text = root.textContent ?? "";
  expect(text).toContain(TITLE);
  expect(text).toContain("In chats");
  expect(text).toContain("Seen 2 times");
  expect(text).toContain("2 of the last 5 runs");
  expect(text).toContain(`last seen ${ago(v.lastSeenAt)}`);
});

it("groups in a fixed order under real headings, and leaves out an empty group", async () => {
  const issues = [
    view({ fp: "a", group: "ignored" }), view({ fp: "b", group: "muted" }), view({ fp: "c", group: "resolved" }),
    view({ fp: "d", group: "snoozed", snoozedUntil: Date.now() + 86_400_000 }), view({ fp: "e", group: "open" }),
  ];
  await draw(fake(), state(issues));
  const heads = [...root.querySelectorAll("h3")];
  expect(heads.map((h) => h.textContent)).toEqual(["Open · 1", "Snoozed · 1", "Resolved · 1", "Muted · 1", "Not a problem · 1"]);
  const lists = [...root.querySelectorAll("ul")];
  expect(lists.map((u) => u.getAttribute("aria-labelledby"))).toEqual(heads.map((h) => h.id));
  await draw(fake(), state([view()]));
  expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Open · 1"]);
});

it("names every action after its Issue, describes it, and says when a snooze ends", async () => {
  const issues = [view({ fp: "a" }), view({ fp: "d", group: "snoozed", snoozedUntil: Date.now() + 86_400_000 })];
  await draw(fake(), state(issues));
  const names = buttons().map((b) => b.getAttribute("aria-label")).filter(Boolean);
  const one = `${TITLE}, in chats (1 of 2)`;
  expect(names).toEqual([`Resolve: ${one}`, `Snooze: ${one}`, `Mute: ${one}`, `Not a problem: ${one}`, `Bring back: ${TITLE}, in chats (2 of 2)`]);
  expect(new Set(names).size).toBe(names.length);
  const hints = buttons().filter((b) => b.getAttribute("aria-label")).map((b) => root.querySelector(`#${CSS.escape(b.getAttribute("aria-describedby") ?? "none")}`));
  expect(hints.every((h) => h?.classList.contains("sr-only"))).toBe(true);
  expect(hints.map((h) => h?.textContent)).toEqual([CHANGE_HINTS.resolve, CHANGE_HINTS.snooze, CHANGE_HINTS.mute, CHANGE_HINTS.ignore, CHANGE_HINTS.reopen]);
  expect(root.textContent).toContain("Snoozed until");
});

it("makes a choice once, stays busy without disabling, and reports a failure on its row", async () => {
  let done: (r: "changed" | "unchanged" | "failed") => void = () => {};
  const c = fake({ changeIssue: vi.fn(() => new Promise((res) => { done = res; })) });
  await draw(c, state([view()]));
  const snooze = named(`Snooze: ${TITLE}`) as HTMLButtonElement;
  snooze.focus();
  await press(`Snooze: ${TITLE}`);
  expect(c.changeIssue).toHaveBeenCalledWith("fp1", { kind: "snooze" });
  const now = buttons().filter((b) => b.getAttribute("aria-label"));
  expect(now.every((b) => b.getAttribute("aria-busy") === "true" && !b.disabled)).toBe(true);
  expect(document.activeElement).toBe(snooze);
  await press(`Resolve: ${TITLE}`);
  await press(`Snooze: ${TITLE}`);
  expect(c.changeIssue).toHaveBeenCalledTimes(1);
  await act(async () => { done("failed"); });
  await flush();
  expect(buttons().some((b) => b.getAttribute("aria-busy") === "true")).toBe(false);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not save that.");
});

it("shows no note when a choice changed or did not change anything, and a throw counts as failed", async () => {
  const c = fake({ changeIssue: vi.fn(async () => "unchanged" as const) });
  await draw(c, state([view()]));
  await press(`Mute: ${TITLE}`);
  await flush();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  c.changeIssue.mockResolvedValueOnce("changed" as never);
  await press(`Mute: ${TITLE}`);
  await flush();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  c.changeIssue.mockRejectedValueOnce(new Error("boom") as never);
  await press(`Mute: ${TITLE}`);
  await flush();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not save that.");
});

it("names a bot by its title, or says a bot when it is gone", async () => {
  await draw(fake(), state([view({ fp: "a", subject: "bot:b1" }), view({ fp: "b", subject: "bot:zzz" })]));
  expect(root.textContent).toContain("In Scout");
  expect(root.textContent).toContain("In a bot");
});

it("gives every button in the tab its own name, even when rows read the same", async () => {
  const other = view({ fp: "c", signal: "stopped_by_limit", key: "" });
  await draw(fake(), state([view({ fp: "a", subject: "chats" }), view({ fp: "b", subject: "bot:b1" }), other]));
  const names = buttons().map((b) => b.getAttribute("aria-label")).filter(Boolean);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toContain(`Resolve: ${TITLE}, in chats`);
  expect(names).toContain(`Resolve: ${TITLE}, in Scout`);
  expect(names).toContain("Resolve: Runs keep hitting a limit");
  await draw(fake(), state([view({ fp: "a", subject: "bot:b1" }), view({ fp: "b", subject: "bot:b2" })], {}, { convs: [{ id: "b1", title: "Scout", bot: true }, { id: "b2", title: "Scout", bot: true }] }));
  const twins = buttons().map((b) => b.getAttribute("aria-label")).filter((n) => n?.startsWith("Resolve"));
  expect(twins).toEqual([`Resolve: ${TITLE}, in Scout (1 of 2)`, `Resolve: ${TITLE}, in Scout (2 of 2)`]);
  const all = buttons().map((b) => b.getAttribute("aria-label")).filter(Boolean);
  expect(new Set(all).size).toBe(all.length);
});

it("says loading, empty, unread and off in their own words", async () => {
  await draw(fake(), state([], { loading: true }));
  expect(root.textContent).toContain("Loading…");
  await draw(fake(), state([]));
  expect(root.textContent).toContain("No issues.Runs that go wrong again and again show up here.");
  await draw(fake(), state([], { unread: true }));
  expect(root.textContent).toContain("Could not read the issue list.");
  expect(root.textContent).not.toContain("No issues");
  expect(root.textContent).not.toContain("Loading…");
  expect(named("Clear run health data")).toBeDefined();
  await draw(fake(), state([view()], { on: false }));
  expect(root.textContent).toContain(NOT_ON);
  expect(root.querySelector("ul")).toBeNull();
  expect(buttons().map((b) => b.textContent)).toEqual(["Clear run health data"]);
  await draw(fake(), { convs: [], actions: [] } as unknown as UiState);
  expect(root.textContent).toContain("Loading…");
});

it("retries an unreadable Issues list in place, once per deliberate click", async () => {
  const kv = new MemoryKv();
  await kv.set(ISSUES_KEY, { v: 1, issues: [{ ...view(), state: "open" }] });
  const read = vi.spyOn(kv, "get").mockRejectedValueOnce(new Error("Fixture store temporarily unavailable"));
  const write = vi.spyOn(kv, "set");
  let current = { ...state([]), health: undefined } as UiState;
  let paint = (_next: UiState) => {};
  const host = new HealthActions({
    store: new AgentStore(kv), kv, getState: () => current, on: () => true, isDisposed: () => false,
    set(patch) { current = { ...current, ...patch }; paint(current); },
  });
  const load = vi.fn(() => host.loadIssues());
  const c = fake({ loadIssues: load });
  function Harness() {
    const [model, setModel] = useState(current);
    paint = setModel;
    return <IssuesTab c={c as unknown as Controller} s={model} />;
  }
  await act(() => render(<Harness />, root));
  await vi.waitFor(() => expect(root.textContent).toContain("Could not read the issue list."));
  expect(load).toHaveBeenCalledTimes(1);
  expect(root.textContent).not.toContain("No issues.");

  const retry = must(named("Retry issue list"));
  expect(retry).toBeDefined();
  let fail!: (e: Error) => void;
  const held = new Promise<never>((_, reject) => { fail = reject; });
  read.mockReturnValueOnce(held);
  await act(() => { retry.click(); retry.click(); });
  expect(load).toHaveBeenCalledTimes(2);
  expect(named("Retry issue list")?.getAttribute("aria-busy")).toBe("true");
  expect(root.textContent).toContain("Checking the issue list…");
  await act(async () => { fail(new Error("Fixture still unreadable")); });
  await vi.waitFor(() => expect(root.textContent).toContain("Could not read the issue list."));
  expect(root.textContent).not.toContain("No issues.");

  await press("Retry issue list");
  await vi.waitFor(() => expect(root.textContent).toContain(TITLE));
  expect(load).toHaveBeenCalledTimes(3);
  expect(read.mock.calls.filter(([key]) => key === ISSUES_KEY)).toHaveLength(3);
  expect(named("Retry issue list")).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
  expect(c.changeIssue).not.toHaveBeenCalled();
  expect(c.clearHealthData).not.toHaveBeenCalled();
});

it("loads when it opens, once", async () => {
  const c = fake();
  await draw(c, state([view()]));
  await draw(c, state([view(), view({ fp: "x" })]));
  expect(c.loadIssues).toHaveBeenCalledTimes(1);
});

for (const on of [true, false]) {
  it(`asks once before it clears (run health ${on ? "on" : "off"})`, async () => {
    const c = fake();
    await draw(c, state([], { on }));
    await press("Clear run health data");
    expect(root.textContent).toContain("This removes the list of issues, the health notes on your runs and what the failure alerts remember. What the agent said about a run stays with that run. It cannot be undone.");
    expect(c.clearHealthData).not.toHaveBeenCalled();
    await press("Cancel");
    expect(root.textContent).not.toContain("It cannot be undone");
    await press("Clear run health data");
    await press("Clear it");
    await flush();
    expect(c.clearHealthData).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Cleared.");
    expect(root.textContent).not.toContain("It cannot be undone");
  });
}

it("says it could not clear, and does not ask again while a clear runs", async () => {
  let done: (ok: boolean) => void = () => {};
  const c = fake({ clearHealthData: vi.fn(() => new Promise((res) => { done = res; })) });
  await draw(c, state([]));
  await press("Clear run health data");
  await press("Clear it");
  expect(root.textContent).not.toContain("It cannot be undone");
  const clear = named("Clear run health data") as HTMLButtonElement;
  expect(clear.getAttribute("aria-busy")).toBe("true");
  await press("Clear run health data");
  expect(root.textContent).not.toContain("It cannot be undone");
  expect(c.clearHealthData).toHaveBeenCalledTimes(1);
  await act(async () => { done(false); });
  await flush();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not clear.");
});

const conv = (bot?: true): Conversation => ({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, history: [], items: [], ...(bot ? { bot: true } : {}) }) as unknown as Conversation;
const inspect = (c: ReturnType<typeof fake> | Record<string, unknown>, tab: string, issues: IssueView[], over: Record<string, unknown> = {}, cv: Conversation = conv()) =>
  act(() => render(<Inspector c={{ mini: { context: {} }, ...c } as unknown as Controller} s={state(issues, {}, { inspectorOpen: true, inspectorTab: tab, conv: cv, session: { running: false }, runs: {}, ...over })} />, root));
const tabLabels = () => [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
const sectionsButton = () => root.querySelector<HTMLButtonElement>('button[aria-label="More sections"]');
const sectionRows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More sections"] [role="menuitem"]')];
/** The names of the "More sections" rows (the sections that are not tabs), leaving the menu open. */
const sections = async () => {
  if (!sectionRows().length) await act(() => { sectionsButton()?.click(); });
  return sectionRows().map((r) => r.textContent?.trim());
};

it("lists the section under More sections with the open count, marks More sections, and opens it", async () => {
  const c = fake();
  await inspect(c, "run", [view({ fp: "a" }), view({ fp: "b" }), view({ fp: "c", group: "muted" })]);
  expect(tabLabels()).not.toContain("Issues (2 open)");
  expect(sectionsButton()?.getAttribute("title")).toBe("More sections (Issues (2 open))");
  expect(root.querySelector(".ag-more-dot")).not.toBeNull();
  const rows = await sections();
  expect(rows[rows.indexOf("Timeline") + 1]).toBe("Issues (2 open)");
  await act(() => { sectionRows().find((r) => r.textContent?.trim() === "Issues (2 open)")?.click(); });
  expect(c.toggleInspector).toHaveBeenCalledWith(true, "issues");
  await inspect(c, "run", [view({ fp: "c", group: "muted" })]);
  expect(await sections()).toContain("Issues");
  expect(sectionsButton()?.title).toBe("More sections"); // nothing to say beside the name
  expect(root.querySelector(".ag-more-dot")).toBeNull();
});

it("is a tab while it is open", async () => {
  await inspect(fake(), "issues", [view({ fp: "a" })]);
  const labels = tabLabels();
  expect(labels).toContain("Issues (1 open)");
  expect(await sections()).not.toContain("Issues (1 open)");
  expect(root.querySelector(".ag-more-dot")).toBeNull();
});

it("shows the rows in the body, and the off words with Clear when health is off", async () => {
  await inspect(fake(), "issues", [view()]);
  expect(root.textContent).toContain(TITLE);
  await inspect(fake({ healthOn: () => false }), "issues", [view()], { health: { loading: false, on: false, issues: [view()] } });
  expect(tabLabels()).toContain("Issues");
  expect(root.textContent).toContain("Run health is off. Turn it on in Settings.");
  expect(named("Clear run health data")).toBeDefined();
});

it("has no Issues tab on a controller without run health, and falls back to Run", async () => {
  const c = { todoItems: () => [], canPreviewTaskGraphProgress: () => false };
  await inspect(c, "issues", [view()]);
  expect(tabLabels()).not.toContain("Issues");
  expect(await sections()).not.toContain("Issues");
  expect(tabLabels()).toContain("Run");
  expect(root.textContent).not.toContain("No issues");
});

it("sits before Bot on a bot chat", async () => {
  await inspect(fake(), "run", [], {}, conv(true));
  expect((await sections()).slice(-4)).toEqual(["Issues", "Rules", "Health", "Bot"]);
});

it("offers What went wrong? on an open Issue, for its latest run, by a name that says which", async () => {
  const c = { ...fake(), openDiagnose: vi.fn(async () => {}) };
  await draw(c as never, state([view(), view({ fp: "fp2", group: "muted", key: "files.read.v1" }), view({ fp: "fp3", signal: "empty_answer", key: undefined, runIds: [] })]));
  expect(buttons().filter((b) => b.textContent === "What went wrong?")).toHaveLength(1);
  await press(`What went wrong? The latest run: ${TITLE}`);
  expect(c.openDiagnose).toHaveBeenCalledExactlyOnceWith("r2");
});
