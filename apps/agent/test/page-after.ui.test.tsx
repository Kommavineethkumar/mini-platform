// @vitest-environment happy-dom
import { type ComponentChild, render as put } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Controller, UiState } from "../src/ui/controller";
import { PageAfter } from "../src/ui/pageafter/PageAfter";
import { filesFor, installPageWatch } from "../src/ui/pageafter/watch";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { put(null, root); });
const render = (x: ComponentChild) => act(() => { put(x, root); });
const words = () => root.textContent ?? "";
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); await act(async () => { el.click(); }); await settle(); };
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

function world(o: { on?: boolean; worktree?: boolean } = {}) {
  const calls: unknown[][] = [], hear = new Map<string, (v: unknown) => void>(), listeners = new Set<() => void>();
  const link = {
    status: { state: "up" }, on: (k: string, fn: (v: unknown) => void) => { hear.set(k, fn); return () => {}; }, close: vi.fn(),
    call: vi.fn(async (name: string, args: unknown) => { calls.push([name, args]); return name === "picture" ? { before: "data:image/png;base64,AA==", after: "data:image/png;base64,BB==", w: 400, h: 200, all: false } : { ok: true }; }),
  };
  const consume = vi.fn(() => link);
  const conv = { id: "c1", items: [{ kind: "user", id: "u" }, { kind: "run", id: "i", runId: "r1" }], checkpoints: [] as unknown[], ...(o.worktree ? { worktree: { repo: "/r", path: "/copy" } } : {}) };
  const state = { conv, sessions: {} as Record<string, { running: boolean }>, session: { running: false } };
  const c = { mini: { settings: { labsPageAfter: o.on !== false }, link: { consume } }, get state() { return state as unknown as UiState; }, subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); } } as unknown as Controller;
  installPageWatch(c);
  const run = async (running: boolean) => { state.sessions = running ? { c1: { running } } : {}; for (const fn of listeners) fn(); await settle(); };
  const wrote = (at: number) => { conv.checkpoints = [{ id: "k", runId: "r1", createdAt: at, files: [{ path: "src/App.tsx", at }] }]; };
  const says = async (look: Record<string, unknown>) => { await act(async () => { hear.get("state")?.({ v: 1, looks: [{ key: "c1", address: "localhost:5173", look: "changed", errors: 0, at: Date.now() + 50, ...look }] }); }); await settle(); };
  return { calls, consume, run, wrote, says };
}

describe("your page after a change", () => {
  it("keeps the page as the run begins, has it looked at once files were changed, and shows it before and now", async () => {
    const w = world(); await w.run(true);
    expect(w.calls).toEqual([["hold", { key: "c1" }]]);
    const at = Date.now() + 1; w.wrote(at); await w.run(false);
    expect(w.calls.at(-1)).toEqual(["turn", { key: "c1", files: ["src/App.tsx"] }]);
    await render(<PageAfter chat="c1" changed={at} />); expect(words()).toBe("");
    await w.says({}); expect(root.querySelector("h4")?.textContent).toBe("This changed your page"); expect(words()).toContain("localhost:5173");
    await click('[aria-label="See it before and now"]');
    expect(root.querySelector('[alt="How it looked before"]')).toBeTruthy(); expect(words()).toContain("BeforeNow");
    await click('[title="Show localhost:5173"]'); expect(w.calls.at(-1)).toEqual(["show", { key: "c1" }]);
  });

  it("one line when the page looks the same or has errors, and nothing of an earlier run", async () => {
    const w = world(); await w.run(true); const at = Date.now();
    await render(<PageAfter chat="c1" changed={at} />);
    await w.says({ look: "same" }); expect(words()).toContain("Your page looks the same");
    await w.says({ look: "same", errors: 2 }); expect(words()).toContain("2 errors on your page now");
    await w.says({ at: at - 1000 }); expect(words()).toBe("");
  });

  it("asks for nothing with the lab off, in a chat with its own copy of the folder, or when nothing was changed", async () => {
    const off = world({ on: false }); await off.run(true); expect(off.consume).not.toHaveBeenCalled();
    const copy = world({ worktree: true }); await copy.run(true); copy.wrote(Date.now() + 1); await copy.run(false); expect(copy.calls.map((x) => x[0])).toEqual(["hold"]);
    const none = world(); none.wrote(5); await none.run(true); await none.run(false); expect(none.calls.map((x) => x[0])).toEqual(["hold"]);
  });

  it("names files as the page's server would, and no more than one call may carry", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the marker the paths carry
    expect(filesFor(["${workspace}/src/a.ts", "/w/b.ts"])).toEqual(["src/a.ts", "/w/b.ts"]);
    expect(JSON.stringify(filesFor(Array.from({ length: 200 }, (_, i) => `src/${"x".repeat(100)}${i}.ts`))).length).toBeLessThan(3600);
  });
});
