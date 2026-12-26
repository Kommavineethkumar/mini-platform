import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../worker";
import { CHECK_PREFIX, RUNS_PREFIX } from "./core/store";

const check = { v: 1, id: "c1", name: "Join", at: 2, blanks: [{ name: "email", default: "ada@example.com" }], steps: [{ id: "s1", do: "open", url: "https://shop.example/join" }, { id: "s2", do: "blind", what: "file" }] };
const store: Record<string, unknown> = { [`${CHECK_PREFIX}c1`]: check, [`${CHECK_PREFIX}bad`]: { v: 1, name: "" }, [`${RUNS_PREFIX}c1`]: { facts: [{ ok: false, at: 9, ms: 4, said: "Failed at step 1: x" }] } };
const ctx = (over: Record<string, unknown> = {}) => ({
  actor: { kind: "user" }, settings: { labsPageChecks: true },
  cap: vi.fn(async (_c: string, op: string, a: { prefix: string; key: string }) => (op === "list" ? { keys: Object.keys(store).filter((k) => k.startsWith(a.prefix)) } : { value: store[a.key] ?? null })), ...over,
});
const list = (c: ReturnType<typeof ctx>) => (worker as unknown as Record<string, (input: unknown, c: unknown) => Promise<unknown>>)["browser.checks.list.v1"]?.({}, c);
afterEach(() => vi.unstubAllGlobals());

describe("browser.checks.list.v1", () => {
  it("answers in the worker, whose engine has no URL", async () => {
    vi.stubGlobal("URL", undefined);
    expect(await list(ctx())).toEqual({ checks: [{ id: "c1", name: "Join", startHost: "shop.example", steps: 1, inputs: check.blanks, last: { ok: false, at: 9, ms: 4, said: "Failed at step 1: x" } }] });
  });
  it("reads nothing for an agent, an outside assistant, a task or another company's app, or with the switch off", async () => {
    for (const over of [{ actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "external" } }, { task: "run_1" }, { actor: { kind: "app", appId: "com.example.x" } }]) {
      const c = ctx(over);
      await expect(list(c)).rejects.toMatchObject({ code: "forbidden", message: "Page checks are the person's own. An agent can't list, run or record them." });
      expect(c.cap).not.toHaveBeenCalled();
    }
    await expect(list(ctx({ settings: {} }))).rejects.toMatchObject({ code: "conflict", message: "Turn on Page checks in Labs first." });
  });
});
