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
    recipient: env.MINI_P207_RECIPIENT,
    outside: env.MINI_P207_OUTSIDE,
    context: { account: "fixture", org: env.MINI_P207_ORG, workspace: env.MINI_P207_WORKSPACE, project: env.MINI_P207_PROJECT },
    rejectSnapshot: env.MINI_P207_REJECT_SNAPSHOT === "1",
    release: env.MINI_P207_RELEASE === "1",
    store: new Map<string, unknown>(),
    request: vi.fn<(account: string, method: string, path: string, body?: unknown) => Promise<unknown>>(),
  };
});
vi.mock("@mini/sdk", () => ({ mini: {
  context: fixture.context, on: () => () => {}, ui: {}, cap: async () => ({ value: null }),
  kv: {
    async get(key: string, workspace: string) {
      expect(workspace).toBe(fixture.context.workspace);
      return structuredClone(fixture.store.get(key));
    },
    async compareExchange(key: string, before: unknown, after: unknown, workspace: string) {
      expect(workspace).toBe(fixture.context.workspace);
      if (JSON.stringify(fixture.store.get(key)) !== JSON.stringify(before)) return false;
      if (after === undefined) fixture.store.delete(key); else fixture.store.set(key, structuredClone(after));
      return true;
    },
  },
  portal: { request: fixture.request },
} }));

it.skipIf(!fixture.base)("renders the scoped snapshot outcome from a disposable Portal", async () => {
  const base = new URL(fixture.base!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  expect(fixture.token).toBeTruthy();
  const updatesPath = "projects/" + fixture.context.project + "/updates";
  const operationPrefix = "projects/" + fixture.context.project + "/check-in-operations/";
  const checkinWrites = () => fixture.request.mock.calls.filter(([, m, p]) => m === "POST" && p.startsWith(operationPrefix));
  const releaseReads = new Set(["projects/" + fixture.context.project + "/milestones", "projects/" + fixture.context.project + "/board"]);
  const snapshotsPath = "orgs/" + fixture.context.org + "/snapshots";
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let recorded = false;
  let snapshotStatus: number | undefined;
  let snapshotToken: string | undefined;
  fixture.request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe("fixture");
    const update = path === updatesPath;
    const operation = path.startsWith(operationPrefix) && /^[a-zA-Z0-9_-]{16,128}$/.test(path.slice(operationPrefix.length));
    const identity = method === "GET" && path === "me";
    const snapshot = path === snapshotsPath && method === "POST";
    const seen = method === "POST" && /^project-updates\/[^/]+\/seen$/.test(path);
    if (!update && !operation && !identity && !snapshot && !seen && !(fixture.release && method === "GET" && releaseReads.has(path))) throw new Error("Unexpected fixture path: " + path);
    if (seen) return {}; // avoid a second real write when the writer reopens
    const target = new URL(base.toString().replace(/\/$/, "") + "/" + path);
    const response = await fetch(target, {
      method, body: body === undefined ? undefined : JSON.stringify(snapshot && fixture.rejectSnapshot ? { ...(body as object), expiresInSec: 1 } : body),
      headers: { Authorization: "Bearer " + fixture.token, "Content-Type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(3000),
    });
    const value = await response.json();
    if (snapshot) { snapshotStatus = response.status; if (response.ok) snapshotToken = value.token; }
    if (!response.ok) throw new Error("Portal refused request (" + response.status + ")");
    if (!fixture.release && operation && method === "POST") { recorded = true; await hold; }
    return value;
  });

  const root = document.createElement("div");
  document.body.append(root);
  const enter = (text: string) => act(async () => {
    const area = root.querySelector("textarea")!;
    area.value = text;
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const verifyRecipient = async (included: string, excluded: string) => {
      expect(snapshotStatus).toBeGreaterThanOrEqual(200);
      expect(snapshotStatus).toBeLessThan(300);
      expect(Boolean(snapshotToken && fixture.recipient && fixture.outside)).toBe(true);
      const url = base.toString().replace(/\/$/, "") + "/snapshots/" + encodeURIComponent(snapshotToken!);
      const open = (token: string) => fetch(url, {
        headers: { Authorization: "Bearer " + token },
        redirect: "error", signal: AbortSignal.timeout(3000),
      });
      const accepted = await open(fixture.recipient!);
      expect(accepted.status).toBe(200);
      const received = await accepted.json();
      expect(received.readOnly).toBe(true);
      expect(received.content).toContain(included);
      expect(received.content).not.toContain(excluded);
      expect((await open(fixture.outside!)).status).toBe(404);
  };
  try {
    await act(async () => { render(<App />, root); });
    if (fixture.release) {
      const gates = [...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(el => el.textContent?.trim() === "Release gates")!;
      await act(async () => { gates.click(); });
      const capture = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Capture release snapshot");
      await vi.waitFor(() => expect(capture()?.disabled).toBe(false));
      expect(root.textContent).toContain("Ready for release");
      await act(async () => { capture()!.click(); });
      await vi.waitFor(() => expect(root.textContent).toContain("Release snapshot captured."));
      await verifyRecipient("1 / 1 tasks complete", "Private task detail fixture");
      expect(fixture.request.mock.calls.filter(([, m, p]) => m === "POST" && p === snapshotsPath)).toHaveLength(1);
      expect(fixture.request.mock.calls.filter(([, m, p]) => m === "POST" && p === updatesPath)).toHaveLength(1);
      return;
    }
    await enter("Fixture submitted check-in");
    await act(async () => { root.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(); });
    const button = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Post check-in")!;
    await act(() => button.click());
    await vi.waitFor(() => expect(recorded).toBe(true));
    await enter("Unsaved next fixture draft");
    await act(async () => { release(); });
    await vi.waitFor(() => expect(root.textContent).toContain(fixture.rejectSnapshot ? "Check-in posted, but the snapshot was not shared." : "Check-in posted."));
    if (fixture.rejectSnapshot) expect(snapshotStatus).toBe(400);
    else await verifyRecipient("Fixture submitted check-in", "Unsaved next fixture draft");
    expect(root.querySelector("textarea")?.value).toBe("Unsaved next fixture draft");
    expect(checkinWrites()).toHaveLength(1);
    expect(fixture.request.mock.calls.filter(([, m, p]) => m === "POST" && p === updatesPath)).toHaveLength(0);
    expect(fixture.store.size).toBe(0);
    await act(async () => { render(null, root); });
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture submitted check-in"));
    expect(checkinWrites()).toHaveLength(1);
  } finally {
    release();
    await act(async () => { render(null, root); });
    root.remove();
  }
});
