// @vitest-environment happy-dom
// Run health: the Background AI block and the spend line in the Issues tab (a switch with a consent step, a model that is never silently picked, a digest preview).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Controller, type UiState } from "../src/ui/controller";
import { IssuesTab } from "../src/ui/IssuesTab";
import { noModelWords, previewNoneWords, SWITCH_TITLE } from "../src/ui/backgroundWords";
import type { BackgroundViewState } from "../src/ui/uiState";

const HAIKU = { key: "anthropic::claude-haiku-4", label: "anthropic · claude-haiku-4", rates: "$1 in / $5 out per million tokens", call: "about $0.01 a question", free: false };
const OTHER = { key: "openai::nano", label: "openai · nano", rates: "$2 in / $6 out per million tokens", call: "about $0.02 a question", free: false };
const bg = (o: Partial<BackgroundViewState> = {}): BackgroundViewState => ({ loading: false, on: false, capUsd: 0.25, usedUsd: 0.04, options: [], ...o });
const fake = (over: Record<string, unknown> = {}) => ({
  healthOn: () => true, loadIssues: vi.fn(async () => {}), changeIssue: vi.fn(async () => "changed" as const), clearHealthData: vi.fn(async () => true),
  loadBackgroundAi: vi.fn(async () => {}), chooseBackgroundModel: vi.fn(async () => true), setBackgroundAi: vi.fn(async () => "on" as const),
  previewBackgroundDigest: vi.fn(async () => {}), toggleInspector: vi.fn(), state: { actions: [] }, ...over,
});
const issue = { fp: "fp1", subject: "chats", signal: "repeated_tool_error", key: "web.fetch.v1", group: "open", openedAt: 1000, lastSeenAt: Date.now() - 60_000, count: 2, cameBack: false, cleanSince: 0, recent: { hit: 2, of: 5 }, runIds: ["r1"] };
const state = (background: BackgroundViewState | undefined, on = true) =>
  ({ health: { loading: false, on, issues: on ? [issue] : [] }, convs: [], actions: [], background }) as unknown as UiState;

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const draw = (c: ReturnType<typeof fake>, s: UiState) => act(() => render(<IssuesTab c={c as unknown as Controller} s={s} />, root));
const named = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = (name: string) => {
  const b = named(name);
  if (!b) throw new Error(`Missing button: ${name}`);
  return act(async () => { b.click(); await tick(); });
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const sw = () => root.querySelector<HTMLButtonElement>('[role="switch"]');
const alertText = () => root.querySelector('[role="alert"]')?.textContent ?? "";

it("is not offered by a controller without the slice, or while run health is off", async () => {
  await draw(fake({ loadBackgroundAi: undefined }), state(bg()));
  expect(root.textContent).not.toContain("Background AI");
  await draw(fake(), state(bg(), false));
  expect(root.textContent).not.toContain("Background AI");
});

it("loads once on mount and shows the spend line first, once, in a status element", async () => {
  const c = fake();
  await draw(c, state(bg()));
  expect(c.loadBackgroundAi).toHaveBeenCalledTimes(1);
  const status = root.querySelector('[role="status"]') as HTMLElement;
  expect(status.textContent).toBe("Background AI today: $0.04 of $0.25");
  const heading = root.querySelector("h3.cap") as HTMLElement;
  const block = [...root.querySelectorAll("h3.cap")].find((h) => h.textContent === "Background AI") as HTMLElement;
  expect(status.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(status.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect((root.textContent ?? "").split("$0.04 of $0.25").length).toBe(2);
});

it("shows no spend line before the slice is read, and says when the spend could not be read", async () => {
  await draw(fake(), state(undefined));
  expect(root.querySelector('[role="status"]')).toBeNull();
  await draw(fake(), state(bg({ usedUsd: undefined })));
  expect(root.querySelector('[role="status"]')?.textContent).toContain("could not read the spend");
});

it("keeps the switch enabled; with nothing chosen a click says so, calls nothing and moves focus to the model area", async () => {
  const c = fake();
  await draw(c, state(bg({ options: [HAIKU, OTHER] })));
  expect(sw()?.getAttribute("aria-label")).toBe(SWITCH_TITLE);
  expect(sw()?.getAttribute("aria-checked")).toBe("false");
  expect(sw()?.disabled).toBe(false);
  expect(root.textContent).toContain("only when you press What went wrong?");
  expect(root.textContent).toContain("Nothing is read or sent on its own");
  await act(async () => { sw()?.click(); await tick(); });
  expect(c.setBackgroundAi).not.toHaveBeenCalled();
  expect(alertText()).toBe("Choose a model first.");
  expect(document.activeElement).toBe(root.querySelector("select"));
});

it("with a chosen model asks first, with its provider, price and limit; Cancel calls nothing, Turn on saves", async () => {
  const c = fake();
  await draw(c, state(bg({ chosen: HAIKU })));
  expect(root.textContent).toContain("Model: anthropic · claude-haiku-4 · $1 in / $5 out per million tokens · about $0.01 a question");
  await act(async () => { sw()?.click(); await tick(); });
  expect(c.setBackgroundAi).not.toHaveBeenCalled();
  expect(root.textContent).toContain("anthropic · claude-haiku-4");
  expect(root.textContent).toContain("about $0.01 a question");
  expect(root.textContent).toContain("$0.25 a day");
  await press("Cancel");
  expect(named("Turn on")).toBeUndefined();
  expect(c.setBackgroundAi).not.toHaveBeenCalled();
  await act(async () => { sw()?.click(); await tick(); });
  await press("Turn on");
  expect(c.setBackgroundAi).toHaveBeenCalledExactlyOnceWith(true);
  expect(named("Turn on")).toBeUndefined();
});

it("does not turn on Background AI from a canceled consent review", async () => {
  const c = fake();
  await draw(c, state(bg({ chosen: HAIKU })));
  await act(async () => { sw()?.click(); await tick(); });
  const confirm = named("Turn on"), cancel = named("Cancel");
  if (!confirm || !cancel) throw new Error("Missing consent review");
  await act(async () => { cancel.click(); confirm.click(); await tick(); });
  expect(c.setBackgroundAi).not.toHaveBeenCalled();
});

it("requires a new review when the Background AI model or daily limit changes", async () => {
  const c = fake();
  await draw(c, state(bg({ chosen: HAIKU })));
  await act(async () => { sw()?.click(); await tick(); });
  const stale = named("Turn on");
  if (!stale) throw new Error("Missing consent review");
  await draw(c, state(bg({ chosen: OTHER, capUsd: 0.5 })));
  await act(async () => { named("Turn on")?.click(); stale.click(); await tick(); });
  expect(c.setBackgroundAi).not.toHaveBeenCalled();
  expect(named("Turn on")).toBeUndefined();
  await act(async () => { sw()?.click(); await tick(); });
  expect(root.textContent).toContain("$0.50 a day");
  await press("Turn on");
  expect(c.setBackgroundAi).toHaveBeenCalledExactlyOnceWith(true);
});

it("turns off at once, without a question", async () => {
  const c = fake();
  await draw(c, state(bg({ on: true, chosen: HAIKU })));
  expect(sw()?.getAttribute("aria-checked")).toBe("true");
  expect(sw()?.disabled).toBe(false);
  await act(async () => { sw()?.click(); await tick(); });
  expect(c.setBackgroundAi).toHaveBeenCalledExactlyOnceWith(false);
  expect(named("Turn on")).toBeUndefined();
});

it("suggests the cheapest model by name and price, and applies it only when the person presses Use", async () => {
  const c = fake();
  await draw(c, state(bg({ options: [HAIKU, OTHER] })));
  expect(root.textContent).toContain("anthropic · claude-haiku-4");
  expect(root.textContent).toContain("about $0.01 a question");
  expect(c.chooseBackgroundModel).not.toHaveBeenCalled();
  await press("Use anthropic · claude-haiku-4");
  expect(c.chooseBackgroundModel).toHaveBeenCalledExactlyOnceWith("anthropic::claude-haiku-4");
});

it("says why when there is nothing to choose or the saved model cannot be used", async () => {
  await draw(fake(), state(bg()));
  expect(root.textContent).toContain(noModelWords.none_known);
  await draw(fake(), state(bg({ chosenProblem: "explicit_unpriced", options: [HAIKU] })));
  expect(root.textContent).toContain(noModelWords.explicit_unpriced);
});

it("tells the person when the choice could not be saved or the switch needs a model", async () => {
  await draw(fake(), state(bg({ failed: "save" })));
  expect(alertText()).toBe("Could not save that.");
  await draw(fake({ setBackgroundAi: vi.fn(async () => "needs_model" as const) }), state(bg({ on: true, chosen: HAIKU })));
  await act(async () => { sw()?.click(); await tick(); });
  expect(alertText()).toBe("Choose a model first.");
});

it("previews the digest in a named, scrollable region as text only, with what was left out", async () => {
  const c = fake();
  const text = '{"note":"<b>x</b>"}';
  await draw(c, state(bg({ preview: { state: "ready", text, approxTokens: 120, dropped: { instructionLike: 1, copiedFromTools: 0, secrets: 0 } } })));
  await press("Preview a digest");
  expect(c.previewBackgroundDigest).toHaveBeenCalledTimes(1);
  const region = root.querySelector('[role="region"][aria-label="Digest preview"]') as HTMLElement;
  expect(region.tabIndex).toBe(0);
  expect(region.textContent).toBe(text);
  expect(region.querySelector("b")).toBeNull();
  expect(root.textContent).toContain("This is the digest of this run that Mini would send. Nothing is sent now.");
  expect(root.textContent).toContain("about 120 tokens");
  expect(root.textContent).toContain("Left out: 1 instruction-like sentence.");
});

it("explains a preview that is not there", async () => {
  await draw(fake(), state(bg({ preview: { state: "none", reason: "not_shareable" } })));
  expect(root.textContent).toContain(previewNoneWords.not_shareable);
  await draw(fake(), state(bg({ preview: { state: "failed" } })));
  expect(root.textContent).toContain("Could not build a preview.");
});

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
it("works with the real controller: reads the slice and refuses to turn on without a model", async () => {
  const data = new Map<string, unknown>();
  const saved: Record<string, unknown>[] = [];
  const settings: Record<string, unknown> = {};
  const mini = {
    context: { workspace: "test" }, settings, on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { saved.push(patch); Object.assign(settings, patch); return settings; },
  };
  const c = new Controller(mini as never, init);
  try {
    await c.load();
    await c.loadBackgroundAi();
    expect(c.state.background?.capUsd).toBe(0.25);
    expect(c.state.background?.on).toBe(false);
    expect(await c.setBackgroundAi(true)).toBe("needs_model");
    expect(saved).toEqual([]);
  } finally {
    c.dispose();
  }
});
