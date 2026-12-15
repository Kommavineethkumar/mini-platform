// @vitest-environment happy-dom
// The empty chat screen names the page the person is viewing: a quiet "Sum up “<title>”" chip (and "Compare these tabs"
// when that page is in a small group) comes first, from the same read-only tab list the "@" menu uses. A slow list shows
// the chip late; a failed or empty one leaves the fixed starters as they were. Nothing is sent until a chip is pressed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Panel } from "../src/ui/Panel";
import type { OpenTab } from "../src/ui/composerAdd";
import { Controller } from "../src/ui/controller";

function stub() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".hero-chip")];
const chip = (slug: string) => root.querySelector<HTMLButtonElement>(`.hero-chip[data-slug="${slug}"]`);

/** The whole chat drawn on the empty screen, with `openTabs` answered by `tabs`. */
async function start(tabs: () => Promise<OpenTab[]>) {
  const c = new Controller(stub() as never, init);
  controllers.push(c);
  await c.load();
  const list = vi.spyOn(c, "openTabs").mockImplementation(tabs);
  const send = vi.spyOn(c, "send").mockResolvedValue(true);
  await act(() => render(<Chat c={c} />, root));
  await settle();
  return { c, list, send };
}

const page: OpenTab = { id: "t1", title: "How rate limits work", host: "example.com", active: true, group: "Research" };

describe("model discovery in an empty chat", () => {
  it.each(["Chat", "Panel"])("keeps %s drafts and offers setup only for a confirmed empty catalog", async (view) => {
    const host = stub();
    const catalog = vi.fn()
      .mockRejectedValueOnce(new Error("Private catalog diagnostic"))
      .mockResolvedValueOnce({ models: [] })
      .mockResolvedValueOnce({ models: await host.model.models() });
    Object.assign(host.model, { catalog });
    const c = new Controller(host as never, init);
    controllers.push(c);
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const settings = () => button("Open Settings › Models");
    const retry = () => button("Retry model check");
    const input = () => root.querySelector<HTMLTextAreaElement>("#ag-input");
    const submit = () => root.querySelector<HTMLButtonElement>('button[aria-label="Send"]');
    await act(() => render(view === "Chat" ? <Chat c={c} /> : <Panel c={c} />, root));
    expect(settings()).toBeUndefined();
    expect(retry()).toBeUndefined();

    await act(async () => { await c.load(); });
    expect(root.textContent).toContain("Could not check available models");
    expect(root.textContent).not.toMatch(/Choose a model to start|Private catalog diagnostic/);
    expect(settings()).toBeUndefined();
    const draft = input(), check = retry();
    if (!draft || !check) throw new Error("Missing draft or retry control");
    expect(draft.disabled).toBe(false);
    await act(() => { draft.value = "Keep this draft"; draft.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(submit()?.disabled).toBe(true);
    await act(async () => { check.click(); check.click(); });
    expect(catalog).toHaveBeenCalledTimes(2);
    expect(retry()).toBeUndefined();
    expect(settings()).toBeTruthy();
    expect(input()?.value).toBe("Keep this draft");
    expect(submit()?.disabled).toBe(true);

    await act(async () => { await c.loadModels(); });
    expect(settings()).toBeUndefined();
    expect(retry()).toBeUndefined();
    expect(input()?.value).toBe("Keep this draft");
    expect(submit()?.disabled).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("starters for the page being viewed", () => {
  it("puts a chip naming the viewed page first, and sends nothing until it is pressed", async () => {
    const { list, send } = await start(async () => [page]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(chips()[0]?.dataset.slug).toBe("sum-up-page");
    expect(chip("sum-up-page")?.textContent).toBe("Sum up “How rate limits work”");
    expect(chip("summarize-page")).toBeNull();
    expect(chip("compare-tabs")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("offers Compare when the viewed page shares a small group", async () => {
    const { send } = await start(async () => [page, { id: "t2", title: "Backoff", host: "example.org", group: "Research" }]);
    expect(chips().slice(0, 2).map((b) => b.dataset.slug)).toEqual(["sum-up-page", "compare-tabs"]);
    expect(chip("compare-tabs")?.textContent).toBe("Compare these tabs");
    await act(async () => { chip("compare-tabs")?.click(); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0]?.[0])).not.toContain("Research");
  });

  it("keeps the fixed starters when the tab list fails", async () => {
    await start(async () => { throw new Error("no browser"); });
    expect(chip("sum-up-page")).toBeNull();
    expect(chip("workspace-brief")).not.toBeNull();
  });

  it("shows the chip late when the list is slow", async () => {
    let answer: (t: OpenTab[]) => void = () => {};
    await start(() => new Promise<OpenTab[]>((r) => { answer = r; }));
    expect(chip("workspace-brief")).not.toBeNull();
    expect(chip("sum-up-page")).toBeNull();
    await act(async () => { answer([page]); });
    await settle();
    expect(chip("sum-up-page")).not.toBeNull();
  });

  it("offers nothing extra when no tab is being viewed", async () => {
    await start(async () => [{ id: "t3", title: "Elsewhere", host: "example.net" }]);
    expect(chip("sum-up-page")).toBeNull();
    expect(chip("workspace-brief")).not.toBeNull();
  });
});
