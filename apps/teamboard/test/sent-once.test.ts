import { describe, expect, it } from "vitest";
import { boardApi } from "../src/portal";
import type { Ctx } from "../src/core";

const ctx: Ctx = { account: "a", org: "a/org_1", workspace: "a/ws_1", project: "a/prj_1" };
const fail = (code: string) => Object.assign(new Error(code), { code });

/** A portal as it is with keys: it keeps what it gets, answers a key it knows with what it made, and `lose` loses its answers. */
function portal() {
  const kept: { key: string; body: Record<string, unknown> }[] = [];
  const state = { lose: 0, refuse: 0 };
  const api = boardApi({
    request: async <T,>(_method: string, path: string, body?: unknown): Promise<T> => {
      if (state.refuse) { state.refuse--; throw fail("forbidden"); }
      const { clientId, ...rest } = body as Record<string, unknown>;
      if (!kept.some((k) => k.key === clientId)) kept.push({ key: String(clientId), body: rest });
      const n = kept.findIndex((k) => k.key === clientId);
      if (state.lose) { state.lose--; throw fail("upstream_error"); }
      return (path.endsWith("/comments") ? { comment: { id: `c${n}` } } : { task: { id: `t${n}` } }) as T;
    },
  }, ctx);
  return { api, kept, state };
}

describe("something new whose answer was lost", () => {
  it("is one task when it is sent again, and the answer is that task", async () => {
    const { api, kept, state } = portal();
    state.lose = 1;
    await expect(api.createTask({ title: "Book the hall" })).rejects.toThrow();
    expect((await api.createTask({ title: "Book the hall" })).id).toBe("t0");
    expect(kept).toHaveLength(1);
    // It is settled now, so the same words are a task of their own the next time.
    expect((await api.createTask({ title: "Book the hall" })).id).toBe("t1");
  });

  it("is one comment, and the same words under another task are another one", async () => {
    const { api, kept, state } = portal();
    state.lose = 1;
    await expect(api.addComment("a", "Done")).rejects.toThrow();
    await api.addComment("b", "Done");
    expect((await api.addComment("a", "Done")).id).toBe("c0");
    expect(kept).toHaveLength(2);
  });

  it("is two when two are sent side by side, or when one was refused before", async () => {
    const { api, kept, state } = portal();
    await Promise.all([api.createTask({ title: "Chair" }), api.createTask({ title: "Chair" })]);
    expect(kept).toHaveLength(2);
    state.refuse = 1;
    await expect(api.createTask({ title: "Table" })).rejects.toThrow();
    await api.createTask({ title: "Table" });
    expect(kept).toHaveLength(3);
  });
});
