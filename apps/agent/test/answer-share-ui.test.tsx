// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnswerShare } from "../src/ui/AnswerShare";
import { sha256Hex } from "../src/core/store";
import type { KvStore } from "../src/core/types";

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
    return { state: "shared", snapshotId: "snap_" + sha256Hex(`agent-answer-v1\0author\0${key}`),
      projectId: scope.project, contentSha256: sha256Hex(answer.content) };
  });
  return { request, kv, saved,
    draw: (verify = async () => true) => act(async () => render(<AnswerShare answer={answer} scope={scope} portal={{ request }} kv={kv} current={() => true} verify={verify} />, root)),
  };
}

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
