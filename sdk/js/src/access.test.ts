import { describe, expect, it, vi } from "vitest";
import { makeAccess, parseAccess } from "./access";
import type { CapCaller } from "./caps";

const no = (capability = "host.fs") => Object.assign(new Error("no"), { code: "capability_not_granted", detail: { capability } });
const none = { host: () => () => {}, shell: () => () => {} };
const withAnswers = (...answers: unknown[]) => {
  const request = vi.fn(async () => answers.shift());
  return { request, access: makeAccess({ request } as unknown as CapCaller, none, () => {}) };
};

describe("mini.access", () => {
  it("asks once after a refusal, then does the work again", async () => {
    const { request, access } = withAnswers({ state: "once", until: 5 });
    const run = vi.fn().mockRejectedValueOnce(no()).mockResolvedValue("done");
    expect(await access.use("host.fs", "To save it", run)).toEqual({ ok: true, value: "done" });
    expect(request).toHaveBeenCalledExactlyOnceWith("POST", "/api/v1/access/ask", { capability: "host.fs", reason: "To save it" });
  });
  it("gives a no as an answer, and does not do the work again", async () => {
    const { access } = withAnswers({ state: "off", canAsk: false, answer: "no", askAgainAt: 9 });
    const run = vi.fn().mockRejectedValue(no());
    const r = await access.use("host.fs", "To save it", run);
    expect(r).toMatchObject({ ok: false, access: { ok: false, answer: "no", askAgainAt: 9 } });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("throws what is not about this access, and asks nobody", async () => {
    const { request, access } = withAnswers();
    await expect(access.use("host.fs", "x", () => Promise.reject(no("vault")))).rejects.toThrow("no");
    await expect(access.use("host.fs", "x", () => Promise.reject(new Error("disk full")))).rejects.toThrow("disk full");
    expect(request).not.toHaveBeenCalled();
  });
  it("hears both the shell and an end by itself", () => {
    let host!: (e: never) => void, shell!: (c: { lost: string[]; back: string[] }) => void;
    const access = makeAccess({} as CapCaller, { host: (cb) => { host = cb as never; return () => {}; }, shell: (cb) => { shell = cb as never; return () => {}; } }, () => {});
    const got: unknown[] = [];
    access.onChange((c) => got.push(c));
    host({ name: "access", data: { capability: "host.fs", allowed: false } } as never);
    host({ name: "web.data", data: {} } as never);
    host({ name: "access", data: { capability: "host.git", allowed: true, once: true } } as never);
    shell({ lost: ["model"], back: ["host.fs"] });
    expect(got).toEqual([{ capability: "host.fs", allowed: false }, { capability: "model", allowed: false }, { capability: "host.fs", allowed: true }]);
  });
  it("reads an answer it does not know as not allowed", () => {
    expect(parseAccess("host.fs", { state: "granted!", canAsk: "yes" })).toEqual({ capability: "host.fs", state: "off", ok: false, canAsk: false });
  });
});
