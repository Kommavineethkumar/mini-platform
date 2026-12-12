import { describe, expect, it, vi } from "vitest";
import { newAnswerShareAttempt } from "../src/core/answer-share";
import { answerShareJournal } from "../src/core/answer-share-journal";
import { sha256Hex } from "../src/core/store";
import type { KvStore } from "../src/core/types";

const target = { account: "account", org: "org", workspace: "workspace", project: "project", projectName: "Brief review", author: "author" };
const identity = { projectAnswerSharing: 1, user: { id: "author" }, orgs: [{ id: "org", workspaces: [{ id: "workspace",
  projects: [{ id: "project", name: "Brief review" }] }] }] };
const review = { runId: "run", title: "Agent answer", content: "Exact approved answer with private-source-independent text" };
function fixtures() {
  const saved = new Map<string, unknown>();
  const kv: KvStore = {
    get: async <T,>(key: string) => saved.get(key) as T | undefined,
    set: async () => { throw new Error("Blind writes not allowed"); },
    compareExchange: async (key, before, after) => {
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(before)) return false;
      if (after === undefined) saved.delete(key); else saved.set(key, structuredClone(after));
      return true;
    },
  };
  const request = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
    if (path === "/me") return identity;
    if (method === "POST") throw new Error("Confirmation lost");
    const key = path.split("/").at(-1);
    return { state: "shared", snapshotId: "snap_" + sha256Hex(`agent-answer-v1\0author\0${key}`),
      projectId: "project", contentSha256: sha256Hex(review.content) };
  });
  return { kv, saved, request, journal: (current = () => true) => answerShareJournal({ request }, kv, target, current) };
}

describe("one durable reviewed answer", () => {
  it("two views claim once, then reopen and confirm with GET without keeping answer text", async () => {
    const { request, saved, journal } = fixtures();
    const results = await Promise.all([journal().submit(review), journal().submit(review)]);
    expect(results).toEqual([{ state: "unconfirmed" }, { state: "unconfirmed" }]);
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    expect(posts()).toHaveLength(1);
    expect(posts()[0][3]).toEqual({ title: review.title, content: review.content });
    expect(JSON.stringify([...saved.values()])).not.toContain(review.content);
    const confirmed = await journal().check(review.runId);
    expect(confirmed).toMatchObject({ state: "shared" });
    expect(posts()).toHaveLength(1);
    expect(request.mock.calls.some(([account, method, path]) => account === target.account && method === "GET" && path === posts()[0][2])).toBe(true);
  });

  it("keeps a lost-reply check retryable through an identity outage without sending again", async () => {
    const { request, journal } = fixtures();
    const open = journal();
    await expect(open.submit(review)).resolves.toEqual({ state: "unconfirmed" });
    request.mockRejectedValueOnce(new Error("Portal temporarily unreachable"));
    await expect(open.check(review.runId)).resolves.toEqual({ state: "unconfirmed" });
    await expect(open.check(review.runId)).resolves.toMatchObject({ state: "shared" });
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  });

  it("can recover the same exact receipt after display names change but not after the author changes", async () => {
    const { request, journal } = fixtures();
    const open = journal();
    await expect(open.submit(review)).resolves.toEqual({ state: "unconfirmed" });
    request.mockResolvedValueOnce({ ...identity, user: { id: "replacement" } });
    await expect(open.check(review.runId)).resolves.toEqual({ state: "stale" });
    expect(request.mock.calls.at(-1)?.[2]).toBe("/me");
    const renamed = structuredClone(identity);
    renamed.orgs[0].workspaces[0].projects[0].name = "Renamed brief review";
    request.mockResolvedValueOnce(renamed);
    await expect(open.check(review.runId)).resolves.toMatchObject({ state: "shared" });
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  });

  it("makes no write after leaving the review while storage reserves it", async () => {
    const { kv, request, saved, journal } = fixtures();
    let active = true;
    const swap = kv.compareExchange!;
    kv.compareExchange = async (...args) => {
      const acquired = await swap(...args);
      if (args[2]) active = false;
      return acquired;
    };
    await expect(journal(() => active).submit(review)).resolves.toEqual({ state: "stale" });
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(saved.size).toBe(0);
  });

  it.each(["missing", "another view"] as const)("does not send after a failed journal write if the exact marker is %s", async (state) => {
    const { kv, request, saved, journal } = fixtures();
    const swap = kv.compareExchange;
    if (!swap) throw new Error("Missing fixture compareExchange");
    const other = { attempt: newAnswerShareAttempt(target, review.content) };
    const problem = new Error("Lost the local storage reply");
    kv.compareExchange = async (key, before) => {
      if (state === "another view") await swap(key, before, other);
      throw problem;
    };
    const verify = vi.fn(async () => true);
    await expect(journal().submit(review, verify)).rejects.toBe(problem);
    expect(verify).not.toHaveBeenCalled();
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect([...saved.values()]).toEqual(state === "another view" ? [other] : []);
  });

  it("clears only its own undispatched marker if the exact review was closed during readback", async () => {
    const { kv, request, saved, journal } = fixtures();
    let active = true;
    const swap = kv.compareExchange;
    if (!swap) throw new Error("Missing fixture compareExchange");
    kv.compareExchange = async (key, before, after) => {
      const acquired = await swap(key, before, after);
      if (before === undefined && acquired) throw new Error("Lost the local storage reply");
      return acquired;
    };
    const get = kv.get.bind(kv);
    kv.get = async <T,>(key: string) => {
      const entry = await get<T>(key);
      active = false;
      return entry;
    };
    const verify = vi.fn(async () => true);
    await expect(journal(() => active).submit(review, verify)).resolves.toEqual({ state: "stale" });
    expect(verify).not.toHaveBeenCalled();
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(saved.size).toBe(0);
  });
});
