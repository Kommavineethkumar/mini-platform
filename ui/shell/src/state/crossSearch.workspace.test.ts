// Workspace search (P8): every source is asked for the workspace in front only, a hit remembers that workspace, an answer
// for a workspace the person has left is dropped, a tab / Editor file / chat is checked again before it opens, a source
// that fails is named, and private tabs never show up.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import { checkHit, currentHits, failureNotice, hitsFromRecentFiles, hitsFromTabs, searchWorkspace, type CheckDeps, type CrossHit } from "./crossSearch";

const BROWSER = "dev.mini.browser", EDITOR = "dev.mini.editor", AGENT = "dev.mini.agent";
const act = (id: string, appId: string, appName: string, sideEffect = "none"): ActionInfo => ({ id, appId, appName, title: id, sideEffect, input: {} } as unknown as ActionInfo);
const ACTIONS = [
  act("browser.tabs.list.v1", BROWSER, "Browser"),
  act("editor.files.recent.v1", EDITOR, "Editor"),
  act("agent.conversations.list.v1", AGENT, "Agent"),
  act("agent.conversations.search.v1", AGENT, "Agent"),
];
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });

/** Two workspaces holding items with the same names (and different ids), answered per the request's workspace like the host does. */
const DATA: Record<string, Record<string, unknown>> = {
  "ws-a": {
    "browser.tabs.list.v1": { tabs: [{ id: "ta", title: "Release notes", url: "https://a.test/release" }] },
    "editor.files.recent.v1": { files: [{ path: "docs/release.md", active: true, line: 4 }] },
    "agent.conversations.search.v1": { conversations: [{ id: "ca", title: "Release plan" }] },
    "agent.conversations.list.v1": { conversations: [{ id: "ca", title: "Release plan" }] },
  },
  "ws-b": {
    "browser.tabs.list.v1": { tabs: [{ id: "tb", title: "Release notes", url: "https://b.test/release" }] },
    "editor.files.recent.v1": { files: [{ path: "docs/release.md" }] },
    "agent.conversations.search.v1": { conversations: [{ id: "cb", title: "Release plan" }] },
    "agent.conversations.list.v1": { conversations: [{ id: "cb", title: "Release plan" }] },
  },
};
const host = (data = DATA) => vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => ok(data[r.context?.workspace ?? ""]?.[r.action] ?? {}));
const A: Context = { workspace: "ws-a" }, B: Context = { workspace: "ws-b" };

describe("scoping", () => {
  it("asks every source for the workspace in front only and tags each hit with it", async () => {
    const invoke = host();
    const a = await searchWorkspace("release", ACTIONS, invoke, A);
    expect(invoke.mock.calls.every(([r]) => r.context?.workspace === "ws-a")).toBe(true);
    expect(a.workspace).toBe("ws-a");
    expect(a.failed).toEqual([]);
    expect(a.hits.map((h) => [h.kind, h.ref, h.workspace])).toEqual([["tab", "ta", "ws-a"], ["recent", "docs/release.md", "ws-a"], ["chat", "ca", "ws-a"]]);
  });
  it("never mixes in another workspace's identically named items", async () => {
    const a = await searchWorkspace("release", ACTIONS, host(), A);
    const b = await searchWorkspace("release", ACTIONS, host(), B);
    expect(a.hits.map((h) => h.ref)).not.toContain("tb");
    expect(a.hits.map((h) => h.ref)).not.toContain("cb");
    expect(b.hits.map((h) => h.ref).filter((r) => r !== "docs/release.md")).toEqual(["tb", "cb"]);
    expect(b.hits.every((h) => h.workspace === "ws-b")).toBe(true);
    // The same file path in both workspaces: each hit opens only in its own.
    expect(b.hits.find((h) => h.kind === "recent")?.workspace).toBe("ws-b");
  });
  it("shapes Editor files with the folder and whether the file is in front, and matches on the path", () => {
    expect(hitsFromRecentFiles({ files: [{ path: "docs/release.md", active: true, line: 4 }, { path: "README.md" }, { path: "src/x.ts" }] }, "md", EDITOR)).toEqual([
      { id: `recent:${EDITOR}:docs/release.md`, kind: "recent", title: "release.md", sub: "docs · In front in the Editor", appId: EDITOR, ref: "docs/release.md", line: 4, hay: "docs/release.md" },
      { id: `recent:${EDITOR}:README.md`, kind: "recent", title: "README.md", sub: "Workspace folder · Open in the Editor", appId: EDITOR, ref: "README.md", hay: "README.md" },
    ]);
    expect(hitsFromRecentFiles({ files: "nope" }, "md", EDITOR)).toEqual([]);
  });
});

describe("private content", () => {
  it("drops a tab marked private even if a provider listed it", async () => {
    const out = { tabs: [{ id: "p", title: "Release secret", url: "https://p.test", private: true }, { id: "t", title: "Release notes", url: "https://t.test" }] };
    expect(hitsFromTabs(out, "release", BROWSER).map((h) => h.ref)).toEqual(["t"]);
    const r = await searchWorkspace("release", ACTIONS, host({ "ws-a": { "browser.tabs.list.v1": out } }), A);
    expect(r.hits.map((h) => h.ref)).toEqual(["t"]);
  });
  it("does not open a private tab by id", async () => {
    const invoke = host({ "ws-a": { "browser.tabs.list.v1": { tabs: [{ id: "p", private: true }] } } });
    const r = await checkHit({ id: "tab:p", kind: "tab", title: "x", appId: BROWSER, ref: "p", workspace: "ws-a" }, deps(invoke));
    expect(r.ok).toBe(false);
  });
});

describe("failures", () => {
  it("names each source that failed or said no, and keeps the others' results", async () => {
    const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
      if (r.action === "browser.tabs.list.v1") throw new Error("offline");
      if (r.action.startsWith("agent.")) return { status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" } as InvokeResponse;
      return ok(DATA["ws-a"]![r.action]);
    });
    const r = await searchWorkspace("release", ACTIONS, invoke, A);
    expect(r.failed).toEqual(["Browser", "Agent"]);
    expect(r.hits.map((h) => h.kind)).toEqual(["recent"]);
  });
  it("words the notice for one or several sources, and shows none when all answered", () => {
    expect(failureNotice([])).toBeNull();
    expect(failureNotice(["Browser"])).toBe("Couldn't search Browser just now, so its results are missing.");
    expect(failureNotice(["Browser", "Editor", "Agent"])).toBe("Couldn't search Browser, Editor and Agent just now, so their results are missing.");
  });
});

describe("a workspace switch while a search is in flight", () => {
  it("drops the answer once another workspace is in front", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const invoke = vi.fn(async (r: InvokeRequest) => { await gate; return ok(DATA[r.context!.workspace]![r.action]); });
    let active = "ws-a";
    const pending = searchWorkspace("release", ACTIONS, invoke, A);
    active = "ws-b"; // the person switched before the answer came
    release();
    const r = await pending;
    expect(r.workspace).toBe("ws-a");
    expect(currentHits(r, active)).toEqual([]);
    expect(currentHits(r, "ws-a").length).toBe(3);
  });
  it("never shows a hit stamped with another workspace, even inside a current answer", () => {
    const hits: CrossHit[] = [{ id: "1", kind: "tab", title: "x", appId: BROWSER, workspace: "ws-a" }, { id: "2", kind: "tab", title: "y", appId: BROWSER, workspace: "ws-b" }];
    expect(currentHits({ workspace: "ws-a", hits }, "ws-a").map((h) => h.id)).toEqual(["1"]);
  });
});

function deps(invoke: CheckDeps["invoke"], ctx: () => Context | undefined = () => A, actions = ACTIONS): CheckDeps {
  return { actions, invoke, context: ctx, installed: () => true };
}
const tab = (ref: string, workspace = "ws-a"): CrossHit => ({ id: `tab:${ref}`, kind: "tab", title: "Release notes", appId: BROWSER, ref, workspace });
const file = (ref: string, workspace = "ws-a"): CrossHit => ({ id: `recent:${ref}`, kind: "recent", title: ref, appId: EDITOR, ref, workspace, line: 4 });
const chat = (ref: string, workspace = "ws-a"): CrossHit => ({ id: `chat:${ref}`, kind: "chat", title: "Release plan", appId: AGENT, ref, workspace });

describe("opening a hit", () => {
  it("opens a tab that is still open, an Editor file that still exists and a chat that is still there, checked in its workspace", async () => {
    const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => (r.action === "editor.files.recent.v1" ? ok({ files: [{ path: (r.input as { path: string }).path, exists: true }] }) : ok(DATA[r.context!.workspace]![r.action])));
    expect(await checkHit(tab("ta"), deps(invoke))).toEqual({ ok: true, target: { appId: BROWSER, params: { tabId: "ta" } } });
    expect(await checkHit(file("docs/release.md"), deps(invoke))).toEqual({ ok: true, target: { appId: EDITOR, params: { path: "docs/release.md", line: 4 } } });
    expect(await checkHit(chat("ca"), deps(invoke))).toEqual({ ok: true, target: { appId: AGENT, params: { conversationId: "ca" } } });
    expect(invoke.mock.calls.every(([r]) => r.context?.workspace === "ws-a")).toBe(true);
  });
  it("refuses a hit from another workspace without asking any app", async () => {
    const invoke = host();
    const r = await checkHit(tab("tb", "ws-b"), deps(invoke));
    expect(r).toEqual({ ok: false, message: "That result is from another workspace. Search again here." });
    expect(invoke).not.toHaveBeenCalled();
  });
  it("says a closed tab is no longer available instead of opening another one", async () => {
    expect(await checkHit(tab("gone"), deps(host()))).toEqual({ ok: false, message: '"Release notes" is no longer available. The tab was closed.', gone: true });
  });
  it("says a moved file is no longer available", async () => {
    const invoke = vi.fn(async () => ok({ files: [{ path: "docs/old.md", exists: false }] }));
    expect(await checkHit(file("docs/old.md"), deps(invoke))).toEqual({ ok: false, message: "docs/old.md is no longer available. It was moved or deleted.", gone: true });
    expect(invoke).toHaveBeenCalledWith({ action: "editor.files.recent.v1", input: { path: "docs/old.md" }, context: A });
  });
  it("says a deleted chat is no longer available, after looking past the newest 200 by its title", async () => {
    const invoke = host({ "ws-a": { "agent.conversations.list.v1": { conversations: [] }, "agent.conversations.search.v1": { conversations: [{ id: "other", title: "Release plan" }] } } });
    expect(await checkHit(chat("ca"), deps(invoke))).toEqual({ ok: false, message: 'The conversation "Release plan" is no longer available.', gone: true });
    expect(invoke.mock.calls.map(([r]) => r.action)).toEqual(["agent.conversations.list.v1", "agent.conversations.search.v1"]);
    const older = host({ "ws-a": { "agent.conversations.list.v1": { conversations: [] }, "agent.conversations.search.v1": { conversations: [{ id: "ca" }] } } });
    expect((await checkHit(chat("ca"), deps(older))).ok).toBe(true);
  });
  it("does not open when the check cannot run (fails closed)", async () => {
    const broken = vi.fn(async () => { throw new Error("offline"); });
    expect(await checkHit(tab("ta"), deps(broken))).toEqual({ ok: false, message: "Mini couldn't check that this tab is still there, so it didn't open it." });
    expect((await checkHit(file("a.md"), deps(host(), () => A, [])))).toEqual({ ok: false, message: "Mini couldn't check that this file is still there, so it didn't open it." });
  });
  it("does not open when the workspace changes while the check runs", async () => {
    let active: Context = A;
    const invoke = vi.fn(async (r: InvokeRequest) => { const out = DATA[r.context!.workspace]![r.action]; active = B; return ok(out); });
    expect(await checkHit(tab("ta"), deps(invoke, () => active))).toEqual({ ok: false, message: "The workspace changed before that result opened. Search again here." });
  });
});
