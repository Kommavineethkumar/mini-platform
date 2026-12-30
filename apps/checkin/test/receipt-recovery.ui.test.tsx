// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const state = vi.hoisted(() => {
  const ctx = { account: "account1", org: "org1", workspace: "portal/workspace1", project: "project1" };
  return { ctx, context: { ...ctx }, actor: "author1", refuseClear: false, store: new Map<string, unknown>(),
    listeners: new Map<string, (c: unknown) => void>(), request: vi.fn(), receipts: new Map<string, unknown>() };
});
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return state.context; },
    ui: { setTitle() {} },
    on: (name: string, cb: (v: unknown) => void) => { state.listeners.set(name, cb); return () => state.listeners.delete(name); },
    portal: { request: state.request },
    kv: {
      async get(key: string, workspace: string) {
        if (workspace !== state.context.workspace) throw new Error("Workspace changed");
        return structuredClone(state.store.get(key));
      },
      async set(key: string, value: unknown) { state.store.set(key, structuredClone(value)); },
      async delete(key: string) { state.store.delete(key); },
      async compareExchange(key: string, before: unknown, after: unknown, workspace: string) {
        if (workspace !== state.context.workspace) throw new Error("Workspace changed");
        if (JSON.stringify(state.store.get(key)) !== JSON.stringify(before)) return false;
        if (after === undefined && state.refuseClear) throw new Error("Private marker cleanup temporarily unavailable");
        if (after === undefined) state.store.delete(key); else state.store.set(key, structuredClone(after));
        return true;
      },
    },
  },
}));
const { App } = await import("../src/App");
const root = document.createElement("div");
beforeEach(() => {
  state.request.mockReset();
  state.store.clear();
  state.receipts.clear();
  state.actor = "author1";
  state.refuseClear = false;
  state.context = { ...state.ctx };
  document.body.append(root);
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  state.listeners.clear();
  root.remove();
});

const must = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`Missing ${what}`); return value; };
const button = (name: string) => [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
const mount = () => act(async () => { render(<App />, root); });
const unmount = () => act(async () => { render(null, root); });
const field = () => must(root.querySelector("textarea"), "textarea");
const draft = (text: string) => act(() => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
const writes = () => state.request.mock.calls.filter(([, method, path]) => method === "POST" && /check-in-operations|\/updates$|snapshots/.test(path));
const click = (name: string) => act(async () => { const el = button(name); expect(el).toBeDefined(); must(el, `button ${name}`).click(); });
function transport(options: { dropped?: boolean; committed?: boolean; legacy?: boolean; failProbe?: boolean } = {}) {
  state.request.mockImplementation(async (_account: string, method: string, path: string, body?: { body: string; health: string }) => {
    if (method === "GET" && path === "me") return { user: { id: state.actor } };
    if (method === "GET" && path.endsWith("/updates")) return { updates: [] };
    if (method === "POST" && path.endsWith("/updates") && options.legacy) return { update: { id: "legacy", ...body, createdAt: 100 } };
    const match = /^projects\/([^/]+)\/check-in-operations\/([^/]+)$/.exec(path);
    if (!match) throw new Error(`Unexpected fixture path ${method} ${path}`);
    if (options.legacy) throw { code: "not_found", message: "No such endpoint." };
    if (options.failProbe) throw new Error("Could not reach this Portal");
    const base = { orgId: "org1", workspaceId: "workspace1", projectId: match[1], operationId: match[2] };
    if (method === "GET") return state.receipts.get(path) ?? { ...base, state: "not_recorded" };
    const r = { ...base, state: "recorded", update: { id: "exact-update", projectId: match[1], ...body, createdAt: 100, author: { id: state.actor, name: "First Author" } } };
    if (options.committed) state.receipts.set(path, r);
    if (options.dropped) throw new Error("Reply was lost");
    return r;
  });
}

it.each([false, true])("posts the current draft and honors same-turn snapshot choice %s", async share => {
  transport();
  const original = state.request.getMockImplementation();
  if (!original) throw new Error("Missing receipt transport");
  state.request.mockImplementation((...args) => args[1] === "POST" && args[2].endsWith("/snapshots") ? Promise.resolve({ id: "snapshot-fixture" }) : original(...args));
  await mount();
  await draft("Earlier fixture text");
  const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const health = root.querySelector<HTMLSelectElement>("select");
  const post = button("Post check-in");
  if (!checkbox || !health || !post) throw new Error("Missing check-in controls");
  if (!share) await act(() => checkbox.click());
  await act(() => {
    field().value = "Current fixture text";
    field().dispatchEvent(new Event("input", { bubbles: true }));
    health.value = "at_risk";
    health.dispatchEvent(new Event("change", { bubbles: true }));
    checkbox.click();
    post.click(); post.click();
  });
  await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted."));
  const calls = writes();
  expect(calls).toHaveLength(share ? 2 : 1);
  expect(calls[0]?.[3]).toEqual(expect.objectContaining({ health: "at_risk", body: expect.stringContaining("Current fixture text") }));
  expect(JSON.stringify(calls)).not.toContain("Earlier fixture text");
  if (share) expect(calls[1]?.[3]).toEqual(expect.objectContaining({ content: expect.stringContaining("Current fixture text"), projectId: "project1" }));
});

it("checks a committed post after reopen and preserves newer typing without another write", async () => {
  transport({ dropped: true, committed: true });
  await mount();
  await draft("Reviewed original");
  await act(() => { const b = button("Post check-in")!; b.click(); b.click(); });
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  await vi.waitFor(() => expect(root.textContent).toContain("Reply was lost"));
  expect(state.store.size).toBe(1);
  await unmount();
  await mount();
  await vi.waitFor(() => expect(button("Check saved check-in")).toBeDefined());
  expect(writes()).toHaveLength(1);
  await draft("New private note");
  await click("Check saved check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Your original check-in was recorded"));
  expect(writes()).toHaveLength(1);
  // The private marker is gone; what is left is the newer note, kept as this person's own draft.
  expect([...state.store.keys()].filter(k => !k.includes(":draft:"))).toEqual([]);
  expect(field().value).toBe("New private note");
});

it("keeps an undelivered post private, and a different project or author cannot open it", async () => {
  transport({ dropped: true });
  await mount();
  await draft("Undelivered fixture");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Reply was lost"));
  await click("Check saved check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("This check-in was not recorded"));
  expect(writes()).toHaveLength(1);
  expect(state.store.size).toBe(1);
  await act(async () => {
    state.context = { ...state.ctx, project: "project2" };
    state.listeners.get("context")!(state.context);
  });
  expect(button("Check saved check-in")).toBeUndefined();
  await unmount();
  state.actor = "author2";
  state.context = { ...state.ctx };
  await mount();
  await vi.waitFor(() => expect(state.request.mock.calls.filter(([, method, path]) => method === "GET" && path === "me").length).toBeGreaterThanOrEqual(4));
  expect(button("Check saved check-in")).toBeUndefined();
  expect(field().value).toBe("");
  expect(writes()).toHaveLength(1);
});

it.each([true, false])("uses legacy posting only on a definite missing route (legacy: %s)", async legacy => {
  transport({ legacy, failProbe: !legacy });
  await mount();
  await draft("Fixture check-in");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain(legacy ? "Check-in posted." : "Could not reach this Portal"));
  expect(writes().map(([, method, path]) => [method, path])).toEqual(legacy ? [["POST", "projects/project1/updates"]] : []);
  expect(state.store.size).toBe(0);
});

it.each([false, true])("requires a reviewed retry and rechecks for late delivery (late: %s)", async late => {
  transport({ dropped: true });
  await mount();
  await draft("Original retry fixture");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Reply was lost"));
  expect(button("Retry reviewed check-in")).toBeUndefined();
  const [, , originalPath, originalBody] = must(writes()[0], "first write");
  await draft("Different text reserved for a later check-in");
  await click("Check saved check-in");
  await vi.waitFor(() => expect(button("Retry reviewed check-in")).toBeDefined());
  expect(writes()).toHaveLength(1);
  expect(root.textContent).toContain("Original retry fixture");
  if (late) {
    state.receipts.set(originalPath, { orgId: "org1", workspaceId: "workspace1", projectId: "project1", operationId: originalPath.split("/").at(-1), state: "recorded",
      update: { id: "saved-late", projectId: "project1", ...originalBody, createdAt: 100, author: { id: "author1", name: "First Author" } } });
  }
  transport({ committed: true });
  await act(() => { const b = button("Retry reviewed check-in")!; b.click(); b.click(); });
  await vi.waitFor(() => expect(button("Check saved check-in")).toBeUndefined());
  expect(writes()).toHaveLength(late ? 1 : 2);
  if (!late) expect(writes()[1]).toEqual(writes()[0]);
  expect(state.store.size).toBe(0);
  expect(field().value).toBe("Different text reserved for a later check-in");
});

function fixtureCall(base: URL) {
  return async (token: string, method: string, path: string, body?: unknown) => {
    const target = new URL(base.toString().replace(/\/$/, "") + "/" + path);
    if (target.origin !== base.origin) throw new Error("Unexpected fixture origin.");
    const res = await fetch(target, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(3000),
    });
    const value = await res.json();
    if (!res.ok) throw { code: value.error?.code, message: value.error?.message, status: res.status };
    return value;
  };
}

it.skipIf(!process.env.MINI_P197_LOOPBACK)("joins a delayed original and explicit retry against disposable Portal storage", async () => {
  const base = new URL(process.env.MINI_P197_LOOPBACK!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  const author = process.env.MINI_P197_AUTHOR!;
  const reader = process.env.MINI_P197_READER!;
  const { MINI_P197_ORG: org, MINI_P197_WORKSPACE: workspace, MINI_P197_PROJECT: project } = process.env;
  expect(Boolean(author && reader && org && workspace && project)).toBe(true);
  state.context = { account: "fixture", org: org!, workspace: workspace!, project: project! };
  const updatesPath = `projects/${project}/updates`;
  const snapshotsPath = `orgs/${org}/snapshots`;
  const operationPath = new RegExp(`^projects/${project}/check-in-operations/[a-z0-9-]+$`);
  const call = fixtureCall(base);
  let original: { path: string; body: unknown } | undefined;
  let retryResult: unknown;
  state.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    expect(account).toBe("fixture");
    if (method === "POST" && /^project-updates\/[^/]+\/seen$/.test(path)) return {};
    if (method === "GET" && (path === "me" || path === updatesPath || operationPath.test(path))) return call(author, method, path);
    if (method === "POST" && operationPath.test(path)) {
      if (!original) {
        original = { path, body: structuredClone(body) };
        throw new Error("Fixture held the first request before it reached Portal");
      }
      retryResult = await call(author, method, path, body);
      return retryResult;
    }
    throw new Error("Unexpected request in receipt fixture");
  });

  await mount();
  await draft("Reviewed pending check-in");
  const snapshot = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(() => snapshot.click());
  expect(snapshot.checked).toBe(true);
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture held the first request"));
  expect((await call(reader, "GET", updatesPath)).updates).toEqual([]);
  await unmount();
  await mount();
  await vi.waitFor(() => expect(button("Check saved check-in")).toBeDefined());
  expect(writes()).toHaveLength(1);
  await draft("Newer private typing");
  await click("Check saved check-in");
  await vi.waitFor(() => expect(button("Retry reviewed check-in")).toBeDefined());
  expect(writes()).toHaveLength(1);
  await click("Retry reviewed check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("The reviewed check-in is recorded."));
  expect(writes()).toHaveLength(2);
  expect(writes()[1]).toEqual(writes()[0]);

  const held = original!;
  expect(await call(author, "POST", held.path, held.body)).toEqual(retryResult);
  const rows = (await call(reader, "GET", updatesPath)).updates;
  expect(rows).toHaveLength(1);
  expect(rows[0].body).toContain("Reviewed pending check-in");
  expect(rows[0].body).not.toContain("Newer private typing");
  expect((await call(reader, "GET", snapshotsPath)).snapshots).toEqual([]);
  expect(field().value).toBe("Newer private typing");
  expect(state.store.size).toBe(0);
});

it.skipIf(!process.env.MINI_P197_EARLIER_LOOPBACK)("shows a legacy post once after a lost reply against an earlier Portal", async () => {
  const base = new URL(process.env.MINI_P197_EARLIER_LOOPBACK!);
  expect(base.protocol).toBe("http:");
  expect(base.hostname).toBe("127.0.0.1");
  expect(base.port).not.toBe("");
  const { MINI_P197_ORG: org, MINI_P197_WORKSPACE: workspace, MINI_P197_PROJECT: project, MINI_P197_AUTHOR: author, MINI_P197_READER: reader } = process.env;
  expect(Boolean(author && reader && org && workspace && project)).toBe(true);
  state.context = { account: "fixture", org: org!, workspace: workspace!, project: project! };
  const updatesPath = `projects/${project}/updates`;
  const operationPath = new RegExp(`^projects/${project}/check-in-operations/[a-z0-9-]+$`);
  const call = fixtureCall(base);
  state.request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    expect(account).toBe("fixture");
    if (method === "POST" && /^project-updates\/[^/]+\/seen$/.test(path)) return {};
    if (method === "GET" && (path === "me" || path === updatesPath || operationPath.test(path))) return call(author!, method, path);
    if (method === "POST" && path === updatesPath) {
      await call(author!, method, path, body);
      throw new Error("Fixture lost the legacy confirmation");
    }
    throw new Error("Unexpected request in earlier Portal fixture");
  });

  await mount();
  await draft("Reviewed legacy check-in");
  await act(() => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Review recent posts before trying again"));
  expect(state.request.mock.calls.filter(([, method, path]) => method === "GET" && operationPath.test(path))).toHaveLength(1);
  expect(writes().map(([, , path]) => path)).toEqual([updatesPath]);
  await unmount();
  await mount();
  await vi.waitFor(() => expect(root.querySelector("article")?.textContent).toContain("Reviewed legacy check-in"));
  expect(button("Retry reviewed check-in")).toBeUndefined();
  expect(writes().map(([, , path]) => path)).toEqual([updatesPath]);
  expect(state.store.size).toBe(0);
  const { updates } = await call(reader!, "GET", updatesPath);
  expect(updates).toHaveLength(1);
  expect(updates[0].body).toContain("Reviewed legacy check-in");
  expect((await call(reader!, "GET", `orgs/${org}/snapshots`)).snapshots).toEqual([]);
});

it.each([false, true])("checks the publishing identity before sharing a Check-in snapshot (changed: %s)", async changed => {
  transport();
  const original = state.request.getMockImplementation();
  if (!original) throw new Error("Missing receipt transport");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  state.request.mockImplementation(async (...args) => {
    const [, method, path] = args;
    if (method === "POST" && path.endsWith("/snapshots")) return { id: "snapshot-fixture" };
    const result = await original(...args);
    if (method === "POST" && path.includes("/check-in-operations/")) await held;
    return result;
  });
  await mount();
  await draft("Check-in from the first signed-in person");
  const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!checkbox) throw new Error("Missing snapshot choice");
  await act(() => checkbox.click());
  await click("Post check-in");
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  if (changed) state.actor = "author2"; // Same Portal account alias and workspace, different signed-in user.
  await act(() => release());
  if (changed) {
    await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted, but the snapshot was not shared."));
    expect(root.textContent).toContain("The signed-in person changed.");
    expect(writes()).toHaveLength(1);
    expect(field().value).toBe("");
    expect(root.textContent).not.toContain("Check-in from the first signed-in person");
  } else {
    await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted."));
    expect(writes()).toHaveLength(2);
    expect(writes()[1]?.[3]).toEqual(expect.objectContaining({ content: expect.stringContaining("Check-in from the first signed-in person") }));
  }
  expect(state.store.size).toBe(0);
});

it.each([false, true])("does not leave a confirmed check-in queued as a draft when the optional snapshot identity read fails (new draft: %s)", async newer => {
  transport();
  const original = state.request.getMockImplementation();
  if (!original) throw new Error("Missing receipt transport");
  let finishing = false;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  state.request.mockImplementation(async (...args) => {
    const [, method, path] = args;
    if (method === "GET" && path === "me" && finishing) throw new Error("Could not recheck this signed-in person");
    const result = await original(...args);
    if (method === "POST" && path.includes("/check-in-operations/")) await held;
    return result;
  });
  try {
    await mount();
    await draft("The original check-in was saved");
    await act(() => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await click("Post check-in");
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    if (newer) await draft("Keep the next check-in");
    finishing = true;
    await act(() => release());
    await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted, but the snapshot was not shared."));
    expect(field().value).toBe(newer ? "Keep the next check-in" : "");
    expect(root.querySelector("article")).toBeNull();
    expect(state.store.size).toBe(0);
    expect(writes()).toHaveLength(1);
  } finally { release(); }
});

it("shows the confirmed check-in even if retiring its private check temporarily fails", async () => {
  transport({ dropped: true, committed: true });
  await mount();
  await draft("Recorded before the response was lost");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Reply was lost"));
  await draft("Private next check-in");
  state.refuseClear = true;
  await click("Check saved check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Your original check-in was recorded"));
  expect(root.querySelector("article")?.textContent).toContain("Recorded before the response was lost");
  expect(field().value).toBe("Private next check-in");
  expect(state.store.size).toBe(1);
  expect(button("Check saved check-in")).toBeDefined();
  expect(button("Retry reviewed check-in")).toBeUndefined();
  expect(button("Post check-in")?.disabled).toBe(true);

  state.refuseClear = false;
  await click("Check saved check-in");
  await vi.waitFor(() => expect(state.store.size).toBe(0));
  expect(root.querySelectorAll("article")).toHaveLength(1);
  expect(writes()).toHaveLength(1);
  expect(field().value).toBe("Private next check-in");
});

it.each([false, true])("keeps the first confirmed check-in when cleanup fails, including an optional share: %s", async share => {
  transport({ committed: true });
  const original = state.request.getMockImplementation();
  if (!original) throw new Error("Missing receipt transport");
  state.request.mockImplementation((...args) => args[1] === "POST" && args[2].endsWith("/snapshots")
    ? Promise.resolve({ id: "confirmed-snapshot" }) : original(...args));
  await mount();
  await draft("Confirmed on the first response");
  state.refuseClear = true;
  if (share) await act(() => root.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted."));
  expect(root.querySelector("article")?.textContent).toContain("Confirmed on the first response");
  expect(field().value).toBe("");
  expect(state.store.size).toBe(1);
  expect(button("Retry reviewed check-in")).toBeUndefined();
  expect(button("Post check-in")?.disabled).toBe(true);
  const count = share ? 2 : 1;
  expect(writes()).toHaveLength(count);
  if (share) expect(writes()[1]?.[2]).toBe("orgs/org1/snapshots");

  state.refuseClear = false;
  await click("Check saved check-in");
  await vi.waitFor(() => expect(state.store.size).toBe(0));
  expect(root.querySelectorAll("article")).toHaveLength(1);
  expect(writes()).toHaveLength(count);
});

const SECRET = { code: "invalid_input", message: "This update contains what looks like a secret. Remove it before posting.", detail: { portalStatus: 400, code: "secret_detected" } };
/** A Portal that turns down whatever holds the word, before it writes anything. */
function refusing(word: string) {
  const original = must(state.request.getMockImplementation(), "receipt transport");
  state.request.mockImplementation((...args) => args[1] === "POST" && args[2].includes("/check-in-operations/") && args[3].body.includes(word) ? Promise.reject(SECRET) : original(...args));
}

it("lets a check-in the Portal turned down be put right and posted again", async () => {
  transport({ committed: true });
  refusing("sk_live");
  await mount();
  await draft("Rotated the key sk_live_1");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Remove it and try again"));
  expect(field().value).toBe("Rotated the key sk_live_1");
  expect(root.textContent).not.toContain("waiting to be verified");
  expect(button("Post check-in")?.disabled).toBe(false);
  await draft("Rotated the key");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted."));
  expect(writes()).toHaveLength(2);
  expect(state.store.size).toBe(0);
});

it("lets go of a check-in that was never recorded and can never be, and keeps what was written since", async () => {
  // As an earlier Check-ins left it: held although the Portal had said no.
  transport({ dropped: true });
  await mount();
  await draft("Rotated the key sk_live_1");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Reply was lost"));
  await draft("Rotated the key");
  transport({ committed: true });
  refusing("sk_live");
  await click("Check saved check-in");
  await vi.waitFor(() => expect(button("Discard it")).toBeDefined());
  await click("Retry reviewed check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Remove it and try again"));
  // Its words are nowhere else, so they stay in sight until the person lets them go.
  expect(root.textContent).toContain("Rotated the key sk_live_1");
  await click("Discard it");
  await vi.waitFor(() => expect(root.textContent).toContain("The saved check-in was discarded. It was not posted."));
  expect(field().value).toBe("Rotated the key");
  expect(button("Post check-in")?.disabled).toBe(false);
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Check-in posted."));
  expect(writes()).toHaveLength(3);
});

it("does not let go of a saved check-in that arrived after all", async () => {
  transport({ dropped: true });
  await mount();
  await draft("Late but there");
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Reply was lost"));
  await click("Check saved check-in");
  await vi.waitFor(() => expect(button("Discard it")).toBeDefined());
  const [, , path, body] = must(writes()[0], "first write");
  state.receipts.set(path, { orgId: "org1", workspaceId: "workspace1", projectId: "project1", operationId: path.split("/").at(-1), state: "recorded",
    update: { id: "late", projectId: "project1", ...body, createdAt: 100, author: { id: "author1", name: "First Author" } } });
  await click("Discard it");
  await vi.waitFor(() => expect(root.textContent).toContain("Your original check-in was recorded"));
  expect(root.querySelector("article")?.textContent).toContain("Late but there");
  expect(writes()).toHaveLength(1);
});
