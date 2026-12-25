// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
const listeners = vi.hoisted(() => new Map<string, (event: unknown) => void>());
const mocks = vi.hoisted(() => ({ openView: vi.fn(), setTitle: vi.fn(), store: new Map<string, unknown>(), afterMilestoneSet: vi.fn<() => void>(), beforeSet: vi.fn<() => Promise<void>>(), beforeGet: vi.fn<(key: string) => Promise<void>>(), portalRequest: vi.fn<(account: string, method: string, path: string, body?: unknown) => Promise<unknown>>(), call: vi.fn(async () => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "1", title: "Done work", columnId: "done", column: "Done", updatedAt: Date.now() }] })) }));
vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, on: (name: string, listener: (event: unknown) => void) => { listeners.set(name, listener); return () => { listeners.delete(name); }; }, ui: { setTitle: mocks.setTitle, openView: mocks.openView }, cap: async (capability: string, op: string, a: { key: string; keys: string[]; expectedWorkspace?: string; value?: unknown; expected?: { present: boolean; value?: unknown }; replacement?: { value?: unknown } }) => {
  if (capability === "actions.invoke" && op === "list") return { actions: [{ id: "teamboard.tasks.list.v1" }] };
  if (capability !== "storage.kv") throw new Error(`Unexpected capability: ${capability}`);
  if (op === "getMany") {
    expect(a.expectedWorkspace).toBe("local:one");
    await mocks.beforeGet(a.keys[0]);
    return { values: Object.fromEntries(a.keys.filter(k => mocks.store.has(k)).map(k => [k, mocks.store.get(k)])) };
  }
  if (op === "get") { await mocks.beforeGet(a.key); return { value: mocks.store.get(a.key) }; }
  if (op === "set") { await mocks.beforeSet(); mocks.store.set(a.key, a.value); if (a.key.endsWith(":milestones")) mocks.afterMilestoneSet(); return {}; }
  if (op === "compareExchange") {
    if (a.key.endsWith(":updates") || a.key.endsWith(":milestones")) expect(a.expectedWorkspace).toBe("local:one");
    await mocks.beforeSet();
    const had = mocks.store.has(a.key);
    const swapped = had === a.expected?.present && (!had || JSON.stringify(mocks.store.get(a.key)) === JSON.stringify(a.expected?.value));
    if (swapped) { mocks.store.set(a.key, a.replacement?.value); if (a.key.endsWith(":milestones")) mocks.afterMilestoneSet(); }
    return { swapped };
  }
  throw new Error(`Unexpected storage operation: ${op}`);
}, call: mocks.call, portal: { request: mocks.portalRequest } } }));
import { App } from "../src/App";
const must = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`Missing ${what}`); return value; };
import { key } from "../src/service";
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div"); document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
// The composer's other ways to draft sit in its More (⋯) menu, which portals outside `host`.
const openMore = () => { if (!document.querySelector('[role="menuitem"]')) host.querySelector<HTMLButtonElement>('[aria-label="More"]')?.click(); };
const menuItem = (text: string) => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.trim() === text);
  if (!found) throw new Error(`Missing menu item: ${text}`);
  return found;
};
afterEach(() => { render(null, host); mocks.store.clear(); mocks.portalRequest.mockReset(); mocks.beforeGet.mockReset(); mocks.afterMilestoneSet.mockReset(); vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });
it("drafts and hands the live text to the Agent", async () => {
  await act(async () => { render(<App />, host); });
  await act(async () => { await Promise.resolve(); });
  const button = (s: string) => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === s), "element");
  await act(async () => { button("Draft from my tasks").click(); });
  for (let i = 0; i < 15; i++) await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("textarea")?.value).toContain("Done work");
  await act(() => openMore());
  await act(async () => { menuItem("Ask Agent to refine").click(); });
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", params: expect.objectContaining({ prompt: expect.stringContaining("Done work"), send: false, source: "checkin" }) }));
});


it.each(["not listed", "unreadable", "refused using identical raw words"])("explains an unchanged task draft when the Board action is %s", async outcome => {
  const { mini } = await import("@mini/sdk");
  const cap = mini.cap;
  const calls = vi.spyOn(mini, "cap").mockImplementation((...args) => {
    if (outcome === "not listed" && args[0] === "actions.invoke" && args[1] === "list") return Promise.resolve({ actions: [] }) as ReturnType<typeof cap>;
    return cap(...args);
  });
  try {
    if (outcome !== "not listed") mocks.call.mockRejectedValueOnce(new Error(outcome === "unreadable"
      ? "Synthetic worker response: fixture-run-id"
      : "No installed app provides teamboard.tasks.list.v1 here."));
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(host.textContent).toContain("No check-ins yet"));
    calls.mockClear();
    const text = must(host.querySelector("textarea"), "Completed field");
    const health = must(host.querySelector("select"), "Health field");
    const draft = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Draft from my tasks"), "Draft from my tasks button");
    await act(() => {
      text.value = "Keep the team’s original plan";
      text.dispatchEvent(new Event("input", { bubbles: true }));
      health.value = "at_risk";
      health.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(() => { draft.click(); text.focus(); });
    await vi.waitFor(() => expect(draft.disabled).toBe(false));
    expect(document.activeElement).toBe(text);
    expect(text.value).toBe("Keep the team’s original plan");
    expect(health.value).toBe("at_risk");
    expect(draft.disabled).toBe(false);
    expect(calls.mock.calls).toEqual([["actions.invoke", "list", {}]]);
    if (outcome === "not listed") expect(mocks.call).not.toHaveBeenCalled();
    else expect(mocks.call).toHaveBeenCalledExactlyOnceWith("teamboard.tasks.list.v1", { limit: 500 });
    expect(mocks.beforeSet).not.toHaveBeenCalled();
    expect(mocks.portalRequest).not.toHaveBeenCalled();
    expect(mocks.openView).not.toHaveBeenCalled();
    const expected = outcome === "not listed" ? "Board tasks aren’t available here. Your draft is unchanged." : "Could not read your Board tasks. Your draft is unchanged.";
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain(expected));
    expect(host.textContent).not.toMatch(/teamboard\.tasks\.list|fixture-run-id/);
  } finally { calls.mockRestore(); }
});

it("standalone keeps the Check-ins heading", async () => {
  hostInShell(false);
  await act(async () => { render(<App />, host); });
  const h1 = must(host.querySelector("h1"), "element");
  expect(h1.textContent).toBe("Check-ins");
  expect(h1.classList.contains("sr-only")).toBe(false);
  expect(mocks.setTitle).toHaveBeenLastCalledWith("Check-ins", undefined);
});

it("in the shell hides the duplicate heading and retitles when switching to release gates", async () => {
  hostInShell(true);
  await act(async () => { render(<App />, host); });
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("h1")?.classList.contains("sr-only")).toBe(true);
  expect(host.querySelector(".viewbar")).not.toBeNull();
  const gates = must([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "element");
  await act(async () => { gates.click(); });
  expect(mocks.setTitle).toHaveBeenLastCalledWith(expect.stringMatching(/^Milestones/), "Check-ins");
  expect(host.querySelector("h1")?.textContent).toMatch(/^Milestones/);
});

it.each(["pending", "failed"])("protects saved release sign-offs when the checklist read is %s", async (outcome) => {
  const workspace = { workspace: "local:one" };
  const signs = key(workspace, "signoffs:release");
  const existing = { id: "qa", title: "Existing QA sign-off", reviewedAt: 17, reviewer: "QA" };
  mocks.store.set(key(workspace, "milestones"), [{ id: "release", title: "Launch" }]);
  mocks.store.set(signs, [existing]);
  let finish: (() => void) | undefined;
  mocks.beforeGet.mockImplementation(async (asked) => {
    if (asked !== signs) return;
    await new Promise<void>((resolve, reject) => {
      finish = outcome === "pending" ? resolve : () => reject(new Error("Checklist read failed"));
    });
  });

  await act(async () => { render(<App />, host); });
  const mode = (name: string) => [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === name) as HTMLElement;
  const add = () => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add sign-off"), "element");
  await act(() => mode("Milestones").click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]') as HTMLInputElement;
  await act(() => {
    field.value = "New smoke check";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (outcome === "failed") {
    await act(() => finish!());
    await vi.waitFor(() => expect(host.textContent).toContain("Checklist read failed"));
  }
  expect(add().disabled).toBe(true);
  await act(() => add().click());
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  expect(mocks.store.get(signs)).toEqual([existing]);
  expect(field.value).toBe("New smoke check");

  if (outcome === "pending") await act(() => finish!());
  else {
    mocks.beforeGet.mockResolvedValue(undefined);
    const retry = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Reload sign-offs"), "element");
    expect(retry).toBeDefined();
    await act(() => { retry.click(); retry.click(); });
    expect(mocks.beforeGet.mock.calls.filter(([asked]) => asked === signs)).toHaveLength(2);
    expect(mocks.beforeSet).not.toHaveBeenCalled();
    expect(field.value).toBe("New smoke check");
    expect(host.textContent).not.toContain("Checklist read failed");
  }
  await vi.waitFor(() => expect(add().disabled).toBe(false));
  await act(() => add().click());
  expect(mocks.store.get(signs)).toEqual([existing, expect.objectContaining({ title: "New smoke check", reviewedAt: null })]);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
});

it("adds only the current sign-off text when input and Add happen before repaint", async () => {
  const workspace = { workspace: "local:one" };
  const signs = key(workspace, "signoffs:release");
  const existing = { id: "qa", title: "Existing review", reviewedAt: 17, reviewer: "QA" };
  mocks.store.set(key(workspace, "milestones"), [{ id: "release", title: "Launch" }]);
  mocks.store.set(signs, [existing]);
  await act(() => render(<App />, host));
  const find = (name: string) => [...host.querySelectorAll<HTMLElement>("button, [role=radio]")].find(b => b.textContent?.trim() === name) as HTMLElement;
  await act(() => find("Milestones").click());
  await vi.waitFor(() => expect(find("Add sign-off")).toBeDefined());
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]') as HTMLInputElement;
  const enter = (text: string) => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => enter("Earlier text"));
  await vi.waitFor(() => expect((find("Add sign-off") as HTMLButtonElement).disabled).toBe(false));
  await act(() => { enter("  "); find("Add sign-off").click(); });
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  await act(() => enter("First draft"));
  await act(() => { enter("Latest release review"); find("Add sign-off").click(); find("Add sign-off").click(); });
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
  expect(mocks.store.get(signs)).toEqual([existing, expect.objectContaining({ title: "Latest release review", reviewedAt: null })]);
  await vi.waitFor(() => expect(field.value).toBe(""));
});

it("does not paint a completed sign-off save onto a different release checklist", async () => {
  const workspace = { workspace: "local:one" };
  const a = key(workspace, "signoffs:release-a"), b = key(workspace, "signoffs:release-b");
  const first = { id: "qa-a", title: "Original A", reviewedAt: null };
  const second = { id: "qa-b", title: "Original B", reviewedAt: null };
  mocks.store.set(key(workspace, "milestones"), [{ id: "release-a", title: "Release A" }, { id: "release-b", title: "Release B" }]);
  mocks.store.set(a, [first]);
  mocks.store.set(b, [second]);
  let finish!: () => void;
  mocks.beforeSet.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { render(<App />, host); });
  const gates = must([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "element");
  await act(() => gates.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Original A"));
  const write = (title: string) => act(() => {
    const field = host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]') as HTMLInputElement;
    field.value = title;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const pick = (id: string) => act(() => {
    const chosen = must(host.querySelector("select"), "element");
    chosen.value = id;
    chosen.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const add = () => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add sign-off"), "element");
  await write("Saved for A");
  await act(() => add().click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  await pick("release-b");
  await vi.waitFor(() => expect(host.textContent).toContain("Original B"));
  await write("Draft for B");
  await act(() => finish());
  await vi.waitFor(() => expect(add().disabled).toBe(false));

  expect(host.textContent).toContain("Original B");
  expect(host.textContent).not.toContain("Saved for A");
  expect(host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]')?.value).toBe("Draft for B");
  expect(mocks.store.get(b)).toEqual([second]);
  expect(mocks.store.get(a)).toEqual([first, expect.objectContaining({ title: "Saved for A" })]);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);

  await pick("release-a");
  await vi.waitFor(() => expect(host.textContent).toContain("Saved for A"));
});

it.each(["refreshes", "needs a read-only retry"])("preserves another window’s sign-off when the checklist %s", async (outcome) => {
  const workspace = { workspace: "local:one" };
  const k = key(workspace, "signoffs:release");
  const initial = { id: "qa", title: "QA", reviewedAt: null };
  const elsewhere = { ...initial, reviewedAt: 81, reviewer: "Other window" };
  mocks.store.set(key(workspace, "milestones"), [{ id: "release", title: "Release" }]);
  mocks.store.set(k, [initial]);
  // A different window writes while our attempt is reaching local storage.
  mocks.beforeSet.mockImplementationOnce(async () => { mocks.store.set(k, [elsewhere]); });
  await act(async () => { render(<App />, host); });
  const gates = must([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "element");
  await act(() => gates.click());
  await vi.waitFor(() => expect(host.textContent).toContain("QA"));
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]') as HTMLInputElement;
  await act(() => { field.value = "New gate"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const add = () => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add sign-off"), "element");
  await vi.waitFor(() => expect(add().disabled).toBe(false));
  if (outcome === "needs a read-only retry") {
    mocks.beforeGet.mockRejectedValueOnce(new Error("Checklist refresh failed"));
  }
  await act(() => { add().click(); add().click(); });
  if (outcome === "needs a read-only retry") {
    await vi.waitFor(() => expect(host.textContent).toContain("Checklist refresh failed"));
    expect(add().disabled).toBe(true);
    const retry = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Reload sign-offs"), "element");
    expect(retry).toBeDefined();
    await act(() => retry.click());
    await vi.waitFor(() => expect(host.textContent).not.toContain("Checklist refresh failed"));
  } else {
    await vi.waitFor(() => expect(host.textContent).toContain("Checklist changed in another Mini window"));
  }
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
  expect(mocks.store.get(k)).toEqual([elsewhere]);
  expect(field.value).toBe("New gate");
  await vi.waitFor(() => expect(add().disabled).toBe(false));
  expect(host.textContent).toContain("Other window");
  await act(() => add().click());
  await vi.waitFor(() => expect(mocks.store.get(k)).toEqual([elsewhere, expect.objectContaining({ title: "New gate", reviewedAt: null })]));
});

it("keeps newer typing when a requested task draft arrives late", async () => {
  await act(async () => { render(<App />, host); });
  const board = await mocks.call();
  let finish!: (value: typeof board) => void;
  mocks.call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const draft = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Draft from my tasks"), "element");
  await act(() => draft.click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  const completed = must(host.querySelector("textarea"), "element");
  await act(async () => {
    completed.value = "A newer manual check-in";
    completed.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { finish(board); });
  await vi.waitFor(() => expect(draft.disabled).toBe(false));
  expect(host.querySelector("textarea")?.value).toBe("A newer manual check-in");
  expect(host.textContent).toContain("Your draft has changed");
});

it.each(["success", "failure"])("ignores task draft %s from the previous workspace", async outcome => {
  await act(async () => { render(<App />, host); });
  const board = await mocks.call();
  let finish!: () => void;
  mocks.call.mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = () => outcome === "success" ? resolve(board) : reject(new Error("Old workspace task error"));
  }));
  const draft = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Draft from my tasks"), "element");
  await act(() => draft.click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => { listeners.get("context")?.({ workspace: "local:two" }); });
  await act(async () => {
    const completed = must(host.querySelector("textarea"), "element");
    completed.value = "Second workspace draft";
    completed.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { finish(); });
  await vi.waitFor(() => expect(draft.disabled).toBe(false));
  expect(host.querySelector("textarea")?.value).toBe("Second workspace draft");
  expect(host.textContent).not.toContain("Old workspace task error");
  expect(host.textContent).not.toContain("Your draft has changed");
  expect(mocks.store.size).toBe(0);
});

it("ignores pulled draft sources that arrive after a workspace switch", async () => {
  await act(async () => { render(<App />, host); });
  const board = await mocks.call();
  let finish!: (value: typeof board) => void;
  mocks.call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const button = (text: string) => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === text), "element");
  await act(() => openMore());
  await act(() => menuItem("Pick what to include").click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));

  await act(() => { listeners.get("context")?.({ workspace: "local:two" }); });
  const completed = must(host.querySelector("textarea"), "element");
  await act(() => {
    completed.value = "New workspace draft";
    completed.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await act(async () => { finish({ ...board, tasks: [{ ...board.tasks[0], title: "Previous workspace source" }] }); });
  await vi.waitFor(() => expect(button("Draft from my tasks").disabled).toBe(false));
  expect(host.querySelector('[aria-label="Draft sources"]')).toBeNull();
  expect(host.textContent).not.toContain("Previous workspace source");
  expect(completed.value).toBe("New workspace draft");

  await act(() => openMore());
  await act(() => menuItem("Pick what to include").click());
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Draft sources"]')?.textContent).toContain("Done work"));
  expect(host.textContent).not.toContain("Previous workspace source");
  expect(completed.value).toBe("New workspace draft");
  expect(mocks.store.size).toBe(0);
});

it("keeps an explicitly chosen health when a task draft arrives late", async () => {
  await act(async () => { render(<App />, host); });
  const board = await mocks.call();
  let finish!: (value: typeof board) => void;
  mocks.call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const draft = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Draft from my tasks"), "element");
  await act(() => draft.click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  const health = must(host.querySelector("select"), "element");
  await act(async () => {
    health.value = "off_track";
    health.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => { finish(board); });
  await vi.waitFor(() => expect(draft.disabled).toBe(false));
  expect(host.querySelector("select")?.value).toBe("off_track");
  expect(host.querySelector("textarea")?.value).toBe("");
  expect(host.textContent).toContain("Your draft has changed");
  expect(mocks.store.size).toBe(0);
});

it.each(["unsupported", "invalid", "unconfirmed"])("keeps the draft when a local post is %s", async failure => {
  await act(async () => { render(<App />, host); });
  const field = host.querySelector("textarea");
  const submit = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in");
  if (!field || !submit) throw Error("Missing check-in controls");
  await act(() => {
    field.value = "Keep my draft";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (failure === "unsupported") mocks.beforeGet.mockRejectedValueOnce(new Error("Unsupported storage operation"));
  if (failure === "invalid") mocks.store.set(key({ workspace: "local:one" }, "updates"), null);
  if (failure === "unconfirmed") mocks.beforeSet.mockRejectedValueOnce(new Error("Connection lost"));
  await act(async () => { submit.click(); });
  await vi.waitFor(() => expect(submit.disabled).toBe(false));
  expect(field.value).toBe("Keep my draft");
  expect(host.textContent).not.toContain("Check-in posted.");
  expect(host.textContent).toContain({ unsupported: "Could not read check-in history", invalid: "history is invalid", unconfirmed: "Could not confirm" }[failure]);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(failure === "unconfirmed" ? 1 : 0);
});

it("keeps a newer draft after the previous check-in is posted", async () => {
  await act(async () => { render(<App />, host); });
  const write = (text: string) => act(async () => {
    const field = must(host.querySelector("textarea"), "element");
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await write("Previously submitted check-in");
  let finish!: () => void;
  mocks.beforeSet.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const post = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in"), "element");
  await act(() => post.click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  await write("Still writing the next check-in");
  await act(async () => { finish(); });
  await vi.waitFor(() => expect(post.disabled).toBe(false));
  expect(host.querySelector("textarea")?.value).toBe("Still writing the next check-in");
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
  expect([...mocks.store.values()]).toEqual([[expect.objectContaining({ body: expect.stringContaining("Previously submitted check-in") })]]);
  expect(host.textContent).toContain("Check-in posted.");
});

it("keeps a late post confirmation out of the next workspace", async () => {
  await act(async () => { render(<App />, host); });
  const write = (text: string) => act(async () => {
    const field = must(host.querySelector("textarea"), "element");
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await write("Original workspace post");
  let finish!: () => void;
  mocks.beforeSet.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const post = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in"), "element");
  await act(() => post.click());
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  await act(async () => { listeners.get("context")?.({ workspace: "local:two" }); });
  await write("New workspace check-in draft");
  await act(async () => { finish(); });
  await vi.waitFor(() => expect(post.disabled).toBe(false));
  expect(host.querySelector("textarea")?.value).toBe("New workspace check-in draft");
  expect(host.textContent).not.toContain("Original workspace post");
  expect(host.textContent).not.toContain("Check-in posted.");
  expect([...mocks.store.keys()]).toEqual(["checkin:local:local%3Aone::updates"]);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
});

it("keeps the posted check-in and newer draft when the snapshot is refused", async () => {
  let acknowledge!: () => void;
  mocks.portalRequest.mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path === "projects/project-a/updates") return { updates: [] };
    if (method === "POST" && path === "projects/project-a/updates") {
      await new Promise<void>(resolve => { acknowledge = resolve; });
      return { update: { id: "old-post", createdAt: 1, ...(body as { body: string; health: string }) } };
    }
    if (method === "POST" && path === "orgs/org-a/snapshots") throw new Error("Fixture refused the snapshot");
    throw new Error(`Unexpected mocked Portal request: ${method} ${path}`);
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.({ account: "fixture-a", org: "org-a", workspace: "workspace-a", project: "project-a" }); });
  const write = (text: string) => act(async () => {
    const field = must(host.querySelector("textarea"), "element");
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await write("Original shared check-in");
  await act(async () => { host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(); });
  const post = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in"), "element");
  await act(() => post.click());
  await vi.waitFor(() => expect(acknowledge).toBeTypeOf("function"));
  await write("Private newer check-in");
  await act(async () => { acknowledge(); });
  await vi.waitFor(() => expect(post.disabled).toBe(false));
  expect(host.querySelector("textarea")?.value).toBe("Private newer check-in");
  expect(host.textContent).toContain("Check-in posted, but the snapshot was not shared.");
  expect(host.querySelector(".entry")?.textContent).toContain("Original shared check-in");
  const posts = mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST");
  expect(posts).toEqual([
    ["fixture-a", "POST", "projects/project-a/updates", expect.objectContaining({ body: expect.stringContaining("Original shared check-in") })],
    ["fixture-a", "POST", "orgs/org-a/snapshots", expect.objectContaining({
      visibility: "org", workspaceId: "workspace-a", projectId: "project-a",
      content: expect.stringContaining("Original shared check-in"),
    })],
  ]);
  expect(JSON.stringify(posts)).not.toContain("Private newer check-in");
});

it("requires choosing the snapshot audience again after switching projects", async () => {
  mocks.portalRequest.mockResolvedValue({ updates: [] });
  await act(async () => { render(<App />, host); });
  const scope = { account: "fixture", org: "org", workspace: "workspace" };
  await act(async () => { listeners.get("context")?.({ ...scope, project: "first" }); });
  const checkbox = () => must(host.querySelector<HTMLInputElement>("input[type=checkbox]"), "element");
  await act(async () => { checkbox().click(); });
  expect(checkbox().checked).toBe(true);
  await act(async () => { listeners.get("context")?.({ ...scope, project: "second" }); });
  expect(checkbox().checked).toBe(false);
  expect(mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
});

it("does not share a release report without a confirmed board", async () => {
  const project = { account: "fixture", org: "org", workspace: "workspace", project: "release" };
  mocks.portalRequest.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "GET" && path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Fixture release" }] };
    if (method === "GET" && path.endsWith("/board")) throw new Error("Fixture board unavailable");
    throw new Error("Unexpected request");
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.(project); });
  const gates = must([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(el => el.textContent?.trim() === "Milestones"), "element");
  await act(async () => { gates.click(); });
  const capture = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Capture release snapshot");
  await vi.waitFor(() => expect(capture()?.disabled).toBe(true));
  expect(host.textContent).toContain("Readiness not confirmed");
  await act(async () => { capture()!.click(); });
  expect(mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
});

it("does not confirm release readiness from an incomplete task board", async () => {
  const project = { account: "fixture", org: "org", workspace: "workspace", project: "release" };
  let boardReads = 0;
  const task = { id: "qa", title: "QA passed", milestoneId: "m1", columnId: "done" };
  mocks.portalRequest.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "GET" && path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Fixture release" }] };
    if (method === "GET" && path.endsWith("/board")) {
      return { board: { columns: [{ id: "done" }] }, tasks: [++boardReads === 1 ? { ...task, title: undefined } : task] };
    }
    throw new Error("Unexpected request");
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.(project); });
  const control = (label: string) => must([...host.querySelectorAll<HTMLButtonElement>("button, [role=radio]")].find(el => el.textContent?.trim() === label), "element");
  await act(async () => { control("Milestones").click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("Portal returned an incomplete task board."));
  expect(host.textContent).toContain("Readiness not confirmed");
  expect(control("Capture release snapshot").disabled).toBe(true);
  await act(async () => { control("Retry milestones").click(); });
  await vi.waitFor(() => expect(control("Capture release snapshot").disabled).toBe(false));
  expect(boardReads).toBe(2);
  expect(mocks.portalRequest.mock.calls.every(([,method]) => method === "GET")).toBe(true);
});

it("captures one release snapshot for two rapid clicks", async () => {
  const project = { account: "fixture", org: "org", workspace: "workspace", project: "release" };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  mocks.portalRequest.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "GET" && path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Fixture release" }] };
    if (method === "GET" && path.endsWith("/board")) return { board: { columns: [{ id: "done" }] }, tasks: [] };
    if (method === "POST" && path === "orgs/org/snapshots") { await pending; return {}; }
    if (method === "POST" && path === "projects/release/updates") return {};
    throw new Error("Unexpected request");
  });
  const posts = () => mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST");
  await act(async () => { render(<App />, host); });
  await act(() => { listeners.get("context")?.(project); });
  const gates = must([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(el => el.textContent?.trim() === "Milestones"), "element");
  await act(() => gates.click());
  const capture = () => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Capture release snapshot"), "element");
  await vi.waitFor(() => expect(capture()?.disabled).toBe(false));
  await act(() => { capture().click(); capture().click(); });
  try {
    expect(posts()).toEqual([["fixture", "POST", "orgs/org/snapshots", expect.objectContaining({ projectId: "release", title: "Release · Fixture release" })]]);
    expect(capture().disabled).toBe(true);
  } finally { await act(() => release()); }
  await vi.waitFor(() => expect(capture().disabled).toBe(false));
  expect(posts().map(([, , path]) => path)).toEqual(["orgs/org/snapshots", "projects/release/updates"]);
});

it.each(["old control", "late receipt"] as const)("keeps release capture with the project that requested it: %s", async mode => {
  const first = { account: "fixture", org: "org", workspace: "workspace", project: "first" };
  const second = { ...first, project: "second" };
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  mocks.portalRequest.mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "GET" && path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Fixture release" }] };
    if (method === "GET" && path.endsWith("/board")) return { board: { columns: [{ id: "done" }] }, tasks: [] };
    if (method === "POST" && path.endsWith("/snapshots")) {
      if (mode === "late receipt" && (body as { projectId?: string }).projectId === "first") await held;
      return {};
    }
    if (method === "POST" && path.endsWith("/updates")) return {};
    throw new Error("Unexpected request");
  });
  const posts = () => mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST");
  const capture = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Capture release snapshot");
  await act(() => render(<App />, host));
  await act(() => { listeners.get("context")?.(first); });
  const gates = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(el => el.textContent?.trim() === "Milestones");
  if (!gates) throw new Error("Missing Milestones");
  await act(() => gates.click());
  await vi.waitFor(() => expect(capture()?.disabled).toBe(false));
  const old = capture();
  if (!old) throw new Error("Missing capture control");
  if (mode === "old control") {
    await act(() => { listeners.get("context")?.(second); old.click(); });
    expect(posts()).toEqual([]);
  } else {
    await act(() => old.click());
    expect(posts().map(([, , route]) => route)).toEqual(["orgs/org/snapshots"]);
    await act(() => { listeners.get("context")?.(second); });
    await act(async () => { finish(); await held; });
    expect(posts().map(([, , route]) => route)).toEqual(["orgs/org/snapshots"]);
    expect(host.textContent).not.toContain("Release snapshot captured.");
  }
  await vi.waitFor(() => expect(capture()?.disabled).toBe(false));
  await act(() => capture()?.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Release snapshot captured."));
  expect(posts().slice(-2)).toEqual([
    ["fixture", "POST", "orgs/org/snapshots", expect.objectContaining({ projectId: "second" })],
    ["fixture", "POST", "projects/second/updates", expect.objectContaining({ syncProjectHealth: false })],
  ]);
});

it.each(["project", "account"])("hides the old check-in feed immediately after switching %s", async kind => {
  const first = { account: "fixture-a", org: "org-a", workspace: "workspace-a", project: "project-a" };
  const second = kind === "project" ? { ...first, project: "project-b" } : { ...first, account: "fixture-b" };
  const stored = (id: string, body: string) => ({ updates: [{ id, body, createdAt: 100, health: "on_track", author: { name: id } }] });
  const old = stored("first-author", "Seen only in the first view");
  const newer = stored("second-author", "Current context check-in");
  let answerOld!: (value: typeof old) => void;
  let rejectNew!: (reason: Error) => void;
  let firstReads = 0;
  mocks.portalRequest.mockImplementation(async (account, method, path) => {
    if (method === "POST" && path.endsWith("/seen")) return {};
    if (account === first.account && path === "projects/project-a/updates") {
      if (++firstReads === 1) return old;
      return new Promise(resolve => { answerOld = resolve; });
    }
    if (account === second.account && path === `projects/${second.project}/updates`) {
      if (!rejectNew) return new Promise((_resolve, reject) => { rejectNew = reject; });
      return newer;
    }
    throw new Error("Unexpected fixture call");
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.(first); });
  await vi.waitFor(() => expect(host.querySelector("article")?.textContent).toContain("Seen only in the first view"));
  await act(async () => { listeners.get("context")?.({ ...first }); });
  expect(host.querySelector("article")?.textContent).toContain("Seen only in the first view");
  await act(async () => { listeners.get("portal.invalidate")?.({}); });
  await vi.waitFor(() => expect(answerOld).toBeTypeOf("function"));
  await act(async () => { listeners.get("context")?.(second); });
  await vi.waitFor(() => expect(rejectNew).toBeTypeOf("function"));
  expect(host.querySelector("article")).toBeNull();
  expect(host.textContent).toContain("Loading check-ins");
  await act(async () => { answerOld(old); rejectNew(new Error("Current project is offline")); });
  await vi.waitFor(() => expect(host.textContent).toContain("Current project is offline"));
  expect(host.querySelector("article")).toBeNull();
  await act(async () => { listeners.get("portal.invalidate")?.({}); });
  await vi.waitFor(() => expect(host.querySelector("article")?.textContent).toContain("Current context check-in"));
  expect(host.textContent).not.toContain("Seen only in the first view");
});

it("hands off the latest check-in draft and ignores the old button on workspace switch", async () => {
  await act(async () => render(<App />, host));
  const field = () => {
    const input = host.querySelector<HTMLTextAreaElement>("textarea");
    if (!input) throw new Error("Missing check-in input");
    return input;
  };
  const type = (text: string) => {
    const input = field();
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type("Old draft"));
  await act(() => openMore());
  const old = menuItem("Ask Agent to refine");
  await act(() => { type("Final draft"); old.click(); });
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    app: "dev.mini.agent",
    params: { prompt: "Refine this check-in while preserving its meaning:\n\n## Completed\nFinal draft\n\n## Up next\nNone\n\n## Blockers\nNone", send: false, source: "checkin" },
  }));
  mocks.openView.mockClear();
  await act(() => { listeners.get("context")?.({ workspace: "local:next" }); old.click(); });
  expect(mocks.openView).not.toHaveBeenCalled();
  await act(() => type("New workspace draft"));
  await act(() => openMore());
  await act(() => menuItem("Ask Agent to refine").click());
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    params: expect.objectContaining({ prompt: expect.stringContaining("New workspace draft"), send: false }),
  }));
});

it("does not post or hand unfinished Check-in text to Agent", async () => {
  await act(() => render(<App />, host));
  const draft = host.querySelector<HTMLTextAreaElement>("textarea");
  const button = (label: string) => {
    const found = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  };
  if (!draft) throw new Error("Missing Check-in draft");
  await act(() => {
    draft.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    draft.value = "ka";
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => openMore());
  await act(() => {
    menuItem("Ask Agent to refine").click();
    button("Post check-in").click();
  });
  await act(() => openMore());
  expect(mocks.openView).not.toHaveBeenCalled();
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  await act(() => {
    draft.value = "確認";
    draft.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(mocks.beforeSet).not.toHaveBeenCalled();
    menuItem("Ask Agent to refine").click();
    button("Post check-in").click(); button("Post check-in").click();
  });
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    params: expect.objectContaining({ send: false, prompt: expect.stringContaining("確認") }),
  }));
  await vi.waitFor(() => expect(mocks.beforeSet).toHaveBeenCalledTimes(1));
  expect([...mocks.store.values()]).toEqual([[expect.objectContaining({ body: expect.stringContaining("確認") })]]);
});

it("adds a release sign-off only after its name is finished", async () => {
  const workspace = { workspace: "local:one" };
  const signs = key(workspace, "signoffs:release");
  mocks.store.set(key(workspace, "milestones"), [{ id: "release", title: "Launch" }]);
  await act(() => render(<App />, host));
  const find = (name: string) => [...host.querySelectorAll<HTMLElement>("button, [role=radio]")].find(b => b.textContent?.trim() === name) as HTMLElement;
  await act(() => find("Milestones").click());
  await vi.waitFor(() => expect(find("Add sign-off")).toBeDefined());
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]');
  if (!field) throw new Error("Missing sign-off name field");
  const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => type("Earlier title"));
  await vi.waitFor(() => expect((find("Add sign-off") as HTMLButtonElement).disabled).toBe(false));
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    type("ka");
    find("Add sign-off").click();
  });
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  await act(() => {
    field.value = "確認";
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(mocks.beforeSet).not.toHaveBeenCalled();
    find("Add sign-off").click(); find("Add sign-off").click();
  });
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
  expect(mocks.store.get(signs)).toEqual([expect.objectContaining({ title: "確認", reviewedAt: null })]);
});

it("waits for the release sign-off to be saved before capturing it for the team", async () => {
  const project = { account: "fixture", org: "org", workspace: "workspace", project: "release" };
  const signs = key(project, "signoffs:m1");
  mocks.store.set(signs, [{ id: "qa", title: "QA smoke", reviewedAt: null }]);
  let finish = () => {};
  const held = new Promise<void>(resolve => { finish = resolve; });
  mocks.beforeSet.mockImplementationOnce(() => held);
  mocks.portalRequest.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === "me") return { user: { name: "Fixture reviewer" } };
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "GET" && path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Fixture release" }] };
    if (method === "GET" && path.endsWith("/board")) return { board: { columns: [{ id: "done" }] }, tasks: [] };
    if (method === "POST") return {};
    throw new Error(`Unexpected request: ${path}`);
  });
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text);
  const snapshots = () => mocks.portalRequest.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/snapshots"));
  try {
    await act(() => render(<App />, host));
    await act(() => listeners.get("context")?.(project));
    const gates = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(el => el.textContent?.trim() === "Milestones");
    if (!gates) throw new Error("Missing Milestones");
    await act(() => gates.click());
    await vi.waitFor(() => expect(button("Capture release snapshot")?.disabled).toBe(false));
    const capture = button("Capture release snapshot");
    const check = host.querySelector<HTMLInputElement>(".signoff input");
    if (!capture || !check) throw new Error("Missing sign-off capture controls");
    await act(() => { check.click(); capture.click(); });
    await vi.waitFor(() => expect(mocks.beforeSet).toHaveBeenCalled());
    expect(snapshots()).toEqual([]);
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Reviewed by Fixture reviewer");
      expect(button("Capture release snapshot")?.disabled).toBe(false);
    });
    await act(() => button("Capture release snapshot")?.click());
    expect(snapshots()).toEqual([["fixture", "POST", "orgs/org/snapshots", expect.objectContaining({
      content: expect.stringContaining("QA smoke (reviewed by Fixture reviewer)"),
    })]]);
  } finally { finish(); }
});

it("does not capture the previous release readiness when the Board has just requested refresh", async () => {
  const project = { account: "fixture", org: "org", workspace: "workspace", project: "release" };
  let finish = () => {};
  const held = new Promise<void>(resolve => { finish = resolve; });
  let refresh = false, boardReads = 0;
  mocks.portalRequest.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "GET" && path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Fixture release" }] };
    if (method === "GET" && path.endsWith("/board")) {
      boardReads++;
      const changed = refresh;
      if (changed) await held;
      return { board: { columns: [{ id: "todo" }, { id: "done" }] },
        tasks: [{ id: "qa", title: "QA smoke", milestoneId: "m1", columnId: changed ? "todo" : "done", blocked: changed }] };
    }
    if (method === "POST") return {};
    throw new Error(`Unexpected request: ${path}`);
  });
  const capture = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Capture release snapshot");
  const snapshots = () => mocks.portalRequest.mock.calls.filter(([, method, path]) => method === "POST" && path.endsWith("/snapshots"));
  try {
    await act(() => render(<App />, host));
    await act(() => listeners.get("context")?.(project));
    const gates = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(el => el.textContent?.trim() === "Milestones");
    if (!gates) throw new Error("Missing Milestones");
    await act(() => gates.click());
    await vi.waitFor(() => expect(capture()?.disabled).toBe(false));
    const old = capture();
    if (!old) throw new Error("Missing Capture");
    refresh = true;
    await act(() => { listeners.get("portal.invalidate")?.({}); old.click(); });
    await vi.waitFor(() => expect(boardReads).toBe(2));
    expect(snapshots()).toEqual([]);
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(capture()?.disabled).toBe(false));
    await act(() => capture()?.click());
    expect(snapshots()).toEqual([["fixture", "POST", "orgs/org/snapshots", expect.objectContaining({
      content: expect.stringContaining("Not ready\n0 / 1 tasks complete\n1 blocked tasks"),
    })]]);
  } finally { finish(); }
});

it("preserves existing local milestones when their list cannot be read", async () => {
  const milestonesKey = key({ workspace: "local:one" }, "milestones");
  const existing = { id: "release", title: "Existing launch" };
  mocks.store.set(milestonesKey, [existing]);
  mocks.beforeGet.mockImplementation(async asked => {
    if (asked === milestonesKey) throw new Error("Milestones read failed");
  });
  await act(async () => { render(<App />, host); });
  const gates = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones");
  if (!gates) throw new Error("Missing Milestones control");
  await act(() => gates.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Milestones read failed"));
  const field = host.querySelector<HTMLInputElement>("input");
  const add = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add milestone");
  if (!field || !add) throw new Error("Missing milestone controls");
  await act(() => {
    field.value = "Follow-up launch";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => add.click());
  expect(mocks.store.get(milestonesKey)).toEqual([existing]);
  expect(field.value).toBe("Follow-up launch");

  mocks.beforeGet.mockResolvedValue(undefined);
  await act(() => listeners.get("visibility")?.(true));
  await vi.waitFor(() => expect(add.disabled).toBe(false));
  await act(() => add.click());
  await vi.waitFor(() => expect(mocks.store.get(milestonesKey)).toEqual([existing, expect.objectContaining({ title: "Follow-up launch" })]));
});

const localMilestoneKey = key({ workspace: "local:one" }, "milestones");
async function milestoneForm(root: HTMLElement, title: string) {
  await act(async () => { render(<App />, root); });
  const gates = root.querySelector<HTMLElement>('.viewbar [aria-label="Milestones"]')
    ?? [...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones");
  if (!gates) throw new Error("Missing milestones");
  await act(() => gates.click());
  const field = [...root.querySelectorAll<HTMLInputElement>("input")].find(control => control.getAttribute("type") !== "checkbox");
  const add = [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Add milestone");
  if (!field || !add) throw new Error("Missing milestone form");
  await act(() => { field.value = title; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(add.disabled).toBe(false));
  return { add, field };
}

it("keeps exact milestones independently added in two Check-ins windows", async () => {
  const peer = document.createElement("div");
  document.body.append(peer);
  mocks.store.set(localMilestoneKey, [{ id: "base", title: "Existing" }]);
  try {
    const a = await milestoneForm(host, "Window A"), b = await milestoneForm(peer, "Window B");
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    mocks.beforeSet.mockImplementationOnce(() => held).mockImplementationOnce(() => held);
    try {
      await act(() => { a.add.click(); b.add.click(); });
      await vi.waitFor(() => expect(mocks.beforeSet).toHaveBeenCalledTimes(2));
    } finally { await act(async () => { release(); await held; }); }
    await vi.waitFor(() => { expect(a.field.value).toBe(""); expect(b.field.value).toBe(""); });
    const observed = mocks.store.get(localMilestoneKey) as { id: string; title: string }[];
    expect(observed.map(m => m.title).sort()).toEqual(["Existing", "Window A", "Window B"]);
    expect(new Set(observed.map(m => m.id)).size).toBe(3);
  } finally { await act(() => { render(null, peer); }); peer.remove(); }
});

it("keeps a local milestone draft when the write reply is lost and checks the same ID on deliberate retry", async () => {
  const { add, field } = await milestoneForm(host, "Lost reply fixture");
  mocks.afterMilestoneSet.mockImplementationOnce(() => { throw Error("Lost write response"); });
  await act(async () => { add.click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("Mini could not confirm the milestone"));
  const wrote = mocks.store.get(localMilestoneKey);
  expect(wrote).toEqual([{ id: expect.any(String), title: "Lost reply fixture" }]);
  expect(field.value).toBe("Lost reply fixture");
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
  await act(async () => { add.click(); });
  await vi.waitFor(() => expect(field.value).toBe(""));
  expect(mocks.store.get(localMilestoneKey)).toEqual(wrote);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
});

it.each(["unavailable", "malformed"])("leaves a local milestone draft alone when safe storage is %s", async (reason) => {
  const { add, field } = await milestoneForm(host, "Still my draft");
  if (reason === "unavailable") mocks.beforeGet.mockRejectedValueOnce(new Error("getMany unavailable"));
  else mocks.store.set(localMilestoneKey, { invalid: true });
  await act(async () => { add.click(); });
  await vi.waitFor(() => expect(host.textContent).toContain(reason === "unavailable" ? "could not safely read local milestones" : "saved milestone list is invalid"));
  expect(field.value).toBe("Still my draft");
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  expect(mocks.store.get(localMilestoneKey)).toEqual(reason === "unavailable" ? undefined : { invalid: true });
});

it("keeps a confirmed check-in visible when an earlier feed refresh returns", async () => {
  let release!: () => void;
  let hold = false;
  mocks.portalRequest.mockImplementation(async (_account, method, path, body) => {
    if (method === "GET" && path === "projects/project-a/updates") {
      if (hold) await new Promise<void>(resolve => { release = resolve; });
      return { updates: [] };
    }
    if (method === "POST" && path === "projects/project-a/updates") {
      return { update: { id: "sent", createdAt: 10, ...(body as object) } };
    }
    throw Error(`Unexpected mocked Portal request: ${method} ${path}`);
  });
  await act(async () => { render(<App />, host); });
  await act(async () => listeners.get("context")?.({ account:"fixture-a", org:"org-a", workspace:"workspace-a", project:"project-a" }));
  await vi.waitFor(() => expect(host.textContent).toContain("No check-ins yet"));
  hold = true;
  await act(async () => listeners.get("portal.invalidate")?.({}));
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  const field = must(host.querySelector("textarea"), "element");
  await act(() => {
    field.value = "Confirmed later than the list";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in")?.click();
  });
  await vi.waitFor(() => expect(host.querySelector(".entry")?.textContent).toContain("Confirmed later than the list"));
  await act(async () => { release(); await new Promise(r => setTimeout(r, 10)); });
  expect(host.querySelector(".entry")?.textContent).toContain("Confirmed later than the list");
  expect(host.textContent).toContain("Check-in posted.");
  expect(mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
});

it("does not let a feed refresh erase or replace an unrelated post refusal", async () => {
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("No check-ins yet"));
  const field = must(host.querySelector("textarea"), "element");
  const post = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in"), "element");
  mocks.beforeSet.mockRejectedValueOnce(new Error("Submission confirmation lost"));
  await act(() => {
    field.value = "My unsent check-in";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    post.click();
  });
  await vi.waitFor(() => expect(host.textContent).toContain("Could not confirm the check-in."));
  const invalidate = () => listeners.get("portal.invalidate")?.({});
  const drain = async () => { await act(async () => { invalidate(); await new Promise(r => setTimeout(r, 10)); }); };
  await drain();
  expect(host.textContent).toContain("Could not confirm the check-in.");
  expect(field.value).toBe("My unsent check-in");

  mocks.beforeGet.mockRejectedValueOnce(new Error("Recent history temporarily offline"));
  await drain();
  expect(host.textContent).toContain("Could not confirm the check-in.");
  expect(host.textContent).toContain("Recent history temporarily offline");
  expect(host.textContent).not.toContain("No check-ins yet");
  await drain();
  expect(host.textContent).not.toContain("Recent history temporarily offline");
  expect(host.textContent).toContain("Could not confirm the check-in.");
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
});

it("keeps an unsent sign-off item in its original milestone when switching", async () => {
  const scope = { workspace: "local:one" };
  mocks.store.set(key(scope, "milestones"), [{ id:"release-a", title:"Release A" }, { id:"release-b", title:"Release B" }]);
  await act(async () => { render(<App />, host); });
  const gates = must([...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "element");
  await act(() => gates.click());
  const field = () => host.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]')!;
  await vi.waitFor(() => expect(field()).not.toBeNull());
  const milestone = () => [...host.querySelectorAll("select")].find(s => [...s.options].some(o => o.value === "release-a"))!;
  const add = () => must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add sign-off"), "element");
  const edit = (value: string) => { field().value = value; field().dispatchEvent(new Event("input", { bubbles: true })); };
  const select = (value: string) => { milestone().value = value; milestone().dispatchEvent(new Event("change", { bubbles: true })); };
  await act(() => edit("Private notes for Release A"));
  await vi.waitFor(() => expect(add().disabled).toBe(false));
  await act(() => { select("release-b"); add().click(); });
  await vi.waitFor(() => expect(milestone().value).toBe("release-b"));
  expect(field().value).toBe("");
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  await act(() => edit("Private notes for Release B"));
  await act(() => select("release-a"));
  expect(field().value).toBe("Private notes for Release A");
  await act(() => select("release-b"));
  expect(field().value).toBe("Private notes for Release B");
  const other = { workspace: "local:two" };
  mocks.store.set(key(other, "milestones"), [{ id:"release-b", title:"Same milestone ID in another workspace" }]);
  await act(async () => listeners.get("context")?.(other));
  await vi.waitFor(() => expect(milestone()?.value === "release-b" || host.textContent?.includes("Same milestone ID in another workspace")).toBe(true));
  await vi.waitFor(() => expect(field()).not.toBeNull());
  expect(field().value).toBe("");
  expect(mocks.beforeSet).not.toHaveBeenCalled();
});

it("restores a local milestone draft only in its workspace and rechecks the original lost reply", async () => {
  const { field, add } = await milestoneForm(host, "Private Release A title");
  mocks.afterMilestoneSet.mockImplementationOnce(() => { throw Error("Lost write response"); });
  await act(() => add.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Mini could not confirm the milestone"));
  const saved = mocks.store.get(localMilestoneKey);
  expect(saved).toEqual([{ id: expect.any(String), title: "Private Release A title" }]);
  expect(field.value).toBe("Private Release A title");
  const other = { workspace: "local:two" };
  const otherKey = key(other, "milestones");
  mocks.store.set(otherKey, [{ id:"other", title:"Release B marker" }]);
  await act(async () => listeners.get("context")?.(other));
  await vi.waitFor(() => expect(host.textContent).toContain("Release B marker"));
  expect(field.value).toBe("");
  expect(add.disabled).toBe(true);
  await act(() => { field.value = "Another private draft"; field.dispatchEvent(new Event("input", { bubbles:true })); });
  await act(async () => listeners.get("context")?.({ workspace: "local:one" }));
  await vi.waitFor(() => expect(field.value).toBe("Private Release A title"));
  await vi.waitFor(() => expect(add.disabled).toBe(false));
  await act(() => add.click());
  await vi.waitFor(() => expect(field.value).toBe(""));
  expect(mocks.store.get(localMilestoneKey)).toEqual(saved);
  expect(mocks.store.get(otherKey)).toEqual([{ id:"other", title:"Release B marker" }]);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
});

it("does not create a second local milestone when checking a lost reply after switching away and back", async () => {
  const { field, add } = await milestoneForm(host, "Unconfirmed release title");
  mocks.afterMilestoneSet.mockImplementationOnce(() => { throw Error("Lost write response"); });
  await act(() => add.click());
  await vi.waitFor(() => expect(host.textContent).toContain("Mini could not confirm the milestone"));
  const saved = structuredClone(mocks.store.get(localMilestoneKey));
  await act(async () => listeners.get("context")?.({ workspace:"local:two" }));
  await act(async () => listeners.get("context")?.({ workspace:"local:one" }));
  await vi.waitFor(() => expect(add.disabled).toBe(false));
  await act(() => add.click());
  await vi.waitFor(() => expect(field.value).toBe(""));
  expect(mocks.store.get(localMilestoneKey)).toEqual(saved);
  expect(mocks.beforeSet).toHaveBeenCalledTimes(1);
});

it("retries an incomplete team check-in list without showing or marking partial rows", async () => {
  const scope = { account: "fixture", org: "org", workspace: "workspace", project: "project" };
  const row = { id: "existing", body: "Previously recorded team update", createdAt: 100, health: "on_track" };
  let reads = 0;
  mocks.portalRequest.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path === "projects/project/updates") {
      return ++reads === 1 ? { updates: [row, { ...row, id: "incomplete", body: undefined }] } : { updates: [row] };
    }
    if (method === "POST" && path.endsWith("/seen")) return {};
    throw new Error("Unexpected fixture call");
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.(scope); });
  await vi.waitFor(() => expect(host.textContent).toContain("Portal returned an incomplete check-in list."));
  expect(host.querySelector("article")).toBeNull();
  expect(host.textContent).not.toContain("No check-ins yet");
  expect(mocks.portalRequest.mock.calls.filter(([,method]) => method === "POST")).toEqual([]);
  const field = must(host.querySelector("textarea"), "element");
  await act(() => { field.value = "Unsent team draft"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const retry = must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry recent check-ins"), "element");
  await act(async () => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(host.querySelector("article")?.textContent).toContain(row.body));
  expect(field.value).toBe("Unsent team draft");
  expect(reads).toBe(2);
  expect(mocks.portalRequest.mock.calls.filter(([,method]) => method === "POST")).toEqual([
    ["fixture", "POST", "project-updates/existing/seen", {}],
  ]);
});

it("retries recent check-ins in place without replacing a private draft or posting", async () => {
  mocks.beforeGet.mockRejectedValueOnce(new Error("Recent check-ins temporarily unavailable"));
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("Recent check-ins temporarily unavailable"));
  const field = must(host.querySelector("textarea"), "element");
  await act(() => { field.value = "Unsent draft stays here"; field.dispatchEvent(new Event("input", { bubbles:true })); });
  const retry = [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Retry recent check-ins");
  expect(retry).toBeDefined();
  mocks.store.set(key({ workspace: "local:one" }, "updates"), [{ id:"fixture", title:"Recovered update", body:"Previously recorded check-in", health:"on_track", createdAt:100 }]);
  const initial = mocks.beforeGet.mock.calls.length;
  await act(async () => { retry?.click(); retry?.click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("Previously recorded check-in"));
  expect(mocks.beforeGet.mock.calls.length - initial).toBe(1);
  expect(field.value).toBe("Unsent draft stays here");
  expect(host.textContent).not.toContain("Recent check-ins temporarily unavailable");
  expect(mocks.beforeSet).not.toHaveBeenCalled();
  expect(mocks.portalRequest).not.toHaveBeenCalled();
});

it("adds a local release milestone only after its title is fully composed", async () => {
  const { field, add } = await milestoneForm(host, "設");
  const event = (name: string) => field.dispatchEvent(new CompositionEvent(name, { bubbles: true }));
  await act(() => { event("compositionstart"); add.click(); });
  expect(mocks.afterMilestoneSet).not.toHaveBeenCalled();
  expect(mocks.store.get(localMilestoneKey)).toBeUndefined();
  expect(add.disabled).toBe(true);

  await act(() => {
    field.value = "設計レビュー";
    event("compositionend");
  });
  expect(mocks.afterMilestoneSet).not.toHaveBeenCalled();
  await act(() => { add.click(); add.click(); });
  await vi.waitFor(() => expect(mocks.store.get(localMilestoneKey)).toEqual([expect.objectContaining({ title: "設計レビュー" })]));
  expect(mocks.afterMilestoneSet).toHaveBeenCalledOnce();
});

it("confirms that each signed-in reader sees an update without replaying a neighboring receipt", async () => {
  const first = { account: "reader-a", org: "org", workspace: "room", project: "release" };
  const second = { ...first, account: "reader-b" };
  let loseFirst!: (reason: Error) => void;
  const firstReply = new Promise((_resolve, reject) => { loseFirst = reject; });
  mocks.portalRequest.mockImplementation(async (account, method, path) => {
    if (method === "GET" && path === "projects/release/updates") {
      return { updates: [{ id: "shared-update", body: "Shared release update", createdAt: 100, health: "on_track", author: { name: "Owner" } }] };
    }
    if (method === "POST" && path === "project-updates/shared-update/seen") return account === first.account ? firstReply : {};
    throw new Error("Unexpected fixture call");
  });
  const seen = () => mocks.portalRequest.mock.calls.filter(([, method]) => method === "POST");
  try {
    await act(() => render(<App />, host));
    await act(() => { listeners.get("context")?.(first); });
    await vi.waitFor(() => expect(seen()).toEqual([[first.account, "POST", "project-updates/shared-update/seen", {}]]));
    await act(() => { listeners.get("context")?.(second); });
    await vi.waitFor(() => expect(seen()).toEqual([
      [first.account, "POST", "project-updates/shared-update/seen", {}],
      [second.account, "POST", "project-updates/shared-update/seen", {}],
    ]));
    await act(async () => { loseFirst(new Error("Prior receipt unavailable")); await firstReply.catch(() => {}); });
    const before = mocks.portalRequest.mock.calls.filter(([, method]) => method === "GET").length;
    await act(() => { listeners.get("portal.invalidate")?.({}); });
    await vi.waitFor(() => expect(mocks.portalRequest.mock.calls.filter(([, method]) => method === "GET")).toHaveLength(before + 1));
    expect(seen()).toHaveLength(2);
    expect(host.textContent).toContain("Shared release update");
  } finally { loseFirst(new Error("End fixture")); }
});

it("composer More menu reaches every drafting helper", async () => {
  await act(async () => { render(<App />, host); });
  const labels = () => [...document.querySelectorAll('[role="menuitem"]')].map(b => b.textContent?.trim());
  expect([...host.querySelectorAll("button")].some(b => b.textContent?.trim() === "Pull from sources")).toBe(false);
  await act(() => openMore());
  expect(labels()).toContain("Pick what to include");
  expect(labels()).not.toContain("Ask Agent to refine");
  await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  render(null, host);
  await act(async () => { render(<App />, host); });
  const completed = host.querySelector("textarea")!;
  await act(() => {
    completed.value = "Shipped the picker";
    completed.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => openMore());
  expect(labels()).toEqual(expect.arrayContaining(["Pick what to include", "Ask Agent to refine"]));
  await act(() => menuItem("Ask Agent to refine").click());
  expect(mocks.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", params: expect.objectContaining({ prompt: expect.stringContaining("Shipped the picker") }) }));
});

it("local milestone add lives in a fold once a milestone exists", async () => {
  const view = (name: string) => [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === name)!;
  const add = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Add milestone");
  await act(async () => { render(<App />, host); });
  await act(() => view("Milestones").click());
  await vi.waitFor(() => expect(host.textContent).toContain("No active milestones"));
  expect(add()?.className).toContain("primary");
  render(null, host);

  mocks.store.set(key({ workspace: "local:one" }, "milestones"), [{ id: "release", title: "Launch" }]);
  await act(async () => { render(<App />, host); });
  await act(() => view("Milestones").click());
  await vi.waitFor(() => expect(host.querySelector<HTMLSelectElement>("select")?.value).toBe("release"));
  const fold = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')].find(b => b.textContent?.includes("Add a milestone"));
  expect(fold).toBeDefined();
  await act(() => fold!.click());
  expect(fold!.getAttribute("aria-expanded")).toBe("true");
  expect(add()?.className).not.toContain("primary");
  const label = [...host.querySelectorAll<HTMLLabelElement>("label[for]")].find(l => l.textContent?.trim() === "Name")!;
  const field = host.querySelector<HTMLInputElement>(`[id="${label.htmlFor}"]`)!;
  await act(() => { field.value = "Beta"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { add()!.click(); });
  await vi.waitFor(() => expect(mocks.store.get(key({ workspace: "local:one" }, "milestones"))).toEqual([{ id: "release", title: "Launch" }, expect.objectContaining({ title: "Beta" })]));
});

it("sign-off remove is an icon button with the old name, and only non-zero counts show", async () => {
  const scope = { workspace: "local:one" };
  const signs = key(scope, "signoffs:release");
  mocks.store.set(key(scope, "milestones"), [{ id: "release", title: "Launch" }]);
  mocks.store.set(signs, [{ id: "qa", title: "Checked on a phone", reviewedAt: null }]);
  await act(async () => { render(<App />, host); });
  const gates = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones")!;
  await act(() => gates.click());
  await vi.waitFor(() => expect(host.querySelector('button[aria-label="Remove Checked on a phone"]')).not.toBeNull());
  expect(host.textContent).toContain("1 / 1 tasks complete");
  expect(host.textContent).not.toContain("blocked tasks");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Remove Checked on a phone"]')!.click(); });
  await vi.waitFor(() => expect(host.querySelector('button[aria-label="Remove Checked on a phone"]')).toBeNull());
  expect(mocks.store.get(signs)).toEqual([]);
  render(null, host);

  const original = mocks.call.getMockImplementation()!;
  const stuck = { id: "2", title: "Stuck work", columnId: "todo", column: "todo", blocked: true };
  mocks.call.mockImplementation(async () => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ ...stuck, updatedAt: 1 }] }));
  try {
    await act(async () => { render(<App />, host); });
    const again = [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones")!;
    await act(() => again.click());
    await vi.waitFor(() => expect(host.textContent).toContain("1 blocked task"));
    expect(host.textContent).not.toContain("1 blocked tasks");
  } finally { mocks.call.mockImplementation(original); }
});

it("switching views clears the previous view's message", async () => {
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("No check-ins yet"));
  const field = host.querySelector("textarea")!;
  mocks.beforeSet.mockRejectedValueOnce(new Error("Submission confirmation lost"));
  await act(() => {
    field.value = "Will fail";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in")!.click();
  });
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm the check-in."));
  const view = (name: string) => [...host.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === name)!;
  await act(() => view("Milestones").click());
  expect(host.textContent).not.toContain("Could not confirm the check-in.");
  await act(() => view("Check-ins").click());
  // Nor does it come back with the view it was about.
  expect(host.querySelectorAll('[aria-live="polite"]').length).toBeLessThanOrEqual(1);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("marks only off-track and at-risk check-ins with a pill", async () => {
  mocks.store.set(key({ workspace: "local:one" }, "updates"), [
    { id: "a", health: "on_track", title: "Calm week", body: "Fine", createdAt: 2 },
    { id: "b", health: "at_risk", title: "Shaky week", body: "Hmm", createdAt: 1 },
  ]);
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelectorAll("article")).toHaveLength(2));
  const [calm, shaky] = [...host.querySelectorAll("article")];
  expect(calm.innerHTML).not.toContain("--r-pill");
  expect(calm.querySelector(".sr-only")?.textContent).toBe("On track");
  expect(shaky.textContent).toMatch(/at risk/i);
  expect(shaky.innerHTML).toContain("--r-pill");
});

it("shows how many days in a row someone has checked in", async () => {
  const day = 24 * 3_600_000, now = Date.now();
  mocks.store.set(key({ workspace: "local:one" }, "updates"), [0, 1, 2].map(n => ({ id: `d${n}`, body: `Day ${n}`, health: "on_track", createdAt: now - n * day })));
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("Day 2"));
  expect(host.querySelector(".streak")?.textContent).toBe("3 days in a row");
});

it("draws the first of a long history, and searches and counts all of it", async () => {
  mocks.store.set(key({ workspace: "local:one" }, "updates"), Array.from({ length: 200 }, (_, n) => ({ id: `l${n}`, body: `Entry number ${n}.`, health: n === 180 ? "at_risk" : "on_track", createdAt: 10_000 - n })));
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.querySelectorAll("article.entry")).toHaveLength(20));
  const chip = must([...host.querySelectorAll("button")].find(b => b.textContent?.startsWith("On track")), "health chip");
  expect(chip.textContent).toContain("199");
  const input = must(host.querySelector<HTMLInputElement>('input[aria-label="Search check-ins"]'), "search box");
  await act(() => { input.value = "number 180."; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect([...host.querySelectorAll("article.entry")].map(a => a.getAttribute("data-row"))).toEqual(["l180"]);
});
it("searches past check-ins, with / to jump to the search box", async () => {
  mocks.store.set(key({ workspace: "local:one" }, "updates"), ["Shipped login", "Fixed search", "Wrote docs", "Planned launch"].map((body, n) => ({ id: `s${n}`, body, health: "on_track", createdAt: 100 + n })));
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("Planned launch"));
  const input = must(host.querySelector<HTMLInputElement>('input[aria-label="Search check-ins"]'), "search box");
  await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(input);
  await act(() => { input.value = "login"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.textContent).toContain("Shipped login");
  expect(host.textContent).not.toContain("Wrote docs");
  await act(() => { input.value = "nothing here"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.textContent).toContain("No check-ins match");
  await act(() => { must([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Clear search"), "clear").click(); });
  expect(host.textContent).toContain("Wrote docs");
});

it("an empty feed says so in one line, and the form above it is the one place to start", async () => {
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("No check-ins yet"));
  expect([...host.querySelectorAll("button")].filter(b => /first check-in|Post check-in/.test(b.textContent ?? "")).map(b => b.textContent?.trim())).toEqual(["Post check-in"]);
});

it("opens the check-in it was sent from again, and says when that one is gone", async () => {
  mocks.store.set(key({ workspace: "local:one" }, "updates"), [{ id: "c2", body: "Second", health: "on_track", createdAt: 200 }, { id: "c1", body: "Shipped login", health: "on_track", createdAt: 100 }]);
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("Shipped login"));
  await act(async () => { must(listeners.get("command"), "command")({ name: "view.params", args: { update: "c1" } }); });
  await vi.waitFor(() => expect(host.querySelector(".entry-marked")?.textContent).toContain("Shipped login"));
  await act(async () => { must(listeners.get("command"), "command")({ name: "view.params", args: { update: "gone" } }); });
  await vi.waitFor(() => expect(host.textContent).toContain("That check-in is not in this list any more."));
});

it("copies a past check-in as text", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  mocks.store.set(key({ workspace: "local:one" }, "updates"), [{ id: "c1", body: "Shipped login", health: "on_track", createdAt: 100 }]);
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("Shipped login"));
  await act(async () => { must(host.querySelector<HTMLButtonElement>('[aria-label="More for this check-in"]'), "more").click(); });
  await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Copy as text"), "copy").click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("Check-in copied."));
  expect(writeText).toHaveBeenCalledWith("Shipped login");
});

it("shows a worked example in the empty boxes until the first check-in, never as part of the draft, and says who will see a post", async () => {
  await act(async () => { render(<App />, host); });
  await vi.waitFor(() => expect(host.textContent).toContain("No check-ins yet"));
  const button = (s: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === s);
  const boxes = () => [...host.querySelectorAll("textarea")];
  expect(host.textContent).toContain("Only you can see what you post here.");
  expect(boxes()[0]?.placeholder).toBe("What you finished since your last check-in");
  await act(async () => { must(button("See an example"), "the example").click(); });
  expect(boxes().map(b => b.value)).toEqual(["", "", ""]);
  expect(boxes()[0]?.placeholder).toContain("Sent the budget draft");
  expect(host.textContent).toContain("it is never posted");
  // The person's own words stand in the place of the example, and only they are posted.
  await act(async () => { const b = must(boxes()[0], "Completed"); b.value = "Wrote the plan"; b.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { must(button("Post check-in"), "Post").click(); });
  await vi.waitFor(() => expect(host.textContent).not.toContain("No check-ins yet"));
  expect(JSON.stringify([...mocks.store.values()])).not.toContain("budget draft");
  expect(button("See an example")).toBeUndefined();
  expect(button("Hide the example")).toBeUndefined();
  expect(host.textContent).not.toContain("Only you can see what you post here.");
  expect(boxes()[1]?.placeholder).toBe("What you will work on next");
});

it("reads a project's earlier check-ins when asked, and says so when there are more than it can show", async () => {
  const post = (i: number) => ({ id: `u${i}`, health: "on_track", body: `### Completed\nStep ${i}`, createdAt: 1_760_000_000_000 - i * 60_000, author: { id: "u_1", name: "Ben" } });
  const all = Array.from({ length: 300 }, (_, i) => post(i));
  let seen = 0;
  mocks.portalRequest.mockImplementation(async (_account, method, path: string) => {
    if (method === "GET" && path.includes("/updates")) return { updates: all.slice(0, Number(path.match(/limit=(\d+)/)?.[1] ?? 50)) };
    if (method === "POST" && path.endsWith("/seen")) { seen++; return {}; }
    throw new Error("Unexpected request");
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.({ account: "fixture", org: "org", workspace: "workspace", project: "long" }); });
  const box = () => must(host.querySelector<HTMLInputElement>('[aria-label="Search check-ins"]'), "search");
  await vi.waitFor(() => expect(host.querySelector(".entry")).toBeTruthy());
  const search = async (words: string) => { await act(async () => { box().value = words; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
  await search("Step 120");
  expect(host.textContent).toContain("No check-ins match");
  expect(host.textContent).toContain("The newest 50 check-ins were searched.");
  await act(async () => { [...host.querySelectorAll("button")].find(b => b.textContent === "Search earlier ones too")?.click(); });
  await vi.waitFor(() => expect(host.querySelector(".entry")?.textContent).toContain("Step 120"));
  expect(host.textContent).toContain("The newest 200 check-ins were searched. Older ones are still in the project.");
  expect(seen).toBe(50); // only what is met first counts as seen
});

it("stays where the person is when earlier check-ins are read", async () => {
  const all = Array.from({ length: 300 }, (_, i) => ({ id: `u${i}`, health: "on_track", body: `### Completed\nStep ${i}.`, createdAt: 1_760_000_000_000 - i * 60_000, author: { id: "u_1", name: "Ben" } }));
  mocks.portalRequest.mockImplementation(async (_account, method, path: string) => {
    if (method === "GET" && path.includes("/updates")) return { updates: all.slice(0, Number(path.match(/limit=(\d+)/)?.[1] ?? 50)) };
    if (method === "POST" && path.endsWith("/seen")) return {};
    throw new Error("Unexpected request");
  });
  await act(async () => { render(<App />, host); });
  await act(async () => { listeners.get("context")?.({ account: "fixture", org: "org", workspace: "workspace", project: "long" }); });
  await vi.waitFor(() => expect(host.querySelector(".entry")).toBeTruthy());
  const box = must(host.querySelector<HTMLInputElement>('[aria-label="Search check-ins"]'), "search");
  await act(async () => { box.value = "9."; box.dispatchEvent(new Event("input", { bubbles: true })); });
  const button = must([...host.querySelectorAll("button")].find(b => b.textContent === "Search earlier ones too"), "button");
  const last = must([...host.querySelectorAll<HTMLElement>("article.entry")].at(-1), "last");
  await act(async () => { button.focus(); button.click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("The newest 200 check-ins were searched."));
  expect(document.activeElement).toBe(last); // and not the first control of the list, at the top of the page
});
