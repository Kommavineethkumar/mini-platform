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
const portalFixture = process.env.MINI_CREATIVE_SCOPE_FIXTURE;
it.skipIf(!portalFixture)("lists a Creative handoff only in its selected workspace on a disposable Portal", async () => {
  const f = JSON.parse(portalFixture as string) as {
    base: string; org: string; workspace: string; elsewhere: string;
    author: { token: string }; peer: { token: string }; control: { token: string };
  };
  if (!/^http:\/\/127\.0\.0\.1:\d+\/portal\/v1$/.test(f.base)) throw new Error("Expected a disposable loopback Portal.");
  const root = document.body.appendChild(document.createElement("div"));
  let release!: () => void;
  const delayedIndex = new Promise<void>(resolve => { release = resolve; });
  const openSession = new Promise(() => {});
  const operations: string[] = [];
  const path = (workspace: string) => `/orgs/${f.org}/collab/workspace/${workspace}/dev.mini.creative/sessions`;
  const call = async (token: string, workspace: string, body?: unknown) => {
    const r = await fetch(f.base + path(workspace) + (body ? "/ops" : ""), {
      method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`Disposable Creative list request returned ${r.status}.`);
    return r.json();
  };
  fx.current = fx.scope(f.workspace);
  let originalIndexStarted = false;
  fx.room.mockReset().mockImplementation(async (name: string) => {
    const scope = fx.current;
    // The rows of the shelf are not what is asked here.
    if (name === "sessions.shelf") return openSession;
    if (name !== "sessions") { operations.push(`open:${scope.key}:${name}`); return openSession; }
    const token = scope.key === f.workspace ? f.author.token : f.control.token;
    const data = await call(token, scope.key) as { entries: Record<string, { value: unknown }> };
    if (scope.key === f.workspace) { originalIndexStarted = true; await delayedIndex; }
    return {
      scope, status: "ready", readOnly: false, entries: () => [], arrangement: () => ({}),
      presence: () => [], subscribe: () => () => {}, close: () => {}, get: (id: string) => data.entries[id],
      update: async (id: string, value: unknown) => {
        const reply = await call(token, scope.key, { ops: [{ op: "set", id, ifSeq: 0, value }] });
        expect(reply.rejected).toEqual([]);
        operations.push(`write:${scope.key}:${id}`);
      },
    };
  });
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(originalIndexStarted).toBe(true));
    await act(() => { fx.onParams?.({ session: "original", title: "Original workshop" }); });
    expect(root.textContent).toContain("Original workshop");
    await act(() => { fx.current = fx.scope(f.elsewhere); for (const listener of fx.scopes) listener(fx.current); });
    await vi.waitFor(() => expect(root.textContent).toContain("No sessions yet"));
    await act(async () => { release(); await delayedIndex; });
    expect(root.textContent).not.toContain("Original workshop");
    await act(() => { fx.onParams?.({ session: "fresh", title: "New workshop" }); });
    await vi.waitFor(() => expect(operations).toEqual([
      `open:${f.workspace}:s.original`, `open:${f.elsewhere}:s.fresh`, `write:${f.elsewhere}:fresh`,
    ]));
    expect(Object.keys((await call(f.peer.token, f.workspace)).entries)).toEqual([]);
    expect((await call(f.control.token, f.elsewhere)).entries).toEqual({
      fresh: expect.objectContaining({ value: expect.objectContaining({ title: "New workshop" }) }),
    });
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
  }
}, 15000);
