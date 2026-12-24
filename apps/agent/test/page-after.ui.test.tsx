// @vitest-environment happy-dom
import { type ComponentChild, render as put } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import type { Controller, UiState } from "../src/ui/controller";
import { PageAfter } from "../src/ui/pageafter/PageAfter";
import { filesFor, installPageWatch, wroteIn } from "../src/ui/pageafter/watch";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { put(null, root); });
const render = (x: ComponentChild) => act(() => { put(x, root); });
const words = () => root.textContent ?? "";
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); if (!el) throw new Error(`no ${selector}`); await act(async () => { el.click(); }); await settle(); };
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

const READ = { kind: "tool", action: "files.read.v1", risk: "read", status: "ok", input: { path: "src/b.ts" } };
const WRITE = { kind: "tool", action: "files.write.v1", risk: "write_local", status: "ok", input: { path: "src/App.tsx", content: "" } };

function world(o: { on?: boolean; worktree?: boolean } = {}) {
  const calls: unknown[][] = [], hear = new Map<string, (v: unknown) => void>(), listeners = new Set<() => void>();
  const link = {
    status: { state: "up" }, on: (k: string, fn: (v: unknown) => void) => { hear.set(k, fn); return () => {}; }, close: vi.fn(),
    call: vi.fn(async (name: string, args: unknown) => { calls.push([name, args]); return name === "picture" ? { before: "data:image/png;base64,AA==", after: "data:image/png;base64,BB==", w: 400, h: 200, all: false } : { ok: true }; }),
  };
  const consume = vi.fn(() => link);
  const state = { conv: { id: "c1", ...(o.worktree ? { worktree: { repo: "/r", path: "/copy" } } : {}) }, runs: {} as Record<string, unknown>, sessions: {} as Record<string, unknown>, session: { running: false } };
  const c = { mini: { settings: { labsPageAfter: o.on !== false }, link: { consume } }, get state() { return state as unknown as UiState; }, subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); } } as unknown as Controller;
  installPageWatch(c);
  const tell = async () => { for (const fn of listeners) fn(); await settle(); };
  const starts = async () => { state.sessions = { c1: { running: true, runId: "r1" } }; await tell(); };
  const ends = async (steps: unknown[]) => { state.sessions = {}; state.runs = { r1: { id: "r1", conversationId: "c1", endedAt: 9, steps } }; await tell(); };
  const says = async (look: Record<string, unknown>) => { await act(async () => { hear.get("state")?.({ v: 1, looks: [{ key: "r1", address: "localhost:5173", look: "changed", errors: 0, at: 5, ...look }] }); }); await settle(); };
  return { calls, consume, starts, ends, says };
}

describe("your page after a change", () => {
  it("keeps the page as the run begins, has it looked at once something was changed, and shows it before and now", async () => {
    const w = world(); await w.starts(); await w.starts();
    expect(w.calls).toEqual([["hold", { key: "r1" }]]);
    await w.ends([READ, WRITE]);
    expect(w.calls.slice(1)).toEqual([["turn", { key: "r1", files: ["src/App.tsx"] }]]);
    await render(<PageAfter run="r1" />); expect(words()).toBe("");
    await w.says({}); expect(root.querySelector("h4")?.textContent).toBe("This changed your page"); expect(words()).toContain("localhost:5173");
    await click('[aria-label="See it before and now"]');
    expect(root.querySelector('[alt="How it looked before"]')).toBeTruthy(); expect(words()).toContain("BeforeNow");
    await click('[title="Show localhost:5173"]'); expect(w.calls.at(-1)).toEqual(["show", { key: "r1" }]);
  });

  it("one line when the page looks the same or has errors, and nothing under another run", async () => {
    const w = world(); await render(<PageAfter run="r1" />);
    await w.says({ look: "same" }); expect(words()).toContain("Your page looks the same");
    await w.says({ look: "same", errors: 2 }); expect(words()).toContain("2 errors on your page now");
    await w.says({ key: "r2" }); expect(words()).toBe("");
  });

  it("asks for nothing with the lab off, in a chat with its own copy of the folder, or when nothing was changed", async () => {
    const off = world({ on: false }); await off.starts(); expect(off.consume).not.toHaveBeenCalled();
    const copy = world({ worktree: true }); await copy.starts(); await copy.ends([WRITE]); expect(copy.calls.map((x) => x[0])).toEqual(["hold"]);
    const none = world(); await none.starts(); await none.ends([READ, { ...WRITE, status: "denied" }]); expect(none.calls.map((x) => x[0])).toEqual(["hold"]);
  });

  it("a command or another agent may have changed anything: the page is looked at, with no file named", () => {
    expect(wroteIn({ steps: [{ kind: "agent", risk: "write_local", status: "ok" }] } as unknown as Run)).toEqual([]);
    expect(wroteIn({ steps: [{ kind: "tool", action: "terminal.run.v1", risk: "write_external", status: "ok" }] } as unknown as Run)).toEqual([]);
    expect(wroteIn({ steps: [{ kind: "tool", action: "browser.click.v1", risk: "write_external", status: "ok" }] } as unknown as Run)).toBeNull();
  });

  it("names no more files than one call may carry", () => {
    expect(JSON.stringify(filesFor(Array.from({ length: 200 }, (_, i) => `src/${"x".repeat(100)}${i}.ts`))).length).toBeLessThan(3600);
  });
});
