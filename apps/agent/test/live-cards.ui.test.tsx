// @vitest-environment happy-dom
// Labs "Show it live" on the page (ui/liveCards.tsx, ui/LiveCard.tsx): the offer, the card with its buttons, what is kept, and what is
// hidden while someone else may be looking.
import { render } from "preact";
import { act } from "preact/test-utils";
import { redactWidgetOutput } from "@mini/types/redaction";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { K, MemoryKv } from "../src/core/store";
import type { Run } from "../src/core/types";
import { preloadLazyModules } from "../src/ui/lazy";
import { useLiveCards } from "../src/ui/liveCards";

const HABITS = "dev.mini.habits";
const run = (id = "r1", over: Partial<Run> = {}) => ({ id, status: "done", steps: [{ id: "s", kind: "tool", status: "ok", action: "habits.today.v1" }], ...over }) as unknown as Run;
const info = { appId: HABITS, appName: "Habits", id: "today", title: "Habits today", action: "habits.widget.today.v1", privacy: "private", refreshSec: 300 };
const DATA = { kind: "list", updatedAt: 1, items: [{ id: "h1", title: "Read ten pages", private: true, action: { id: "habits.tick.v1", input: { id: "h1" }, label: "Done", icon: "check", done: "Marked done", undo: { id: "habits.skip.v1" } } }], glance: { text: "1 left" } };
const actions = [{ id: "habits.today.v1", appId: HABITS, sideEffect: "none" }, { id: "habits.tick.v1", appId: HABITS, sideEffect: "local" }, { id: "habits.skip.v1", appId: HABITS, sideEffect: "local" }];

let root: HTMLElement, kv: MemoryKv;
beforeEach(async () => { root = document.createElement("div"); document.body.append(root); kv = new MemoryKv(); await preloadLazyModules(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

function agent(lab = true) {
  const on = new Map<string, Set<(v: unknown) => void>>();
  const mini = {
    settings: { labsLiveCards: lab }, context: { workspace: "w1" }, hostUrl: "http://127.0.0.1:1", audience: {} as { presenting?: boolean }, visible: true,
    on: (e: string, fn: (v: unknown) => void) => { const s = on.get(e) ?? new Set(); s.add(fn); on.set(e, s); return () => s.delete(fn); },
    widgets: { list: vi.fn(async () => [info]), read: vi.fn(async (): Promise<unknown> => ({ status: "ok", data: DATA, updatedAt: 1 })) },
    invoke: vi.fn(async (): Promise<unknown> => ({ status: "ok", output: {} })),
    ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() },
    redactWidget: (d: unknown, p: string | undefined, surface: "sidebar") => redactWidgetOutput(d, p, { ...mini.audience, surface }),
  };
  const c = { mini, state: { actions } as Record<string, unknown>, store: { kv }, set: vi.fn((v: object) => Object.assign(c.state, v)) };
  return { c, mini, tell: (e: string, v: unknown) => act(() => { for (const f of on.get(e) ?? []) f(v); }) };
}
function Page({ c, runs, chat = "c1" }: { c: unknown; runs: Run[]; chat?: string }) {
  const under = useLiveCards(c as never, { id: chat });
  return <>{runs.map((r, i) => <div key={r.id} data-run={r.id}>{under(r, i === runs.length - 1, "Which habits are left?")}</div>)}</>;
}
const show = async (c: unknown, runs = [run()], chat?: string) => { await act(() => render(<Page c={c} runs={runs} {...(chat ? { chat } : {})} />, root)); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (words: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(words));
const press = async (words: string) => { await act(async () => { button(words)?.click(); await new Promise((r) => setTimeout(r, 0)); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

describe("Show it live", () => {
  it("does nothing at all with the lab off", async () => {
    const { c, mini } = agent(false);
    await kv.set(K.liveCards("c1"), [{ run: "r1", app: HABITS, widget: "today" }]);
    await show(c);
    expect(root.textContent).toBe("");
    expect(mini.widgets.list).not.toHaveBeenCalled();
    expect(mini.widgets.read).not.toHaveBeenCalled();
  });

  it("is offered under the latest answer only, and puts nothing there by itself", async () => {
    const { c, mini } = agent();
    await show(c, [run("r1"), run("r2")]);
    expect(root.querySelector('[data-run="r1"]')?.textContent).toBe("");
    expect(root.querySelector('[data-run="r2"]')?.textContent).toBe("Show it live");
    expect(mini.widgets.read).not.toHaveBeenCalled();
    expect(await kv.get(K.liveCards("c1"))).toBeUndefined();
  });

  it("puts the card there on the press, keeps only which one it is, and shows it again in the chat opened later", async () => {
    const { c, mini } = agent();
    await show(c);
    await press("Show it live");
    expect(root.textContent).toContain("Read ten pages");
    expect(button("Show it live")).toBeUndefined();
    expect(await kv.get(K.liveCards("c1"))).toEqual([{ run: "r1", app: HABITS, widget: "today" }]);
    expect(JSON.stringify(c.state)).not.toContain("Read ten pages");
    await show(c, [run()], "other");
    expect(root.textContent).toBe("Show it live");
    // Not the latest answer any more: the card stays where it was put.
    await show(c, [run("r1"), run("r2", { steps: [] })]);
    expect(root.querySelector('[data-run="r1"]')?.textContent).toContain("Read ten pages");
    expect(mini.widgets.read).toHaveBeenLastCalledWith(HABITS, "today", {});
    await press("Take Habits today out of the chat");
    expect(root.querySelector('[data-run="r1"]')?.textContent).toBe("");
    expect(await kv.get(K.liveCards("c1"))).toEqual([]);
  });

  it("runs a tick as the person's press, outside any task, reads again and offers Undo", async () => {
    const { c, mini } = agent();
    await show(c);
    await press("Show it live");
    await press("Done");
    expect(mini.invoke).toHaveBeenCalledExactlyOnceWith("habits.tick.v1", { id: "h1" });
    expect(mini.widgets.read).toHaveBeenLastCalledWith(HABITS, "today", { force: true });
    expect(c.state.undoNote).toMatchObject({ text: "Marked done" });
    await act(async () => { await (c.state.undoNote as { undo: () => Promise<unknown> }).undo(); });
    expect(mini.invoke).toHaveBeenLastCalledWith("habits.skip.v1", {});
  });

  it("runs only what the widget's own app declares", async () => {
    const { c, mini } = agent();
    c.state.actions = [actions[0], { id: "habits.tick.v1", appId: "com.other", sideEffect: "local" }];
    await show(c);
    await press("Show it live");
    await press("Done");
    expect(mini.invoke).not.toHaveBeenCalled();
    expect(mini.ui.toastError).toHaveBeenCalledOnce();
  });

  it("hides titles and buttons while Presenting, as the sidebar does", async () => {
    const { c, mini, tell } = agent();
    await show(c);
    await press("Show it live");
    mini.audience = { presenting: true };
    await tell("audience", mini.audience);
    expect(root.textContent).not.toContain("Read ten pages");
    expect(root.textContent).toContain("Hidden while presenting");
    expect(button("Done")).toBeUndefined();
  });

  it("says so in plain words when the app is gone, or cannot be read", async () => {
    const { c, mini } = agent();
    await kv.set(K.liveCards("c1"), [{ run: "r1", app: HABITS, widget: "today" }]);
    mini.widgets.read.mockRejectedValueOnce(new Error("no"));
    await show(c);
    expect(root.textContent).toContain("Mini could not read this just now.");
    await press("Try again");
    expect(root.textContent).toContain("Read ten pages");
    const { c: later } = agent();
    later.mini.widgets.list.mockResolvedValue([]);
    await show(later);
    expect(root.textContent).toContain("The app this came from is not here now.");
  });

  it("offers nothing for an answer from another workspace", async () => {
    const { c } = agent();
    await show(c, [run("r1", { context: { workspace: "w2" } } as never)]);
    expect(root.textContent).toBe("");
  });
});
