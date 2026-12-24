// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vitest";

type Win = Window & { __MINI__?: unknown };
const w = window as Win;

const dt = (data: Record<string, string>, files: unknown[] = [], items?: { kind: string }[]) =>
  ({ getData: (t: string) => data[t] ?? "", files: files as never, items: items as never });

/** A fresh module per test: `current` is read from `window.__MINI__` when the module loads. */
async function load(environment?: { id: string; name: string; kind: "local" | "remote" }) {
  w.__MINI__ = { token: "t", hostUrl: "http://h", desktop: true, ...(environment ? { environment } : {}) };
  vi.resetModules();
  return import("./drop");
}
const REMOTE = { id: "env_1", name: "Studio", kind: "remote" } as const;

beforeEach(() => { delete w.__MINI__; });

test("a dropped file in a remote window is remote-unsupported", async () => {
  const { readDrop } = await load(REMOTE);
  const read = vi.fn();
  const file = { name: "a.minipkg", path: "/Users/me/a.minipkg", get slice() { read(); return undefined; } };
  expect(readDrop(dt({}, [file]))).toEqual({ kind: "remote-unsupported" });
  expect(readDrop(dt({}, [], [{ kind: "file" }]))).toEqual({ kind: "remote-unsupported" });
  // a file wins over a path typed as text in the same drop
  expect(readDrop(dt({ "text/plain": "/srv/apps/thing.minipkg" }, [{ name: "b.minipkg" }]))).toEqual({ kind: "remote-unsupported" });
  expect(read).not.toHaveBeenCalled();
});

test("a file:// uri-list in a remote window is remote-unsupported", async () => {
  const { readDrop } = await load(REMOTE);
  expect(readDrop(dt({ "text/uri-list": "# from Finder\r\nfile:///Users/me/a.minipkg" }))).toEqual({ kind: "remote-unsupported" });
  expect(readDrop(dt({ "text/plain": "file:///Users/me/a.minipkg" }))).toEqual({ kind: "remote-unsupported" });
});

test("a typed path dropped as text is still accepted in a remote window", async () => {
  const { readDrop } = await load(REMOTE);
  expect(readDrop(dt({ "text/plain": "/srv/apps/thing.minipkg" }))).toEqual({ kind: "path", path: "/srv/apps/thing.minipkg" });
  expect(readDrop(dt({}))).toEqual({ kind: "none" });
});

test("a dropped file in a local window behaves as before", async () => {
  for (const env of [undefined, { id: "local", name: "This computer", kind: "local" } as const]) {
    const { readDrop } = await load(env);
    const native = { name: "a.minipkg", path: "/x/a.minipkg" };
    expect(readDrop(dt({}, [native]))).toEqual({ kind: "path", path: "/x/a.minipkg", file: native });
    expect(readDrop(dt({ "text/uri-list": "file:///x/a.minipkg" }))).toEqual({ kind: "path", path: "/x/a.minipkg" });
    const f = { name: "c.minipkg" };
    expect(readDrop(dt({}, [f]))).toEqual({ kind: "file", file: f });
  }
});
