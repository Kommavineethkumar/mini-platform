// @vitest-environment happy-dom
// Deleting a memory key or a test case asks first, naming the thing, with Cancel (not the dangerous button) in focus;
// Escape and Cancel change nothing. A test case that failed to save keeps the name typed, and a result badge does not
// outlive the case it described.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotTestCase, BotTestOutput, Conversation } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import * as actions from "../src/ui/bots/actions";
import { Confirm } from "../src/ui/bots/Confirm";
import { MemoryInspector } from "../src/ui/bots/Memory";
import { TestBench } from "../src/ui/bots/TestBench";

vi.mock("../src/ui/bots/actions", async (orig) => ({
  ...(await orig<typeof import("../src/ui/bots/actions")>()),
  readBotMemory: vi.fn(),
  deleteBotMemory: vi.fn(),
  setBotMemory: vi.fn(),
  saveBotTestCases: vi.fn(),
  runSandbox: vi.fn(),
}));

const mocked = vi.mocked(actions);
const C = {} as unknown as Controller;
const S = { sessions: {}, runs: {} } as unknown as UiState;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const mount = (node: preact.VNode) => { const root = document.createElement("div"); document.body.appendChild(root); act(() => render(node, root)); return root; };
const byText = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === t);
const buttonText = (t: string): HTMLButtonElement => {
  const b = byText(t);
  if (!b) throw new Error(`No button "${t}"`);
  return b;
};
const byLabel = (t: string) => document.querySelector<HTMLElement>(`[aria-label="${t}"]`);
const field = (text: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(text))?.querySelector("input") as HTMLInputElement;
const dialog = () => document.querySelector('[role="alertdialog"]');
const type = (el: HTMLElement, value: string) => act(() => { (el as HTMLInputElement).value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const click = (el: Element | undefined | null) => act(() => { (el as HTMLElement).click(); });

const memDoc = { v: 2 as const, keys: { x: { value: "1", updatedAt: 1 } }, updatedAt: 1 };
const conv = (cases: BotTestCase[]) => ({ id: "b1", title: "Scout", bot: true, botTestCases: cases } as unknown as Conversation);

beforeEach(() => { vi.clearAllMocks(); mocked.readBotMemory.mockResolvedValue(memDoc); });
afterEach(() => { document.body.innerHTML = ""; });

it("retires confirmation when its dialog leaves the view", async () => {
  const confirm = vi.fn();
  const root = mount(<Confirm title="Review fixture" confirmLabel="Confirm fixture" onConfirm={confirm} onCancel={() => {}} />);
  const old = buttonText("Confirm fixture");
  await act(() => render(null, root));
  await click(old);
  expect(confirm).not.toHaveBeenCalled();
});

it("does not replace an unsaved Bot Studio memory edit when another row is opened", async () => {
  mocked.readBotMemory.mockResolvedValue({ ...memDoc, keys: { ...memDoc.keys, y: { value: "2", updatedAt: 1 } } });
  mount(<MemoryInspector c={C} conv={conv([])} running={false} />);
  await tick();
  await click(byLabel("Edit memory key: x"));
  const draft = byLabel("Value of x") as HTMLTextAreaElement;
  await type(draft, "Unsaved first edit");

  await click(byLabel("Edit memory key: y"));
  expect((byLabel("Value of x") as HTMLTextAreaElement | null)?.value).toBe("Unsaved first edit");
  expect(byLabel("Value of y")).toBeNull();
  expect(document.activeElement).toBe(draft);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Save or cancel your current edit");
  expect(mocked.setBotMemory).not.toHaveBeenCalled();

  await click(buttonText("Cancel edit"));
  await click(byLabel("Edit memory key: y"));
  expect((byLabel("Value of y") as HTMLTextAreaElement | null)?.value).toBe("2");
  expect(mocked.setBotMemory).not.toHaveBeenCalled();
});

it("saves only finished Bot Studio memory wording from its visible edit", async () => {
  mocked.setBotMemory.mockResolvedValueOnce(memDoc);
  mount(<MemoryInspector c={C} conv={conv([])} running={false} />);
  await tick();
  await click(byLabel("Edit memory key: x"));
  const field = byLabel("Value of x") as HTMLTextAreaElement;
  const input = (text: string) => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const save = buttonText("Save value");
  await act(() => {
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input("暫定");
    save.click();
  });
  expect(mocked.setBotMemory).not.toHaveBeenCalled();
  expect(save.disabled).toBe(true);
  await act(() => {
    field.value = "確定";
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "確定" }));
  });
  expect(save.disabled).toBe(false);
  expect(field.value).toBe("確定");
  await act(() => { input("確定稿"); save.click(); });
  expect(mocked.setBotMemory).toHaveBeenCalledExactlyOnceWith(C, "b1", "x", "確定稿", undefined, undefined);
});

describe("deleting a memory key", () => {
  const open = async () => {
    mount(<MemoryInspector c={C} conv={conv([])} running={false} />);
    await tick();
    await click(byLabel("Delete memory key: x"));
    await tick();
  };

  it("asks first, naming the key, with Cancel in focus and nothing deleted", async () => {
    await open();
    expect(dialog()?.textContent).toContain('Delete the key "x"?');
    expect(mocked.deleteBotMemory).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent?.trim()).toBe("Cancel");
  });

  it("leaves everything as it was on Cancel and on Escape", async () => {
    await open();
    await click(byText("Cancel"));
    expect(dialog()).toBeNull();
    await click(byLabel("Delete memory key: x"));
    await tick();
    await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).toBeNull();
    expect(mocked.deleteBotMemory).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("x");
  });

  it("leaves a changed working memory value intact until reviewed again", async () => {
    const root = mount(<MemoryInspector c={C} conv={conv([])} running={false} />);
    await tick();
    await click(byLabel("Delete memory key: x"));
    const current = { ...memDoc, updatedAt: 2, keys: { x: { value: "New memory value", updatedAt: 2 } } };
    mocked.readBotMemory.mockResolvedValue(current);
    await act(() => render(<MemoryInspector c={C} conv={conv([])} running={false} rev={1} />, root));
    await vi.waitFor(() => expect(root.querySelector('[data-key="x"]')?.textContent).toContain("New memory value"));
    await click(byText("Delete key"));
    expect(mocked.deleteBotMemory).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("changed");
    expect(root.querySelector('[data-key="x"]')?.textContent).toContain("New memory value");

    mocked.deleteBotMemory.mockResolvedValue({ v: 2, keys: {}, updatedAt: 3 });
    await click(byLabel("Delete memory key: x"));
    await click(byText("Delete key"));
    expect(mocked.deleteBotMemory).toHaveBeenCalledExactlyOnceWith(C, "b1", "x", JSON.stringify(current.keys.x));
  });

  it("deletes only after the dangerous button is pressed", async () => {
    mocked.deleteBotMemory.mockResolvedValue({ v: 2, keys: {}, updatedAt: 2 });
    await open();
    await click(byText("Delete key"));
    await tick();
    expect(mocked.deleteBotMemory).toHaveBeenCalledWith(C, "b1", "x", JSON.stringify(memDoc.keys.x));
    expect(dialog()).toBeNull();
  });
});

it("keeps newer stored memory when a deletion review was opened on the old entry", async () => {
  const { deleteBotMemory } = await vi.importActual<typeof actions>("../src/ui/bots/actions");
  const current = { ...memDoc, keys: { x: { value: "Replacement", updatedAt: 2 } }, updatedAt: 2 };
  let stored = memDoc;
  let locked = false;
  const set = vi.fn(async (key: string, value: typeof memDoc) => {
    expect(locked).toBe(true);
    if (key === "bot-mem:b1") stored = value;
  });
  const c = { state: { sessions: {} }, store: { kv: {
    get: async (key: string) => key === "bot-mem:b1" ? stored : undefined, set,
  }, withBotLock: async (id: string, fn: () => Promise<unknown>) => {
    expect(id).toBe("b1");
    stored = current;
    locked = true;
    try { return await fn(); } finally { locked = false; }
  } } } as unknown as Controller;
  await expect(deleteBotMemory(c, "b1", "x", JSON.stringify(memDoc.keys.x))).rejects.toThrow("changed");
  expect(set).not.toHaveBeenCalled();
  expect(stored).toEqual(current);
  await deleteBotMemory(c, "b1", "x", JSON.stringify(current.keys.x));
  expect(stored.keys).toEqual({});
});

it("can still delete an unchanged legacy memory value that has no saved timestamp", async () => {
  const { deleteBotMemory, readBotMemory } = await vi.importActual<typeof actions>("../src/ui/bots/actions");
  const values = new Map<string, unknown>([["bot-state:b1", '{"x":"Legacy fixture"}']]);
  const c = { state: { sessions: {} }, store: { kv: {
    get: async (key: string) => values.get(key),
    set: async (key: string, value: unknown) => { values.set(key, value); },
  }, withBotLock: async (_id: string, fn: () => Promise<unknown>) => fn() } } as unknown as Controller;
  const review = await readBotMemory(c, "b1");
  expect(review.keys.x?.value).toBe("Legacy fixture");
  expect((await deleteBotMemory(c, "b1", "x", JSON.stringify(review.keys.x))).keys).toEqual({});
});

describe("deleting a test case", () => {
  const kase: BotTestCase = { id: "case1", label: "Quick check", event: "a" };
  const open = async () => {
    mount(<TestBench c={C} s={S} conv={conv([kase])} />);
    await click(byLabel("Delete test case: Quick check"));
    await tick();
  };

  it("asks first, naming the test, with Cancel in focus and nothing deleted", async () => {
    await open();
    expect(dialog()?.textContent).toContain('Delete the test "Quick check"?');
    expect(mocked.saveBotTestCases).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent?.trim()).toBe("Cancel");
    const cancel = byText("Cancel");
    const oldConfirm = byText("Delete test");
    if (!cancel || !oldConfirm) throw new Error("Missing test case deletion controls");
    await act(async () => { cancel.click(); oldConfirm.click(); });
    expect(dialog()).toBeNull();
    expect(mocked.saveBotTestCases).not.toHaveBeenCalled();
    expect(document.querySelector('[data-case="case1"]')?.textContent).toContain("Quick check");
  });

  it("requires a new deletion review when the test case changes", async () => {
    mocked.saveBotTestCases.mockResolvedValue([]);
    const root = mount(<TestBench c={C} s={S} conv={conv([kase])} />);
    await click(byLabel("Delete test case: Quick check"));
    const edited = { ...kase, event: "revised.topic" };
    await act(() => render(<TestBench c={C} s={S} conv={conv([edited])} />, root));
    await click(byText("Delete test"));
    expect(mocked.saveBotTestCases).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("changed");
    expect(root.querySelector('[data-case="case1"]')?.textContent).toContain("revised.topic");

    await vi.waitFor(() => expect((byLabel("Delete test case: Quick check") as HTMLButtonElement | null)?.disabled).toBe(false));
    await click(byLabel("Delete test case: Quick check"));
    await click(byText("Delete test"));
    expect(mocked.saveBotTestCases).toHaveBeenCalledExactlyOnceWith(C, "b1", [], [edited]);
  });

  it("removes the case only after the dangerous button is pressed", async () => {
    mocked.saveBotTestCases.mockResolvedValue([]);
    await open();
    await click(byText("Delete test"));
    await tick();
    expect(mocked.saveBotTestCases).toHaveBeenCalledWith(C, "b1", [], [kase]);
  });
});

it("refuses a stale Agent Test Bench write after another view changes the stored suite", async () => {
  const { saveBotTestCases } = await vi.importActual<typeof actions>("../src/ui/bots/actions");
  const prior: BotTestCase[] = [{ id: "original", label: "Original", event: "old.event" }];
  const newer = [...prior, { id: "teammate", label: "Newer", event: "other.event" }];
  let current = conv(prior);
  let locked = false, changed = true;
  const getConversation = vi.fn(async () => { expect(locked).toBe(true); return current; });
  const updateConversation = vi.fn(async (_id: string, patch: Pick<Conversation, "botTestCases">) => {
    expect(locked).toBe(true);
    current = { ...current, ...patch };
    return current;
  });
  const c = { state: {}, set() {}, store: { getConversation, updateConversation, listConversations: async () => [],
    withBotLock: async (_id: string, fn: () => Promise<unknown>) => {
      if (changed) { current = conv(newer); changed = false; }
      locked = true;
      try { return await fn(); } finally { locked = false; }
    } } } as unknown as Controller;
  const save = saveBotTestCases;
  await expect(save(c, "b1", [], prior)).rejects.toThrow("changed");
  expect(updateConversation).not.toHaveBeenCalled();
  expect(current.botTestCases).toEqual(newer);
  await expect(save(c, "b1", [newer[1]], newer)).resolves.toEqual([newer[1]]);
  expect(updateConversation).toHaveBeenCalledExactlyOnceWith("b1", { botTestCases: [newer[1]] });
});

describe("saving a test case", () => {
  it("keeps the name the person typed when the save fails, and says why", async () => {
    mocked.saveBotTestCases.mockRejectedValue(new Error("The host said no."));
    mount(<TestBench c={C} s={S} conv={conv([])} />);
    await type(field("Event topic"), "deploy.finished");
    await type(field("Name"), "Deploy check");
    await click(byText("Save test case"));
    await tick();
    expect(field("Name").value).toBe("Deploy check");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("The host said no.");
  });

  it("saves the latest Agent test case name and exact assertions entered before repaint", async () => {
    mocked.saveBotTestCases.mockResolvedValue([]);
    const root = mount(<TestBench c={C} s={S} conv={conv([])} />);
    await type(field("Event topic"), "deploy.finished");
    await type(field("Name"), "Old name");
    const writeGuard = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!writeGuard) throw new Error("Missing safety assertion");
    const change = (label: string, value: string) => {
      const input = label === "At most this many steps" ? root.querySelector<HTMLInputElement>('input[placeholder="No limit"]') : field(label);
      if (!input) throw new Error(`Missing ${label}`);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => {
      change("Name", "Reviewed deployment check");
      change("Answer must contain", "rollback");
      change("Answer must not contain", "all clear");
      change("At most this many steps", "3");
      writeGuard.click();
      buttonText("Save test case").click();
      buttonText("Save test case").click();
    });
    expect(mocked.saveBotTestCases).toHaveBeenCalledExactlyOnceWith(C, "b1", [
      expect.objectContaining({ label: "Reviewed deployment check", event: "deploy.finished",
        expect: { contains: ["rollback"], notContains: ["all clear"], maxSteps: 3, noMutations: true } }),
    ], []);
    expect(mocked.runSandbox).not.toHaveBeenCalled();
  });

  it("does not silently drop an invalid Agent test step limit", async () => {
    mocked.saveBotTestCases.mockResolvedValue([]);
    const root = mount(<TestBench c={C} s={S} conv={conv([])} />);
    await type(field("Event topic"), "deploy.finished");
    await type(field("Name"), "Bounded test");
    const limit = root.querySelector<HTMLInputElement>('input[placeholder="No limit"]');
    if (!limit) throw new Error("Missing step limit");
    await act(() => {
      limit.value = "1.5";
      limit.dispatchEvent(new Event("input", { bubbles: true }));
      buttonText("Save test case").click();
    });
    expect(mocked.saveBotTestCases).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("whole number");
    await type(limit, "3");
    await click(byText("Save test case"));
    expect(mocked.saveBotTestCases).toHaveBeenCalledExactlyOnceWith(C, "b1", [
      expect.objectContaining({ label: "Bounded test", expect: { maxSteps: 3 } }),
    ], []);
  });

  it("keeps a new Agent test case draft when the previous save comes back", async () => {
    let finish = () => {};
    const held = new Promise<BotTestCase[]>(resolve => { finish = () => resolve([]); });
    mocked.saveBotTestCases.mockImplementationOnce(() => held).mockResolvedValue([]);
    mount(<TestBench c={C} s={S} conv={conv([])} />);
    await type(field("Event topic"), "deploy.finished");
    await type(field("Name"), "Original check");
    await click(byText("Save test case"));
    await type(field("Name"), "Next check");
    await type(field("Answer must contain"), "rollback");
    await act(async () => { finish(); await held; });
    await tick();
    expect(field("Name").value).toBe("Next check");
    expect(field("Answer must contain").value).toBe("rollback");
    expect(mocked.saveBotTestCases).toHaveBeenCalledOnce();
    expect(mocked.saveBotTestCases.mock.calls[0]?.[2]?.[0]?.label).toBe("Original check");
  });

  it("stops showing a pass or fail once the case it described is changed", async () => {
    const kase: BotTestCase = { id: "case1", label: "Quick check", event: "a" };
    const out = { status: "ok", triggerMatched: true, assertions: { passed: true, checks: [] }, metrics: { durationMs: 1, steps: 1, tokens: { inputTokens: 1, outputTokens: 1 } }, proposedMutations: [], stateDiff: { changedKeys: [], before: {}, after: {} }, handoffPreview: [], trace: [] } as unknown as BotTestOutput;
    mocked.runSandbox.mockResolvedValue(out);
    mocked.saveBotTestCases.mockResolvedValue([]);
    mount(<TestBench c={C} s={S} conv={conv([kase])} />);
    await click(byLabel("Run test case: Quick check"));
    await tick();
    expect(document.querySelector('[data-case="case1"]')?.textContent).toContain("Passed");
    await type(field("Event topic"), "b");
    await type(field("Name"), "Quick check");
    await click(byText("Save test case"));
    await tick();
    expect(document.querySelector('[data-case="case1"]')?.textContent).not.toContain("Passed");
  });
});

it("checks and sends the latest sandbox inputs before repaint", async () => {
  mocked.runSandbox.mockRejectedValue(new Error("Synthetic sandbox refusal"));
  mount(<TestBench c={C} s={S} conv={conv([])} />);
  const sample = byLabel("Test sample data");
  const prompt = byLabel("Test prompt override");
  if (!sample || !prompt) throw new Error("No sandbox inputs");
  const enter = (field: HTMLElement, value: string) => {
    (field as HTMLTextAreaElement).value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await type(prompt, "Old fixture prompt");
  await act(() => { enter(sample, "["); buttonText("Run sandbox test").click(); });
  expect(mocked.runSandbox).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("The sample is not valid JSON.");
  await type(sample, '{"batch":1}');
  await act(() => {
    enter(sample, '{"batch":2}');
    enter(prompt, "New fixture prompt");
    buttonText("Run sandbox test").click();
  });
  expect(mocked.runSandbox).toHaveBeenCalledExactlyOnceWith(C, expect.objectContaining({ id: "b1" }),
    { prompt: "New fixture prompt", payload: '{"batch":2}' }, expect.any(AbortSignal));
});

const completedCase: BotTestOutput = {
  runId: "run-fixture", botId: "b1", dryRun: true, status: "done", triggerMatched: true, renderedPrompt: "Check document wording",
  metrics: { durationMs: 1, steps: 1, tokens: { inputTokens: 0, outputTokens: 0 } },
  text: "The heading is clear.", trace: [], proposedMutations: [], stateDiff: { before: {}, after: {}, changedKeys: [] }, handoffPreview: [],
};
const pass = { ...completedCase, assertions: { passed: true, checks: [{ label: "contains clear", ok: true }] } };
const failedCase: BotTestOutput = { ...completedCase, status: "error", text: "", error: "Fixture could not finish" };

it.each([
  { description: "returned error without assertions", tail: [failedCase], summary: "1 of 2 test cases failed." },
  { description: "returned error and a completed case without a verdict", tail: [failedCase, completedCase], summary: "1 passed, 1 failed, 1 unverified." },
  { description: "stopped result despite checked assertions", tail: [{ ...pass, status: "stopped" as const }], summary: "1 passed, 0 failed, 1 unverified." },
  { description: "completed case with a failed assertion", tail: [{ ...completedCase, assertions: { passed: false, checks: [{ label: "contains title", ok: false }] } }], summary: "1 of 2 test cases failed." },
])("Test Bench batch receipts count $description accurately", async ({ tail, summary }) => {
  const output = [pass, ...tail];
  const cases = output.map((result, i) => ({
    id: `wording-${i}`, label: `Wording check ${i}`, prompt: `Check document wording ${i}`,
    ...(result.assertions ? { expect: { contains: ["clear"] } } : {}),
  }));
  mocked.runSandbox.mockImplementation((_c, _conv, request) => {
    const index = cases.findIndex((test) => test.id === request.testCaseId);
    const result = output[index];
    if (!result) throw new Error("Unexpected fixture case");
    return Promise.resolve(result);
  });
  const root = mount(<TestBench c={C} s={S} conv={conv(cases)} />);
  await click(buttonText("Run all cases"));
  await vi.waitFor(() => expect(buttonText("Run all cases").disabled).toBe(false));
  expect(mocked.runSandbox.mock.calls.map((call) => call[2])).toEqual(cases.map((test) => ({ testCaseId: test.id })));
  expect(root.querySelector('[role="status"]')?.textContent).toBe(summary);
  expect(root.textContent).not.toContain(`All ${cases.length} test cases passed.`);
  expect(mocked.saveBotTestCases).not.toHaveBeenCalled();
});

it("claims Run all once and stops the entire batch after the Stop button", async () => {
  const cases = [{ id: "a", label: "First fixture", event: "fixture.a" }, { id: "b", label: "Second fixture", event: "fixture.b" }];
  const out = { status: "done", triggerMatched: true, assertions: { passed: true, checks: [] }, metrics: { durationMs: 1, steps: 1, tokens: { inputTokens: 0, outputTokens: 0 } }, proposedMutations: [], stateDiff: { changedKeys: [], before: {}, after: {} }, handoffPreview: [], trace: [] } as unknown as BotTestOutput;
  let done!: (v: BotTestOutput) => void;
  const held = new Promise<BotTestOutput>(resolve => { done = resolve; });
  mocked.runSandbox.mockReturnValue(held);
  mount(<TestBench c={C} s={S} conv={conv(cases)} />);
  const all = buttonText("Run all cases");
  await act(() => { all.click(); all.click(); byLabel("Run test case: Second fixture")!.click(); });
  try {
    expect(mocked.runSandbox).toHaveBeenCalledExactlyOnceWith(C, expect.objectContaining({ id: "b1" }), { testCaseId: "a" }, expect.any(AbortSignal));
    await click(byText("Stop test"));
    expect(mocked.runSandbox.mock.calls[0]?.[3]?.aborted).toBe(true);
  } finally {
    await act(async () => { done(out); await held; });
  }
  expect(mocked.runSandbox).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).not.toContain("All 2 test cases passed.");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Test stopped."));
  mocked.runSandbox.mockResolvedValue(out);
  await click(byText("Run all cases"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("All 2 test cases passed."));
  expect(mocked.runSandbox.mock.calls.map((call) => call[2].testCaseId)).toEqual(["a", "a", "b"]);
});

it("starts a confirmed Bot action once and allows an explicit retry after refusal", async () => {
  let refuse = () => {};
  const held = new Promise<void>((_resolve, reject) => { refuse = () => reject(new Error("Try again")); });
  const confirm = vi.fn<() => Promise<void>>().mockReturnValueOnce(held).mockResolvedValue(undefined);
  const cancel = vi.fn();
  mount(<Confirm title="Remove test fixture?" confirmLabel="Remove fixture" onConfirm={confirm} onCancel={cancel} />);
  const button = buttonText("Remove fixture");
  const cancelButton = buttonText("Cancel");
  await act(() => {
    button.click();
    button.click();
    cancelButton.click();
  });
  await act(async () => { refuse(); await held.catch(() => {}); });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Try again");
  await click(byText("Remove fixture"));
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("does not start a Bot action after Cancel even before the review rerenders", async () => {
  const confirm = vi.fn();
  const cancel = vi.fn();
  mount(<Confirm title="Remove test fixture?" confirmLabel="Remove fixture" onConfirm={confirm} onCancel={cancel} />);
  const button = buttonText("Remove fixture");
  await act(() => {
    buttonText("Cancel").click();
    button.click();
  });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
});

describe("a bot on an outside agent", () => {
  const kase: BotTestCase = { id: "case1", label: "Quick check", event: "a" };
  const models = [{ id: "opus", name: "Claude Code", provider: "agent", providerKind: "local_agent" }, { id: "small", name: "Small", provider: "api", providerKind: "openai" }];
  const bench = (botModel: string) => mount(<TestBench c={C} s={{ ...S, models } as unknown as UiState} conv={{ ...conv([kase]), botModel } as Conversation} />);

  it("says why it cannot be tested, and nothing can be started", async () => {
    bench("agent::opus");
    expect(document.querySelector('[role="note"]')?.textContent).toBe("Scout runs on Claude Code, which works with its own tools. Mini can't hold those back in a test. Choose another model for Scout to test it.");
    expect(buttonText("Run sandbox test").disabled).toBe(true);
    await click(byLabel("Run test case: Quick check"));
    await click(buttonText("Run sandbox test"));
    expect(mocked.runSandbox).not.toHaveBeenCalled();
  });

  it("can be tested on an ordinary model", () => {
    bench("api::small");
    expect(document.querySelector('[role="note"]')).toBeNull();
    expect(buttonText("Run sandbox test").disabled).toBe(false);
  });
});
