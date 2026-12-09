import { describe, expect, it, vi } from "vitest";
import { GUARD_MS, entryOf, recoverFromStaleBuild, reloadOnce, type RecoveryDeps } from "./assetRecovery";

const page = (entry: string) => `<!doctype html><script type="module" crossorigin src="${entry}"></script><link rel="stylesheet" href="/assets/index-Zzz.css">`;
const OLD = "/assets/index-OLDHASH.js";
const NEW = "/assets/index-NEWHASH.js";

function deps(o: Partial<RecoveryDeps> & { served?: string | null } = {}): RecoveryDeps & { mem: Map<string, string>; reload: ReturnType<typeof vi.fn> } {
  const mem = new Map<string, string>();
  const t = 1_000_000;
  const served = "served" in o ? o.served : page(NEW);
  return {
    currentEntry: () => OLD,
    fetchIndex: async () => served ?? null,
    now: () => t,
    storage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
    reload: vi.fn(),
    ...o,
    mem,
  } as never;
}

describe("entryOf", () => {
  it("finds the hashed entry script in index.html", () => {
    expect(entryOf(page(NEW))).toBe(NEW);
    expect(entryOf("<html>no script</html>")).toBeNull();
  });
});

describe("recoverFromStaleBuild", () => {
  it("reloads when the host now serves a different entry", async () => {
    const d = deps();
    expect(await recoverFromStaleBuild(d)).toBe("reloaded");
    expect(d.reload).toHaveBeenCalledOnce();
  });
  it("does not reload when the build is the same: the failure is something else and its own error stays", async () => {
    const d = deps({ served: page(OLD) });
    expect(await recoverFromStaleBuild(d)).toBe("same-build");
    expect(d.reload).not.toHaveBeenCalled();
  });
  it("does not reload when index.html cannot be read (host down)", async () => {
    const d = deps({ served: null });
    expect(await recoverFromStaleBuild(d)).toBe("unreadable");
    expect(d.reload).not.toHaveBeenCalled();
  });
  it("does not reload when it cannot tell which build it is running", async () => {
    const d = deps({ currentEntry: () => null });
    expect(await recoverFromStaleBuild(d)).toBe("same-build");
    expect(d.reload).not.toHaveBeenCalled();
  });
});

describe("reload guard", () => {
  it("reloads once per build being left, not in a loop", async () => {
    const d = deps();
    expect(await recoverFromStaleBuild(d)).toBe("reloaded");
    expect(await recoverFromStaleBuild(d)).toBe("guarded");
    expect(d.reload).toHaveBeenCalledOnce();
  });
  it("lets the next update recover too: the guard is per build, not forever", async () => {
    const d = deps();
    expect(await recoverFromStaleBuild(d)).toBe("reloaded");
    const next = { ...d, currentEntry: () => NEW, fetchIndex: async () => page("/assets/index-NEWER.js") };
    expect(await recoverFromStaleBuild(next)).toBe("reloaded");
    expect(d.reload).toHaveBeenCalledTimes(2);
  });
  it("lets the same build try again once the window has passed", () => {
    let t = 0;
    const d = { ...deps(), now: () => t };
    expect(reloadOnce(d, OLD)).toBe("reloaded");
    t = GUARD_MS - 1;
    expect(reloadOnce(d, OLD)).toBe("guarded");
    t = GUARD_MS + 1;
    expect(reloadOnce(d, OLD)).toBe("reloaded");
  });
  it("still reloads when storage is blocked", () => {
    const d = deps({ storage: { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } });
    expect(reloadOnce(d, OLD)).toBe("reloaded");
  });
});
