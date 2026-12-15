// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerShare } from "../src/ui/AnswerShare";
import { sha256Hex } from "../src/core/store";
import type { KvStore } from "../src/core/types";

const need = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

let root: HTMLDivElement;
const scope = { account: "account", org: "org", workspace: "workspace", project: "project" };
const answer = { runId: "run", title: "Agent answer", content: "Exact reviewed answer." };
const identity = { projectAnswerSharing: 1, user: { id: "author" }, orgs: [{ id: "org", workspaces: [{ id: "workspace",
  projects: [{ id: "project", name: "Brief review" }] }] }] };
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const click = (name: string) => act(async () => button(name)?.click());
const shown = (name: string) => vi.waitFor(() => expect(button(name)).toBeTruthy());
const has = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

function fixtures() {
  const saved = new Map<string, unknown>();
  const kv: KvStore = {
    get: async <T,>(key: string) => saved.get(key) as T | undefined,
    set: async () => { throw new Error("No blind writes"); },
    compareExchange: async (key, expected, value) => {
      if (JSON.stringify(saved.get(key)) !== JSON.stringify(expected)) return false;
      if (value === undefined) saved.delete(key); else saved.set(key, structuredClone(value));
      return true;
    },
  };
  const request = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
    if (path === "/me") return identity;
    if (method === "POST") throw new Error("Reply lost");
    const key = path.split("/").at(-1);
    return { state: "shared", snapshotId: `snap_${sha256Hex(`agent-answer-v1\0author\0${key}`)}`,
      projectId: scope.project, contentSha256: sha256Hex(answer.content) };
  });
  return { request, kv, saved,
    draw: (verify = async () => true, current = () => true) => act(async () => render(<AnswerShare answer={answer} scope={scope} portal={{ request }} kv={kv} current={current} verify={verify} />, root)),
  };
}

describe("retrying the initial share review checks", () => {
  const retryName = "Retry project check";
  const attemptKey = `answer-share/v1/${sha256Hex(JSON.stringify([scope.account, scope.org, scope.workspace, scope.project, identity.user.id, answer.runId]))}`;
  const getMe = [scope.account, "GET", "/me"];
  const holdIdentity = () => {
    let finish!: (value: typeof identity) => void;
    const pending = new Promise<typeof identity>(resolve => { finish = resolve; });
    return { pending, finish };
  };

  it("rechecks the same project once without publishing when the first identity read fails", async () => {
    const { request, draw, kv, saved } = fixtures();
    request.mockRejectedValueOnce(new Error("Fixture identity temporarily unavailable"));
    const get = vi.spyOn(kv, "get");
    const swap = vi.spyOn(kv, "compareExchange");
    const verify = vi.fn(async () => true);
    await draw(verify); await click("Share answer"); await shown(retryName);
    expect(root.textContent).toContain("Nothing was sent.");
    expect(root.textContent).not.toContain(answer.content);
    expect(request.mock.calls).toEqual([getMe]);
    expect(get).not.toHaveBeenCalled();

    await act(async () => { const retry = need(button(retryName), "retry button"); retry.click(); retry.click(); });
    await shown("Share this answer");
    expect(root.textContent).toContain(answer.content);
    expect(root.textContent).toContain("Brief review");
    expect(request.mock.calls).toEqual([getMe, getMe]);
    expect(get).toHaveBeenCalledExactlyOnceWith(attemptKey);
    expect(swap).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect(saved.size).toBe(0);
  });

  it("keeps an earlier attempt check-only after a failed local journal read", async () => {
    const { request, draw, kv, saved } = fixtures();
    const entry = { attempt: { ...scope, author: identity.user.id, key: `1111111111111.${"a".repeat(32)}`, contentSha256: sha256Hex(answer.content) } };
    saved.set(attemptKey, entry);
    const get = vi.spyOn(kv, "get").mockRejectedValueOnce(new Error("Fixture journal unavailable"));
    const swap = vi.spyOn(kv, "compareExchange");
    const write = vi.spyOn(kv, "set");
    await draw(); await click("Share answer"); await shown(retryName);
    expect(button("Share this answer")).toBeUndefined();
    expect(button("Check Portal")).toBeUndefined();
    expect(root.textContent).toContain("Could not check saved share state.");
    await click(retryName); await shown("Check Portal");
    expect(button("Share this answer")).toBeUndefined();
    expect(request.mock.calls).toEqual([getMe, getMe]);
    expect(get.mock.calls).toEqual([[attemptKey], [attemptKey]]);
    expect(swap).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect([...saved]).toEqual([[attemptKey, entry]]);
  });

  it("never replaces a known Portal author after the local check fails", async () => {
    const { request, draw, kv } = fixtures();
    const get = vi.spyOn(kv, "get").mockRejectedValueOnce(new Error("Fixture journal unavailable"));
    const swap = vi.spyOn(kv, "compareExchange");
    request.mockResolvedValueOnce(identity).mockResolvedValueOnce({ ...identity, user: { id: "other-author" } });
    await draw(); await click("Share answer"); await shown(retryName);
    await click(retryName); await has("The Portal account changed.");
    expect(button(retryName)).toBeUndefined();
    expect(button("Share this answer")).toBeUndefined();
    expect(button("Check Portal")).toBeUndefined();
    expect(root.textContent).not.toContain(answer.content);
    expect(request.mock.calls).toEqual([getMe, getMe]);
    expect(get).toHaveBeenCalledExactlyOnceWith(attemptKey);
    expect(swap).not.toHaveBeenCalled();
  });

  it("does not let a held Retry complete in a newer opening", async () => {
    const { request, draw, kv } = fixtures();
    const held = holdIdentity();
    const get = vi.spyOn(kv, "get");
    const swap = vi.spyOn(kv, "compareExchange");
    request.mockRejectedValueOnce(new Error("Fixture read failed")).mockReturnValueOnce(held.pending);
    try {
      await draw(); await click("Share answer"); await shown(retryName);
      await click(retryName);
      expect(request.mock.calls).toEqual([getMe, getMe]);
      expect(button("Cancel")?.disabled).toBe(false);
      await click("Cancel");
      await click("Share answer"); await shown("Share this answer");
      await act(async () => {
        held.finish({ ...identity, orgs: [{ id: scope.org, workspaces: [{ id: scope.workspace,
          projects: [{ id: scope.project, name: "Earlier fixture project" }] }] }] });
        await held.pending;
      });
      expect(root.textContent).not.toContain("Earlier fixture project");
      expect(root.textContent).toContain("Brief review");
      expect(request.mock.calls).toEqual([getMe, getMe, getMe]);
      expect(get).toHaveBeenCalledExactlyOnceWith(attemptKey);
      expect(swap).not.toHaveBeenCalled();
    } finally { held.finish(identity); }
  });

  it("retires a still-painted Retry when Cancel or scope change happens first", async () => {
    const { request, draw, kv } = fixtures();
    const get = vi.spyOn(kv, "get");
    let current = true;
    request.mockRejectedValueOnce(new Error("Fixture read failed")).mockRejectedValueOnce(new Error("Fixture new read failed"));
    await draw(undefined, () => current); await click("Share answer"); await shown(retryName);
    await act(async () => { const retry = need(button(retryName), "retry button"); need(button("Cancel"), "Cancel button").click(); retry.click(); });
    expect(request.mock.calls).toEqual([getMe]);
    await click("Share answer"); await shown(retryName);
    await act(async () => { current = false; need(button(retryName), "retry button").click(); });
    expect(request.mock.calls).toEqual([getMe, getMe]);
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    { response: { ...identity, projectAnswerSharing: 0 }, wording: "does not support sharing Agent answers" },
    { response: { ...identity, orgs: [] }, wording: "original project is not available" },
  ])("does not retry a known block: $wording", async ({ response, wording }) => {
    const { request, draw, kv } = fixtures();
    request.mockResolvedValueOnce(response);
    const get = vi.spyOn(kv, "get");
    await draw(); await click("Share answer"); await has(wording);
    expect(button(retryName)).toBeUndefined();
    expect(button("Share this answer")).toBeUndefined();
    expect(request.mock.calls).toEqual([getMe]);
    expect(get).not.toHaveBeenCalled();
  });
});

it("distinguishes a pending saved-answer receipt check from a previous unconfirmed result", async () => {
  const { request, draw, kv, saved } = fixtures();
  const key = `1111111111111.${"a".repeat(32)}`;
  const digest = sha256Hex(answer.content);
  const marker = `answer-share/v1/${sha256Hex(JSON.stringify([scope.account, scope.org, scope.workspace, scope.project, identity.user.id, answer.runId]))}`;
  const entry = { attempt: { ...scope, author: identity.user.id, key, contentSha256: digest } };
  saved.set(marker, entry);
  const receipt = { state: "shared", snapshotId: `snap_${sha256Hex(`agent-answer-v1\0author\0${key}`)}`,
    projectId: scope.project, contentSha256: digest };
  let finish!: (value: typeof receipt) => void;
  const held = new Promise<typeof receipt>(resolve => { finish = resolve; });
  const persist = vi.spyOn(kv, "compareExchange");
  const verify = vi.fn(async () => true);
  try {
    await draw(verify); await click("Share answer"); await shown("Check Portal");
    request.mockResolvedValueOnce(identity).mockRejectedValueOnce(new Error("Fixture receipt unavailable"));
    await click("Check Portal"); await has("Portal did not confirm the share.");
    request.mockResolvedValueOnce(identity).mockReturnValueOnce(held);
    const check = need(button("Check Portal"), "Check Portal button");
    await act(() => { check.click(); check.click(); });
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(5));
    const statuses = () => [...root.querySelectorAll('[role="status"]')].map(el => el.textContent);
    expect(statuses()).toContain("Checking the saved share in Portal… Mini will not send it again.");
    expect(root.textContent).not.toContain("Portal did not confirm the share.");
    expect(check.disabled).toBe(true);
    expect(button("Share this answer")).toBeUndefined();
    expect(persist).not.toHaveBeenCalled();
    expect([...saved]).toEqual([[marker, entry]]);

    await act(async () => { finish(receipt); await held; });
    await has("Your teammates can open it");
    expect(statuses()).not.toContain("Checking the saved share in Portal… Mini will not send it again.");
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(request.mock.calls[4]).toEqual(request.mock.calls[2]);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(verify).not.toHaveBeenCalled();
  } finally { finish(receipt); }
});

it("announces the original answer share while waiting for its exact Portal receipt", async () => {
  const { request, draw } = fixtures();
  const pendingStatus = "Waiting for Portal to confirm sharing this answer…";
  const statuses = () => [...root.querySelectorAll('[role="status"]')].map(el => el.textContent);
  type Receipt = { state: string; snapshotId: string; projectId: string; contentSha256: string };
  let release!: (value: Receipt) => void;
  const held = new Promise<Receipt>(resolve => { release = resolve; });
  const fallback = need(request.getMockImplementation(), "fixture request");
  request.mockImplementation((...args) => args[1] === "POST" ? held : fallback(...args));
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
  let receipt: Receipt = { state: "shared", snapshotId: "snap_fixture", projectId: scope.project, contentSha256: sha256Hex(answer.content) };
  try {
    await draw(); await click("Share answer"); await shown("Share this answer");
    expect(statuses()).not.toContain(pendingStatus);
    const submit = need(button("Share this answer"), "share");
    await act(() => { submit.click(); submit.click(); });
    await vi.waitFor(() => expect(posts()).toHaveLength(1));
    const key = need(posts()[0][2].split("/").at(-1), "attempt key");
    receipt = { ...receipt, snapshotId: "snap_" + sha256Hex("agent-answer-v1\0author\0" + key) };
    expect(statuses()).toContain(pendingStatus);
    expect(root.textContent).not.toContain("Your teammates can open it");
    expect(button("Check Portal")).toBeUndefined();
    expect(submit.disabled).toBe(true);
    expect(posts()[0][3]).toEqual({ title: answer.title, content: answer.content });
    await act(async () => { release(receipt); await held; });
    await has("Your teammates can open it");
    expect(statuses()).not.toContain(pendingStatus);
    expect(posts()).toHaveLength(1);
    expect(request.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET", "POST"]);
  } finally { release(receipt); }
});

it("cancels without a share, then confirms once and reopens with read-only recovery", async () => {
  const { request, draw } = fixtures();
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
  await draw(); await click("Share answer"); await shown("Share this answer");
  await has("Brief review"); await has(answer.content);
  await click("Cancel");
  expect(posts()).toHaveLength(0);
  await click("Share answer"); await shown("Share this answer");
  await act(async () => { button("Share this answer")?.click(); button("Share this answer")?.click(); });
  await has("Portal did not confirm the share.");
  expect(posts()).toHaveLength(1);
  expect(posts()[0][3]).toEqual({ title: answer.title, content: answer.content });
  await click("Cancel");
  await click("Share answer"); await shown("Check Portal");
  expect(button("Share this answer")).toBeUndefined();
  await click("Check Portal"); await has("Your teammates can open it");
  expect(posts()).toHaveLength(1);
});

it("does not share if the saved answer no longer matches the review", async () => {
  const { request, saved, draw } = fixtures();
  await draw(async () => false);
  await click("Share answer"); await shown("Share this answer");
  await click("Share this answer"); await has("The answer or project changed");
  expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  expect(saved.size).toBe(0);
});

it("shares the reviewed answer once even if the local reservation committed without a reply", async () => {
  const { request, kv, saved, draw } = fixtures();
  const swap = kv.compareExchange;
  if (!swap) throw new Error("Missing fixture compareExchange");
  let lost = 0;
  kv.compareExchange = async (key, before, after) => {
    const confirmed = await swap(key, before, after);
    if (before === undefined && confirmed) {
      lost++;
      throw new Error("Lost the local storage reply");
    }
    return confirmed;
  };
  const posts = () => request.mock.calls.filter(([, method]) => method === "POST");

  await draw(); await click("Share answer"); await shown("Share this answer");
  await click("Share this answer");
  await vi.waitFor(() => expect(root.textContent).toMatch(/Lost the local storage reply|Portal did not confirm the share/));
  expect(lost).toBe(1);
  expect(posts()).toHaveLength(1);
  expect(posts()[0][3]).toEqual({ title: answer.title, content: answer.content });
  await has("Portal did not confirm the share.");
  expect(JSON.stringify([...saved.values()])).not.toContain(answer.content);
  await click("Check Portal"); await has("Your teammates can open it");
  expect(posts()).toHaveLength(1);
});
