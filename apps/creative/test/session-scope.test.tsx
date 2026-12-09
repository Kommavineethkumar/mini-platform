// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";

const fx = vi.hoisted(() => {
  const scope = (key: string) => ({ kind: "personal" as const, key, label: { workspace: key } });
  return {
    scope, current: scope("first"), onParams: undefined as ((params: unknown) => void) | undefined,
    scopes: new Set<(value: ReturnType<typeof scope>) => void>(), room: vi.fn(),
  };
});
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  collab: {
    scope: () => fx.current,
    onScope: (fn: (typeof fx.scopes extends Set<infer T> ? T : never)) => { fx.scopes.add(fn); return () => { fx.scopes.delete(fn); }; },
    room: fx.room,
  },
  onViewParams: (fn: typeof fx.onParams) => { fx.onParams = fn; return () => { fx.onParams = undefined; }; },
  activeInterval: () => () => {},
  ui: { setTitle: () => {} },
} }));

it.each(["open room", "pending index"] as const)("never carries an earlier Creative handoff into a new workspace: %s", async mode => {
  const root = document.body.appendChild(document.createElement("div"));
  fx.current = fx.scope("first");
  const held = new Promise(() => {});
  const writes = vi.fn(async () => {});
  const room = (key: string) => ({
    scope: fx.scope(key), status: "ready", readOnly: false, entries: () => [], arrangement: () => ({}),
    presence: () => [], subscribe: () => () => {}, get: () => undefined, update: writes, close: vi.fn(),
  });
  fx.room.mockReset().mockImplementation((name: string) => {
    if (name === "sessions" && (fx.current.key === "second" || mode === "open room")) return Promise.resolve(room(fx.current.key));
    return held;
  });
  const paths = () => fx.room.mock.calls.map(([name]) => name);
  try {
    await act(() => render(<App />, root));
    await act(() => { fx.onParams?.({ session: "original", title: "Original workshop", kind: "brainstorm" }); });
    expect(root.textContent).toContain("Original workshop");
    expect(paths()).toContain("s.original");
    const count = paths().filter(name => name === "s.original").length;
    const unchangedWrites = writes.mock.calls.length;
    await act(() => { fx.current = fx.scope("second"); for (const listener of fx.scopes) listener(fx.current); });
    expect(paths().filter(name => name === "s.original")).toHaveLength(count);
    expect(root.textContent).not.toContain("Original workshop");
    expect(writes).toHaveBeenCalledTimes(unchangedWrites);
    await act(() => { fx.onParams?.({ session: "fresh", title: "New workshop", kind: "meeting" }); });
    expect(paths()).toContain("s.fresh");
    expect(root.textContent).toContain("New workshop");
    expect(writes).toHaveBeenCalledTimes(unchangedWrites + 1);
    expect(writes).toHaveBeenLastCalledWith("fresh", expect.objectContaining({ title: "New workshop" }));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
