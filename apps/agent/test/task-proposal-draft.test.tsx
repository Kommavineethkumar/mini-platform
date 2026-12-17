// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { MiniApiError } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { TaskProposalDraft } from "../src/ui/TaskProposalDraft";

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); });
const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
async function click(name: string) {
  await vi.waitFor(() => expect(button(name), root.textContent ?? "").toBeTruthy());
  await act(async () => { const b = button(name); if (!b) throw new Error(`Missing ${name}`); b.click(); });
}
const params = { account: "fixture", org: "org-1", project: "p1", taskId: "t1" };
const task = { id: "t1", orgId: "org-1", projectId: "p1", title: "Release checklist", notes: "Initial notes", risk: "low", approvalStatus: "none" };
const rev = "a".repeat(64);
function fixture(reply = '{"title":"Draft title","notes":"Agent suggested notes"}') {
  let changed: () => void = () => {};
  const context = { account: "fixture", org: "fixture/org-1", project: "fixture/p1", workspace: "fixture/w1" };
  const request = vi.fn(async (_account: string, method: string, _path: string, _body?: unknown) =>
    method === "GET" ? { task, reviewedRevision: rev } : { proposal: { id: "s1", projectId: "p1" } });
  const complete = vi.fn(async function* (_request: unknown) {
    yield { type: "text", text: reply }; yield { type: "done", stopReason: "stop" };
  });
  const catalog = vi.fn(async () => ({ models: [{ id: "fixture-model", provider: "local", kind: "openai_compatible" }], textOnlyOnce: true }));
  const mini = { context, portal: { request }, model: { catalog, complete }, on: (_name: string, fn: () => void) => { changed = fn; return () => {}; } };
  return { mini, context, request, complete, catalog, contextChanged: () => changed() };
}
type Services = Parameters<typeof TaskProposalDraft>[0]["mini"];
async function show(mini: unknown, ref = params) {
  await act(async () => { render(<TaskProposalDraft mini={mini as Services} params={ref} />, root); });
}
async function draft() {
  await click("Choose a text model");
  await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
  await act(async () => { const s = need(root.querySelector("select"), "select"); s.value = "0"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("Draft edits");
}
async function editNotes(text: string) {
  await act(async () => { const s = need(root.querySelector("textarea"), "textarea"); s.value = text; s.dispatchEvent(new Event("input", { bubbles: true })); });
}

it("asks before drafting, sends no tools and publishes only fields the person kept", async () => {
  const f = fixture();
  await show(f.mini);
  expect(f.complete).not.toHaveBeenCalled();
  await draft();
  expect(f.complete).toHaveBeenCalledWith(expect.objectContaining({ model: "fixture-model", tools: [], textOnly: true,
    messages: [{ role: "user", content: JSON.stringify({ title: task.title, notes: task.notes }) }] }));
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toHaveLength(0);
  await click("Omit title");
  await editNotes("Human reviewed evidence");
  await click("Share reviewed proposal");
  await vi.waitFor(() => expect(root.textContent).toContain("The task itself was not changed."));
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toEqual([
    ["fixture", "POST", "/tasks/t1/edit-proposals", { reviewedRevision: rev, notes: "Human reviewed evidence" }],
  ]);
  expect(root.textContent).toContain("The task itself was not changed.");
});

it("keeps human edits and omitted fields after Agent cannot produce a replacement proposal", async () => {
  const f = fixture();
  await show(f.mini);
  await draft();
  await click("Omit title");
  await editNotes("Keep the human-verified project links.");
  f.complete.mockImplementationOnce(async function* () {
    yield { type: "text", text: "Unfinished replacement" };
    yield { type: "done", stopReason: "length" };
  });
  await click("Draft edits");
  await vi.waitFor(() => expect(root.textContent).toContain("did not finish the draft"));
  expect(root.querySelector("textarea")?.value).toBe("Keep the human-verified project links.");
  expect(button("Omit title")).toBeUndefined();
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
  await click("Share reviewed proposal");
  await vi.waitFor(() => expect(root.textContent).toContain("Proposal shared"));
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toEqual([
    ["fixture", "POST", "/tasks/t1/edit-proposals", { reviewedRevision: rev, notes: "Keep the human-verified project links." }],
  ]);
});

it.each(["Keep current draft", "Use new draft"] as const)("requires an explicit %s decision before a new suggestion can replace reviewed edits", async decision => {
  const f = fixture();
  await show(f.mini);
  await draft();
  await click("Omit title");
  await editNotes("Human notes verified on the original card.");
  const oldShare = need(button("Share reviewed proposal"), "existing Share");
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  f.complete.mockImplementationOnce(async function* () {
    await held;
    yield { type: "text", text: '{"title":"Alternative title","notes":"Alternative notes"}' };
    yield { type: "done", stopReason: "stop" };
  });
  const writes = () => f.request.mock.calls.filter(call => call[1] === "POST");
  await click("Draft edits");
  try {
    await vi.waitFor(() => expect(f.complete).toHaveBeenCalledTimes(2));
    await act(() => oldShare.click());
    expect(writes()).toEqual([]);
  } finally { await act(async () => finish()); }
  await vi.waitFor(() => {
    expect(root.querySelector("textarea")?.value).toBe("Human notes verified on the original card.");
    expect(root.querySelector('[aria-label="New draft suggestion"]')?.textContent ?? "").toContain("Alternative notes");
  });
  expect(button("Share reviewed proposal")?.disabled).toBe(true);
  await click(decision);
  expect(writes()).toEqual([]);
  await click("Share reviewed proposal");
  await vi.waitFor(() => expect(root.textContent).toContain("Proposal shared"));
  expect(writes()).toEqual([["fixture", "POST", "/tasks/t1/edit-proposals", decision === "Keep current draft"
    ? { reviewedRevision: rev, notes: "Human notes verified on the original card." }
    : { reviewedRevision: rev, title: "Alternative title", notes: "Alternative notes" }]]);
});

it("retains the private notes but retires Share when redrafting detects a changed task revision", async () => {
  const f = fixture();
  await show(f.mini);
  await draft();
  await vi.waitFor(() => expect(root.querySelector("textarea")?.value).toBe("Agent suggested notes"));
  await editNotes("My notes about the previous checklist.");
  f.request.mockResolvedValueOnce({ task: { ...task, notes: "Another person edited the task." }, reviewedRevision: "b".repeat(64) });
  await click("Draft edits");
  await vi.waitFor(() => expect(root.textContent).toContain("The task changed"));
  expect(root.querySelector("textarea")?.value).toBe("My notes about the previous checklist.");
  const share = need(button("Share reviewed proposal"), "old share");
  expect(share.disabled).toBe(true);
  await act(() => { share.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  expect(f.complete).toHaveBeenCalledTimes(1);
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
});

it("drafts with only the latest text model selected before repaint", async () => {
  const f = fixture();
  f.catalog.mockResolvedValueOnce({ models: [
    { id: "fixture-model", provider: "local", kind: "openai_compatible" },
    { id: "fixture-model", provider: "other-fixture", kind: "anthropic" },
  ], textOnlyOnce: true });
  await show(f.mini);
  await click("Choose a text model");
  const select = await vi.waitFor(() => need(root.querySelector("select"), "text model"));
  const choose = (value: string) => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); };
  await act(() => choose("0"));
  const run = need(button("Draft edits"), "draft edits");
  await act(() => { choose(""); run.click(); });
  expect(f.complete).not.toHaveBeenCalled();
  await act(() => choose("0"));
  await act(() => { choose("1"); run.click(); run.click(); });
  await vi.waitFor(() => expect(f.complete).toHaveBeenCalledTimes(1));
  expect(f.complete).toHaveBeenCalledWith(expect.objectContaining({ provider: "other-fixture", model: "fixture-model", textOnly: true, tools: [] }));
  expect(f.request.mock.calls.every(call => call[1] === "GET")).toBe(true);
});

it("shares only the final task proposal fields explicitly kept before repaint", async () => {
  const f = fixture();
  await show(f.mini);
  await draft();
  const omit = await vi.waitFor(() => need(button("Omit title"), "omit title"));
  const share = need(button("Share reviewed proposal"), "share proposal");
  const field = need(root.querySelector("textarea"), "proposed notes");
  await act(() => {
    omit.click();
    field.value = "Final human-reviewed notes";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    share.click(); share.click();
  });
  await vi.waitFor(() => expect(root.textContent).toContain("The task itself was not changed."));
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toEqual([
    ["fixture", "POST", "/tasks/t1/edit-proposals", { reviewedRevision: rev, notes: "Final human-reviewed notes" }],
  ]);
});

it.each(["title", "notes"] as const)("does not share an unfinished Agent proposal %s", async field => {
  const f = fixture();
  await show(f.mini);
  await draft();
  const share = await vi.waitFor(() => need(button("Share reviewed proposal"), "share"));
  const input = field === "title" ? need(root.querySelector("input"), "title") : need(root.querySelector("textarea"), "notes");
  const writes = () => f.request.mock.calls.filter(call => call[1] === "POST");
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "確";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    share.click();
  });
  expect(writes()).toHaveLength(0);
  await act(() => {
    input.value = "確認しました。";
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    share.click();
  });
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]?.[3]).toMatchObject({ reviewedRevision: rev, [field]: "確認しました。" });
});

it.each(["confirmed", "reply lost"] as const)("does not repeat an Agent proposal share after a fast %s", async result => {
  const f = fixture();
  f.request.mockImplementation(async (_account, method) => {
    if (method === "GET") return { task, reviewedRevision: rev };
    if (result === "reply lost") throw new Error("Fixture share reply missing");
    return { proposal: { id: "s1", projectId: "p1" } };
  });
  await show(f.mini);
  await draft();
  const share = await vi.waitFor(() => need(button("Share reviewed proposal"), "share proposal"));
  const oldDraft = need(button("Draft edits"), "draft edits");
  await act(async () => {
    share.click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    share.click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    oldDraft.click();
  });
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toHaveLength(1);
  expect(f.complete).toHaveBeenCalledTimes(1);
  if (result === "confirmed") expect(root.textContent).toContain("Proposal shared");
  else expect(root.textContent).toContain("Check the task’s proposals before reopening this view.");
});

it.each(["reply lost", "wrong receipt", "refused revision"] as const)("preserves only the exact submitted proposal wording after a %s", async outcome => {
  const f = fixture();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  f.request.mockImplementation(async (_account, method) => {
    if (method === "GET") return { task, reviewedRevision: rev };
    await held;
    if (outcome === "reply lost") throw Error("Fixture share reply unavailable");
    if (outcome === "refused revision") throw new MiniApiError("conflict", "The task changed. Review it again before sharing a proposal.", 409, { reason: "reviewed_task_changed" });
    return { proposal: { id: "unrelated", projectId: "other" } };
  });
  try {
    await show(f.mini);
    await draft();
    await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
    expect(root.textContent).not.toContain("Waiting for Portal to confirm proposal sharing…");
    if (outcome === "reply lost") await click("Omit title");
    const text = "Reviewed first line.\nReviewed second line.";
    await editNotes(text);
    const field = need(root.querySelector("textarea"), "original notes");
    const share = need(button("Share reviewed proposal"), "share");
    const oldDraft = need(button("Draft edits"), "draft");
    await act(() => {
      share.click();
      field.value = "Too late to replace what was submitted.";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      share.click();
    });
    expect(root.querySelector('[aria-label="Text from this proposal attempt"]')).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Waiting for Portal to confirm proposal sharing…");
    expect(root.textContent).not.toContain("Proposal shared");
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      outcome === "refused revision" ? "The task changed. Review it again before sharing a proposal." : "Share not confirmed.",
    ));
    expect(root.textContent).not.toContain("Waiting for Portal to confirm proposal sharing…");
    expect(root.textContent?.includes("Check the task’s proposals before reopening this view.")).toBe(outcome !== "refused revision");
    expect(root.textContent?.includes("Share not confirmed.")).toBe(outcome !== "refused revision");
    expect(root.textContent).not.toContain("Proposal shared");
    const attempted = need(root.querySelector('[aria-label="Text from this proposal attempt"]'), "recoverable wording after an unconfirmed share");
    const savedNotes = need(attempted.querySelector("textarea"), "submitted notes");
    expect(savedNotes.value).toBe(text);
    expect(savedNotes.readOnly).toBe(true);
    const savedTitle = attempted.querySelector("input");
    expect(savedTitle?.value).toBe(outcome === "reply lost" ? undefined : "Draft title");
    if (savedTitle) expect(savedTitle.readOnly).toBe(true);
    expect(button("Share reviewed proposal")).toBeUndefined();
    expect(button("Draft edits")).toBeUndefined();
    await act(() => { share.click(); oldDraft.click(); });
    expect(f.request.mock.calls).toEqual([
      ["fixture", "GET", "/tasks/t1"], ["fixture", "GET", "/tasks/t1"],
      ["fixture", "POST", "/tasks/t1/edit-proposals", { reviewedRevision: rev, notes: text, ...(savedTitle ? { title: "Draft title" } : {}) }],
    ]);
    expect(f.complete).toHaveBeenCalledTimes(1);
    await act(() => { f.context.project = "fixture/p2"; f.contextChanged(); });
    expect(root.querySelector('[aria-label="Text from this proposal attempt"]')).toBeNull();
    expect(root.textContent).not.toContain("Reviewed first line.");
    expect(f.request.mock.calls).toHaveLength(3);
  } finally { release(); }
});

it("does not send the previous proposal while the replacement task is loading", async () => {
  const f = fixture();
  f.request.mockImplementation(async (_account, method, path) => method === "GET"
    ? { task: path === "/tasks/t2" ? { ...task, id: "t2", title: "Next review" } : task, reviewedRevision: rev }
    : { proposal: { id: "s1", projectId: "p1" } });
  const next = { ...params, taskId: "t2" };
  await show(f.mini);
  await draft();
  await vi.waitFor(() => need(button("Share reviewed proposal"), "initial Share"));
  await act(async () => {
    render(<TaskProposalDraft mini={f.mini as unknown as Services} params={next} />, root);
    button("Share reviewed proposal")?.click();
  });
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
  await vi.waitFor(() => expect(root.textContent).toContain("Next review"));
  expect(button("Share reviewed proposal")).toBeUndefined();
  await draft();
  await click("Share reviewed proposal");
  expect(f.request.mock.calls.filter(call => call[1] === "POST").map(call => call[2])).toEqual(["/tasks/t2/edit-proposals"]);
});

it("allows the next task to choose a model while the old catalog request is pending", async () => {
  const f = fixture();
  f.request.mockImplementation(async (_account, method, path) => method === "GET"
    ? { task: path === "/tasks/t2" ? { ...task, id: "t2", title: "Next review" } : task, reviewedRevision: rev }
    : { proposal: { id: "s1", projectId: "p1" } });
  const pending: ((value: Awaited<ReturnType<typeof f.catalog>>) => void)[] = [];
  f.catalog.mockImplementation(() => new Promise(resolve => { pending.push(resolve); }));
  await show(f.mini);
  await click("Choose a text model");
  await show(f.mini, { ...params, taskId: "t2" });
  await vi.waitFor(() => expect(root.textContent).toContain("Next review"));
  await click("Choose a text model");
  expect(f.catalog).toHaveBeenCalledTimes(2);

  await act(async () => { pending[0]?.({ models: [{ id: "old", provider: "local", kind: "openai_compatible" }], textOnlyOnce: true }); });
  expect(root.querySelector("select")).toBeNull();
  expect(button("Choose a text model")?.disabled).toBe(true);

  await act(async () => { pending[1]?.({ models: [{ id: "current", provider: "local", kind: "openai_compatible" }], textOnlyOnce: true }); });
  expect(root.querySelector("select")?.textContent).toContain("current");
  expect(root.querySelector("select")?.textContent).not.toContain("old");
  expect(f.complete).not.toHaveBeenCalled();
  expect(f.request.mock.calls.every(call => call[1] === "GET")).toBe(true);
});

it("rejects unexpected model fields, and stops a draft on a changed project", async () => {
  const f = fixture('{"title":"Draft","assignee":"someone"}');
  await show(f.mini);
  await draft();
  await vi.waitFor(() => expect(root.textContent).toContain("only change title and notes"));
  expect(button("Share reviewed proposal")).toBeUndefined();
  await act(async () => { f.context.project = "fixture/p2"; f.contextChanged(); });
  expect(button("Draft edits")).toBeUndefined();
  expect(root.textContent).toContain("active project changed");
  expect(f.request.mock.calls.filter(call => call[1] === "POST")).toHaveLength(0);
});

it("does not draft through an older host or after a stale task read", async () => {
  const f = fixture();
  await show(f.mini);
  f.catalog.mockResolvedValueOnce({ models: [], textOnlyOnce: false });
  await click("Choose a text model");
  await vi.waitFor(() => expect(root.textContent).toContain("Update the Mini host"));
  expect(f.complete).not.toHaveBeenCalled();
  f.request.mockResolvedValueOnce({ task, reviewedRevision: "b".repeat(64) });
  await draft();
  expect(f.complete).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(root.textContent).toContain("The task changed"));
});

it("retries an unreadable proposal task without running or sharing anything", async () => {
  const f = fixture();
  f.request.mockRejectedValueOnce(new Error("Fixture Portal offline"));
  let restore!: (value: { task: typeof task; reviewedRevision: string }) => void;
  f.request.mockImplementationOnce(() => new Promise(resolve => { restore = resolve; }));
  await show(f.mini);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Fixture Portal offline");
  expect(button("Choose a text model")).toBeUndefined();
  const retry = need(button("Retry task read"), "read-only proposal retry");
  await act(() => { retry.click(); retry.click(); });
  expect(root.textContent).toContain("Loading the reviewed task");
  expect(button("Choose a text model")).toBeUndefined();
  expect(f.request.mock.calls).toEqual([["fixture", "GET", "/tasks/t1"], ["fixture", "GET", "/tasks/t1"]]);
  await act(async () => {
    restore({ task, reviewedRevision: rev });
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
  expect(root.textContent).toContain("Release checklist");
  expect(button("Choose a text model")).toBeDefined();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(f.catalog).not.toHaveBeenCalled();
  expect(f.complete).not.toHaveBeenCalled();
});

it("ignores an in-flight proposal task retry after the original project changes", async () => {
  const f = fixture();
  f.request.mockRejectedValueOnce(new Error("Fixture Portal offline"));
  let restore!: (value: { task: typeof task; reviewedRevision: string }) => void;
  f.request.mockImplementationOnce(() => new Promise(resolve => { restore = resolve; }));
  await show(f.mini);
  const retry = need(button("Retry task read"), "read-only proposal retry");
  await act(() => retry.click());
  await act(() => { f.context.project = "fixture/p2"; f.contextChanged(); retry.click(); });
  await act(async () => {
    restore({ task, reviewedRevision: rev });
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("active project changed");
  expect(root.textContent).not.toContain("Release checklist");
  expect(button("Retry task read")).toBeUndefined();
  expect(button("Choose a text model")).toBeUndefined();
  expect(f.request.mock.calls).toEqual([["fixture", "GET", "/tasks/t1"], ["fixture", "GET", "/tasks/t1"]]);
  expect(f.catalog).not.toHaveBeenCalled();
  expect(f.complete).not.toHaveBeenCalled();
});

it("does not open a high-risk task without approval", async () => {
  const f = fixture();
  f.request.mockResolvedValueOnce({ task: { ...task, risk: "high" }, reviewedRevision: rev });
  await show(f.mini);
  await vi.waitFor(() => expect(root.textContent).toContain("needs approval"));
  expect(button("Choose a text model")).toBeUndefined();
});

const env = process.env.MINI_P70_LOCAL_PORTAL;
if (env) it("publishes the reviewed Agent draft to a real Portal without writing the task", async () => {
  const uri = new URL(env);
  if (uri.protocol !== "http:" || uri.hostname !== "127.0.0.1" || !uri.port) throw new Error("Disposable loopback only");
  const client = (token: string) => <T,>(method: string, path: string, data?: unknown) => new Promise<T>((resolve, reject) => {
    const payload = data === undefined ? undefined : JSON.stringify(data);
    const req = httpRequest(uri.origin + uri.pathname.replace(/\/$/, "") + path, { method,
      headers: { authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}) },
    }, res => {
      let value = "";
      res.setEncoding("utf8"); res.on("data", part => { value += part; });
      res.on("end", () => { try { const json = JSON.parse(value); (res.statusCode ?? 500) < 400 ? resolve(json) : reject(json.error); } catch (e) { reject(e); } });
    });
    req.setTimeout(2000, () => req.destroy(new Error("Fixture timed out")));
    req.on("error", reject); req.end(payload);
  });
  const { MINI_P70_PEER_TOKEN: peerToken, MINI_P70_REVIEWER_TOKEN: myToken, MINI_P70_AGENT_TASK: taskId } = process.env;
  if (!peerToken || !myToken || !taskId) throw new Error("Fixture identities and task required");
  const path = `/tasks/${encodeURIComponent(taskId)}`;
  const me = client(myToken), peer = client(peerToken);
  const initial = await me<{ task: { id: string; title: string; notes: string; orgId: string; projectId: string; workspaceId: string } }>("GET", path);
  const t = initial.task;
  const f = fixture();
  const ref = { account: "fixture", org: t.orgId, project: t.projectId, taskId };
  const mini = { ...f.mini, context: { account: "fixture", org: t.orgId, project: t.projectId, workspace: t.workspaceId },
    portal: { request: (_account: string, method: string, path: string, data?: unknown) => me(method, path, data) } };
  await show(mini, ref);
  await draft();
  await click("Omit title");
  await editNotes("Reviewed Agent evidence, not the raw model text");
  expect((await peer<{ proposals: unknown[] }>("GET", `${path}/edit-proposals`)).proposals).toHaveLength(0);
  await click("Share reviewed proposal");
  await vi.waitFor(() => expect(root.textContent).toContain("Proposal shared"));
  const { proposals } = await peer<{ proposals: { id: string }[] }>("GET", `${path}/edit-proposals`);
  expect(proposals).toHaveLength(1);
  const saved = await peer<{ content: string }>("GET", `/snapshots/${proposals[0]?.id}`);
  expect(JSON.parse(saved.content)).toMatchObject({ taskId, notes: "Reviewed Agent evidence, not the raw model text", title: null });
  expect((await peer<typeof initial>("GET", path)).task).toEqual(initial.task);
});

it.each(["keep", "replace", "moved", "pointer", "changed"] as const)("preserves keyboard context after an explicit draft comparison choice (%s)", async mode => {
  const f = fixture();
  const outside = document.body.appendChild(document.createElement("button"));
  const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    await show(f.mini);
    await draft();
    await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
    await editNotes("Keep my reviewed notes.");
    f.complete.mockImplementationOnce(async function* () {
      yield { type: "text", text: '{"title":"Second title","notes":"Alternative wording."}' };
      yield { type: "done", stopReason: "stop" };
    });
    await click("Draft edits");
    await vi.waitFor(() => expect(button("Keep current draft")).toBeTruthy());
    const useNew = mode === "replace";
    const control = need(button(useNew ? "Use new draft" : "Keep current draft"), "comparison choice");
    const heading = () => [...root.querySelectorAll("h3")].find(e => e.textContent === "Review before sharing");
    control.focus();
    await act(() => {
      control.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 }));
      if (mode === "moved") outside.focus();
      if (mode === "changed") { f.context.project = "fixture/p2"; f.contextChanged(); outside.focus(); }
    });
    expect(root.querySelector('[aria-label="New draft suggestion"]')).toBeNull();
    if (mode === "changed") {
      expect(heading()).toBeUndefined();
      expect(document.activeElement).toBe(outside);
      expect(root.textContent).not.toContain("Keep my reviewed notes.");
    } else {
      expect(root.querySelector("textarea")?.value).toBe(useNew ? "Alternative wording." : "Keep my reviewed notes.");
      if (mode === "moved") expect(document.activeElement).toBe(outside);
      else if (mode === "pointer") expect(document.activeElement).not.toBe(heading());
      else expect(document.activeElement).toBe(heading());
      expect(document.activeElement).not.toBe(button("Share reviewed proposal"));
    }
    expect(f.request.mock.calls.map(([, method, path]) => [method, path])).toEqual([
      ["GET", "/tasks/t1"], ["GET", "/tasks/t1"], ["GET", "/tasks/t1"],
    ]);
    expect(f.complete).toHaveBeenCalledTimes(2);
  } finally {
    outside.remove(); hasFocus.mockRestore();
  }
});
