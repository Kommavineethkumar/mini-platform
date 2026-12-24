// @vitest-environment happy-dom
// The composer's model + effort selector (kit ModelEffortSelector) and the tactile copy buttons (kit IconSwapButton).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { EFFORT_KEY, effortFor, isEffort, thinkingFor } from "../src/ui/effort";
import { Markdown } from "../src/ui/markdown";
import { Composer, NoModels, RunBody } from "../src/ui/parts";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("effort ↔ thinking", () => {
  it("maps each effort step onto a thinking level and back, keeping Max", () => {
    expect(["low", "medium", "high", "max"].map((e) => thinkingFor(e as never))).toEqual(["off", "on", "hard", "hard"]);
    expect(effortFor("off")).toBe("low");
    expect(effortFor("on")).toBe("medium");
    expect(effortFor("hard")).toBe("high");
    expect(effortFor("hard", "max")).toBe("max");
    expect(effortFor("on", "max")).toBe("medium");
    expect(isEffort("max")).toBe(true);
    expect(isEffort("extreme")).toBe(false);
    expect(isEffort(undefined)).toBe(false);
  });
});

function fakeMini(kv: Map<string, unknown>, reqs: any[], settings: Record<string, unknown> = {}) {
  return {
    context: { workspace: "w" }, settings, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true, contextWindow: 100_000 }, { id: "m2", provider: "p" }] },
    cap: async (c: string, op: string) => (c === "storage.kv" && op === "compareExchange" ? Promise.reject(Object.assign(new Error("No such operation."), { code: "not_found" })) : c === "actions.invoke" && op === "list" ? { actions: [] } : {}),
    capStream: async function* (_c: string, _o: string, req: any) {
      reqs.push(structuredClone(req));
      yield { type: "text", text: "ok" };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } };
    },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
}
const initFor = (settings: Record<string, unknown>) => ({ settings, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" }) as never;

describe("controller effort", () => {
  it("starts from the settings' thinking default when nothing is saved", async () => {
    const mini = fakeMini(new Map(), [], { defaultThinking: "on" });
    const c = new Controller(mini as never, initFor(mini.settings));
    await c.load({ openLast: false });
    expect(c.state).toMatchObject({ effort: "medium", thinking: "on" });
    c.dispose();
  });

  it("restores the saved effort, saves a new one, and the next run's thinking follows it", async () => {
    const kv = new Map<string, unknown>([[EFFORT_KEY, "max"]]);
    const reqs: any[] = [];
    const mini = fakeMini(kv, reqs);
    const c = new Controller(mini as never, initFor({}));
    await c.load({ openLast: false });
    expect(c.state).toMatchObject({ effort: "max", thinking: "hard" });
    await c.send("one");
    await c.session.idle();
    expect(reqs[0].thinking).toBe("hard");
    c.setEffort("low");
    await flush();
    expect(kv.get(EFFORT_KEY)).toBe("low");
    expect(c.state.thinking).toBe("off");
    await c.send("two");
    await c.session.idle();
    expect(reqs[1].thinking).toBeUndefined();
    // the old thinking setter keeps effort in step
    c.setThinking("hard");
    expect(c.state.effort).toBe("high");
    c.dispose();
  });

  it("ignores an unreadable saved effort and a failing store", async () => {
    const mini = fakeMini(new Map([[EFFORT_KEY, "extreme"]]), []);
    const c = new Controller(mini as never, initFor({}));
    await c.load({ openLast: false });
    expect(c.state).toMatchObject({ effort: "low", thinking: "off" });
    mini.kv.set = async () => { throw new Error("blocked"); };
    expect(() => c.setEffort("high")).not.toThrow();
    expect(c.state.effort).toBe("high");
    c.dispose();
  });
});

function composerCtl() {
  return {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: () => {}, send: async () => {},
    setModel: vi.fn(), setEffort: vi.fn(), mini: { ui: { openView: vi.fn() } },
  };
}
const models = [{ id: "m1", provider: "p", name: "Model One", default: true, contextWindow: 200_000 }, { id: "m2", provider: "p", name: "Model Two" }];
const composerState = (over: Record<string, unknown> = {}) => ({ conv: undefined, session: { running: false, queue: [] }, skills: [], models, modelsLoaded: true, model: "p/m1", attachments: [], mode: "ask", thinking: "on", effort: "medium", ...over });

describe("composer model + effort selector", () => {
  const show = async (c: unknown, s: unknown) => { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); };
  const trigger = () => present(root.querySelector<HTMLButtonElement>('button[aria-label^="Model:"]'));

  it("keeps a long model name readable on hover when the composer bar shrinks it to an ellipsis", async () => {
    const long = [{ id: "default", provider: "cc", name: "default · Claude Code · vineeth", default: true }];
    await show(composerCtl(), composerState({ models: long, model: "cc::default" }));
    expect(present(trigger().querySelector(".pick-label")).textContent).toBe("default · Claude Code · vineeth");
    expect(trigger().title).toBe("default · Claude Code · vineeth · effort Medium");
  });

  it("reads a family:tag id as its family, with the tag in the menu and the full id on hover", async () => {
    const tagged = [{ id: "inkling-2-mini:26b-a5b-q4", provider: "ollama", default: true }, { id: "gpt-4o-mini", provider: "ollama" }];
    await show(composerCtl(), composerState({ models: tagged, model: "ollama::inkling-2-mini:26b-a5b-q4" }));
    expect(present(trigger().querySelector(".pick-label")).textContent).toBe("Inkling 2 Mini");
    expect(trigger().getAttribute("aria-label")).toMatch(/^Model: Inkling 2 Mini, effort /);
    expect(trigger().title).toBe("inkling-2-mini:26b-a5b-q4 · effort Medium");
    await act(() => { trigger().click(); });
    const chips = [...present(root.querySelector('[role="dialog"]')).querySelectorAll('[role="radio"]')];
    expect(present(chips[0]).querySelector(".t")?.textContent).toBe("Inkling 2 Mini");
    expect(present(chips[0]).querySelector(".s")?.textContent).toContain("26b-a5b-q4");
    expect(present(chips[1]).querySelector(".t")?.textContent).toBe("gpt-4o-mini");
  });

  it("puts the effort word on the button only when it is not the one the settings start from", async () => {
    const ctl = (thinking: string) => ({ ...composerCtl(), mini: { ui: { openView: vi.fn() }, settings: { defaultThinking: thinking } } });
    await show(ctl("on"), composerState({ effort: "medium" }));
    expect(trigger().textContent).not.toContain("Medium");
    expect(trigger().querySelector(".pick-sep")).toBeNull();
    // The words stay for a screen reader and on hover.
    expect(trigger().getAttribute("aria-label")).toMatch(/effort Medium$/);
    expect(trigger().title).toMatch(/effort Medium$/);
    await show(ctl("on"), composerState({ effort: "high" }));
    expect(trigger().textContent).toContain("High");
    await show(ctl("hard"), composerState({ effort: "high" }));
    expect(trigger().textContent).not.toContain("High");
  });

  it("names the model and effort on the trigger, and opens a dialog with the kit selector", async () => {
    const c = composerCtl();
    await show(c, composerState({ model: "p/m1" }));
    expect(trigger().getAttribute("aria-label")).toMatch(/^Model: .*, effort Medium$/);
    expect(trigger().getAttribute("aria-haspopup")).toBe("dialog");
    await act(() => { trigger().click(); });
    const dlg = present(root.querySelector('[role="dialog"][aria-label="Model and effort"]'));
    expect(dlg).toBeTruthy();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    const radios = dlg.querySelectorAll('[role="radio"]');
    expect([...radios].map((r) => r.textContent)).toEqual([expect.stringContaining("Model One"), expect.stringContaining("Model Two")]);
    const slider = present(dlg.querySelector<HTMLElement>('[role="slider"]'));
    expect(slider.getAttribute("aria-valuetext")).toBe("Medium");
  });

  it("picks a model and steps effort through the controller, and Escape closes", async () => {
    const c = composerCtl();
    await show(c, composerState());
    await act(() => { trigger().click(); });
    const dlg = present(root.querySelector('[role="dialog"]'));
    await act(() => { (dlg.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]).click(); });
    expect(c.setModel).toHaveBeenCalledTimes(1);
    const slider = present(dlg.querySelector<HTMLElement>('[role="slider"]'));
    await act(() => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(c.setEffort).toHaveBeenLastCalledWith("high");
    await act(() => { slider.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(c.setEffort).toHaveBeenLastCalledWith("max");
    await act(() => { (dlg.querySelectorAll<HTMLElement>(".mk-detent")[0]).click(); });
    expect(c.setEffort).toHaveBeenLastCalledWith("low");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it("closes on a press outside, but not on a press inside", async () => {
    await show(composerCtl(), composerState());
    await act(() => { trigger().click(); });
    const dlg = present(root.querySelector('[role="dialog"]'));
    await act(() => { present(dlg.querySelector('[role="slider"]')).dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(root.querySelector('[role="dialog"]')).toBeTruthy();
    await act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it("follows the thinking level when a state has no effort yet", async () => {
    await show(composerCtl(), composerState({ effort: undefined, thinking: "hard" }));
    expect(trigger().getAttribute("aria-label")).toMatch(/effort High$/);
  });

  it("still steps effort with no models, and keeps the zero-model guidance", async () => {
    const c = composerCtl();
    await show(c, composerState({ models: [], model: "" }));
    expect(trigger().getAttribute("aria-label")).toBe("Model: No model, effort Medium");
    expect(trigger().textContent).toContain("No model");
    expect(present(root.querySelector("textarea")).disabled).toBe(true);
    expect(present(root.querySelector("textarea")).placeholder).toContain("Settings › Models");
    await act(() => { trigger().click(); });
    const dlg = present(root.querySelector('[role="dialog"]'));
    expect(dlg.querySelectorAll('[role="radio"]').length).toBe(0);
    expect(dlg.textContent).toContain("No models yet");
    await act(() => { present(dlg.querySelector<HTMLElement>('[role="slider"]')).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(c.setEffort).toHaveBeenLastCalledWith("low");
    const settings = present([...dlg.querySelectorAll("button")].find((b) => b.textContent?.includes("Model settings")));
    await act(() => { settings.click(); });
    expect(c.mini.ui.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", view: "settings" }));
    // the empty state for a new chat still offers Settings › Models
    await act(async () => { render(<NoModels c={c as never} />, root); });
    expect(root.textContent).toContain("Open Settings › Models");
  });
});

describe("copy buttons", () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });

  const run = (over: Record<string, unknown> = {}) => ({
    id: "r1", status: "done", steps: [], sources: [], segments: [{ type: "thinking", text: "hm" }, { type: "text", text: "First part." }, { type: "text", text: "Second part." }], ...over,
  });

  it("copies a finished reply (text only, no reasoning) and swaps to Copied", async () => {
    await act(async () => { render(<RunBody run={run() as never} c={{} as never} />, root); });
    const btn = present(root.querySelector<HTMLButtonElement>('button[aria-label="Copy reply"]'));
    expect(btn.classList.contains("mk-swap")).toBe(true);
    expect(btn.dataset.state).toBe("idle");
    await act(async () => { btn.click(); await flush(); });
    expect(writeText).toHaveBeenCalledWith("First part.\n\nSecond part.");
    expect(btn.dataset.state).toBe("active");
    expect(btn.getAttribute("aria-label")).toBe("Copied");
  });

  it("offers no reply copy while the run is still going", async () => {
    await act(async () => { render(<RunBody run={run({ status: "running" }) as never} c={{} as never} />, root); });
    expect(root.querySelector('button[aria-label="Copy reply"]')).toBeNull();
  });

  it("keeps the resting icon when copying fails", async () => {
    writeText.mockRejectedValue(new Error("blocked"));
    (document as any).execCommand = () => false;
    await act(async () => { render(<RunBody run={run() as never} c={{} as never} />, root); });
    const btn = present(root.querySelector<HTMLButtonElement>('button[aria-label="Copy reply"]'));
    await act(async () => { btn.click(); await flush(); });
    expect(btn.dataset.state).toBe("idle");
  });

  it("copies a code block's text", async () => {
    await act(async () => { render(<Markdown text={"Run this:\n```sh\nls -la\necho hi\n```"} />, root); });
    const btn = present(root.querySelector<HTMLButtonElement>('button[aria-label="Copy sh code"]'));
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); await flush(); });
    expect(writeText).toHaveBeenCalledWith("ls -la\necho hi");
    expect(btn.getAttribute("aria-label")).toBe("Copied");
  });
});
