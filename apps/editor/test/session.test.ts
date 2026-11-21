import { describe, expect, it } from "vitest";
import { MAX_SESSION_TABS, SessionStore, readSession, sessionKey, toSession } from "../src/session";

const memory = () => {
  const m = new Map<string, string>();
  return { m, kv: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
};

describe("open-tabs memory", () => {
  it("keeps workspace files, the one in front and its cursor; never draft tabs", () => {
    expect(toSession(["a.ts", "draft:1234", "src/b.md", "a.ts"], "src/b.md", { line: 12, column: 4 }))
      .toEqual({ paths: ["a.ts", "src/b.md"], active: "src/b.md", line: 12, column: 4 });
    expect(toSession(["a.ts"], "draft:1", { line: 3, column: 1 })).toEqual({ paths: ["a.ts"], active: null });
    expect(toSession(["draft:1"], "draft:1")).toBeNull();
    expect(toSession([], null)).toBeNull();
  });
  it("remembers at most MAX_SESSION_TABS, dropping the oldest", () => {
    const paths = Array.from({ length: MAX_SESSION_TABS + 5 }, (_, i) => `f${i}.ts`);
    const s = toSession(paths, "f0.ts")!;
    expect(s.paths).toHaveLength(MAX_SESSION_TABS);
    expect(s.paths[0]).toBe("f5.ts");
    expect(s.active).toBeNull();
  });
  it("reads stored values defensively", () => {
    expect(readSession(null)).toBeNull();
    expect(readSession({ paths: "a.ts" })).toBeNull();
    expect(readSession({ paths: ["a.ts", 7, "", "draft:x"], active: "a.ts", line: 0 })).toEqual({ paths: ["a.ts"], active: "a.ts" });
    expect(readSession({ paths: ["a.ts"], active: "a.ts", line: 5 })).toEqual({ paths: ["a.ts"], active: "a.ts", line: 5, column: 1 });
  });
  it("stores per workspace, and forgets when nothing is open", () => {
    const { m, kv } = memory();
    const store = new SessionStore(kv);
    store.save("local:a", toSession(["x.ts"], "x.ts", { line: 2, column: 3 }));
    store.save("local:b", toSession(["y.ts"], null));
    expect(store.load("local:a")).toEqual({ paths: ["x.ts"], active: "x.ts", line: 2, column: 3 });
    expect(store.load("local:b")).toEqual({ paths: ["y.ts"], active: null });
    store.save("local:a", null);
    expect(m.has(sessionKey("local:a"))).toBe(false);
    expect(store.load("local:a")).toBeNull();
    m.set(sessionKey("local:c"), "{not json");
    expect(store.load("local:c")).toBeNull();
    expect(new SessionStore(null).load("local:a")).toBeNull();
  });
});
