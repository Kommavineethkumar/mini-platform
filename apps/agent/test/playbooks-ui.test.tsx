// @vitest-environment happy-dom
// Prompt 42 screens: the author saves a finished run as a playbook (inputs, review point, preview, publish); a teammate
// picks it, fills fresh briefs, checks it against their own access and starts it; the three failure cases (missing
// input, an old tool contract, a teammate with fewer permissions) stop the run before it starts; a run on an older
// revision shows what changed. The screens drive the real `PlaybookActions` over an in-memory project store.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { render } from "preact";
import { request as httpRequest } from "node:http";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MiniApiError, type Mini } from "@mini/sdk";
import type { ActionInfo, CollabRole } from "@mini/types";
import { capturePlaybook, playbookRef, projectPlaybookMethod, publishPlaybook, schemaHash, type PreparedPlaybookRun } from "../src/core/playbooks";
import { previewServiceFixtureAction } from "../src/core/shared-action-fixture";
import { MemoryKv, type AgentStore } from "../src/core/store";
import type { KvStore, Mode, Run } from "../src/core/types";
import { PlaybookActions } from "../src/ui/controllerPlaybooks";
import { AgentPlaybookChecks, CapturePlaybook, PlaybookRunForm, PlaybookRunPanel, PlaybooksPage, problemWords, type PlaybookUi } from "../src/ui/Playbooks";
import {
  AUTHOR_BRIEF_A, AUTHOR_BRIEF_B, AUTHOR_SECRET_TRANSCRIPT, AUTHOR_TOKEN, CATALOG, PROJECT, TEAM_BRIEF_A, TEAM_BRIEF_B,
  authorRun, captureOptions, notesCreate,
} from "./playbookFixtures";

/** The value, or the test fails here saying it was missing. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}

let root: HTMLElement | undefined;
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = undefined; }
});

function host(o: { role: CollabRole; kv: KvStore; catalog?: readonly ActionInfo[]; mode?: Mode; runs?: Run[];
  identity?: { account: string; org: string; workspace: string };
  cap?: Mini["cap"];
  portal?: { projectId: string; author: string; request: (account: string, method: string, path: string, body: unknown) => Promise<unknown> } }) {
  let account = o.identity?.account ?? "a";
  const org = o.identity?.org ?? "o1", workspace = o.identity?.workspace ?? "w";
  let projectId = o.portal?.projectId ?? PROJECT;
  const scopeListeners = new Set<() => void>();
  const mini = {
    context: o.identity ? { workspace: `${account}/${workspace}` } : {},
    kv: o.kv,
    ...(o.portal ? { portal: { request: o.portal.request } } : {}),
    ...(o.cap ? { cap: o.cap } : {}),
    collab: {
      onScope: (cb: () => void) => { scopeListeners.add(cb); return () => { scopeListeners.delete(cb); }; },
      scope: () => ({
        kind: "project", key: `j:${account}/${org}/${workspace}/${projectId}`, account, orgId: org, workspaceId: workspace, projectId,
        label: { workspace: "Fixture workspace", project: "Fixture project" }, role: o.role, capabilities: {},
        self: { id: o.portal?.author ?? `member_${o.role}`, name: o.role },
      }),
    },
  };
  const store = { getRun: async (id: string) => o.runs?.find((r) => r.id === id) };
  const started: PreparedPlaybookRun[] = [];
  const playbooks = new PlaybookActions({
    mini: mini as unknown as Mini, store: store as unknown as AgentStore, kv: o.kv,
    catalog: () => o.catalog ?? CATALOG, mode: () => o.mode ?? "ask",
  });
  const c: PlaybookUi = { playbooks, startPlaybook: async (p) => { started.push(p); return "conv_started"; } };
  const notify = () => { for (const tell of scopeListeners) tell(); };
  return { c, started, mini: mini as unknown as Mini,
    switchAccount: (next: string) => { account = next; notify(); },
    switchProject: (next: string) => { projectId = next; notify(); },
  };
}

async function seeded() {
  const kv = new MemoryKv({ sortKeys: true });
  const rev = await publishPlaybook(kv, capturePlaybook(authorRun(), captureOptions()), { projectId: PROJECT, role: "member" });
  return { kv, rev };
}

async function mount(vnode: preact.ComponentChild) {
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(vnode, root!); });
  await flush();
  return root;
}

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const el = <T extends Element = HTMLElement>(r: Element, label: string) => {
  const tied = [...r.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)?.getAttribute("for");
  const found = r.querySelector<T & Element>(`[aria-label="${label}"]`) ?? (tied ? r.querySelector<T & Element>(`[id="${tied}"]`) : null);
  if (!found) throw new Error(`no element labelled "${label}"`);
  return found;
};
const button = (r: Element, text: string) => [...r.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

async function typeInto(r: Element, label: string, value: string) {
  const input = el<HTMLInputElement | HTMLTextAreaElement>(r, label);
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** A brief input on the run form: the fieldset whose legend is the input's label, with its title and body fields. */
async function fillBrief(r: Element, legend: string, brief: { title: string; body: string }) {
  const set = [...r.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent?.trim() === legend);
  if (!set) throw new Error(`no brief "${legend}"`);
  const title = must(set.querySelector("input"), "brief title");
  const body = must(set.querySelector("textarea"), "brief body");
  await act(async () => {
    title.value = brief.title; title.dispatchEvent(new Event("input", { bubbles: true }));
    body.value = brief.body; body.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(r: Element, label: string, value: string) {
  const select = el<HTMLSelectElement>(r, label);
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function click(r: Element, text: string) {
  const b = button(r, text);
  if (!b) throw new Error(`no button "${text}"`);
  await act(async () => { b.click(); });
  await flush();
}

it("retries reading the exact shared playbook revision without preparing or starting a run", async () => {
  const { rev } = await seeded();
  const method = projectPlaybookMethod(rev);
  const publisherId = "member_fixture_publisher";
  const entry = { projectId: PROJECT, publisherId, playbookId: method.playbookId, revision: method.revision,
    title: method.method.title, methodHash: method.methodHash, publishedAt: 1 };
  const response = { playbook: { ...entry, retiredAt: null, method: method.method } };
  let finish!: (value: typeof response) => void;
  const pending = new Promise<typeof response>(resolve => { finish = resolve; });
  const request = vi.fn<(account: string, verb: string, route: string, body: unknown) => Promise<unknown>>()
    .mockRejectedValueOnce(new MiniApiError("internal", "Fixture could not load the selected revision.", 503))
    .mockReturnValueOnce(pending);
  const { c, started } = host({ role: "member", kv: new MemoryKv(), portal: { projectId: PROJECT, author: "member_fixture_reviewer", request } });
  const target = c.playbooks.portalTarget(false);
  if (!target) throw new Error("Expected the fixture project");
  const index = { id: entry.playbookId, projectId: PROJECT, latest: entry.revision, title: entry.title, updatedAt: 1 };
  const get = ["a", "GET", `projects/${PROJECT}/playbooks/${publisherId}/${entry.playbookId}/${entry.revision}`];
  try {
    const r = await mount(<PlaybookRunForm c={c} index={index} shared={{ target, entry }} />);
    expect(r.textContent).toContain("Fixture could not load the selected revision.");
    expect(request.mock.calls).toEqual([get]);
    expect(button(r, "Start run")).toBeUndefined();
    const retry = button(r, "Retry revision");
    expect(retry?.disabled).toBe(false);
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(request.mock.calls).toEqual([get, get]));
    expect(button(r, "Retry revision")).toBeUndefined();
    expect(button(r, "Check")).toBeUndefined();
    await act(async () => { finish(response); await pending; });
    await vi.waitFor(() => expect(r.textContent).toContain(`Revision ${entry.revision} · ${entry.methodHash.slice(0, 8)}`));
    expect(r.textContent).not.toContain("Fixture could not load");
    expect(button(r, "Check")).toBeDefined();
    expect(button(r, "Start run")).toBeUndefined();
    expect(request.mock.calls).toEqual([get, get]);
    expect(started).toEqual([]);
  } finally { finish(response); }
});

it("does not start a checked playbook after an input changes in the same turn", async () => {
  const { kv, rev } = await seeded();
  const { c, started } = host({ role: "member", kv });
  const index = { id: rev.id, projectId: rev.projectId, latest: rev.revision, title: rev.title, updatedAt: 1 };
  const r = await mount(<PlaybookRunForm c={c} index={index} />);
  await fillBrief(r, "First brief", TEAM_BRIEF_A);
  await fillBrief(r, "Second brief", TEAM_BRIEF_B);
  await click(r, "Check");
  const staleStart = button(r, "Start run");
  const first = [...r.querySelectorAll("fieldset")].find(f => f.querySelector("legend")?.textContent?.includes("First brief"));
  const input = first?.querySelector("textarea");
  if (!staleStart || !input) throw new Error("Missing checked playbook form");
  await act(async () => {
    input.value = "Use the latest scope and ask before preparing a build.";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    staleStart.click();
  });
  expect(started).toEqual([]);
  await click(r, "Check");
  await click(r, "Start run");
  expect(started).toHaveLength(1);
  expect(started[0]?.prompt).toContain("Use the latest scope");
  expect(started[0]?.prompt).not.toContain(TEAM_BRIEF_A.body);
});

// Opt-in adapter for the disposable Portal. It never runs unless the loopback fixture supplies synthetic tokens.
const fixture = <T = unknown,>(method: string, path: string, token: string, body?: unknown, base = process.env.MINI_P83_PORTAL_BASE): Promise<T> => new Promise((resolve, reject) => {
  const url = new URL(`/portal/v1/${path}`, base);
  if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") { reject(new Error("Not a loopback fixture")); return; }
  const req = httpRequest(url, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } }, (res) => {
    let text = "";
    res.on("data", (data) => { text += String(data); });
    res.on("end", () => {
      try {
        const raw = JSON.parse(text);
        if ((res.statusCode ?? 500) >= 400) {
          reject(new MiniApiError(raw.error?.code ?? "internal", raw.error?.message ?? `Fixture Portal returned ${res.statusCode}`, res.statusCode));
        } else resolve(raw);
      } catch (e) { reject(e); }
    });
  });
  req.on("error", reject);
  req.setTimeout(5000, () => req.destroy(new Error("Fixture Portal timed out")));
  req.end(body === undefined ? undefined : JSON.stringify(body));
});

describe("P83 reviewed Portal sharing", () => {
  it("sends no data before explicit share, then sends exactly the preview to the original account and project", async () => {
    const run = authorRun();
    const real = !!process.env.MINI_P83_PORTAL_BASE;
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const request = vi.fn(async (_account: string, method: string, path: string, body: unknown) => {
      if (real) return fixture(method, path, process.env.MINI_P83_AUTHOR_TOKEN ?? "", body);
      const payload = body as { playbookId: string; revision: number; methodHash: string };
      return { playbook: { ...payload, projectId, publisherId: author, retiredAt: null } };
    });
    const { c } = host({ role: "member", kv: new MemoryKv(), runs: [run], portal: { projectId, author, request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Add input");
    for (const [i, name, brief] of [[1, "brief_a", AUTHOR_BRIEF_A], [2, "brief_b", AUTHOR_BRIEF_B]] as const) {
      await typeInto(r, `Input ${i} name`, name);
      await choose(r, `Input ${i} type`, "brief");
      await typeInto(r, `Input ${i} value title`, brief.title);
      await typeInto(r, `Input ${i} value body`, brief.body);
    }
    await click(r, "Preview");
    await typeInto(r, "What changed (optional)", "PRIVATE REVISION NOTE");
    await click(r, "Save locally");
    expect(r.textContent).toContain("on this device");
    await click(r, "Review Portal sharing");
    const wire = el(r, "Exact method shared with Portal").textContent ?? "";
    for (const privateText of [AUTHOR_SECRET_TRANSCRIPT, AUTHOR_TOKEN, AUTHOR_BRIEF_A.body, AUTHOR_BRIEF_A.title,
      "run_author_1", "plan_author_1", "PRIVATE REVISION NOTE", "grant_author_docs_folder"]) {
      expect(wire).not.toContain(privateText);
    }
    expect(wire).toContain("{{brief_a}}");
    expect(request).not.toHaveBeenCalled();
    await act(async () => { button(r, "Share with project")?.click(); button(r, "Share with project")?.click(); });
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("Shared revision 1"); }, { timeout: 2000 });
    const payload = JSON.parse(wire);
    expect(request).toHaveBeenCalledExactlyOnceWith("a", "POST", `projects/${projectId}/playbooks`, payload);
    if (real) {
      const token = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
      const library = await fixture<{ playbooks: { publisherId: string; playbookId: string; revision: number }[] }>("GET", `projects/${projectId}/playbooks`, token);
      expect(library.playbooks).toHaveLength(1);
      const item = library.playbooks[0];
      const opened = await fixture<{ playbook: unknown }>("GET", `projects/${projectId}/playbooks/${item.publisherId}/${item.playbookId}/${item.revision}`, token);
      expect(opened.playbook).toMatchObject({ publisherId: author, method: payload.method, methodHash: payload.methodHash });
    }
  });

  it("P102 checks an unconfirmed publication without posting the method again", async () => {
    const run = authorRun();
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const authorToken = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const live = !!process.env.MINI_P83_PORTAL_BASE;
    let exact: { playbookId: string; revision: number; methodHash: string; method: { title: string } } | undefined;
    let wrongReceipt = true;
    const request = vi.fn(async (_account: string, method: string, path: string, body: unknown) => {
      if (method === "POST") {
        exact = body as typeof exact;
        if (live) await fixture(method, path, authorToken, body);
        throw new Error("Fixture lost the confirmation.");
      }
      expect(method).toBe("GET");
      const expected = need(exact, "exact playbook");
      expect(path).toBe(`projects/${projectId}/playbooks/${author}/${expected.playbookId}/${expected.revision}`);
      const response = live ? await fixture<{ playbook: Record<string, unknown> }>(method, path, authorToken) : { playbook: {
        ...expected, projectId, publisherId: author, title: expected.method.title, publishedAt: 1, retiredAt: null } };
      return wrongReceipt ? { playbook: { ...response.playbook, methodHash: "c".repeat(64) } } : response;
    });
    const kv = new MemoryKv();
    const { c, started } = host({ role: "member", kv, runs: [run], portal: { projectId, author, request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("lost the confirmation"); });
    expect(button(r, "Share with project")).toBeUndefined();
    expect(r.textContent).toContain("on this device");
    expect(r.textContent).not.toContain("Shared revision 1");
    const saved = [...kv.data].filter(([key]) => key.startsWith("playbook-publication:"));
    expect(saved).toHaveLength(1);
    expect(Object.keys(need(saved[0], "saved entry")[1] as object).sort()).toEqual(["attempt", "methodHash", "playbookId", "revision", "v"]);
    await act(async () => { render(null, r); });
    const other = host({ role: "member", kv, portal: { projectId, author: "different_member", request: async () => ({ playbooks: [] }) } });
    await act(async () => { render(<PlaybooksPage c={other.c} />, r); });
    await flush();
    expect(button(r, "Check publication")).toBeUndefined();
    const reopened = host({ role: "member", kv, portal: { projectId, author, request: (account, method, path, body) =>
      path.endsWith("/playbooks") && method === "GET" ? Promise.resolve({ playbooks: [] }) : request(account, method, path, body) } });
    await act(async () => { render(null, r); });
    await act(async () => { render(<PlaybooksPage c={reopened.c} />, r); });
    await flush();
    expect(request.mock.calls.map(([, method]) => method)).toEqual(["POST"]);
    expect(r.textContent).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
    await click(r, "Check publication");
    expect(r.textContent).not.toContain("Shared revision 1");
    wrongReceipt = false;
    await click(r, "Check publication");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("Shared revision 1"); }, { timeout: 2000 });
    expect(request.mock.calls.map(([, method]) => method)).toEqual(["POST", "GET", "GET"]);
    expect(started).toEqual([]);
    expect(reopened.started).toEqual([]);
    expect([...kv.data].filter(([key]) => key.startsWith("playbook-publication:"))).toEqual([]);
    if (live) {
      const token = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
      const library = await fixture<{ playbooks: { playbookId: string; methodHash: string }[] }>("GET", `projects/${projectId}/playbooks`, token);
      expect(library.playbooks.filter(row => row.playbookId === need(exact, "exact playbook").playbookId)).toEqual([
        expect.objectContaining({ methodHash: need(exact, "exact playbook").methodHash }),
      ]);
    }
  });

  it.each(["during sharing", "during receipt check", "newer check remains"] as const)(
    "verifies playbook publication when local cleanup loses its reply: %s", async (stage) => {
      const run = authorRun();
      const kv = new MemoryKv();
      const author = "member_author";
      const path = `projects/${PROJECT}/playbooks`;
      let exact!: ReturnType<typeof projectPlaybookMethod>;
      const request = vi.fn(async (_account: string, method: string, route: string, body: unknown) => {
        if (method === "POST") {
          expect(route).toBe(path);
          exact = body as typeof exact;
          if (stage === "during receipt check") throw new Error("Fixture lost the Portal reply");
        } else {
          expect(method).toBe("GET");
          expect(route).toBe(`${path}/${author}/${exact.playbookId}/${exact.revision}`);
        }
        return { playbook: { ...exact, projectId: PROJECT, publisherId: author, title: exact.method.title, publishedAt: 1, retiredAt: null } };
      });
      type Batch = { expectedWorkspace: string; checks: Record<string, { value?: unknown }>; entries: Record<string, unknown>; deleteKeys?: string[] };
      let replacement: object | undefined;
      const cap = vi.fn(async (capability: string, op: string, args: Batch) => {
        expect([capability, op, args.expectedWorkspace]).toEqual(["storage.kv", "compareExchangeMany", "fixture-account/fixture-team"]);
        const [key, expected] = need(Object.entries(args.checks)[0], "publication check");
        const swapped = await kv.compareExchange(key, expected.value, args.entries[key]);
        if (args.deleteKeys?.includes(key)) {
          expect(swapped).toBe(true);
          if (stage === "newer check remains") {
            replacement = { ...(expected.value as object), attempt: crypto.randomUUID() };
            await kv.set(key, replacement);
          }
          throw new MiniApiError("network_error", "Fixture lost local cleanup reply");
        }
        return { swapped };
      });
      const { c, started } = host({
        role: "member", identity: { account: "fixture-account", org: "fixture-org", workspace: "fixture-team" },
        kv, cap: cap as unknown as Mini["cap"], runs: [run], portal: { projectId: PROJECT, author, request },
      });
      const r = await mount(<CapturePlaybook c={c} run={run} />);
      await click(r, "Preview");
      await click(r, "Save locally");
      await click(r, "Review Portal sharing");
      await click(r, "Share with project");
      if (stage === "during receipt check") await click(r, "Check publication");
      const savedChecks = [...kv.data].filter(([key]) => key.startsWith("playbook-publication:")).map(([, value]) => value);
      if (stage === "newer check remains") {
        expect(savedChecks).toEqual([replacement]);
        expect(r.textContent).not.toContain("Shared revision 1");
        expect(button(r, "Check publication")).toBeDefined();
      } else {
        expect(savedChecks).toEqual([]);
        expect(r.textContent).toContain("Shared revision 1");
      }
      expect(request.mock.calls.map(([, method]) => method)).toEqual(stage === "during receipt check" ? ["POST", "GET"] : ["POST"]);
      expect(cap).toHaveBeenCalledTimes(2);
      expect(started).toEqual([]);
    },
  );

  it("P102 retired receipt remains checkable without the local method and ignores a same-title replacement", async () => {
    const run = authorRun();
    const kv = new MemoryKv();
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const authorToken = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const teammateToken = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
    const live = !!process.env.MINI_P83_PORTAL_BASE;
    const list = `projects/${projectId}/playbooks`;
    let exact!: { playbookId: string; revision: number; methodHash: string; method: { title: string } };
    let route!: string;
    const requests = vi.fn(async (_account: string, method: string, path: string, payload: unknown) => {
      if (method === "POST") {
        exact = payload as typeof exact;
        route = `${list}/${author}/${exact.playbookId}/${exact.revision}`;
        if (live) await fixture(method, path, authorToken, payload);
        throw new Error("Fixture lost the publication reply.");
      }
      expect(method).toBe("GET");
      if (path === list) return { playbooks: [] };
      expect(path).toBe(route);
      if (live) return fixture(method, path, authorToken);
      return { playbook: { projectId, publisherId: author, playbookId: exact.playbookId, revision: exact.revision,
        methodHash: exact.methodHash, title: exact.method.title, publishedAt: 1, retiredAt: 2 } };
    });
    const first = host({ role: "member", kv, runs: [run], portal: { projectId, author, request: requests } });
    const r = await mount(<CapturePlaybook c={first.c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("lost the publication reply"); });
    if (live) {
      await fixture("POST", list, authorToken, { ...exact, playbookId: "same-title-other-method" });
      await fixture("DELETE", route, authorToken);
    }
    await kv.delete(`playbook:${projectId}:${exact.playbookId}:r${exact.revision}`);
    const reopened = host({ role: "member", kv, portal: { projectId, author, request: requests } });
    await act(async () => { render(null, r); });
    await act(async () => { render(<PlaybooksPage c={reopened.c} />, r); });
    await flush();
    expect(r.textContent).toContain("The local method is unavailable");
    expect(r.querySelector('[aria-label="Exact method shared with Portal"]')).toBeNull();
    await click(r, "Check publication");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("Portal has retired revision 1"); }, { timeout: 2000 });
    expect(button(r, "Share with project")).toBeUndefined();
    expect(requests.mock.calls.filter(([, , path]) => path !== list).map(([, method, path]) => [method, path])).toEqual([["GET", route]]);
    expect(requests.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect([...kv.data].filter(([key]) => key.startsWith("playbook-publication:"))).toEqual([]);
    expect(reopened.started).toEqual([]);
    if (live) {
      const library = await fixture<{ playbooks: { playbookId: string; title: string }[] }>("GET", list, teammateToken);
      expect(library.playbooks).toEqual([expect.objectContaining({ playbookId: "same-title-other-method", title: exact.method.title })]);
    }
  });

  it("P102 dismisses a missing publication locally without clearing another attempt or publishing", async () => {
    const run = authorRun();
    const kv = new MemoryKv();
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const authorToken = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const live = !!process.env.MINI_P83_PORTAL_BASE;
    const list = `projects/${projectId}/playbooks`;
    let exact!: { playbookId: string; revision: number; methodHash: string };
    let exactRoute = "";
    let offline = false;
    let raced = false;
    const request = vi.fn(async (_account: string, method: string, path: string, input: unknown) => {
      if (method === "POST") {
        exact = input as typeof exact;
        exactRoute = `${list}/${author}/${exact.playbookId}/${exact.revision}`;
        throw new MiniApiError("network_error", "Fixture did not reach Portal.");
      }
      expect(method).toBe("GET");
      if (path === list) return { playbooks: [] };
      expect(path).toBe(exactRoute);
      if (offline) throw new MiniApiError("network_error", "Fixture is offline.");
      if (raced) {
        const [key, value] = need([...kv.data].find(([k]) => k.startsWith("playbook-publication:")), "publication entry");
        await kv.set(key, { ...(value as object), attempt: crypto.randomUUID() });
      }
      if (live) return fixture(method, path, authorToken);
      throw new MiniApiError("not_found", "Playbook revision not found.", 404);
    });
    const first = host({ role: "member", kv, runs: [run], portal: { projectId, author, request } });
    const r = await mount(<CapturePlaybook c={first.c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    await kv.delete(`playbook:${projectId}:${exact.playbookId}:r${exact.revision}`);
    const reopen = async () => {
      const { c } = host({ role: "member", kv, portal: { projectId, author, request } });
      await act(async () => { render(null, r); });
      await act(async () => { render(<PlaybooksPage c={c} />, r); });
      await flush();
    };
    const pending = () => [...kv.data.keys()].filter(k => k.startsWith("playbook-publication:"));
    await reopen();
    expect(button(r, "Dismiss local check")).toBeUndefined();
    offline = true;
    await click(r, "Check publication");
    expect(button(r, "Dismiss local check")).toBeUndefined();
    offline = false;
    await click(r, "Check publication");
    await vi.waitFor(() => expect(r.textContent).toContain("Portal did not find this revision"));
    raced = true;
    await click(r, "Dismiss local check");
    await vi.waitFor(() => expect(r.textContent).toContain("could not clear"));
    expect(pending()).toHaveLength(1);
    raced = false;
    await reopen();
    await click(r, "Check publication");
    await click(r, "Dismiss local check");
    await vi.waitFor(() => expect(r.textContent).toContain("Nothing was changed in Portal."));
    expect(pending()).toHaveLength(0);
    expect(button(r, "Share with project")).toBeUndefined();
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    if (live) {
      const token = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
      const shared = await fixture<{ playbooks: unknown[] }>("GET", list, token);
      expect(shared.playbooks).toEqual([]);
    }
  });

  it.each(["timeout", "unrecognized result"] as const)("keeps an ambiguous publication reservation private: %s", async failure => {
    const run = authorRun();
    const kv = new MemoryKv();
    const request = vi.fn();
    const cap = vi.fn(async () => {
      if (failure === "timeout") throw new MiniApiError("network_error", "The storage outcome is unknown.");
      return {};
    });
    const fallback = vi.spyOn(kv, "compareExchange");
    const view = host({ role: "member", identity: { account: "fixture-account", org: "fixture-org", workspace: "fixture-team" },
      kv, cap: cap as unknown as Mini["cap"], runs: [run], portal: { projectId: PROJECT, author: "member_author", request } });
    const r = await mount(<CapturePlaybook c={view.c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    fallback.mockClear(); // Locally saving the method legitimately used its original single-key CAS.
    await click(r, "Share with project");
    expect(cap).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(view.started).toEqual([]);
  });

  it("sends nothing if the private publication identity cannot be saved", async () => {
    const run = authorRun();
    const kv = new MemoryKv();
    const exchange = kv.compareExchange.bind(kv);
    vi.spyOn(kv, "compareExchange").mockImplementation((key, before, after) =>
      key.startsWith("playbook-publication:") ? Promise.resolve(false) : exchange(key, before, after));
    const request = vi.fn();
    const { c } = host({ role: "member", kv, runs: [run], portal: { projectId: PROJECT, author: "member_author", request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    expect(r.textContent).toContain("Nothing was shared");
    expect(request).not.toHaveBeenCalled();
  });

  it("requires a new confirmation after Portal says the exact revision is missing", async () => {
    const run = authorRun();
    let posted = 0;
    let missing = "Project not found.";
    const request = vi.fn(async (_account: string, method: string, _path: string, data: unknown) => {
      if (method === "GET") throw new MiniApiError("not_found", missing, 404);
      if (++posted === 1) throw new Error("Fixture refused before storing.");
      const payload = data as { playbookId: string; revision: number; methodHash: string };
      return { playbook: { ...payload, projectId: PROJECT, publisherId: "member_author", retiredAt: null } };
    });
    const { c } = host({ role: "member", kv: new MemoryKv(), runs: [run],
      portal: { projectId: PROJECT, author: "member_author", request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    await click(r, "Check publication");
    expect(button(r, "Review sharing again")).toBeUndefined();
    expect(posted).toBe(1);
    missing = "Playbook revision not found.";
    await click(r, "Check publication");
    expect(button(r, "Share with project")).toBeUndefined();
    await click(r, "Review sharing again");
    expect(posted).toBe(1);
    await click(r, "Share with project");
    expect(posted).toBe(2);
    expect(r.textContent).toContain("Shared revision 1");
    expect(request.mock.calls[0]?.[3]).toEqual(request.mock.calls.at(-1)?.[3]);
  });

  it("does not send when a different Portal account replaces the reviewed one", async () => {
    const run = authorRun();
    const request = vi.fn();
    const { c, switchAccount } = host({ role: "member", kv: new MemoryKv(), runs: [run],
      portal: { projectId: PROJECT, author: "member_author", request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    switchAccount("another");
    await click(r, "Share with project");
    expect(request).not.toHaveBeenCalled();
    expect(r.textContent).toContain("Portal account or project changed");
    expect(r.textContent).not.toContain("Shared revision");
  });

  it("blocks saving an older preview after a Portal account change", async () => {
    const run = authorRun();
    const kv = new MemoryKv();
    const request = vi.fn();
    const { c, switchAccount } = host({ role: "member", kv, runs: [run],
      portal: { projectId: PROJECT, author: "member_author", request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Preview");
    switchAccount("another");
    await click(r, "Save locally");
    expect(request).not.toHaveBeenCalled();
    expect(kv.data.size).toBe(0);
    expect(r.textContent).toContain("Portal account or project changed");
  });

  it("keeps the local copy without claiming a share when Portal cannot confirm the exact revision", async () => {
    const run = authorRun();
    const request = vi.fn(async () => ({}));
    const { c } = host({ role: "member", kv: new MemoryKv(), runs: [run],
      portal: { projectId: PROJECT, author: "member_author", request } });
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    expect(r.textContent).toContain("Portal did not confirm the exact revision");
    expect(r.textContent).toContain("on this device");
    expect(r.textContent).not.toContain("Shared revision");
  });
});

describe("P83 recipient Portal library", () => {
  const createMethod = async (projectId: string, title?: string) => {
    const rev = await publishPlaybook(new MemoryKv(), capturePlaybook(authorRun(), { ...captureOptions(), ...(title ? { title } : {}) }), { projectId, role: "member" });
    return projectPlaybookMethod(rev);
  };

  it("uses the currently visible replacement playbook title at form submit", async () => {
    const method = await createMethod(PROJECT, "Original method");
    const base = `projects/${PROJECT}/playbooks`;
    const author = "member_author";
    const row = { projectId: PROJECT, publisherId: author, playbookId: method.playbookId,
      revision: method.revision, methodHash: method.methodHash, title: method.method.title };
    const opened = `${base}/${author}/${row.playbookId}/${row.revision}`;
    const request = vi.fn(async (_account: string, verb: string, route: string) => {
      expect(verb).toBe("GET");
      if (route === base) return { playbooks: [row], hasMore: false };
      if (route === opened) return { playbook: { ...row, method: method.method, publishedAt: 1800000000000, retiredAt: null } };
      return { query: new URLSearchParams(route.split("?")[1]).get("q"), playbooks: [], hasMore: false };
    });
    const { c, started } = host({ role: "member", kv: new MemoryKv(), portal: { projectId: PROJECT, author, request } });
    const r = await mount(<PlaybooksPage c={c} />);
    await click(r, `Open Original method, revision ${row.revision}`);
    await click(r, "Retire this revision");
    const input = need(r.querySelector<HTMLInputElement>('input[aria-label="Replacement title"]'), "replacement title");
    const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("obsolete title"));
    const form = need(input.form, "replacement search form");
    await act(() => {
      type("latest title");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(request.mock.calls).toEqual([["a", "GET", base], ["a", "GET", opened], ["a", "GET", `${base}?q=latest+title`]]);
    expect(input.value).toBe("latest title");
    expect(started).toEqual([]);
  });

  it("retries the exact failed replacement page without retiring or starting a playbook", async () => {
    const author = "member_author";
    const base = `projects/${PROJECT}/playbooks`;
    const source = await createMethod(PROJECT, "Original method");
    const next = await createMethod(PROJECT, "Matching replacement");
    const entry = (m: typeof source) => ({ projectId: PROJECT, publisherId: author, playbookId: m.playbookId,
      revision: m.revision, methodHash: m.methodHash, title: m.method.title, publishedAt: 1800000000000 });
    const old = entry(source);
    const exact = `${base}?q=needle&cursor=next`;
    let nextReads = 0;
    const request = vi.fn(async (_account: string, verb: string, route: string) => {
      expect(verb).toBe("GET");
      if (route === base) return { playbooks: [old], hasMore: false };
      if (route === `${base}/${author}/${old.playbookId}/${old.revision}`)
        return { playbook: { ...old, method: source.method, retiredAt: null } };
      if (route === `${base}?q=needle`) return { query: "needle", playbooks: [], hasMore: true, nextCursor: "next" };
      if (route === exact) {
        if (++nextReads === 1) throw new Error("Fixture page unavailable");
        return { query: "needle", playbooks: [entry(next)], hasMore: false, nextCursor: null };
      }
      throw new Error(`Unexpected route ${route}`);
    });
    const { c, started } = host({ role: "member", kv: new MemoryKv(), portal: { projectId: PROJECT, author, request } });
    const r = await mount(<PlaybooksPage c={c} />);
    await click(r, `Open ${old.title}, revision ${old.revision}`);
    await click(r, "Retire this revision");
    await typeInto(r, "Replacement title", "needle");
    await click(r, "Find replacement");
    await click(r, "Next replacement page");
    await vi.waitFor(() => expect(r.textContent).toContain("Nothing was retired."));
    expect(r.textContent).not.toContain("No matching replacements on this page.");
    await typeInto(r, "Replacement title", "Unsubmitted new search");
    const retry = need(button(r, "Retry replacement results"), "Retry exact replacement page");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(r.querySelector('[aria-label="Recommend a replacement"]')?.textContent).toContain(next.method.title));
    expect(r.querySelector<HTMLInputElement>('[aria-label="Replacement title"]')?.value).toBe("Unsubmitted new search");
    await act(() => retry.click());
    expect(request.mock.calls.map(([, verb, route]) => [verb, route])).toEqual([
      ["GET", base], ["GET", `${base}/${author}/${old.playbookId}/${old.revision}`], ["GET", `${base}?q=needle`], ["GET", exact], ["GET", exact],
    ]);
    expect(button(r, "Confirm retirement with replacement")).toBeUndefined();
    expect(started).toEqual([]);
  });

  it("P91 searches for a replacement without leaving the exact revision being retired", async () => {
    const real = !!process.env.MINI_P83_PORTAL_BASE;
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const token = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const old = await createMethod(projectId, "Pin-first source");
    const next = await createMethod(projectId, "Search-result target");
    const base = `projects/${projectId}/playbooks`;
    const path = `${base}/${author}/${old.playbookId}/${old.revision}`;
    const entry = (x: typeof old) => ({ projectId, publisherId: author, playbookId: x.playbookId,
      revision: x.revision, methodHash: x.methodHash, title: x.method.title, publishedAt: 1800000000000 });
    const ref = ({ publisherId, playbookId, revision, methodHash }: ReturnType<typeof entry>) =>
      ({ publisherId, playbookId, revision, methodHash });
    const chosen = ref(entry(next));
    const empty = { beforeCount: 0, afterCount: 0, changedPositions: [] };
    const comparison = { version: 1, steps: empty, inputs: empty, actionContracts: empty, reviewPoints: empty,
      titleChanged: true, summaryChanged: false, outcomeChanged: false };
    const request = vi.fn(async (_account: string, verb: string, route: string, body: unknown) => {
      if (real) return fixture(verb, route, token, body);
      if (route === base) return { playbooks: [entry(old)], hasMore: false };
      if (route === path) return { playbook: { ...entry(old), retiredAt: null, method: old.method } };
      if (route.startsWith(`${base}?`)) {
        const args = new URLSearchParams(route.split("?")[1]);
        const q = args.get("q")?.toLowerCase();
        if (q === "pin-first") return { query: q, playbooks: [entry(old)], hasMore: false };
        if (q === "search-result" && !args.get("cursor")) return { query: q, playbooks: [], hasMore: true, nextCursor: "next" };
        return { query: q, playbooks: q === "search-result" ? [entry(next)] : [], hasMore: false, nextCursor: null };
      }
      expect(body).toMatchObject({ methodHash: old.methodHash, successor: chosen });
      if (route === `${path}/successor-preview`) return { projectId, source: ref(entry(old)), successor: chosen,
        successorTitle: next.method.title, comparison, previewKey: "f".repeat(64) };
      expect(route).toBe(`${path}/retire-with-successor`);
      return { playbook: { ...entry(old), retiredAt: 100,
        successor: { status: "available", revision: chosen, title: next.method.title, comparison } } };
    });
    if (real) for (const item of [old, next]) await fixture("POST", base, token, item);
    const { c } = host({ role: "member", kv: new MemoryKv(), portal: { projectId, author, request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const title = need(r.querySelector<HTMLInputElement>('[aria-label="Search shared playbooks"] input'), "search input");
    await act(async () => { title.value = "pin-first"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(r, "Search");
    const label = `Open ${old.method.title}, revision ${old.revision}`;
    await vi.waitFor(() => expect(button(r, label)).toBeTruthy());
    await click(r, label);
    await vi.waitFor(() => expect(button(r, "Retire this revision")).toBeTruthy());
    await click(r, "Retire this revision");
    expect(r.querySelector('[aria-label="Recommend a replacement"]')).toBeNull();
    const lookup = async (query: string) => {
      await typeInto(r, "Replacement title", query);
      await click(r, "Find replacement");
    };
    const chooseTarget = async () => {
      if (!real) await click(r, "Next replacement page");
      await vi.waitFor(() => expect(r.querySelector('[aria-label="Recommend a replacement"]')).toBeTruthy());
      await choose(r, "Recommend a replacement", JSON.stringify([author, next.playbookId, next.revision]));
      await click(r, "Review replacement");
      await vi.waitFor(() => expect(button(r, "Confirm retirement with replacement")).toBeTruthy());
    };
    await lookup("search-result");
    await chooseTarget();
    await lookup("no matches");
    await vi.waitFor(() => expect(r.textContent).toContain("No matching replacements on this page."));
    expect(button(r, "Confirm retirement")).toBeUndefined();
    expect(button(r, "Confirm retirement with replacement")).toBeUndefined();
    expect(r.textContent).toContain("Retire revision 1 of Pin-first source?");
    expect(request.mock.calls.filter(([, , route]) => route.endsWith("/retire-with-successor"))).toHaveLength(0);
    await lookup("search-result");
    await chooseTarget();
    await click(r, "Confirm retirement with replacement");
    await vi.waitFor(() => expect(r.textContent).toContain("This revision was retired."));
    expect(request.mock.calls.filter(([, , route]) => route.endsWith("/retire-with-successor"))).toHaveLength(1);
    expect(r.textContent).toContain("Recommended replacement: Search-result target");
  });

  it("P91 publisher reviews and confirms one exact replacement, then checks a lost reply without resending", async () => {
    const real = !!process.env.MINI_P83_PORTAL_BASE;
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const token = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const readerToken = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
    const old = await createMethod(projectId, "P91 publisher source");
    const choice = await createMethod(projectId, "P91 same title");
    const twin = { ...choice, playbookId: "other-same-title" };
    const base = `projects/${projectId}/playbooks`;
    const path = `${base}/${author}/${old.playbookId}/${old.revision}`;
    const rows = [old, choice, twin].map((value) => ({
      title: value.method.title, projectId, publisherId: author, playbookId: value.playbookId,
      revision: value.revision, methodHash: value.methodHash, publishedAt: 1800000000000,
    }));
    const [row, chosen] = rows as [typeof rows[number], typeof rows[number], typeof rows[number]];
    const ref = ({ publisherId, playbookId, revision, methodHash }: typeof row) => ({ publisherId, playbookId, revision, methodHash });
    const exact = { methodHash: row.methodHash, successor: ref(chosen) };
    const empty = { beforeCount: 0, afterCount: 0, changedPositions: [] };
    const comparison = { version: 1, steps: empty, inputs: empty, actionContracts: empty, reviewPoints: empty,
      titleChanged: true, summaryChanged: false, outcomeChanged: false };
    const previewKey = "f".repeat(64);
    let previewUnsupported = true;
    let withholdRetirement = true, committedRetirements = 0;
    let retired = false;
    let unavailable = false;
    let withdrawn = false;
    let unverifiedArchive = true;
    const request = vi.fn(async (_account: string, method: string, route: string, body: unknown) => {
      if (route === `${path}/successor-preview`) {
        expect(body).toEqual(exact);
        if (previewUnsupported) throw new Error("Portal does not support this preview");
        if (real) return fixture(method, route, token, body);
        return { projectId, source: ref(row), successor: exact.successor, successorTitle: chosen.title, comparison, previewKey };
      }
      if (route === `${path}/retire-with-successor`) {
        expect(body).toMatchObject(exact);
        if (withholdRetirement) throw new Error("No retirement reached Portal");
        if (real) await fixture(method, route, token, body);
        committedRetirements++;
        retired = true;
        throw new Error("Retirement reply was lost");
      }
      if (route === `${path}/withdraw-successor`) {
        expect(body).toEqual(exact);
        if (real) await fixture(method, route, token, body);
        withdrawn = true;
        throw new Error("Withdrawal reply was lost");
      }
      expect(method).toBe("GET");
      if (route === `${base}/retired-by-me` && unverifiedArchive) return { playbooks: [row], hasMore: false };
      if (real) return fixture(method, route, token);
      if (route === base) return { playbooks: retired ? rows.slice(1) : rows, hasMore: false };
      if (route === `${base}/retired-by-me`) return {
        view: "retired-by-me", playbooks: retired ? [{ ...row, retiredAt: 100 }] : [],
        hasMore: false, nextCursor: null,
      };
      expect(route).toBe(path);
      return { playbook: { ...row, retiredAt: retired ? 100 : null, ...(retired
        ? withdrawn ? {} : { successor: unavailable ? { status: "unavailable", revision: exact.successor }
          : { status: "available", revision: exact.successor, title: chosen.title, comparison } }
        : { method: old.method }) } };
    });
    if (real) for (const item of [old, choice, twin]) await fixture("POST", base, token, item);
    const kv = new MemoryKv();
    const publisher = () => host({ role: "member", kv, portal: { projectId, author, request } });
    const { c, started } = publisher();
    const r = await mount(<PlaybooksPage c={c} />);
    const label = `Open ${old.method.title}, revision ${old.revision}`;
    await vi.waitFor(() => expect(button(r, label)).toBeTruthy());
    await click(r, label);
    await vi.waitFor(() => expect(button(r, "Retire this revision")).toBeTruthy());
    await click(r, "Retire this revision");
    const select = el<HTMLSelectElement>(r, "Recommend a replacement");
    expect([...select.options].filter((o) => o.textContent?.includes("P91 same title"))).toHaveLength(2);
    await choose(r, "Recommend a replacement", JSON.stringify([author, choice.playbookId, choice.revision]));
    expect(button(r, "Confirm retirement")).toBeUndefined();
    expect(button(r, "Confirm retirement with replacement")).toBeUndefined();
    await click(r, "Review replacement");
    await vi.waitFor(() => expect(r.textContent).toContain("Nothing was retired."));
    expect(button(r, "Confirm retirement with replacement")).toBeUndefined();
    previewUnsupported = false;
    await click(r, "Review replacement");
    await vi.waitFor(() => expect(button(r, "Confirm retirement with replacement")).toBeTruthy());
    expect(el(r, "Recommended replacement").textContent).toContain(`Method ID: ${choice.playbookId}`);
    expect(retired).toBe(false);
    await click(r, "Confirm retirement with replacement");
    expect(committedRetirements).toBe(0);
    const attempts = () => request.mock.calls.filter(([, , route]) => route.endsWith("/retire-with-successor"));
    expect(attempts()).toHaveLength(1);
    await act(async () => render(null, r));
    await act(async () => render(<PlaybooksPage c={publisher().c} />, r));
    await vi.waitFor(() => expect(button(r, label)).toBeTruthy());
    await click(r, label);
    await vi.waitFor(() => expect(button(r, "Check retirement")).toBeTruthy());
    expect(button(r, "Retire this revision")).toBeUndefined();
    await click(r, "Check retirement");
    expect(r.textContent).toContain("Portal still lists this revision as active");
    if (real) {
      const original = await fixture<{ playbook: { retiredAt: number | null } }>("GET", path, readerToken);
      expect(original.playbook.retiredAt).toBeNull();
    }
    await click(r, "Clear local check and review again");
    expect(attempts()).toHaveLength(1);
    await click(r, "Retire this revision");
    expect(button(r, "Confirm retirement with replacement")).toBeUndefined();
    await choose(r, "Recommend a replacement", JSON.stringify([author, choice.playbookId, choice.revision]));
    await click(r, "Review replacement");
    await vi.waitFor(() => expect(button(r, "Confirm retirement with replacement")).toBeTruthy());
    withholdRetirement = false;
    await click(r, "Confirm retirement with replacement");
    expect(button(r, "Confirm retirement with replacement")).toBeUndefined();
    await click(r, "Check retirement");
    await vi.waitFor(() => expect(el(r, "Recommended replacement").textContent).toContain(`Method ID: ${choice.playbookId}`));
    expect(attempts()).toHaveLength(2);
    expect(committedRetirements).toBe(1);
    expect(request.mock.calls.filter(([, verb]) => verb === "DELETE")).toHaveLength(0);
    if (real) {
      const confirmed = await fixture<{ playbook: { successor: { revision: unknown } } }>("GET", path, readerToken);
      expect(confirmed.playbook.successor.revision).toEqual(exact.successor);
      await fixture("DELETE", `${base}/${author}/${choice.playbookId}/${choice.revision}`, token);
    }
    unavailable = true;
    await act(async () => { render(null, r); });
    await act(async () => { render(<PlaybooksPage c={c} />, r); });
    await flush();
    expect(button(r, label)).toBeUndefined();
    expect(request.mock.calls.filter(([, , route]) => route === `${base}/retired-by-me`)).toHaveLength(0);
    await click(r, "My retired revisions");
    await vi.waitFor(() => expect(r.textContent).toContain("Portal did not confirm your own retired revisions."));
    expect(button(r, label)).toBeUndefined();
    unverifiedArchive = false;
    await click(r, "Refresh my retired revisions");
    await vi.waitFor(() => expect(button(r, label)).toBeTruthy());
    expect(button(r, "Withdraw recommendation")).toBeUndefined();
    await click(r, label);
    await vi.waitFor(() => expect(button(r, "Withdraw recommendation")).toBeTruthy());
    expect(r.textContent).toContain("The recommended replacement is no longer available.");
    await click(r, "Withdraw recommendation");
    expect(el(r, "Confirm recommendation withdrawal").textContent).toContain(`Method ID: ${choice.playbookId}`);
    await click(r, "Cancel withdrawal");
    expect(request.mock.calls.filter(([, , route]) => route.endsWith("/withdraw-successor"))).toHaveLength(0);
    await click(r, "Withdraw recommendation");
    await click(r, "Confirm withdrawal");
    expect(button(r, "Withdraw recommendation")).toBeUndefined();
    expect(button(r, "Check recommended revision")).toBeUndefined();
    await click(r, "Check withdrawal");
    expect(r.textContent).toContain("Portal no longer lists a recommendation. This revision remains retired.");
    expect(button(r, label)).toBeTruthy();
    expect(r.querySelector('[aria-label="Published method"]')).toBeNull();
    expect(request.mock.calls.filter(([, , route]) => route.endsWith("/withdraw-successor"))).toHaveLength(1);
    if (real) {
      const confirmed = await fixture<{ playbook: { successor?: unknown; retiredAt: number } }>("GET", path, readerToken);
      expect(confirmed.playbook.successor).toBeUndefined();
      expect(confirmed.playbook.retiredAt).toEqual(expect.any(Number));
    }
    expect(started).toEqual([]);
  });

  it("P91 reopens a pinned history without silently reading or moving its revision", async () => {
    const real = !!process.env.MINI_P83_PORTAL_BASE;
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const token = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const readerToken = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
    const old = await createMethod(projectId, "P91 history fixture");
    const method = { ...old.method, title: "P91 successor fixture" };
    const next = { ...old, revision: 2, method, methodHash: schemaHash(method) };
    const base = `projects/${projectId}/playbooks`;
    const source = `${base}/${author}/${old.playbookId}/${old.revision}`;
    const successor = { publisherId: author, playbookId: next.playbookId, revision: next.revision, methodHash: next.methodHash };
    const nextPath = `${base}/${author}/${next.playbookId}/${next.revision}`;
    const unchanged = { beforeCount: 0, afterCount: 0, changedPositions: [] };
    let wait: Promise<void> | undefined;
    const request = vi.fn(async (account: string, verb: string, path: string) => {
      expect(verb).toBe("GET");
      await wait;
      if (account === "switched") throw new Error("Original account no longer selected");
      if (real) return fixture(verb, path, readerToken);
      const row = { projectId, publisherId: author, playbookId: old.playbookId, publishedAt: 1800000000000 };
      if (path === nextPath) return { playbook: { ...row, ...successor, title: method.title, method, retiredAt: null } };
      expect(path).toBe(source);
      return { playbook: { ...row, title: old.method.title, revision: old.revision, methodHash: old.methodHash,
        retiredAt: 100, successor: { status: "available", revision: successor, title: method.title, comparison: {
          version: 1, steps: unchanged, inputs: unchanged, actionContracts: unchanged, reviewPoints: unchanged,
          titleChanged: true, summaryChanged: false, outcomeChanged: false,
        } } } };
    });
    if (real) {
      await fixture("POST", base, token, old);
      await fixture("POST", base, token, next);
      const exact = { methodHash: old.methodHash, successor };
      const preview = await fixture<{ previewKey: string }>("POST", `${source}/successor-preview`, token, exact);
      await fixture("POST", `${source}/retire-with-successor`, token, { ...exact, previewKey: preview.previewKey });
    }
    const pin = { projectId, title: old.method.title, id: old.playbookId, revision: old.revision, hash: old.methodHash,
      portalPublisherId: author };
    const run: Run = { ...authorRun(), playbook: { ...pin } };
    const { c, started, switchAccount } = host({ role: "member", kv: new MemoryKv(), portal: {
      projectId, author: process.env.MINI_P83_TEAMMATE_ID ?? "member_teammate", request,
    } });
    const r = await mount(<PlaybookRunPanel c={c} run={run} />);
    expect(request).not.toHaveBeenCalled();
    expect(r.textContent).toContain("Revision 1 (pinned)");
    await click(r, "Check pinned Portal revision");
    await vi.waitFor(() => expect(button(r, "Check recommended revision")).toBeTruthy());
    expect(request.mock.calls.map(([, , path]) => path)).toEqual([source]);
    expect(el(r, "Recommended replacement").textContent).toContain("P91 successor fixture");
    await click(r, "Check recommended revision");
    await vi.waitFor(() => expect(button(r, "Check")).toBeTruthy());
    expect([...r.querySelectorAll("textarea")].every((el) => el.value === "")).toBe(true);
    expect(request.mock.calls.map(([, , path]) => path)).toEqual([source, source, nextPath]);
    expect(r.textContent).toContain("Revision 1 (pinned)");
    expect(run.playbook).toEqual(pin);
    expect(started).toEqual([]);
    await act(async () => { render(null, r); });
    await act(async () => { render(<PlaybookRunPanel c={c} run={run} />, r); });
    await flush();
    expect(request.mock.calls).toHaveLength(3);
    expect(r.textContent).not.toContain("P91 successor fixture");
    let release!: () => void;
    wait = new Promise((resolve) => { release = resolve; });
    await click(r, "Check pinned Portal revision");
    await act(async () => switchAccount("switched"));
    release();
    await flush();
    expect(r.textContent).not.toContain("P91 successor fixture");
    expect(button(r, "Check recommended revision")).toBeUndefined();
    expect(r.textContent).toContain("Revision 1 (pinned)");
    expect(run.playbook).toEqual(pin);
  });

  it("P91 checks the exact recommended replacement with fresh inputs and blocks a stale launch", async () => {
    const real = !!process.env.MINI_P83_PORTAL_BASE;
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const token = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const readerToken = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
    const old = await createMethod(projectId, "P91 fixture method");
    const method = { ...old.method, steps: old.method.steps.map((step, i) =>
      i === 0 ? { ...step, text: `${step.text} Follow the new review order.` } : step) };
    const next = { ...old, revision: 2, method, methodHash: schemaHash(method) };
    const base = `projects/${projectId}/playbooks`;
    const path = `${base}/${author}/${old.playbookId}/${old.revision}`;
    const successor = { publisherId: author, playbookId: next.playbookId, revision: next.revision, methodHash: next.methodHash };
    const nextPath = `${base}/${author}/${next.playbookId}/${next.revision}`;
    const row = { title: old.method.title, projectId, publisherId: author, playbookId: old.playbookId,
      revision: old.revision, methodHash: old.methodHash, publishedAt: 1800000000000 };
    let retired = false;
    let unavailable = false;
    let offline = false;
    const unchanged = { beforeCount: 0, afterCount: 0, changedPositions: [] };
    const request = vi.fn(async (_account: string, verb: string, actual: string) => {
      if (offline) throw new Error("Portal is offline");
      if (real) return fixture(verb, actual, readerToken);
      if (actual === base) return { playbooks: [row, { ...row, ...successor }], hasMore: false };
      if (actual === nextPath) return { playbook: { ...row, ...successor, retiredAt: null, method } };
      expect(actual).toBe(path);
      if (!retired) return { playbook: { ...row, retiredAt: null, method: old.method } };
      return { playbook: { ...row, retiredAt: 100, successor: unavailable ? { status: "unavailable" }
        : { status: "available", revision: successor, title: old.method.title, comparison: {
          version: 1, steps: { beforeCount: 1, afterCount: 1, changedPositions: [1] },
          inputs: unchanged, actionContracts: unchanged, reviewPoints: unchanged,
          titleChanged: false, summaryChanged: false, outcomeChanged: false,
        } } } };
    });
    if (real) {
      await fixture("POST", base, token, old);
      await fixture("POST", base, token, next);
    }
    const { c, started } = host({ role: "member", kv: new MemoryKv(), portal: {
      projectId, author: process.env.MINI_P83_TEAMMATE_ID ?? "member_teammate", request,
    } });
    const r = await mount(<PlaybooksPage c={c} />);
    const label = `Open ${old.method.title}, revision ${old.revision}`;
    await vi.waitFor(() => expect(button(r, label)).toBeTruthy());
    await click(r, label);
    await vi.waitFor(() => expect(button(r, "Check this revision")).toBeTruthy());
    if (real) {
      const exact = { methodHash: old.methodHash, successor };
      const preview = await fixture<{ previewKey: string }>("POST", `${path}/successor-preview`, token, exact);
      await fixture("POST", `${path}/retire-with-successor`, token, { ...exact, previewKey: preview.previewKey });
    }
    retired = true;
    await click(r, label);
    await vi.waitFor(() => expect(r.textContent).toContain("Recommended replacement:"));
    expect(el(r, "Recommended replacement").textContent).toContain(`revision 2 · Publisher ID: ${author}`);
    expect(el(r, "Changes in the recommended revision").textContent).toContain("Steps: changed positions 1");
    expect(button(r, "Check this revision")).toBeUndefined();
    expect(button(r, "Start run")).toBeUndefined();
    expect(r.textContent).not.toContain("Follow the new review order");
    expect(started).toEqual([]);
    expect(request.mock.calls.map(([, verb, target]) => [verb, target])).toEqual(
      [["GET", base], ["GET", path], ["GET", path]],
    );
    const prepare = async () => {
      await click(r, "Check recommended revision");
      await vi.waitFor(() => expect(button(r, "Check")).toBeTruthy());
      expect([...r.querySelectorAll("textarea")].every((el) => el.value === "")).toBe(true);
      await fillBrief(r, "First brief", TEAM_BRIEF_A);
      await fillBrief(r, "Second brief", TEAM_BRIEF_B);
      await click(r, "Check");
      await vi.waitFor(() => expect(button(r, "Start run")).toBeTruthy());
    };
    await prepare();
    expect(started).toHaveLength(0);
    await click(r, "Start run");
    await vi.waitFor(() => expect(started).toHaveLength(1));
    expect(started[0]?.playbook.revision).toBe(next.revision);
    expect(started[0]?.playbook.hash).toBe(next.methodHash);
    expect(started[0]?.grantsUsed).toEqual([]);
    await click(r, "Playbooks");
    await prepare();
    if (real) await fixture("DELETE", nextPath, token);
    unavailable = true;
    const readsBefore = request.mock.calls.length;
    await click(r, "Start run");
    await vi.waitFor(() => expect(r.textContent).toContain("Portal no longer recommends this exact replacement."));
    expect(started).toHaveLength(1);
    expect(request.mock.calls.slice(readsBefore).map(([, verb, target]) => [verb, target])).toEqual([["GET", path]]);
    await click(r, "Playbooks");
    await click(r, "Refresh replacement status");
    await vi.waitFor(() => expect(r.textContent).toContain("The recommended replacement is no longer available."));
    expect(r.textContent).not.toContain("Steps: changed positions 1");
    offline = true;
    await click(r, "Refresh replacement status");
    await vi.waitFor(() => expect(r.textContent).toContain("Portal is offline"));
    expect(r.textContent).not.toContain("Recommended replacement:");
    expect(request.mock.calls.every(([, verb, target]) => verb === "GET" && [base, path, nextPath].includes(target))).toBe(true);
  });

  it("lets a separate member see the exact method, then shows retirement when reopening it without starting a run", async () => {
    const real = !!process.env.MINI_P83_PORTAL_BASE;
    const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
    const author = process.env.MINI_P83_AUTHOR_ID ?? "member_author";
    const payload = await createMethod(projectId);
    const base = `projects/${projectId}/playbooks`;
    const path = `${base}/${author}/${payload.playbookId}/${payload.revision}`;
    let retired = false;
    if (real) await fixture("POST", base, process.env.MINI_P83_AUTHOR_TOKEN ?? "", payload);
    const row = { title: payload.method.title, projectId, publisherId: author, playbookId: payload.playbookId,
      revision: payload.revision, methodHash: payload.methodHash };
    const request = vi.fn(async (_account: string, method: string, actual: string) => {
      if (real) return fixture(method, actual, process.env.MINI_P83_TEAMMATE_TOKEN ?? "");
      return actual === base ? { playbooks: retired ? [] : [row], hasMore: false }
        : { playbook: { ...row, retiredAt: retired ? 100 : null, publishedAt: 1800000000000, ...(retired ? {} : { method: payload.method }) } };
    });
    const { c, started } = host({ role: "member", kv: new MemoryKv(), portal: { projectId, author: process.env.MINI_P83_TEAMMATE_ID ?? "member_teammate", request } });
    const authorKv = new MemoryKv();
    const authorRequest = vi.fn(async (_account: string, method: string, actual: string, body?: unknown) => {
      if (method === "DELETE") {
        expect(actual).toBe(path);
        if (real) await fixture(method, actual, process.env.MINI_P83_AUTHOR_TOKEN ?? "", body);
        else retired = true;
        throw new Error("Retirement reply was lost");
      }
      if (real) return fixture(method, actual, process.env.MINI_P83_AUTHOR_TOKEN ?? "", body);
      return request(_account, method, actual);
    });
    const authorHost = host({ role: "member", kv: authorKv, portal: { projectId, author, request: authorRequest } });
    const both = await mount(<><section aria-label="Publisher profile"><PlaybooksPage c={authorHost.c} /></section>
      <section aria-label="Recipient profile"><PlaybooksPage c={c} /></section></>);
    const r = el(both, "Recipient profile");
    const publisher = el(both, "Publisher profile");
    const name = `Open ${payload.method.title}, revision 1`;
    await vi.waitFor(async () => { await flush(); expect(button(r, name)).toBeTruthy(); });
    await click(r, name);
    await vi.waitFor(async () => { await flush(); expect(JSON.parse(el(r, "Published method").textContent ?? "")).toEqual(payload.method); });
    expect(r.textContent).toContain(`Publisher ID: ${author}`);
    expect(button(r, "Retire this revision")).toBeUndefined();
    await click(r, "Check this revision");
    await fillBrief(r, "First brief", TEAM_BRIEF_A);
    await fillBrief(r, "Second brief", TEAM_BRIEF_B);
    await click(r, "Check");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("Inputs and access checked"); });
    expect(button(r, "Start run")).toBeTruthy();
    expect(started).toEqual([]);
    await click(publisher, name);
    await vi.waitFor(async () => { await flush(); expect(button(publisher, "Retire this revision")).toBeTruthy(); });
    await click(publisher, "Retire this revision");
    expect(publisher.textContent).toContain(`Retire revision 1 of ${payload.method.title}?`);
    await click(publisher, "Cancel retirement");
    expect(authorRequest.mock.calls.filter(([, m]) => m === "DELETE")).toHaveLength(0);
    await click(publisher, "Retire this revision");
    await click(publisher, "Confirm retirement");
    expect(button(publisher, "Confirm retirement")).toBeUndefined();
    expect(publisher.querySelector('[aria-label="Published method"]')).toBeNull();
    await vi.waitFor(() => expect(button(publisher, "Check retirement")).toBeTruthy());
    const reads = () => authorRequest.mock.calls.filter(([, m, p]) => m === "GET" && p === path).length;
    expect(reads()).toBe(1);
    await click(publisher, "Check retirement");
    await vi.waitFor(async () => { await flush(); expect(publisher.textContent).toContain("This revision was retired."); });
    expect(reads()).toBe(2);
    expect(authorRequest.mock.calls.filter(([, m]) => m === "DELETE")).toEqual([["a", "DELETE", path]]);
    expect(button(publisher, name)).toBeUndefined();
    await click(r, "Start run");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("This revision was retired."); });
    expect(r.textContent).not.toContain("Inputs and access checked");
    await click(r, "Playbooks");
    await click(r, name);
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("This revision was retired."); });
    expect(r.querySelector('[aria-label="Published method"]')).toBeNull();
    expect(started).toEqual([]);
    await click(r, "Refresh shared playbooks");
    await vi.waitFor(async () => { await flush(); expect(r.textContent).toContain("No playbooks have been shared here."); });
  });

  it("holds an unconfirmed retirement until Portal can identify the exact active revision", async () => {
    const payload = await createMethod(PROJECT);
    const author = "member_author";
    const base = `projects/${PROJECT}/playbooks`;
    const path = `${base}/${author}/${payload.playbookId}/${payload.revision}`;
    const row = { title: payload.method.title, projectId: PROJECT, publisherId: author,
      playbookId: payload.playbookId, revision: payload.revision, methodHash: payload.methodHash };
    let deletes = 0, reads = 0;
    const request = vi.fn(async (_account: string, verb: string, route: string) => {
      if (route === base) return { playbooks: [row], hasMore: false };
      expect(route).toBe(path);
      if (verb === "DELETE") {
        if (++deletes === 1) throw new Error("No reply");
        return { playbook: { ...row, retiredAt: 100 } };
      }
      if (++reads === 2) throw new Error("Offline");
      return { playbook: { ...row, retiredAt: null, publishedAt: 1800000000000, method: payload.method } };
    });
    const kv = new MemoryKv();
    const publisher = () => host({ role: "member", kv, portal: { projectId: PROJECT, author, request } });
    const { c, started } = publisher();
    const r = await mount(<PlaybooksPage c={c} />);
    const name = `Open ${payload.method.title}, revision 1`;
    await vi.waitFor(() => expect(button(r, name)).toBeTruthy());
    await click(r, name);
    await vi.waitFor(() => expect(button(r, "Retire this revision")).toBeTruthy());
    await click(r, "Retire this revision");
    await click(r, "Confirm retirement");
    expect(deletes).toBe(1);
    await act(async () => render(null, r));
    await act(async () => render(<PlaybooksPage c={publisher().c} />, r));
    await vi.waitFor(() => expect(button(r, name)).toBeTruthy());
    await click(r, name);
    await vi.waitFor(() => expect(button(r, "Check retirement")).toBeTruthy());
    expect(reads).toBe(1);
    expect(button(r, "Retire this revision")).toBeUndefined();
    await click(r, "Check retirement");
    expect(r.textContent).toContain("Could not check this revision.");
    expect(button(r, "Retire this revision")).toBeUndefined();
    expect(deletes).toBe(1);
    await click(r, "Check retirement");
    expect(r.textContent).toContain("Portal still lists this revision as active");
    expect(deletes).toBe(1);
    expect(button(r, "Retire this revision")).toBeUndefined();
    await click(r, "Clear local check and review again");
    expect(deletes).toBe(1);
    await click(r, "Retire this revision");
    await click(r, "Confirm retirement");
    expect(r.textContent).toContain("This revision was retired.");
    expect(deletes).toBe(2);
    expect(started).toEqual([]);
  });

  it.each(["replacement first", "late retired reply", "late failed reply", "left and reopened", "same opening"] as const)(
    "P3858 keeps a retirement read with its exact preview: %s", async (scenario) => {
      const author = "member_author";
      const original = await createMethod(PROJECT, "Original fixture method");
      const replacement = await createMethod(PROJECT, "Neighboring fixture method");
      const row = (data: typeof original, id: string) => ({
        projectId: PROJECT, publisherId: author, playbookId: id, revision: data.revision,
        methodHash: data.methodHash, title: data.method.title, publishedAt: 1,
      });
      const a = row(original, "fixture-original"), b = row(replacement, "fixture-neighbor");
      const base = `projects/${PROJECT}/playbooks`;
      const path = (r: typeof a) => `${base}/${r.publisherId}/${r.playbookId}/${r.revision}`;
      const label = (r: typeof a) => `Open ${r.title}, revision ${r.revision}`;
      const activeA = { playbook: { ...a, retiredAt: null, method: original.method } };
      const activeB = { playbook: { ...b, retiredAt: null, method: replacement.method } };
      let oldRetirementAttempted = false;
      let finish!: (available: boolean) => void;
      const held = new Promise<boolean>((resolve) => { finish = resolve; });
      const request = vi.fn(async (_account: string, verb: string, route: string) => {
        if (verb === "DELETE" && route === path(a)) {
          oldRetirementAttempted = true;
          throw new Error("The reply to the fixture retirement was lost.");
        }
        if (verb !== "GET") throw new Error("Unexpected fixture mutation");
        if (route === base) return { playbooks: [a, b], hasMore: false };
        if (route === path(b)) return activeB;
        if (route === path(a)) {
          if (!oldRetirementAttempted) return activeA;
          if (!await held) throw new Error("Held fixture check failed.");
          return { playbook: { ...a, retiredAt: 100 } };
        }
        throw new Error("Unexpected fixture path");
      });
      const publisher = host({ role: "member", kv: new MemoryKv(), portal: { projectId: PROJECT, author, request } });
      const peer = host({ role: "member", kv: new MemoryKv(), portal: { projectId: PROJECT, author: "member_teammate", request } });
      const both = await mount(<><section aria-label="Publisher profile"><PlaybooksPage c={publisher.c} /></section>
        <section aria-label="Teammate profile"><PlaybooksPage c={peer.c} /></section></>);
      const owner = el(both, "Publisher profile"), teammate = el(both, "Teammate profile");
      const checks = () => request.mock.calls.filter(([, verb, route]) => verb === "GET" && route === path(a)).length;
      const method = (r: Element) => r.querySelector('[aria-label="Published method"]')?.textContent;
      try {
        await click(teammate, label(b));
        expect(JSON.parse(method(teammate) ?? "")).toEqual(replacement.method);
        await click(owner, label(a));
        await click(owner, "Retire this revision");
        await click(owner, "Confirm retirement");
        expect(checks()).toBe(1);
        const check = must(button(owner, "Check retirement"), "original retirement check");
        const openA = must(button(owner, label(a)), "original row");
        const openB = must(button(owner, label(b)), "neighbor row");
        expect(check.disabled).toBe(false);
        expect(openB.disabled).toBe(false);

        await act(() => {
          if (scenario === "replacement first") { openB.click(); check.click(); }
          else {
            check.click();
            if (scenario !== "same opening") openB.click();
            if (scenario === "left and reopened") openA.click();
          }
        });
        await flush();

        if (scenario === "replacement first") {
          expect(checks(), "an old Check must not start a read after selection moved").toBe(1);
        } else {
          expect(checks()).toBe(2);
        }
        if (scenario !== "left and reopened" && scenario !== "same opening") {
          expect(JSON.parse(method(owner) ?? "")).toEqual(replacement.method);
        }

        await act(async () => { finish(scenario !== "late failed reply"); await held; });
        await flush();

        const preview = el(owner, "Shared playbook preview");
        if (scenario === "same opening") {
          expect(preview.textContent).toContain("Portal confirmed this exact retirement.");
          expect(preview.textContent).toContain("This revision was retired.");
          expect(method(owner)).toBeUndefined();
        } else {
          expect(preview.textContent, "an old result must not replace the selected preview").not.toContain("Portal confirmed this exact retirement.");
          expect(preview.textContent).not.toContain("This revision was retired.");
          expect(owner.textContent).not.toContain("Could not check this revision.");
          if (scenario === "left and reopened") {
            expect(preview.textContent).toContain(a.playbookId);
            expect(button(owner, "Check retirement")?.disabled).toBe(false);
            await click(owner, "Check retirement");
            expect(checks()).toBe(3);
            expect(preview.textContent).toContain("Portal confirmed this exact retirement.");
          } else {
            expect(preview.textContent).toContain(b.playbookId);
            expect(JSON.parse(method(owner) ?? "")).toEqual(replacement.method);
          }
        }
        expect(JSON.parse(method(teammate) ?? "")).toEqual(replacement.method);
        expect(request.mock.calls.filter(([, verb]) => verb !== "GET")).toEqual([["a", "DELETE", path(a)]]);
        expect(publisher.started).toEqual([]);
        expect(peer.started).toEqual([]);
      } finally { finish(true); }
    },
  );

  it("searches the full Portal library and does not present an older Portal's unfiltered list as matches", async () => {
    const payload = await createMethod(PROJECT);
    const entry = { projectId: PROJECT, publisherId: "member_author", playbookId: payload.playbookId,
      revision: 1, methodHash: payload.methodHash, title: "Older Handoff 100%" };
    const base = `projects/${PROJECT}/playbooks`;
    const request = vi.fn(async (_account: string, _method: string, path: string) => {
      if (path === base) return { playbooks: [], hasMore: true };
      if (path.endsWith("?q=100%25")) return { playbooks: [entry], hasMore: false, query: "100%" };
      return { playbooks: [entry], hasMore: true }; // Old Portal silently ignores its query string.
    });
    const { c } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const input = r.querySelector<HTMLInputElement>('form[aria-label="Search shared playbooks"] input');
    if (!input) throw new Error("Missing playbook search field");
    const search = async (value: string) => {
      await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await click(r, "Search");
    };
    expect(button(r, "Open Older Handoff 100%, revision 1")).toBeUndefined();
    await search(" 100% ");
    expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?q=100%25`);
    expect(button(r, "Open Older Handoff 100%, revision 1")).toBeTruthy();
    await search("another");
    expect(r.textContent).toContain("This Portal did not confirm search.");
    expect(button(r, "Open Older Handoff 100%, revision 1")).toBeUndefined();
    await click(r, "Clear search");
    expect(request).toHaveBeenLastCalledWith("a", "GET", base);
    expect(r.textContent).not.toContain("This Portal did not confirm search.");
  });

  it("searches shared playbooks only after title composition finishes", async () => {
    const base = `projects/${PROJECT}/playbooks`;
    const request = vi.fn(async (_account: string, _method: string, path: string) => ({
      playbooks: [], hasMore: false, query: new URLSearchParams(path.split("?")[1]).get("q") ?? "",
    }));
    const { c, started } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const form = need(r.querySelector<HTMLFormElement>('form[aria-label="Search shared playbooks"]'), "search form");
    const input = need(form.querySelector("input"), "search input");
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const dispatch = (kind: string) => input.dispatchEvent(new Event(kind, { bubbles: true }));
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith("a", "GET", base));
    const before = request.mock.calls.length;
    await act(() => {
      dispatch("compositionstart"); input.value = "けい"; dispatch("input"); submit();
    });
    expect(request).toHaveBeenCalledTimes(before);
    expect(input.value).toBe("けい");

    await act(() => { input.value = "計画"; dispatch("compositionend"); submit(); });
    const params = new URLSearchParams({ q: "計画" });
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?${params}`));
    expect(request).toHaveBeenCalledTimes(before + 1);
    expect(started).toEqual([]);
  });

  it("searches for the latest shared playbook title before repaint", async () => {
    const base = `projects/${PROJECT}/playbooks`;
    const request = vi.fn(async (_account: string, _method: string, path: string) => ({
      playbooks: [], hasMore: false, query: new URLSearchParams(path.split("?")[1]).get("q") ?? "",
    }));
    const { c, started } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const form = need(r.querySelector<HTMLFormElement>('form[aria-label="Search shared playbooks"]'), "search form");
    const input = need(form.querySelector("input"), "search input");
    const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => type("obsolete"));
    await act(() => { type("  Team QA  "); submit(); });
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?q=Team+QA`));
    expect(request.mock.calls.some(call => String(call[2]).includes("obsolete"))).toBe(false);
    const clear = need(button(r, "Clear search"), "clear search");
    await act(() => { clear.click(); submit(); });
    await vi.waitFor(() => expect(request).toHaveBeenLastCalledWith("a", "GET", base));
    expect(started).toEqual([]);
  });

  it.skipIf(!process.env.MINI_P83_PORTAL_BASE)("P86 real search opens an older revision from a different teammate's Portal account", async () => {
    const projectId = process.env.MINI_P83_PROJECT ?? "";
    const old = await createMethod(projectId, "Old migration playbook");
    const current = await createMethod(projectId, "Recent fixture playbook");
    const base = `projects/${projectId}/playbooks`;
    const authorToken = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
    const readerToken = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
    await fixture("POST", base, authorToken, old);
    for (let i = 0; i < 101; i++) {
      await fixture("POST", base, authorToken, { ...current, playbookId: `p86-filler-${i}` });
    }
    const request = vi.fn((_account: string, method: string, path: string) => fixture(method, path, readerToken));
    const { c, started } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId, author: process.env.MINI_P83_TEAMMATE_ID ?? "", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    await vi.waitFor(async () => { await flush(); expect(button(r, "Next page")).toBeTruthy(); });
    const input = r.querySelector<HTMLInputElement>('form[aria-label="Search shared playbooks"] input');
    if (!input) throw new Error("Missing playbook search field");
    const open = `Open ${old.method.title}, revision 1`;
    expect(button(r, open)).toBeUndefined();
    await click(r, "Next page");
    await vi.waitFor(async () => { await flush(); expect(button(r, open)).toBeTruthy(); });
    expect(button(r, "Next page")).toBeUndefined();
    await click(r, "First page");
    await vi.waitFor(async () => { await flush(); expect(button(r, "Next page")).toBeTruthy(); });
    expect(button(r, open)).toBeUndefined();
    const term = "old migration";
    await act(async () => { input.value = term; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(r, "Search");
    await vi.waitFor(async () => { await flush(); expect(button(r, open)).toBeTruthy(); });
    expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?${new URLSearchParams({ q: term }).toString()}`);
    await click(r, open);
    await vi.waitFor(async () => { await flush(); expect(JSON.parse(el(r, "Published method").textContent ?? "")).toEqual(old.method); });
    expect(started).toEqual([]);
  });

  it("retries the exact failed preview among same-title, same-revision methods", async () => {
    const payload = await createMethod(PROJECT, "Release review");
    const base = `projects/${PROJECT}/playbooks`;
    const row = { projectId: PROJECT, revision: 1, methodHash: payload.methodHash, title: payload.method.title };
    const entries = [
      { ...row, publisherId: "publisher-a", playbookId: "method-a" },
      { ...row, publisherId: "publisher-a", playbookId: "method-b" },
      { ...row, publisherId: "publisher-b", playbookId: "method-a" },
    ];
    const chosen = need(entries[1], "entry");
    const exact = `${base}/publisher-a/method-b/1`;
    let attempts = 0;
    const request = vi.fn(async (_account: string, _method: string, actual: string) => {
      if (actual === base) return { playbooks: entries, hasMore: false };
      expect(actual).toBe(exact);
      if (++attempts === 1) throw new Error("temporary fixture preview failure");
      return { playbook: { ...chosen, retiredAt: null, publishedAt: 1800000000000, method: payload.method } };
    });
    const { c, started } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const labels = r.querySelector('[aria-label="Shared playbook revisions"]');
    expect(labels?.textContent).toContain("publisher-a");
    expect(labels?.textContent).toContain("publisher-b");
    expect(labels?.textContent).toContain("method-b");
    expect(request).toHaveBeenCalledExactlyOnceWith("a", "GET", base);
    const chosenButton = labels?.querySelector<HTMLButtonElement>('button[aria-label="Open Release review, revision 1, publisher publisher-a, method method-b"]');
    if (!chosenButton) throw new Error("Missing a uniquely labelled playbook");
    await act(async () => { chosenButton.click(); });
    await vi.waitFor(() => expect(r.textContent).toContain("Could not open this Portal revision."));
    expect(r.querySelector('[aria-label="Published method"]')).toBeNull();
    const retry = need(button(r, "Retry this revision"), "retry the selected revision");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(async () => { await flush(); expect(JSON.parse(el(r, "Published method").textContent ?? "")).toEqual(payload.method); });
    expect(request.mock.calls).toEqual([["a", "GET", base], ["a", "GET", exact], ["a", "GET", exact]]);
    expect(r.textContent).not.toContain("Could not open this Portal revision.");
    expect(el(r, "Shared playbook preview").textContent).toContain("Method ID: method-b");
    expect(started).toEqual([]);
  });

  it.each([false, true])("returns to the previous matching playbook page without jumping to the start (next failed: %s)", async fails => {
    const payload = await createMethod(PROJECT, "Release review");
    const base = `projects/${PROJECT}/playbooks`;
    const row = (page: string) => ({ projectId: PROJECT, publisherId: "member_author", playbookId: `release-${page}`,
      revision: 1, methodHash: payload.methodHash, title: `Release ${page}` });
    let done!: (value: unknown) => void, reject!: (reason: Error) => void;
    const delayed = new Promise((resolve, fail) => { done = resolve; reject = fail; });
    const request = vi.fn(async (_account: string, _method: string, path: string) => {
      if (path === base) return { playbooks: [], hasMore: false, nextCursor: null };
      const query = new URLSearchParams(path.split("?")[1]);
      expect(query.get("q")).toBe("Release");
      const page = query.get("cursor");
      if (page === "third") return delayed;
      return { query: "Release", playbooks: [row(page || "first")], hasMore: true, nextCursor: page === "second" ? "third" : "second" };
    });
    const { c, started } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const input = need(r.querySelector<HTMLInputElement>('form[aria-label="Search shared playbooks"] input'), "search input");
    await act(async () => { input.value = "Release"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(r, "Search");
    await click(r, "Next page");
    expect(button(r, "Open Release second, revision 1")).toBeTruthy();
    await click(r, "Next page");
    if (fails) {
      reject(new Error("Result page stalled"));
      await flush();
      expect(r.textContent).toContain("Could not read this playbook page.");
    }
    await click(r, "Previous page");
    expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?q=Release&cursor=second`);
    if (!fails) {
      done({ query: "Release", playbooks: [row("third")], hasMore: false, nextCursor: null });
      await flush();
    }
    expect(button(r, "Open Release second, revision 1")).toBeTruthy();
    expect(button(r, "Open Release first, revision 1")).toBeUndefined();
    expect(button(r, "Open Release third, revision 1")).toBeUndefined();
    expect(r.textContent).not.toContain("Could not read this playbook page.");
    expect(started).toEqual([]);
    await click(r, "Clear search");
    expect(button(r, "Previous page")).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith("a", "GET", base);
  });

  it("retries the exact failed third page without restarting the shared playbook search", async () => {
    const payload = await createMethod(PROJECT, "Release review");
    const base = `projects/${PROJECT}/playbooks`;
    const third = `${base}?q=Release&cursor=third`;
    const row = (page: string) => ({ projectId: PROJECT, publisherId: "member_author", playbookId: `release-${page}`,
      revision: 1, methodHash: payload.methodHash, title: `Release ${page}` });
    let failed = false;
    const request = vi.fn(async (_account: string, method: string, path: string) => {
      expect(method).toBe("GET");
      if (path === base) return { playbooks: [], hasMore: false, nextCursor: null };
      const query = new URLSearchParams(path.split("?")[1]);
      expect(query.get("q")).toBe("Release");
      const page = query.get("cursor");
      if (page === "third" && !failed) { failed = true; throw new Error("fixture page temporarily unavailable"); }
      const nextCursor = page === "third" ? null : page === "second" ? "third" : "second";
      return { query: "Release", playbooks: [row(page || "first")], hasMore: !!nextCursor, nextCursor };
    });
    const { c, started } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    const input = need(r.querySelector<HTMLInputElement>('form[aria-label="Search shared playbooks"] input'), "search input");
    await act(() => { input.value = "Release"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(r, "Search");
    await click(r, "Next page");
    await click(r, "Next page");
    expect(r.textContent).toContain("Could not read this playbook page.");
    expect(button(r, "Open Release third, revision 1")).toBeUndefined();
    const retry = need(button(r, "Retry this page"), "retry the exact failed page");
    const before = request.mock.calls.length;
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(button(r, "Open Release third, revision 1")).toBeTruthy());
    expect(request.mock.calls.slice(before)).toEqual([["a", "GET", third]]);
    expect(input.value).toBe("Release");
    expect(r.textContent).not.toContain("Could not read this playbook page.");
    await click(r, "Previous page");
    expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?q=Release&cursor=second`);
    expect(started).toEqual([]);
  });

  it("drops an in-flight next page when the Portal account changes", async () => {
    const payload = await createMethod(PROJECT);
    const row = { projectId: PROJECT, publisherId: "member_author", playbookId: payload.playbookId,
      revision: 1, methodHash: payload.methodHash, title: "Previous account revision" };
    const base = `projects/${PROJECT}/playbooks`;
    let finish: (x: unknown) => void = () => {};
    const waiting = new Promise((resolve) => { finish = resolve; });
    const request = vi.fn(async (account: string, _method: string, path: string) => {
      if (account !== "a") return { playbooks: [], hasMore: false, nextCursor: null };
      return path === base ? { playbooks: [], hasMore: true, nextCursor: "cursor-test" } : waiting;
    });
    const { c, switchAccount } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    await click(r, "Next page");
    expect(request).toHaveBeenLastCalledWith("a", "GET", `${base}?cursor=cursor-test`);
    await act(async () => { switchAccount("new"); });
    finish({ playbooks: [row], hasMore: false, nextCursor: null });
    await flush();
    expect(request).toHaveBeenLastCalledWith("new", "GET", base);
    expect(r.textContent).not.toContain("Previous account revision");
    expect(r.textContent).toContain("No playbooks have been shared here.");
  });

  it("does not show a late library response from an old account or claim an offline library is empty", async () => {
    let release: (value: unknown) => void = () => {};
    const first = new Promise((r) => { release = r; });
    const request = vi.fn((account: string) => account === "a" ? first : Promise.reject(new Error("offline")));
    const { c, switchAccount } = host({ role: "member", kv: new MemoryKv(),
      portal: { projectId: PROJECT, author: "member_teammate", request } });
    const r = await mount(<PlaybooksPage c={c} />);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { switchAccount("other"); });
    const doc = await createMethod(PROJECT);
    release({ playbooks: [{ projectId: PROJECT, publisherId: "old_publisher", playbookId: doc.playbookId,
      revision: 1, methodHash: doc.methodHash, title: "OLD ACCOUNT METHOD" }] });
    await flush();
    expect(r.textContent).toContain("Could not load shared playbooks from Portal");
    expect(r.textContent).not.toContain("No playbooks have been shared here.");
    expect(r.textContent).not.toContain("OLD ACCOUNT METHOD");
  });
});

describe("Prompt 42 screens: the author captures and publishes", () => {
  it("saves a finished run as a playbook with brief inputs and a review point, and publishes revision 1", async () => {
    const kv = new MemoryKv({ sortKeys: true });
    const run = authorRun();
    const { c } = host({ role: "member", kv, runs: [run] });
    const onDone = vi.fn();
    const r = await mount(<CapturePlaybook c={c} run={run} onDone={onDone} />);

    await click(r, "Add input");
    for (const [i, name, label, brief] of [[1, "brief_a", "First brief", AUTHOR_BRIEF_A], [2, "brief_b", "Second brief", AUTHOR_BRIEF_B]] as const) {
      await typeInto(r, `Input ${i} name`, name);
      await choose(r, `Input ${i} type`, "brief");
      await typeInto(r, `Input ${i} label`, label);
      await typeInto(r, `Input ${i} value title`, brief.title);
      await typeInto(r, `Input ${i} value body`, brief.body);
    }
    await click(r, "Add review point");
    await typeInto(r, "Review point 1 name", "Review the decision note");
    await choose(r, "Review point 1 step", "draft");
    // A new review point holds sends and deletes by default; this one is only about sending, so untick deletes.
    const holds = [...r.querySelectorAll("label")].filter((l) => l.textContent?.startsWith("Hold: "));
    const ticked = (word: string) => must(must(holds.find((l) => l.textContent?.includes(word)), word).querySelector("input"), "tick box");
    expect(ticked("Sends or publishes").checked).toBe(true);
    expect(ticked("Deletes or overwrites").checked).toBe(true);
    await act(async () => { ticked("Deletes or overwrites").click(); });

    await click(r, "Preview");
    const shown = r.querySelector('[data-pb="draft-steps"]')?.textContent ?? "";
    expect(shown).toContain("{{brief_a}}");
    expect(shown).toContain("{{brief_b}}");
    expect(r.textContent).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
    expect(r.textContent).not.toContain(AUTHOR_TOKEN);

    await click(r, "Save locally");
    expect(r.querySelector('[data-pb="published"]')?.textContent).toContain("revision 1");
    expect(onDone).toHaveBeenCalledTimes(1);
    const rev = must(onDone.mock.calls[0])[0];
    expect(rev.reviewPoints).toEqual([{ id: "rp1", name: "Review the decision note", afterStep: "draft", holds: ["external"] }]);
    expect(JSON.stringify([...kv.data.values()])).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
  });

  it("retires an unfinished capture preview when the author edits the method", async () => {
    const run = authorRun();
    const { c, started } = host({ role: "member", kv: new MemoryKv(), runs: [run] });
    const capture = c.playbooks.capture.bind(c.playbooks);
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const pending = vi.spyOn(c.playbooks, "capture").mockImplementationOnce(async (...args) => {
      await gate;
      return capture(...args);
    });
    const stored = vi.spyOn(c.playbooks, "publish");
    const r = await mount(<CapturePlaybook c={c} run={run} />);

    try {
      await typeInto(r, "Title", "Old method title");
      await click(r, "Preview");
      expect(pending).toHaveBeenCalledTimes(1);
      await typeInto(r, "Title", "Latest method title");
      await act(async () => { finish(); }); await flush();
      expect(button(r, "Save locally")).toBeUndefined();
      expect(el<HTMLInputElement>(r, "Title").value).toBe("Latest method title");
      expect(stored).not.toHaveBeenCalled();

      await click(r, "Preview");
      await click(r, "Save locally");
      expect(stored).toHaveBeenCalledTimes(1);
      expect(stored.mock.calls[0]?.[0].title).toBe("Latest method title");
      expect(await c.playbooks.list()).toMatchObject([{ title: "Latest method title" }]);
      expect(started).toEqual([]);
    } finally { finish(); pending.mockRestore(); stored.mockRestore(); }
  });

  it("does not save an obsolete capture review when an edit and old Save land in one turn", async () => {
    const run = authorRun();
    const { c, started } = host({ role: "member", kv: new MemoryKv(), runs: [run] });
    const stored = vi.spyOn(c.playbooks, "publish");
    const r = await mount(<CapturePlaybook c={c} run={run} />);
    try {
      await typeInto(r, "Title", "Old review title");
      await click(r, "Preview");
      const stale = need(button(r, "Save locally"), "Save locally");
      const title = el<HTMLInputElement>(r, "Title");
      await act(async () => {
        title.value = "Edited review title";
        title.dispatchEvent(new Event("input", { bubbles: true }));
        stale.click();
      });
      await flush();
      expect(stored).not.toHaveBeenCalled();
      expect(await c.playbooks.list()).toEqual([]);
      expect(button(r, "Save locally")).toBeUndefined();
      expect(el<HTMLInputElement>(r, "Title").value).toBe("Edited review title");

      await click(r, "Preview");
      await click(r, "Save locally");
      expect(stored).toHaveBeenCalledTimes(1);
      expect(await c.playbooks.list()).toMatchObject([{ title: "Edited review title" }]);
      expect(started).toEqual([]);
    } finally { stored.mockRestore(); }
  });

  it("keeps newer playbook edits after the earlier local save finishes", async () => {
    const run = authorRun();
    const { c, started } = host({ role: "member", kv: new MemoryKv(), runs: [run] });
    const publish = c.playbooks.publish.bind(c.playbooks);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const save = vi.spyOn(c.playbooks, "publish").mockImplementationOnce(async (...args) => {
      await pending;
      return publish(...args);
    });
    const r = await mount(<CapturePlaybook c={c} run={run} />);

    try {
      await typeInto(r, "Title", "First method title");
      await click(r, "Preview");
      await typeInto(r, "What changed (optional)", "First revision");
      await click(r, "Save locally");
      expect(save).toHaveBeenCalledTimes(1);
      await typeInto(r, "What changed (optional)", "Keep this newer revision note");
      await typeInto(r, "Title", "Second method title");

      await act(async () => { finish(); }); await flush();
      const [first] = await c.playbooks.list();
      expect(first).toMatchObject({ title: "First method title", latest: 1 });
      expect(r.textContent).toContain('Saved "First method title" as revision 1');
      const title = [...r.querySelectorAll("label")].find((label) => label.textContent?.trim() === "Title");
      expect((title?.control as HTMLInputElement | undefined)?.value).toBe("Second method title");
      expect(button(r, "Save locally")).toBeUndefined();
      expect(save).toHaveBeenCalledTimes(1);

      await click(r, "Preview");
      expect(el<HTMLInputElement>(r, "What changed (optional)").value).toBe("Keep this newer revision note");
      await choose(r, "Save as", first!.id);
      await click(r, "Save locally");
      expect(await c.playbooks.list()).toMatchObject([{ id: first?.id, title: "Second method title", latest: 2 }]);
      expect(save.mock.calls[1]?.[1]).toMatchObject({ id: first?.id, note: "Keep this newer revision note" });
      expect(save).toHaveBeenCalledTimes(2);
      expect(started).toEqual([]);
    } finally { finish(); save.mockRestore(); }
  });

  it("offers Save as playbook on a finished run only to people who may publish", async () => {
    const kv = new MemoryKv();
    const run = authorRun();
    const member = await mount(<PlaybookRunPanel c={host({ role: "member", kv, runs: [run] }).c} run={run} />);
    expect(button(member, "Save as playbook")).toBeTruthy();
    render(null, member); member.remove(); root = undefined;
    const viewer = await mount(<PlaybookRunPanel c={host({ role: "viewer", kv, runs: [run] }).c} run={run} />);
    expect(button(viewer, "Save as playbook")).toBeUndefined();
  });
});

describe("Prompt 42 screens: a teammate runs the playbook", () => {
  it("closes the old local run form and loads the new project's playbooks after switching", async () => {
    const { kv } = await seeded();
    const second = "prj_release_other";
    const draft = { ...capturePlaybook(authorRun(), captureOptions()), title: "Review the release in the new project" };
    await publishPlaybook(kv, draft, { projectId: second, role: "member" });
    const { c, started, switchProject } = host({ role: "member", kv });
    const r = await mount(<PlaybooksPage c={c} />);
    await click(r, "Use");
    await fillBrief(r, "First brief", TEAM_BRIEF_A);
    await fillBrief(r, "Second brief", TEAM_BRIEF_B);
    await click(r, "Check");
    expect(button(r, "Start run")).toBeDefined();
    await act(async () => { switchProject(second); });
    await flush();
    expect(r.textContent).toContain("Review the release in the new project");
    expect(r.textContent).not.toContain("Compare two project briefs");
    expect(button(r, "Start run")).toBeUndefined();
    expect(started).toHaveLength(0);
  });

  it("does not replace the new project list when the previous project's list finishes late", async () => {
    const { kv } = await seeded();
    const second = "prj_release_other";
    await publishPlaybook(kv, { ...capturePlaybook(authorRun(), captureOptions()), title: "Other project method" },
      { projectId: second, role: "member" });
    const { c, switchProject } = host({ role: "member", kv });
    const first = await c.playbooks.list();
    let finish!: () => void;
    const held = new Promise<typeof first>(resolve => { finish = () => resolve(first); });
    vi.spyOn(c.playbooks, "list").mockImplementationOnce(() => held);
    const r = await mount(<PlaybooksPage c={c} />);
    await act(async () => { switchProject(second); });
    await flush();
    expect(r.textContent).toContain("Other project method");
    await act(async () => { finish(); });
    await flush();
    expect(r.textContent).toContain("Other project method");
    expect(r.textContent).not.toContain("Compare two project briefs");
  });

  it("starts a fresh list read when a rapid switch returns to the same project", async () => {
    const { kv } = await seeded();
    const { c, switchProject } = host({ role: "member", kv });
    const list = vi.spyOn(c.playbooks, "list");
    const r = await mount(<PlaybooksPage c={c} />);
    expect(list).toHaveBeenCalledTimes(1);
    await act(async () => { switchProject("prj_release_other"); switchProject(PROJECT); });
    await flush();
    expect(list).toHaveBeenCalledTimes(2);
    expect(r.textContent).toContain("Compare two project briefs");
  });

  it("keeps a failed local Playbooks read distinct from a confirmed empty library", async () => {
    const { kv } = await seeded();
    const { c, started } = host({ role: "member", kv });
    const entries = await c.playbooks.list();
    let release!: () => void;
    const held = new Promise<typeof entries>(resolve => { release = () => resolve(entries); });
    const list = vi.spyOn(c.playbooks, "list").mockRejectedValueOnce(new Error("Fixture storage unavailable")).mockReturnValueOnce(held);
    const r = await mount(<PlaybooksPage c={c} />);
    expect(r.textContent).toContain("Fixture storage unavailable");
    expect(r.textContent).not.toContain("No playbooks yet");
    const retry = button(r, "Retry playbooks");
    if (!retry) throw new Error("Missing local Playbooks retry");
    await act(() => { retry.click(); retry.click(); });
    await flush();
    expect(list).toHaveBeenCalledTimes(2);
    expect(r.textContent).not.toContain("No playbooks yet");
    expect(r.textContent).not.toContain("Fixture storage unavailable");
    await act(async () => { release(); });
    await flush();
    expect(r.textContent).toContain(entries[0]?.title);
    expect(started).toHaveLength(0);
  });

  it("offers a retry when the playbook actions fail to load", async () => {
    const { c } = host({ role: "member", kv: new MemoryKv() });
    const loadPlaybooks = vi.fn(async () => c.playbooks).mockRejectedValueOnce(new Error("Chunk unavailable"));
    const r = await mount(<PlaybooksPage c={{ loadPlaybooks, startPlaybook: c.startPlaybook }} />);
    expect(r.textContent).toContain("Chunk unavailable");
    await click(r, "Try again");
    expect(r.textContent).toContain("No playbooks yet");
    expect(loadPlaybooks).toHaveBeenCalledTimes(2);
  });

  it("waits for a capturable run before loading playbook actions for the run panel", async () => {
    const run = authorRun();
    const { c } = host({ role: "member", kv: new MemoryKv(), runs: [run] });
    const loadPlaybooks = vi.fn(async () => c.playbooks);
    const lazy = { loadPlaybooks, startPlaybook: c.startPlaybook };
    const r = await mount(<PlaybookRunPanel c={lazy} run={{ ...run, status: "running" }} />);
    expect(loadPlaybooks).not.toHaveBeenCalled();
    await act(async () => { render(<PlaybookRunPanel c={lazy} run={run} />, r); });
    await flush();
    expect(button(r, "Save as playbook")).toBeTruthy();
    expect(loadPlaybooks).toHaveBeenCalledTimes(1);
  });

  it("picks the playbook, fills fresh briefs, sees the pinned revision and holds, and starts it", async () => {
    const { kv } = await seeded();
    const { c, started } = host({ role: "member", kv });
    const onOpenChat = vi.fn();
    const r = await mount(<PlaybooksPage c={c} onOpenChat={onOpenChat} />);

    expect(r.textContent).toContain("Compare two project briefs");
    await click(r, "Use");
    expect(r.querySelector('[data-pb="pinned"]')?.textContent).toContain("Revision 1");
    await fillBrief(r, "First brief", TEAM_BRIEF_A);
    await fillBrief(r, "Second brief", TEAM_BRIEF_B);
    await click(r, "Check");
    expect(r.querySelector('[data-pb="problems"]')).toBeNull();
    expect(r.querySelector('[data-pb="holds"]')?.textContent).toContain("Review the decision note");

    await click(r, "Start run");
    expect(started).toHaveLength(1);
    expect(must(started[0], "started run").prompt).toContain(TEAM_BRIEF_A.title);
    expect(must(started[0], "started run").prompt).not.toContain(AUTHOR_BRIEF_A.title);
    expect(must(started[0], "started run").prompt).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
    expect(must(started[0], "started run").grantsUsed).toEqual([]);
    expect(onOpenChat).toHaveBeenCalledWith("conv_started");
  });

  async function checkWith(o: { role?: CollabRole; mode?: Mode; catalog?: readonly ActionInfo[]; fill: "both" | "first" }) {
    const { kv, rev } = await seeded();
    const { c, started } = host({ role: o.role ?? "member", kv, ...(o.mode ? { mode: o.mode } : {}), ...(o.catalog ? { catalog: o.catalog } : {}) });
    const r = await mount(<PlaybooksPage c={c} onOpenChat={() => {}} />);
    await click(r, "Use");
    await fillBrief(r, "First brief", TEAM_BRIEF_A);
    if (o.fill === "both") await fillBrief(r, "Second brief", TEAM_BRIEF_B);
    await click(r, "Check");
    const res = c.playbooks.prepare(rev, {
      brief_a: TEAM_BRIEF_A, ...(o.fill === "both" ? { brief_b: TEAM_BRIEF_B } : {}), audience: "team",
    });
    expect(res.ok).toBe(false);
    const problems = r.querySelector('[data-pb="problems"]')?.textContent ?? "";
    if (!res.ok) for (const p of res.problems) expect(problems).toContain(problemWords(p));
    expect(button(r, "Start run")?.disabled ?? true).toBe(true);
    expect(started).toHaveLength(0);
    return { problems, res };
  }

  it("failure: a missing input is named and the run does not start", async () => {
    const { problems } = await checkWith({ fill: "first" });
    expect(problems).toContain('"Second brief" is needed.');
  });

  it("failure: an old tool contract is reported and the run does not start", async () => {
    const changed = { ...notesCreate, input: { type: "object", properties: { heading: { type: "string" } } } } as ActionInfo;
    const { res } = await checkWith({ fill: "both", catalog: CATALOG.map((a) => (a.id === notesCreate.id ? changed : a)) });
    if (!res.ok) expect(res.problems.map((p) => p.kind)).toEqual(["old_contract"]);
  });

  it("failure: a teammate with fewer permissions gets their own limits, not the author's", async () => {
    const readOnly = await checkWith({ fill: "both", mode: "read" });
    if (!readOnly.res.ok) expect(readOnly.res.problems.map((p) => p.kind)).toContain("blocked_tool");
    render(null, root!); root!.remove(); root = undefined;
    const viewer = await checkWith({ fill: "both", role: "viewer" });
    if (!viewer.res.ok) expect(viewer.res.problems.map((p) => p.kind)).toContain("no_access");
  });
});

describe("Prompt 42 screens: version used and upgrade", () => {
  it("shows the pinned revision on a playbook run and what changed in a newer revision", async () => {
    const { kv, rev } = await seeded();
    const next = capturePlaybook(authorRun(), { ...captureOptions(), outcome: "Leave the note as a draft and list open questions." });
    const rev2 = await publishPlaybook(kv, next, { projectId: PROJECT, role: "member", id: rev.id, note: "list open questions" });
    expect(rev2.revision).toBe(2);
    const run: Run = { ...authorRun(), id: "run_teammate", playbook: playbookRef(rev) };
    const r = await mount(<PlaybookRunPanel c={host({ role: "member", kv }).c} run={run} />);
    const panel = r.querySelector('[data-pb="run-panel"]')?.textContent ?? "";
    expect(panel).toContain("Revision 1");
    const upgrade = r.querySelector('[data-pb="upgrade"]')?.textContent ?? "";
    expect(upgrade).toContain("Revision 2");
    expect(upgrade.toLowerCase()).toContain("outcome");
  });
});

describe("P66 playbook shared action picker", () => {
  const base = process.env.MINI_P66_AGENT_BASE;
  const projectId = process.env.MINI_P66_AGENT_PROJECT ?? PROJECT;
  const author = process.env.MINI_P66_AGENT_AUTHOR_ID ?? "member_author";
  const ownerTeamId = process.env.MINI_P66_AGENT_OWNER_TEAM ?? "eng";
  const from = (revision: number) => ({
    ...need(previewServiceFixtureAction({ actionId: "mini.fixture.service-record", ownerTeamId, revision }, ownerTeamId), "fixture action preview"),
    grantsAccess: false,
  });

  it("reviews the selected contract before pinning and sends that exact reference separately from permissions", async () => {
    const run = authorRun();
    const request = vi.fn(async (_account: string, method: string, path: string, body: unknown) => {
      if (base) return fixture(method, path, need(process.env.MINI_P66_AGENT_AUTHOR_TOKEN, "MINI_P66_AGENT_AUTHOR_TOKEN"), body, base);
      if (method === "POST") {
        const submitted = body as { playbookId: string; revision: number; methodHash: string; method: { title: string } };
        return { playbook: { ...submitted, projectId, publisherId: author, title: submitted.method.title, retiredAt: null } };
      }
      if (path.endsWith(`/${ownerTeamId}/2`)) return from(2);
      return { offered: [1, 2].map(revision => ({ ownerTeamId, ownerTeamName: "Engineering", revision })), next: null };
    });
    const h = host({ role: "member", kv: new MemoryKv(), runs: [run], portal: { projectId, author, request } });
    const r = await mount(<CapturePlaybook c={h.c} run={run} />);
    await click(r, "Browse shared actions");
    await click(r, "Review Engineering · revision 2");
    expect(r.textContent).toContain("recordId");
    expect(request.mock.calls.every(args => args[1] === "GET")).toBe(true);
    await click(r, "Pin this action revision");
    await click(r, "Preview");
    expect(r.textContent).toContain("Shared action pinned: Engineering · revision 2");
    await click(r, "Save locally");
    expect(request.mock.calls.filter(args => args[1] === "POST")).toHaveLength(0);
    await click(r, "Review Portal sharing");
    await click(r, "Share with project");
    const sends = request.mock.calls.filter(args => args[1] === "POST");
    expect(sends).toHaveLength(1);
    const payload = sends[0]?.[3] as ReturnType<typeof projectPlaybookMethod>;
    expect(payload.version).toBe(2);
    expect(payload.method.sharedAction).toEqual({ actionId: "mini.fixture.service-record", ownerTeamId, revision: 2, contractHash: schemaHash(from(2).contract) });
    expect(payload.method.tools).not.toContainEqual(expect.objectContaining({ action: "mini.fixture.service-record" }));
    expect(r.textContent).toContain("Shared revision 1");
    if (base) {
      const opened = await fixture<{ playbook: { method: unknown } }>("GET",
        `projects/${projectId}/playbooks/${author}/${payload.playbookId}/${payload.revision}`,
        need(process.env.MINI_P66_AGENT_READER_TOKEN, "MINI_P66_AGENT_READER_TOKEN"), undefined, base);
      expect(opened.playbook.method).toEqual(JSON.parse(JSON.stringify(payload.method)));
    }
  });

  it("refuses to save if the reviewed action was retired after preview", async () => {
    const run = authorRun();
    let retired = false;
    const request = vi.fn(async (_account: string, _method: string, path: string) => {
      if (path.endsWith(`/${ownerTeamId}/2`)) {
        if (retired) throw new Error("The selected action revision was retired.");
        return from(2);
      }
      return { offered: [{ ownerTeamId, ownerTeamName: "Engineering", revision: 2 }], next: null };
    });
    const h = host({ role: "member", kv: new MemoryKv(), runs: [run], portal: { projectId, author, request } });
    const r = await mount(<CapturePlaybook c={h.c} run={run} />);
    await click(r, "Browse shared actions");
    await click(r, "Review Engineering · revision 2");
    await click(r, "Pin this action revision");
    await click(r, "Preview");
    retired = true;
    await click(r, "Save locally");
    expect(r.textContent).toContain("The selected action revision was retired.");
    expect(r.textContent).not.toContain("on this device");
    expect(await h.c.playbooks.list()).toEqual([]);
  });

  it("ignores a late action preview after switching Portal projects", async () => {
    const run = authorRun();
    let resolve: (data: ReturnType<typeof from>) => void = () => {};
    const request = vi.fn(async (_account: string, _method: string, path: string) => {
      if (path.endsWith(`/${ownerTeamId}/2`)) return new Promise<ReturnType<typeof from>>(done => { resolve = done; });
      return { offered: [{ ownerTeamId, ownerTeamName: "Engineering", revision: 2 }], next: null };
    });
    const h = host({ role: "member", kv: new MemoryKv(), runs: [run], portal: { projectId, author, request } });
    const r = await mount(<CapturePlaybook c={h.c} run={run} />);
    await click(r, "Browse shared actions");
    await click(r, "Review Engineering · revision 2");
    await act(async () => h.switchProject("other-project"));
    await act(async () => resolve(from(2)));
    expect(button(r, "Pin this action revision")).toBeUndefined();
    expect(r.textContent).not.toContain("recordId");
    expect(await h.c.playbooks.list()).toEqual([]);
  });

});

describe("P66 rendered fixture rehearsal", () => {
  it("recovers the lost confirmation for v2 and separately rehearses same-schema v3", async () => {
    const base = process.env.MINI_P66_RUN_BASE;
    const projectId = process.env.MINI_P66_RUN_PROJECT ?? PROJECT;
    const publisher = process.env.MINI_P66_RUN_PUBLISHER ?? "member_publisher";
    const author = process.env.MINI_P66_RUN_ACTOR ?? "member_runner";
    const ownerTeamId = process.env.MINI_P66_RUN_OWNER ?? "eng";
    const playbookId = "fixture-check";
    const methods = [2, 3].map((actionRevision, i) => {
      const preview = need(previewServiceFixtureAction({ actionId: "mini.fixture.service-record", ownerTeamId, revision: actionRevision }, ownerTeamId), "fixture action preview");
      const pin = { ...preview.reference, contractHash: schemaHash(preview.contract) };
      const method = { title: "Fixture check", summary: "Read the fixture", steps: [{ id: "read", text: "Read the synthetic record" }],
        params: [], tools: [], reviewPoints: [], outcome: "Synthetic state", sharedAction: pin };
      const entry = { projectId, publisherId: publisher, playbookId, revision: i + 1, title: method.title, methodHash: schemaHash(method) };
      return { entry, method, preview };
    });
    const binary = process.env.MINI_P66_HOST;
    const appHash = process.env.MINI_P66_APP_SHA256;
    const org = process.env.MINI_P66_RUN_ORG;
    const workspace = process.env.MINI_P66_RUN_WORKSPACE;
    const app = "dev.mini.agent";
    const dashboard = "dev.mini.dashboard";
    const statusMode = process.env.MINI_P117_FIXTURE_STATUS;
    const dashboardHash = process.env.MINI_P117_DASHBOARD_SHA256;
    const otherProject = process.env.MINI_P117_OTHER_PROJECT;
    if (statusMode && (!["current", "old-host"].includes(statusMode) || !binary || !otherProject ||
        !/^[a-f0-9]{64}$/.test(dashboardHash ?? ""))) throw new Error("Expected a pinned Dashboard status fixture.");

    if (binary && (!base || !org || !workspace || !/^[a-f0-9]{64}$/.test(appHash ?? "") ||
        createHash("sha256").update(readFileSync(binary)).digest("hex") !== process.env.MINI_P66_HOST_SHA256)) {
      throw new Error("Expected a pinned Agent package and headless Mini fixture.");
    }
    const packaged = binary ? await guardedHostFixture(binary, app, (code, message, status) =>
      new MiniApiError(code as MiniApiError["code"], message, status)) : undefined;
    let runtime: Awaited<ReturnType<NonNullable<typeof packaged>["open"]>> | undefined;
    let identity: { account: string; org: string; workspace: string } | undefined;
    let active: { account: string; org: string; workspace: string; project: string } | undefined;
    const verifyApp = async () => expect(await runtime?.shell("GET", `/apps/${app}`))
      .toMatchObject({ id: app, firstParty: true, enabled: true, sha256: appHash });
    const verifyStatus = async (status: "unknown" | "pending" | "unavailable", context = active, op = "readFixtureCheck") => {
      if (!statusMode || !runtime) return;
      const call = () => need(runtime, "runtime").appRequest("POST", `/cap/shell.views/${op}`, { expectedContext: context }, dashboard);
      if (statusMode === "old-host") await expect(call()).rejects.toMatchObject({ status: 404 });
      else await expect(call()).resolves.toEqual({ status });
    };
    let dropped = false, unresolvedRead = false, publicationWrites = 0;
    let publicationRoute: string | undefined;
    const publications = `projects/${projectId}/playbooks`;
    let receipt: Record<string, unknown> | undefined;
    const request = vi.fn(async (_account: string, method: string, path: string, body: unknown) => {
      if (runtime && identity && (path === publications || path === publicationRoute)) {
        expect(_account).toBe(identity.account);
        const response = await runtime.appRequest(method, `/portal/${identity.account}/${path}`, body);
        if (method === "POST" && path === publications) {
          publicationWrites++;
          const item = body as ReturnType<typeof projectPlaybookMethod>;
          publicationRoute = `${publications}/${author}/${item.playbookId}/${item.revision}`;
          throw new Error("Synthetic lost publication confirmation.");
        }
        expect(method).toBe("GET");
        return response;
      }
      if (unresolvedRead && path.includes("/fixture-receipts/")) {
        expect(method).toBe("GET");
        return { state: "unconfirmed" };
      }
      const n = /fixture-check\/(\d)/.exec(path)?.[1] ?? "0";
      const item = need(methods[Number(n) - 1], "method");
      const action = item.method.sharedAction;
      const cmd = body as { requestId?: string; approvedScope?: string };
      let response: unknown;
      if (runtime && identity) {
        expect(_account).toBe(identity.account);
        response = await runtime.appRequest(method, `/portal/${identity.account}/${path}`, body);
      } else if (base) response = await fixture(method, path, need(process.env.MINI_P66_RUN_TOKEN, "MINI_P66_RUN_TOKEN"), body, base);
      else if (path.endsWith("/fixture-preview")) response = {
        reviewBinding: "a".repeat(64), playbook: item.entry, action, contract: item.preview.contract,
        requiredScope: "fixture.service-record.read", grantsAccess: false, fixtureOnly: true,
      };
      else if (path.includes("/fixture-receipts/")) response = { state: "recorded", receipt };
      else if (path.endsWith("/fixture-rehearsal")) response = {
        requestId: cmd.requestId, runId: `fixture-run-fixture-${n}`, reviewBinding: "a".repeat(64), fixtureOnly: true,
        playbook: item.entry, action, result: { state: n === "1" ? "healthy" : "degraded" },
      };
      else response = { playbook: { ...item.entry, method: item.method, retiredAt: null, publishedAt: 1 } };
      if (path.includes("/fixture-receipts/")) {
        expect(method).toBe("GET");
        expect(response).toEqual({ state: "recorded", receipt });
      }
      if (path.endsWith("/fixture-rehearsal")) {
        expect(cmd.approvedScope).toBe("fixture.service-record.read");
        if (!dropped) { dropped = true; receipt = response as typeof receipt; throw new Error("Synthetic lost confirmation."); }
      }
      return response;
    });
    const memory = new MemoryKv();
    const scopedKv = async (): Promise<KvStore> => {
      if (!runtime || !active) return memory;
      const opened = runtime, expectedWorkspace = active.workspace;
      const store = await opened.appKv();
      return {
        get: key => store.get(key, expectedWorkspace),
        compareExchange: (key, before, after) => store.compareExchange(key, before, after, expectedWorkspace),
        set: async (key, value) => { await opened.appRequest("POST", "/cap/storage.kv/setGuarded", { key, value, expectedWorkspace }); },
      };
    };
    const pending = async (kv: KvStore) => {
      const prefix = "fixture-rehearsal:";
      const keys = runtime && active ? (await runtime.appRequest<{ keys: string[] }>("POST", "/cap/storage.kv/listGuarded",
        { prefix, expectedWorkspace: active.workspace })).keys : [...memory.data.keys()].filter(k => k.startsWith(prefix));
      return Promise.all(keys.map(async key => [key, await kv.get(key)] as const));
    };
    try {
      if (packaged && base && org && workspace) {
        const url = new URL(base);
        if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) throw new Error("Not a disposable Portal");
        runtime = await packaged.open();
        const { id: account } = await runtime.shell("POST", "/accounts", {
          portalUrl: url.origin, email: "rendered-runner@acme.test", password: "correct horse",
        });
        identity = { account, org, workspace };
        active = { account, org, workspace: `${account}/${workspace}`, project: projectId };
        await runtime.shell("PUT", "/contexts/active", active);
        const installed = await runtime.shell("POST", "/apps/install", {
          source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true,
        });
        if (installed.status === "review") await runtime.shell("POST", "/apps/install/confirm", {
          reviewId: installed.review.id, grants: installed.review.capabilities
            .filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api", "shell.views"].includes(x.id))
            .map((x: { id: string }) => x.id),
        });
        await verifyApp();
        expect(await runtime.appRequest("GET", `/portal/${account}/me`)).toMatchObject({ user: { id: author } });
        if (statusMode) {
          const installed = await runtime.shell("POST", "/apps/install", {
            source: { kind: "catalog", from: "local", packageId: dashboard }, trustFirstParty: true,
          });
          if (installed.status === "review") await runtime.shell("POST", "/apps/install/confirm", {
            reviewId: installed.review.id, grants: ["shell.views"],
          });
          expect(await runtime.shell("GET", `/apps/${dashboard}`))
            .toMatchObject({ id: dashboard, sha256: dashboardHash, firstParty: true, enabled: true });
          await verifyStatus("unknown");
          await verifyStatus("unknown", active, "readPublicationCheck");
          await verifyStatus("unknown", active, "readPlaybookCheck");
        }
      }
      let kv = await scopedKv();
      const legacyBatch = process.env.MINI_P117_NO_BATCH === "1";
      const legacyPublication = process.env.MINI_P117_NO_PUBLICATION_BATCH === "1";
      let legacyRefusals = 0, publicationRefusals = 0, forcedConflict = false;
      const cap: Mini["cap"] | undefined = packaged ? async <T,>(capability: string, op: string, args: unknown) => {
        if (capability === "storage.kv" && op === "compareExchangeMany") {
          if (legacyBatch) {
            legacyRefusals++;
            throw new MiniApiError("not_found", "storage.kv has no operation compareExchangeMany.", 404);
          }
          const keys = Object.keys((args as { entries: Record<string, unknown> }).entries);
          if (legacyPublication && "agentPublicationFact" in (args as object)) {
            publicationRefusals++;
            throw new MiniApiError("not_found", "storage.kv has no operation compareExchangeMany.", 404);
          }
          if (!forcedConflict && "agentFixtureFact" in (args as object)) {
            forcedConflict = true;
            const index = keys.find(k => k.startsWith("fixture-rehearsal-index:"));
            const journal = keys.find(k => k.startsWith("fixture-rehearsal:"));
            if (!index || !journal) throw new Error("Expected an atomic rehearsal reservation.");
            // Another pane initialized the index after the reservation read it.
            await kv.set(index, []);
            const raced = await need(runtime, "runtime").appRequest<T>("POST", `/cap/${capability}/${op}`, args);
            expect(raced).toEqual({ swapped: false });
            expect(await kv.get(journal)).toBeUndefined();
            expect(request.mock.calls.filter(x => x[2].endsWith("/fixture-rehearsal"))).toHaveLength(0);
            return raced;
          }
        }
        return need(runtime, "runtime").appRequest<T>("POST", `/cap/${capability}/${op}`, args);
      } : undefined;
      const captureRun = authorRun();
      const makeView = () => host({ role: "member", identity, kv, cap, runs: [captureRun],
        portal: { projectId, author, request } });
      const first = makeView();
      let h = first;
      const pane = (slot: number) => {
        const entry = need(methods[slot], "method").entry;
        const target = need(h.c.playbooks.portalTarget(false), "portal target");
        return <PlaybookRunForm c={h.c} index={{ id: playbookId, projectId, latest: entry.revision, title: entry.title, updatedAt: 1 }}
          shared={{ target, entry }} />;
      };
      const mixed = !!packaged && !legacyBatch;
      const reportsPublication = statusMode === "current" && mixed && !legacyPublication;
      const pubStatus = (value: "unknown" | "pending" | "unavailable", context = active) =>
        verifyStatus(value, context, "readPublicationCheck");
      const playbookStatus = (value: "unknown" | "pending" | "unavailable", context = active) =>
        verifyStatus(value, context, "readPlaybookCheck");
      if (mixed) {
        const sharing = await mount(<CapturePlaybook c={first.c} run={captureRun} />);
        await click(sharing, "Preview");
        await click(sharing, "Save locally");
        await vi.waitFor(() => expect(button(sharing, "Review Portal sharing")?.disabled).toBe(false));
        await click(sharing, "Review Portal sharing");
        await click(sharing, "Share with project");
        await vi.waitFor(() => expect(sharing.textContent).toContain("Synthetic lost publication confirmation."));
        await pubStatus(reportsPublication ? "pending" : "unknown");
        await verifyStatus("unknown");
        await playbookStatus(reportsPublication ? "pending" : "unknown");
        await act(async () => render(null, sharing));
        sharing.remove();
      }
      const r = await mount(pane(0));
      await vi.waitFor(() => el(r, "Synthetic record ID"));
      await typeInto(r, "Synthetic record ID", "example-service");
      await click(r, "Review fixture read");
      expect(request.mock.calls.filter(x => x[2].endsWith("/fixture-rehearsal"))).toHaveLength(0);
      await vi.waitFor(() => expect(button(r, "Approve and rehearse")?.disabled).toBe(false));
      await click(r, "Approve and rehearse");
      await vi.waitFor(() => expect(r.textContent).toContain("Synthetic lost confirmation."));
      const local = await pending(kv);
      expect(local).toHaveLength(1);
      expect(JSON.stringify(local)).not.toContain("example-service");
      const reportsPending = statusMode === "current" && !legacyBatch;
      const aggregate = reportsPending || reportsPublication ? "pending" : "unknown";
      await verifyStatus(reportsPending ? "pending" : "unknown");
      await playbookStatus(aggregate);
      await act(async () => render(null, r));
      if (packaged && runtime) {
        const pid = runtime.pid;
        runtime = await packaged.restart();
        expect(runtime.pid).not.toBe(pid);
        await verifyApp();
        expect((await runtime.shell("GET", "/contexts")).active).toEqual(active);
        if (statusMode && active && otherProject) {
          const beforeStatus = request.mock.calls.length;
          await verifyStatus(reportsPending ? "pending" : "unknown");
          if (statusMode === "current") {
            expect(await runtime.appRequest("POST", "/cap/shell.views/readAgentCheck", { expectedContext: active }, dashboard))
              .toEqual({ status: "unknown" });
          }
          await pubStatus(reportsPublication ? "pending" : "unknown");
          await playbookStatus(aggregate);
          const other = { ...active, project: otherProject };
          await runtime.shell("PUT", "/contexts/active", other);
          await verifyStatus("unavailable");
          await verifyStatus("unknown", other);
          await pubStatus("unavailable");
          await pubStatus("unknown", other);
          await playbookStatus("unavailable");
          await playbookStatus("unknown", other);
          await runtime.shell("PUT", "/contexts/active", active);
          await verifyStatus(reportsPending ? "pending" : "unknown");
          await pubStatus(reportsPublication ? "pending" : "unknown");
          await playbookStatus(aggregate);
          expect(request.mock.calls).toHaveLength(beforeStatus);
        }
        kv = await scopedKv();
        expect(await pending(kv)).toEqual(local);
        h = makeView();
        const callsBefore = request.mock.calls.length;
        const locator = { publisherId: publisher, playbookId, revision: 1, methodHash: need(methods[0], "method").entry.methodHash,
          checkId: expect.stringMatching(/^[a-f0-9]{64}$/) };
        expect(await h.c.playbooks.pendingFixtureChecks()).toEqual(legacyBatch ? [] : [locator]);
        h.switchProject("another-project");
        expect(await h.c.playbooks.pendingFixtureChecks()).toEqual([]);
        h.switchProject(projectId);
        h.switchAccount("other-account");
        expect(await h.c.playbooks.pendingFixtureChecks()).toEqual([]);
        h.switchAccount(need(identity, "identity").account);
        expect(await h.c.playbooks.pendingFixtureChecks()).toEqual(legacyBatch ? [] : [locator]);
        expect(request.mock.calls).toHaveLength(callsBefore);
      }
      const dedicated = mixed && process.env.MINI_P117_CHECKS_VIEW === "1";
      const beforeOpening = request.mock.calls.length;
      if (dedicated) {
        const view = await need(runtime, "runtime").appRequest("POST", "/cap/shell.views/openHere", { viewId: "playbook-checks", expectedContext: active });
        expect(view).toMatchObject({ appId: app, viewId: "playbook-checks", slot: "pane", sha256: appHash, context: active });
      }
      await act(async () => render(dedicated ? <AgentPlaybookChecks mini={h.mini} /> : mixed ? <PlaybooksPage c={h.c} /> : pane(0), r));
      await vi.waitFor(() => expect(button(r, "Check rehearsal result")?.disabled).toBe(false));
      if (dedicated) {
        expect(request.mock.calls).toHaveLength(beforeOpening);
        expect(r.querySelector('[aria-label="Search shared playbooks"]')).toBeNull();
        expect(button(r, "Share with project")).toBeUndefined();
        expect(button(r, "Review fixture read")).toBeUndefined();
        await act(async () => h.switchProject("another-project"));
        await vi.waitFor(() => expect(r.textContent).toContain("No saved action checks found in this project."));
        expect(button(r, "Check publication")).toBeUndefined();
        expect(button(r, "Check rehearsal result")).toBeUndefined();
        await act(async () => h.switchProject(projectId));
        await vi.waitFor(() => expect(button(r, "Check rehearsal result")?.disabled).toBe(false));
        expect(request.mock.calls).toHaveLength(beforeOpening);
      }
      expect(request.mock.calls.filter(x => x[2].includes("/fixture-receipts/"))).toHaveLength(0);
      if (mixed) {
        expect(publicationWrites).toBe(1);
        expect(request.mock.calls.filter(x => x[2] === publicationRoute)).toHaveLength(0);
        const [current] = await h.c.playbooks.pendingFixtureChecks();
        const beforeStale = request.mock.calls.length;
        await expect(h.c.playbooks.checkIndexedRehearsal({ ...need(current, "pending check"), checkId: "0".repeat(64) }))
          .rejects.toThrow("This rehearsal check changed.");
        expect(request.mock.calls).toHaveLength(beforeStale);
        await vi.waitFor(() => expect(button(r, "Check publication")?.disabled).toBe(false));
        await click(r, "Check publication");
        await vi.waitFor(() => expect(r.textContent).toContain(dedicated ? "Portal confirms shared revision 1" : "Shared revision 1"));
        expect(r.textContent).toContain("Saved action checks");
        expect(await pending(kv)).toEqual(local);
        await verifyStatus(reportsPending ? "pending" : "unknown");
        await pubStatus("unknown");
        await playbookStatus(reportsPending ? "pending" : "unknown");
        expect(request.mock.calls.filter(x => x[2] === publicationRoute).map(x => x[1])).toEqual(["GET"]);
        unresolvedRead = true;
        await click(r, "Check rehearsal result");
        await vi.waitFor(() => expect(r.textContent).toContain("Result not confirmed."));
        expect(await pending(kv)).toEqual(local);
        await verifyStatus(reportsPending ? "pending" : "unknown");
        await playbookStatus(reportsPending ? "pending" : "unknown");
        expect(button(r, "Approve and rehearse")).toBeUndefined();
        expect(request.mock.calls.filter(x => x[2].endsWith("/fixture-rehearsal"))).toHaveLength(1);
        expect(publicationWrites).toBe(1);
        unresolvedRead = false;
      }
      await click(r, "Check rehearsal result");
      await vi.waitFor(() => expect(r.textContent).toContain(mixed
        ? "Rehearsal confirmed. Action revision 2 · healthy" : "Action revision 2 · state: healthy"));
      const checkCalls = request.mock.calls.filter(x => x[2].includes("/fixture-receipts/"));
      expect(checkCalls.map(x => x[1])).toEqual(mixed ? ["GET", "GET"] : ["GET"]);
      expect(checkCalls.every(x => x[2].includes("/fixture-check/1/fixture-receipts/"))).toBe(true);
      expect(publicationWrites).toBe(mixed ? 1 : 0);
      expect(await pending(kv)).toEqual([]);
      await verifyStatus("unknown");
      await pubStatus("unknown");
      await playbookStatus("unknown");
      expect(await h.c.playbooks.pendingFixtureChecks()).toEqual([]);
      expect(request.mock.calls.filter(x => x[2].endsWith("/fixture-rehearsal"))).toHaveLength(1);

      await act(async () => render(null, r));
      await act(async () => render(pane(1), r));
      await flush();
      await vi.waitFor(() => el(r, "Synthetic record ID"));
      await typeInto(r, "Synthetic record ID", "example-service");
      await click(r, "Review fixture read");
      await vi.waitFor(() => expect(button(r, "Approve and rehearse")?.disabled).toBe(false));
      await click(r, "Approve and rehearse");
      await vi.waitFor(() => expect(r.textContent).toContain("Action revision 3 · state: degraded"));
      expect([first.started, h.started]).toEqual([[], []]);
      if (packaged) {
        expect(legacyRefusals).toBe(legacyBatch ? 2 : 0);
        expect(publicationRefusals).toBe(legacyPublication && mixed ? 2 : 0);
        expect(forcedConflict).toBe(!legacyBatch);
      }
    } finally {
      await packaged?.close();
    }
  }, 20000);
});

it.skipIf(!process.env.MINI_P102_HOST)("P102 recovers the exact publication after a packaged Agent host restart", async () => {
  const { MINI_P102_HOST: binary, MINI_P102_HOST_SHA256: hostHash, MINI_P102_APP_SHA256: appHash,
    MINI_P102_PORTAL: portal, MINI_P102_ORG: org, MINI_P102_WORKSPACE: workspace, MINI_P102_PROJECT: projectId } = process.env;
  const url = new URL(portal ?? "");
  if (!binary || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hostHash ||
    !/^[0-9a-f]{64}$/.test(appHash ?? "") || !org || !workspace || !projectId ||
    url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) {
    throw new Error("Expected pinned Mini binaries and a disposable Portal.");
  }
  const app = "dev.mini.agent";
  const make = () => guardedHostFixture(binary, app, (code, message, status) =>
    new MiniApiError(code as MiniApiError["code"], message, status));
  const owner = await make(), teammate = await make();
  type Running = Awaited<ReturnType<typeof owner.open>>;
  const verify = async (runtime: Running) => expect(await runtime.shell("GET", `/apps/${app}`))
    .toMatchObject({ sha256: appHash, id: app, firstParty: true, enabled: true });
  const connect = async (instance: typeof owner, email: string) => {
    const runtime = await instance.open();
    const { id: account } = await runtime.shell("POST", "/accounts", { portalUrl: url.origin, email, password: "correct horse" });
    const active = { account, org, workspace: `${account}/${workspace}`, project: projectId };
    await runtime.shell("PUT", "/contexts/active", active);
    const installed = await runtime.shell("POST", "/apps/install", {
      source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true,
    });
    if (installed.status === "review") await runtime.shell("POST", "/apps/install/confirm", {
      reviewId: installed.review.id, grants: installed.review.capabilities
        .filter((c: { id: string; autoGranted: boolean }) => !c.autoGranted && ["portal.api", "storage.kv"].includes(c.id))
        .map((c: { id: string }) => c.id),
    });
    await verify(runtime);
    const request = <T,>(method: string, path: string, body?: unknown) =>
      runtime.appRequest<T>(method, `/portal/${account}/${path}`, body);
    const { user } = await request<{ user: { id: string } }>("GET", "me");
    return { runtime, account, active, user };
  };
  const scopedStorage = async (runtime: Running, expectedWorkspace: string) => {
    const real = await runtime.appKv();
    const kv: KvStore = {
      get: key => real.get(key, expectedWorkspace),
      compareExchange: (key, before, after) => real.compareExchange(key, before, after, expectedWorkspace),
      set: async (key, value) => { await runtime.appRequest("POST", "/cap/storage.kv/setGuarded", { key, value, expectedWorkspace }); },
    };
    const pending = async () => (await runtime.appRequest<{ keys: string[] }>("POST", "/cap/storage.kv/listGuarded", {
      prefix: "playbook-publication:", expectedWorkspace,
    })).keys;
    return { kv, pending };
  };
  const list = `projects/${projectId}/playbooks`;
  try {
    const author = await connect(owner, "rahul@acme.test");
    const peer = await connect(teammate, "priya@acme.test");
    expect(author.user.id).not.toBe(peer.user.id);
    let runtime = author.runtime;
    let store = await scopedStorage(runtime, author.active.workspace);
    const peerStore = await scopedStorage(peer.runtime, peer.active.workspace);
    const readPeer = <T,>(path: string) => peer.runtime.appRequest<T>("GET", `/portal/${peer.account}/${path}`);
    type Payload = ReturnType<typeof projectPlaybookMethod>;
    type Shared = Payload & { publisherId: string };
    expect(await readPeer<{ playbooks: Shared[] }>(list)).toMatchObject({ playbooks: [] });

    let exact: Payload | undefined;
    const requests = vi.fn(async (account: string, method: string, path: string, input: unknown) => {
      expect(account).toBe(author.account);
      if (method === "POST") {
        expect(path).toBe(list);
        await runtime.appRequest(method, `/portal/${account}/${path}`, input);
        exact = input as Payload;
        throw new Error("Fixture withheld the committed playbook publication reply");
      }
      expect(method).toBe("GET");
      return runtime.appRequest(method, `/portal/${account}/${path}`);
    });
    const run = authorRun();
    const view = (who: typeof author, kv: KvStore, request: NonNullable<Parameters<typeof host>[0]["portal"]>["request"]) =>
      host({ role: "member", kv, runs: [run], identity: { account: who.account, org, workspace },
        portal: { projectId, author: who.user.id, request } });
    const first = view(author, store.kv, requests);
    const r = await mount(<CapturePlaybook c={first.c} run={run} />);
    await click(r, "Preview");
    await click(r, "Save locally");
    await vi.waitFor(() => expect(r.textContent).toContain("on this device"));
    await click(r, "Review Portal sharing");
    expect(requests).not.toHaveBeenCalled();
    await click(r, "Share with project");
    await vi.waitFor(() => expect(r.textContent).toContain("withheld the committed playbook publication reply"));
    if (!exact) throw new Error("The real Portal never recorded the exact publication");
    const [key] = await store.pending();
    expect(key).toBeDefined();
    const pending = await store.kv.get(key);
    expect(pending).toEqual({ v: 1, attempt: expect.any(String), playbookId: exact.playbookId,
      revision: exact.revision, methodHash: exact.methodHash });
    expect(await peerStore.pending()).toEqual([]);
    expect(await peerStore.kv.get(key)).toBeUndefined();

    const target = `${list}/${author.user.id}/${exact.playbookId}/${exact.revision}`;
    const peerBefore = await readPeer<{ playbook: Shared }>(target);
    expect(peerBefore.playbook).toMatchObject({ publisherId: author.user.id, method: exact.method, methodHash: exact.methodHash });
    await act(async () => { render(null, r); });
    runtime = await owner.restart();
    expect(runtime.pid).not.toBe(author.runtime.pid);
    await verify(runtime);
    expect((await runtime.shell("GET", "/contexts")).active).toEqual(author.active);
    store = await scopedStorage(runtime, author.active.workspace);
    expect(await store.kv.get(key)).toEqual(pending);
    const peerPage = view(peer, peerStore.kv, (_a, method, path) => {
      expect(method).toBe("GET");
      return readPeer(path);
    });
    await act(async () => { render(<PlaybooksPage c={peerPage.c} />, r); });
    await vi.waitFor(() => expect(r.textContent).toContain(peerBefore.playbook.method.title));
    expect(button(r, "Check publication")).toBeUndefined();
    await act(async () => { render(null, r); });
    const restored = view(author, store.kv, requests);
    await act(async () => { render(<PlaybooksPage c={restored.c} />, r); });
    await vi.waitFor(() => expect(button(r, "Check publication")?.disabled).toBe(false));
    expect(requests.mock.calls.filter(([, , path]) => path === target)).toHaveLength(0);
    expect(requests.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    await click(r, "Check publication");
    await vi.waitFor(() => expect(r.textContent).toContain("Shared revision 1"));
    expect(requests.mock.calls.filter(([, , path]) => path === target).map(([, method]) => method)).toEqual(["GET"]);
    expect(requests.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect(await store.pending()).toEqual([]);
    expect(await readPeer(list)).toMatchObject({ playbooks: [expect.objectContaining({ playbookId: exact.playbookId })] });
    expect(await readPeer(target)).toEqual(peerBefore);
    expect([first.started, restored.started, peerPage.started]).toEqual([[], [], []]);
    if (process.env.MINI_P91_PACKAGED_RETIREMENT === "1") {
      const siblingMethod = { ...exact.method, title: "P91 neighboring active revision" };
      const sibling = { ...exact, playbookId: "p91-neighbor", method: siblingMethod, methodHash: schemaHash(siblingMethod) };
      await runtime.appRequest("POST", `/portal/${author.account}/${list}`, sibling);
      const pendingRetirements = async (host: Running) => (await host.appRequest<{ keys: string[] }>(
        "POST", "/cap/storage.kv/listGuarded", { prefix: "playbook-retirement:", expectedWorkspace: author.active.workspace },
      )).keys;
      let forwardRetirement = false, sent = 0;
      const retirement = vi.fn(async (account: string, method: string, path: string, input: unknown) => {
        expect(account).toBe(author.account);
        if (method === "DELETE") {
          expect(path).toBe(target);
          if (forwardRetirement) {
            await runtime.appRequest(method, `/portal/${account}/${path}`, input);
            sent++;
          }
          throw new Error("Fixture withheld retirement confirmation");
        }
        expect(method).toBe("GET");
        return runtime.appRequest(method, `/portal/${account}/${path}`, input);
      });
      const mutations = () => retirement.mock.calls.filter(([, method]) => method === "DELETE");
      const publisherView = async () => {
        const pane = view(author, store.kv, retirement);
        await act(async () => { render(<PlaybooksPage c={pane.c} />, r); });
        return pane;
      };
      const exactName = `Open ${peerBefore.playbook.method.title}, revision ${exact.revision}`;
      const openExact = async () => {
        await vi.waitFor(() => expect(button(r, exactName)?.disabled).toBe(false));
        await click(r, exactName);
      };
      const startRetirement = async () => {
        await vi.waitFor(() => expect(button(r, "Retire this revision")?.disabled).toBe(false));
        await click(r, "Retire this revision");
        await click(r, "Confirm retirement");
        await vi.waitFor(() => expect(button(r, "Check retirement")?.disabled).toBe(false));
      };
      const restartWithMarker = async () => {
        const [markerKey] = await pendingRetirements(runtime);
        expect(markerKey).toBeTruthy();
        const marker = await store.kv.get(markerKey);
        expect(marker).toEqual({v:1, nonce:expect.any(String)});
        expect(await peerStore.kv.get(markerKey)).toBeUndefined();
        await act(async () => { render(null, r); });
        const oldPid = runtime.pid;
        runtime = await owner.restart();
        expect(runtime.pid).not.toBe(oldPid);
        await verify(runtime);
        expect((await runtime.shell("GET", "/contexts")).active).toEqual(author.active);
        store = await scopedStorage(runtime, author.active.workspace);
        expect(await pendingRetirements(runtime)).toEqual([markerKey]);
        expect(await store.kv.get(markerKey)).toEqual(marker);
        return publisherView();
      };
      await act(async () => { render(null, r); });
      const beforeRetire = await publisherView();
      await openExact();
      await startRetirement();
      expect(sent).toBe(0);
      expect(mutations()).toHaveLength(1);
      const afterUnsent = await restartWithMarker();
      await openExact();
      await vi.waitFor(() => expect(button(r, "Check retirement")?.disabled).toBe(false));
      expect(button(r, "Retire this revision")).toBeUndefined();
      await click(r, "Check retirement");
      expect(r.textContent).toContain("Portal still lists this revision as active");
      expect(await readPeer(target)).toEqual(peerBefore);
      await click(r, "Clear local check and review again");
      expect(await pendingRetirements(runtime)).toEqual([]);
      expect(mutations()).toHaveLength(1);

      forwardRetirement = true;
      await startRetirement();
      expect(sent).toBe(1);
      expect(mutations()).toHaveLength(2);
      const afterCommitted = await restartWithMarker();
      await vi.waitFor(() => expect(button(r, "My retired revisions")?.disabled).toBe(false));
      expect(button(r, exactName)).toBeUndefined();
      await click(r, "My retired revisions");
      await openExact();
      await vi.waitFor(() => expect(button(r, "Check retirement")?.disabled).toBe(false));
      await click(r, "Check retirement");
      await vi.waitFor(() => expect(r.textContent).toContain("This revision was retired."));
      expect(await pendingRetirements(runtime)).toEqual([]);
      expect(mutations()).toHaveLength(2);
      expect(sent).toBe(1);
      expect(r.querySelector('[aria-label="Published method"]')).toBeNull();
      expect(await readPeer(list)).toMatchObject({playbooks:[expect.objectContaining({playbookId:sibling.playbookId})]});
      expect([beforeRetire.started, afterUnsent.started, afterCommitted.started]).toEqual([[], [], []]);
    }
  } finally {
    await Promise.all([owner.close(), teammate.close()]);
  }
}, 30000);

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it.each(["same project", "replacement project"] as const)(
  "retries only local saved Playbook publication discovery in the %s",
  async scope => {
    const kv = new MemoryKv();
    const request = vi.fn(async (_account: string, _method: string, _path: string) => ({ playbooks: [] }));
    const { c, started, switchProject } = host({ role: "member", kv,
      portal: { projectId: PROJECT, author: "member_author", request } });
    const target = need(c.playbooks.portalTarget(false), "exact target");
    const key = `playbook-publication:v1:${schemaHash([null, target.key, target.account, target.projectId, target.author])}`;
    const marker = { v: 1, attempt: "33333333-3333-4333-8333-333333333333", playbookId: "saved-method",
      revision: 4, methodHash: "a".repeat(64) };
    await kv.set(key, marker);
    const native = kv.get.bind(kv);
    let reads = 0;
    let finish!: () => void;
    vi.spyOn(kv, "get").mockImplementation(<T,>(k: string): Promise<T | undefined> => {
      if (k !== key) return native(k);
      if (++reads === 1) return Promise.reject(new Error("Saved check temporarily unreadable."));
      return new Promise(resolve => { finish = () => resolve(marker as T); });
    });
    const writes = vi.spyOn(kv, "set"), deletes = vi.spyOn(kv, "delete"), exchange = vi.spyOn(kv, "compareExchange");
    const r = await mount(<PlaybooksPage c={c} />);
    expect(r.textContent).toContain("Saved check temporarily unreadable.");
    expect(button(r, "Check publication")).toBeUndefined();
    const retry = need(button(r, "Retry saved publication check"), "retry");
    await act(() => { retry.click(); retry.click(); });
    await flush();
    expect(reads).toBe(2);
    expect(r.textContent).toContain("Looking for the saved publication check again…");
    expect(r.textContent).not.toContain("Saved check temporarily unreadable.");
    expect(button(r, "Check publication")).toBeUndefined();
    if (scope === "replacement project") await act(() => switchProject("other-project"));
    await act(async () => { finish(); });
    await flush();
    if (scope === "same project") {
      expect(r.textContent).toContain("Saved publication check");
      expect(r.textContent).toContain("Revision 4");
      expect(button(r, "Check publication")).toBeDefined();
    } else {
      expect(r.textContent).not.toContain("Revision 4");
      expect(button(r, "Check publication")).toBeUndefined();
    }
    expect(reads).toBe(2);
    expect(request.mock.calls.every(([, method, path]) => method === "GET" && path.endsWith("/playbooks"))).toBe(true);
    expect(kv.data.get(key)).toEqual(marker);
    expect(writes).not.toHaveBeenCalled();
    expect(deletes).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    expect(started).toEqual([]);
  },
);
