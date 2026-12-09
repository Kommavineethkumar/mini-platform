// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";

const fixture = vi.hoisted(() => {
  const env = process.env;
  return {
    base: env.MINI_P207_LOOPBACK,
    token: env.MINI_P207_MEMBER,
    context: { account: "fixture", org: env.MINI_P207_ORG, workspace: env.MINI_P207_WORKSPACE, project: env.MINI_P207_PROJECT },
    request: vi.fn<(account: string, method: string, path: string, body?: unknown) => Promise<unknown>>(),
  };
});
vi.mock("@mini/sdk", () => ({ mini: {
  context: fixture.context, on: () => () => {}, ui: {},
  portal: { request: fixture.request },
} }));

it.skipIf(!fixture.base)("renders the partial-success outcome from a disposable Portal", async () => {
  const base = new URL(fixture.base!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  expect(fixture.token).toBeTruthy();
  const updatesPath = "projects/" + fixture.context.project + "/updates";
  const snapshotsPath = "orgs/" + fixture.context.org + "/snapshots";
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let recorded = false;
  let snapshotStatus: number | undefined;
  fixture.request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe("fixture");
    const update = path === updatesPath;
    const snapshot = path === snapshotsPath && method === "POST";
    const seen = method === "POST" && /^project-updates\/[^/]+\/seen$/.test(path);
    if (!update && !snapshot && !seen) throw new Error("Unexpected fixture path: " + path);
    if (seen) return {}; // avoid a second real write when the writer reopens
    const target = new URL(base.toString().replace(/\/$/, "") + "/" + path);
    const response = await fetch(target, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Authorization: "Bearer " + fixture.token, "Content-Type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(3000),
    });
    const value = await response.json();
    if (snapshot) snapshotStatus = response.status;
    if (!response.ok) throw new Error("Portal refused request (" + response.status + ")");
    if (update && method === "POST") { recorded = true; await hold; }
    return value;
  });

  const root = document.createElement("div");
  document.body.append(root);
  const enter = (text: string) => act(async () => {
    const area = root.querySelector("textarea")!;
    area.value = text;
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await act(async () => { render(<App />, root); });
    await enter("Fixture submitted check-in");
    await act(async () => { root.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(); });
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in")!;
    await act(() => button.click());
    await vi.waitFor(() => expect(recorded).toBe(true));
    await enter("Unsaved next fixture draft");
    await act(async () => { release(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted, but the snapshot was not shared."));
    expect(snapshotStatus).toBe(400);
    expect(root.querySelector("textarea")?.value).toBe("Unsaved next fixture draft");
    expect(fixture.request.mock.calls.filter(([, m, p]) => m === "POST" && p === updatesPath)).toHaveLength(1);
    await act(async () => { render(null, root); });
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture submitted check-in"));
    expect(fixture.request.mock.calls.filter(([, m, p]) => m === "POST" && p === updatesPath)).toHaveLength(1);
  } finally {
    release();
    await act(async () => { render(null, root); });
    root.remove();
  }
});
