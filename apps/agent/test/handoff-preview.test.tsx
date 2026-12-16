// @vitest-environment happy-dom
import { render } from "preact";
import { createMini } from "@mini/sdk";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandoffPreview, loadHandoffPreview, runHandoffText } from "../src/ui/HandoffPreview";

const context = { account: "recipient", org: "org", project: "project", workspace: "recipient/workspace" };
const id = { account: "recipient", org: "org", project: "project", handoffId: "accepted" };
const receipt = { preview: {
  handoffId: "accepted", orgId: "org", projectId: "project", version: 2, task: "Release notes",
  note: "Draft saved for review", decision: "What tone?", answer: "Keep it plain.",
  completedSteps: [{ id: "read", title: "Read the release checklist" }],
  nextStep: "Draft the note", evidenceCount: 1,
} };

// Keep one request ledger in the unit fixtures while matching the Host transport boundary.
function previewTransport(handler: (account: string, method: string, path: string) => unknown) {
  return { request: <T,>(method: string, hostPath: string, body?: unknown, init?: RequestInit): Promise<T> => {
    const prefix = `/api/v1/portal/${context.account}`;
    expect(hostPath.startsWith(`${prefix}/orgs/${context.org}/handoffs/`)).toBe(true);
    expect(method).toBe("GET");
    expect(body).toBeUndefined();
    expect(init).toEqual({ cache: "no-store" });
    return handler(context.account, method, hostPath.slice(prefix.length)) as Promise<T>;
  } };
}

const root = document.createElement("div");
afterEach(() => render(null, root));
it("shows only the recipient preview and hides it immediately when the project changes", async () => {
  const request = vi.fn(async () => receipt);
  let change: (() => void) | undefined;
  const mini = { context: { ...context }, on: (_: string, fn: () => void) => { change = fn; return () => {}; }, ...previewTransport(request), portal: { request: request as never } };
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Read the release checklist"));
  expect(root.textContent).toContain("Keep it plain.");
  expect(root.textContent).toContain("Draft the note");
  expect(root.textContent).toContain("Nothing is running.");
  expect(request.mock.calls).toEqual([["recipient", "GET", "/orgs/org/handoffs/accepted/continuation"]]);
  await act(async () => { mini.context.project = "another"; change?.(); });
  expect(root.textContent).not.toContain("Release notes");
  expect(root.textContent).toContain("active project changed");
  expect(request.mock.calls).toHaveLength(1);
});
it("reads the exact accepted handoff over authenticated HTTPS without using or storing a cached response", async () => {
  const origin = "https://mini.fixture.invalid";
  const agentHost = vi.fn(async (url: string, init?: RequestInit) => {
    const isAuthor = new Headers(init?.headers).get("Authorization") === "Bearer author-token";
    expect(url).toBe(`${origin}/api/v1/portal/${isAuthor ? "author" : "recipient"}/orgs/org/handoffs/accepted/continuation`);
    return isAuthor ? Response.json({ error: { code: "not_found", message: "Not the recipient" } }, { status: 404 })
      : accessRevoked ? Response.json({ error: { code: "forbidden", message: "Shared evidence is unavailable" } }, { status: 403 })
        : Response.json(receipt);
  });
  let accessRevoked = false;
  vi.stubGlobal("WebSocket", undefined);
  const show = async (account: string) => {
    const client = createMini({ fetch: agentHost, bridge: { parent: null, isTop: true, listen: () => () => {} } });
    await client.ready({ standalone: {
      hostUrl: origin, token: `${account}-token`,
      context: { ...context, account, workspace: `${account}/workspace` },
      view: { id: "handoff-preview", instance: `${account}-view`, slot: "pane" },
    } });
    await act(() => render(<HandoffPreview mini={client} params={{ ...id, account }} />, root));
  };
  try {
    await show("recipient");
    await vi.waitFor(() => expect(root.textContent).toContain("Keep it plain."));
    expect(root.textContent).toContain("Nothing is running.");
    expect(root.textContent).not.toContain("Start text-only step");
    await show("author");
    await vi.waitFor(() => expect(root.textContent).toContain("Not the recipient"));
    expect(root.textContent).not.toContain("Keep it plain.");

    accessRevoked = true;
    await show("recipient");
    await vi.waitFor(() => expect(root.textContent).toContain("Shared evidence is unavailable"));
    expect(root.textContent).toContain("Handoff preview unavailable");
    expect(root.textContent).not.toContain("Keep it plain.");
    expect(root.querySelector("textarea")).toBeNull();
    expect(agentHost.mock.calls).toEqual(["recipient", "author", "recipient"].map(account => [
      `${origin}/api/v1/portal/${account}/orgs/org/handoffs/accepted/continuation`,
      { method: "GET", cache: "no-store", headers: { Authorization: `Bearer ${account}-token`, "X-Mini-Instance": `${account}-view` }, body: undefined },
    ]));
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([true, false])("keeps handoff Retry focus local only when it was focused (%s)", async ownsFocus => {
  let finish!: (value: typeof receipt) => void;
  const held = new Promise<typeof receipt>(resolve => { finish = resolve; });
  const request = vi.fn().mockRejectedValueOnce(new Error("Saved preview read unavailable")).mockReturnValueOnce(held);
  const catalog = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { catalog } };
  const outside = document.body.appendChild(document.createElement("button"));
  document.body.append(root);
  try {
    await act(() => render(<HandoffPreview mini={mini as never} params={id} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Saved preview read unavailable"));
    const retry = need([...root.querySelectorAll("button")].find(el => el.textContent === "Check again"), "retry");
    const main = need(root.querySelector("main"), "handoff region");
    await act(() => {
      (ownsFocus ? retry : outside).focus();
      retry.click();
      retry.click();
    });
    expect(document.activeElement).toBe(ownsFocus ? main : outside);
    expect(main.querySelector('[role="status"]')?.textContent ?? "").toContain("Checking the accepted handoff…");
    expect(request.mock.calls).toEqual(Array.from({ length: 2 }, () => ["recipient", "GET", "/orgs/org/handoffs/accepted/continuation"]));
    outside.focus();
    await act(async () => { finish(receipt); await held; });
    await vi.waitFor(() => expect(root.textContent).toContain("Read the release checklist"));
    expect(root.textContent).not.toContain("Checking the accepted handoff…");
    expect(document.activeElement).toBe(outside);
    expect(catalog).not.toHaveBeenCalled();
  } finally {
    finish(receipt);
    await act(() => render(null, root));
    root.remove();
    outside.remove();
  }
});

it("will not ask Portal for a handoff from another account or accept a different receipt", async () => {
  const request = vi.fn(async () => ({ preview: { ...receipt.preview, handoffId: "another" } }));
  const mini = { context, ...previewTransport(request), portal: { request: request as never } };
  await expect(loadHandoffPreview(mini, { ...id, account: "sender" })).rejects.toThrow(/original project/);
  expect(request).not.toHaveBeenCalled();
  await expect(loadHandoffPreview(mini, id)).rejects.toThrow(/selected handoff/);
});

it("does not prepare a handoff step until its composed instruction is finished", async () => {
  const request = vi.fn(async (_account: string, method: string, _path: string, body?: { instruction: string }) =>
    method === "GET" ? receipt : { preparation: { successorId:"fixture-step", preparedAt:1, instruction:body?.instruction, state:"prepared" } });
  const run = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request: request as never }, model: { once: run } };
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
  const field = need(root.querySelector("textarea"), "instruction");
  const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles:true })); };
  const prepare = need([...root.querySelectorAll("button")].find(b => b.textContent === "Prepare next step"), "prepare");
  await act(() => type("Do not use this earlier draft"));
  await act(() => {
    field.dispatchEvent(new Event("compositionstart", { bubbles:true }));
    type("途中");
    prepare.click();
  });
  expect(request.mock.calls.filter((call) => call[1] === "POST")).toEqual([]);
  await act(() => {
    field.value = "承認されたメモを要約する";
    field.dispatchEvent(new Event("compositionend", { bubbles:true }));
  });
  await act(() => { prepare.click(); prepare.click(); });
  const writes = request.mock.calls.filter((call) => call[1] === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[3]?.instruction).toBe("承認されたメモを要約する");
  expect(run).not.toHaveBeenCalled();
});

it.each(["confirmed", "lost"] as const)("does not resurrect a discarded saved handoff instruction after a %s cancellation reply", async cancellation => {
  let saved: { successorId: string; preparedAt: number; instruction: string; state: "prepared" } | null = null;
  const request = vi.fn(async (_account: string, method: string, path: string, body?: { instruction: string }) => {
    if (method === "GET") return { ...receipt, preparation: saved };
    if (path.endsWith("/prepare") && body) {
      saved = { successorId: "successor", preparedAt: 1, instruction: body.instruction, state: "prepared" };
      throw new Error("The response was lost");
    }
    if (path.endsWith("/cancel")) {
      saved = null;
      if (cancellation === "lost") throw new Error("The cancellation response was lost");
      return { preparation: null, canceledSuccessorId: "successor" };
    }
    throw new Error("Unexpected write");
  });
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request: request as never }, model: { complete } };
  const push = async (label: string) => {
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent === label);
    expect(button, label).toBeDefined();
    await act(async () => { button?.click(); });
  };
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
  const input = root.querySelector("textarea");
  if (!input) throw new Error("No preparation field");
  const type = (text: string) => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => type("Earlier instruction."));
  const prepare = need([...root.querySelectorAll("button")].find((b) => b.textContent === "Prepare next step"), "prepare");
  await act(() => { type("  Summarize the approved notes.  "); prepare.click(); prepare.click(); });
  expect(request.mock.calls.find((call) => call[1] === "POST")?.[3]?.instruction).toBe("Summarize the approved notes.");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm"));
  expect(request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(1);
  await push("Check Portal");
  await vi.waitFor(() => expect(root.textContent).toContain("Prepared next step"));
  expect(root.textContent).toContain("Summarize the approved notes.");
  expect(root.textContent).toContain("Nothing has started.");
  expect(request.mock.calls.filter((c) => c[1] === "POST")).toHaveLength(1);
  await push("Discard preparation");
  if (cancellation === "lost") {
    await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm"));
    const before = request.mock.calls.length;
    await push("Check Portal");
    expect(request.mock.calls.slice(before)).toEqual([["recipient", "GET", "/orgs/org/handoffs/accepted/continuation"]]);
  }
  const fresh = await vi.waitFor(() => need(root.querySelector("textarea"), "new step field"));
  expect(fresh.value, "the explicitly discarded instruction must not return as an unsent draft").toBe("");
  expect([...root.querySelectorAll("button")].find(button => button.textContent === "Prepare next step")?.disabled).toBe(true);
  expect(complete).not.toHaveBeenCalled();
  expect(request.mock.calls.filter((c) => c[1] === "POST").map((c) => c[2])).toEqual([
    "/orgs/org/handoffs/accepted/continuation/prepare", "/orgs/org/handoffs/accepted/continuation/cancel",
  ]);
});

it.each(["different", "same"] as const)("keeps the private handoff draft separate from the %s step saved in another view", async (kind) => {
  const other = { successorId: "other-view", preparedAt: 1, instruction: "Another view's prepared instruction.", state: "prepared" };
  let saved: typeof other | null = null;
  const request = vi.fn(async (_account: string, method: string, path: string, body?: { successorId?: string }) => {
    if (method === "GET") return { ...receipt, preparation: saved };
    if (path.endsWith("/prepare")) { saved = other; throw Error("Another view prepared a step."); }
    if (path.endsWith("/cancel") && body?.successorId === other.successorId) {
      saved = null;
      return { preparation: null, canceledSuccessorId: other.successorId };
    }
    throw Error("Unexpected write");
  });
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { complete } };
  const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => render(<HandoffPreview mini={mini as never} params={id} />, root));
  const field = await vi.waitFor(() => need(root.querySelector("textarea"), "instruction"));
  const mine = kind === "same" ? other.instruction : "  My distinct local instruction.\nAnother line.  ";
  await act(() => { field.value = mine; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => button("Prepare next step").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Portal did not confirm"));
  await act(async () => button("Check Portal").click());
  await vi.waitFor(() => expect(root.textContent).toContain(other.instruction));
  const local = root.querySelector<HTMLTextAreaElement>('[aria-label="Your instruction (different from the saved step)"]');
  if (kind === "different") {
    expect(local?.value).toBe(mine);
    expect(local?.readOnly).toBe(true);
    expect(root.textContent).toContain(other.instruction);
  } else expect(local).toBeNull();
  expect(request.mock.calls.map(([, method]) => method)).toEqual(["GET", "POST", "GET"]);
  expect(button("Discard preparation").disabled).toBe(false);
  await act(async () => button("Discard preparation").click());
  await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")?.value).toBe(kind === "same" ? "" : mine));
  expect(root.querySelector('[aria-label="Your instruction (different from the saved step)"]')).toBeNull();
  expect(request.mock.calls.map(([, method, path]) => [method, path.split("/").at(-1)])).toEqual([
    ["GET", "continuation"], ["POST", "prepare"], ["GET", "continuation"], ["POST", "cancel"],
  ]);
  expect(complete).not.toHaveBeenCalled();
});

const preparation = { successorId: "successor", preparedAt: 1, instruction: "Draft one short paragraph.", state: "prepared" as const };

it("does not repeat an unconfirmed handoff preparation before the recovery controls paint", async () => {
  let writes = 0;
  const instruction = "Draft the confirmed fixture next step.";
  const request = vi.fn(async (_account: string, method: string, path: string) => {
    if (method === "GET") return receipt;
    if (!path.endsWith("/prepare")) throw new Error("Unexpected write");
    if (++writes === 1) throw new Error("Lost reply");
    return { preparation: { ...preparation, instruction } };
  });
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { complete } };
  const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => render(<HandoffPreview mini={mini as never} params={id} />, root));
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
  const field = need(root.querySelector("textarea"), "instruction");
  await act(() => { field.value = instruction; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const stale = button("Prepare next step");
  await act(async () => {
    stale.click();
    // Let the mocked reply reject while retaining the originally rendered controls.
    for (let i = 0; i < 6; i++) await Promise.resolve();
    stale.click();
  });
  expect(writes).toBe(1);
  expect(root.textContent).toContain("Portal did not confirm");
  await act(async () => button("Check Portal").click());
  await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")?.value).toBe(instruction));
  expect(writes).toBe(1);
  await act(async () => button("Prepare next step").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Prepared next step"));
  expect(writes).toBe(2);
  expect(complete).not.toHaveBeenCalled();
});

it("calls exactly one named model with no tools after the start receipt and shows the saved reply", async () => {
  const request = vi.fn(async (_account: string, method: string, path: string, body?: { dispatchId: string; output?: string }) => {
    if (method === "GET") return { ...receipt, preparation };
    if (path.endsWith("/start") && body) return { dispatch: { successorId: preparation.successorId, dispatchId: body.dispatchId, instruction: preparation.instruction } };
    return { preparation: { ...preparation, state: "completed", output: body?.output } };
  });
  const complete = vi.fn(async function* (_request: unknown) {
    yield { type: "text", text: "A drafted paragraph." };
    yield { type: "done", stopReason: "stop" };
  });
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request: request as never },
    model: { catalog: async () => ({ textOnlyOnce: true, models: [{ id: "text-model", provider: "local", name: "Text model", kind: "openai_compatible" }, { id: "text-model", provider: "selected", name: "Text model", kind: "ollama" }, { id: "coding", provider: "agent", kind: "local_agent" }] }), complete } };
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  await vi.waitFor(() => expect(button("Choose model for this step")).toBeDefined());
  await act(async () => { button("Choose model for this step")?.click(); });
  await vi.waitFor(() => expect(root.querySelector("select")).not.toBeNull());
  const picker = root.querySelector("select");
  if (!picker) throw new Error("Missing model picker");
  expect(picker.textContent).not.toContain("coding");
  await act(async () => { picker.value = "0"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  const start = button("Start text-only step");
  await act(() => {
    picker.value = "1";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    start?.click();
    start?.click();
  });
  await vi.waitFor(() => expect(root.textContent).toContain("A drafted paragraph."));
  expect(complete).toHaveBeenCalledTimes(1);
  expect(complete.mock.calls[0]?.[0]).toMatchObject({ provider: "selected", model: "text-model", tools: [], textOnly: true });
  expect(request.mock.calls.filter((c) => c[1] === "POST").map((c) => c[2])).toEqual([
    "/orgs/org/handoffs/accepted/continuation/start", "/orgs/org/handoffs/accepted/continuation/finish",
  ]);
  expect(button("Start text-only step")).toBeUndefined();
});

it.each(["start", "finish"] as const)("does not claim a handoff step never started while its %s reply is pending or lost", async missing => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let admitted = false;
  const handoff = "/orgs/org/handoffs/accepted/continuation";
  const request = vi.fn(async (_account: string, method: string, path: string, body?: { dispatchId: string }) => {
    if (path === handoff && method === "GET") return { ...receipt, preparation: admitted ? { ...preparation, state: "unconfirmed" } : preparation };
    if (path === `${handoff}/start` && method === "POST" && body) {
      admitted = true;
      if (missing === "start") { await gate; throw Error("Fixture start reply lost"); }
      return { dispatch: { successorId: preparation.successorId, dispatchId: body.dispatchId, instruction: preparation.instruction } };
    }
    if (path === `${handoff}/finish` && method === "POST" && missing === "finish") {
      await gate; throw Error("Fixture finish reply lost");
    }
    throw Error("Unexpected fixture request");
  });
  const complete = vi.fn(async function* () {
    yield { type: "text", text: "Fixture result" };
    yield { type: "done", stopReason: "stop" };
  });
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { complete, catalog: async () => ({
    textOnlyOnce: true, models: [{ id: "fixture", provider: "fixture", kind: "openai_compatible" }],
  }) } };
  const click = async (label: string) => {
    const button = await vi.waitFor(() => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label));
    await act(() => button.click());
  };
  try {
    await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Saved in Portal. Nothing has started."));
    await click("Choose model for this step");
    const picker = await vi.waitFor(() => need(root.querySelector("select"), "model picker"));
    await act(() => { picker.value = "0"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await click("Start text-only step");
    await vi.waitFor(() => expect(request.mock.calls.some(([, , path]) => path === `${handoff}/${missing}`)).toBe(true));
    expect(root.textContent).toContain("Waiting for the start or result to be confirmed.");
    expect(root.textContent).not.toMatch(/Nothing is running|Nothing has started/);
    await act(async () => { release(); await gate; });
    await vi.waitFor(() => expect(root.textContent).toContain("The start or result wasn't confirmed."));
    expect(root.textContent).toContain("The outcome of this start is unconfirmed.");
    expect(root.textContent).not.toMatch(/Nothing is running|Nothing has started/);
    const before = request.mock.calls.length;
    await click("Check Portal");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal has one start receipt and no saved result."));
    expect(request.mock.calls.slice(before)).toEqual([["recipient", "GET", handoff]]);
    expect(complete).toHaveBeenCalledTimes(missing === "start" ? 0 : 1);
  } finally { release(); }
});

it("does not call the model after a lost start receipt or act on model tool requests", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("Lost start acknowledgment"));
  const complete = vi.fn(async function* () { yield { type: "tool_use", name: "not allowed", input: {} }; });
  const mini = { context, portal: { request: request as never }, model: { complete } };
  const data = { preview: receipt.preview, preparation };
  await expect(runHandoffText(mini as never, id, data, { id: "text", provider: "test" })).rejects.toThrow(/acknowledgment/);
  expect(complete).not.toHaveBeenCalled();
  request.mockImplementationOnce(async (_a: string, _m: string, _p: string, body: { dispatchId: string }) => ({
    dispatch: { successorId: preparation.successorId, dispatchId: body.dispatchId, instruction: preparation.instruction },
  }));
  await expect(runHandoffText(mini as never, id, data, { id: "text", provider: "test" })).rejects.toThrow(/confirmed text/);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.every((c) => String(c[2]).endsWith("/start"))).toBe(true);
});

it.each(["start acknowledgment", "model result"] as const)(
  "ignores a held %s after leaving and returning to the original handoff scope", async (held) => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let dispatched = false;
  const request = vi.fn(async (_account: string, method: string, path: string, body?: { dispatchId: string; output?: string }) => {
    if (method === "GET") return { ...receipt, preparation: dispatched ? { ...preparation, state: "unconfirmed" } : preparation };
    if (path.endsWith("/start") && body) {
      dispatched = true; // Portal recorded the start, but its acknowledgment is held.
      if (held === "start acknowledgment") await gate;
      return { dispatch: { successorId: preparation.successorId, dispatchId: body.dispatchId, instruction: preparation.instruction } };
    }
    return { preparation: { ...preparation, state: "completed", output: body?.output } };
  });
  const complete = vi.fn(async function* () {
    if (held === "model result") await gate;
    yield { type: "text", text: "Old view result." };
    yield { type: "done", stopReason: "stop" };
  });
  let contextChanged: (() => void) | undefined;
  const mini = { context: { ...context }, on: (_: string, fn: () => void) => { contextChanged = fn; return () => {}; },
    ...previewTransport(request), portal: { request: request as never },
    model: { catalog: async () => ({ textOnlyOnce: true, models: [{ id: "local-model", provider: "local", kind: "openai_compatible" }] }), complete } };
  const push = async (label: string) => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === label);
    expect(button, label).toBeDefined();
    await act(async () => { button?.click(); });
  };
  try {
    await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
    await vi.waitFor(() => expect(root.textContent).toContain("Prepared next step"));
    await push("Choose model for this step");
    const picker = root.querySelector("select");
    expect(picker).not.toBeNull();
    await act(async () => { need(picker, "picker").value = "0"; picker?.dispatchEvent(new Event("change", { bubbles: true })); });
    await push("Start text-only step");
    await vi.waitFor(() => expect(dispatched).toBe(true));
    const expectedCalls = held === "model result" ? 1 : 0;
    await vi.waitFor(() => expect(complete).toHaveBeenCalledTimes(expectedCalls));
    await act(async () => {
      mini.context = { ...context, account: "other", workspace: "other/workspace" };
      contextChanged?.();
      mini.context = { ...context };
      contextChanged?.();
    });
    await act(async () => release());
    expect(complete).toHaveBeenCalledTimes(expectedCalls);
    expect(root.textContent).toContain("active project changed");
    expect(root.textContent).not.toContain("Old view result.");
    await push("Check again");
    await vi.waitFor(() => expect(root.textContent).toContain("Portal has one start receipt and no saved result"));
    expect(request.mock.calls.filter(([, m]) => m === "POST").map(([, , p]) => p)).toEqual([
      "/orgs/org/handoffs/accepted/continuation/start",
    ]);
  } finally { release(); }
});

it("checks for either a saved result or an unconfirmed start on an older Portal without offering closure", async () => {
  let result: string | undefined;
  const request = vi.fn(async (_a: string, method: string) => {
    expect(method).toBe("GET");
    return { ...receipt, preparation: { ...preparation, state: result ? "completed" : "unconfirmed", output: result } };
  });
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request: request as never } };
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(button("Check for saved result")).toBeDefined());
  expect(button("Review closing this attempt")).toBeUndefined();
  result = "Another recipient view saved this result.";
  await act(async () => { button("Check for saved result")?.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain(result));
  expect(request.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET"]);
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it("keeps an unconfirmed handoff open when Keep checking beats a stale Close", async () => {
  const closedAttempt = { successorId: "successor", state: "closed_unconfirmed", startedAt: 1, closedAt: 2 };
  let isClosed = false;
  const request = vi.fn(async (_account: string, method: string, path: string, _body?: object) => {
    if (method === "GET") return { ...receipt, supportsCloseUnconfirmed: true,
      preparation: isClosed ? null : { ...preparation, state: "unconfirmed" }, closedAttempt: isClosed ? closedAttempt : null,
    };
    if (!path.endsWith("/close")) throw new Error("Unexpected action");
    isClosed = true;
    return { closedAttempt };
  });
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request } };
  const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => render(<HandoffPreview mini={mini as never} params={id} />, root));
  await vi.waitFor(() => expect(root.textContent).toContain("Review closing this attempt"));
  await act(() => button("Review closing this attempt").click());
  await act(() => {
    const stale = button("Close attempt without a result");
    button("Keep checking").click();
    stale.click();
  });
  const writes = () => request.mock.calls.filter(([, method]) => method === "POST");
  expect(writes()).toEqual([]);
  expect(root.textContent).toContain("Check for saved result");
  await act(() => button("Review closing this attempt").click());
  await act(() => {
    const close = button("Close attempt without a result");
    close.click(); close.click();
  });
  await vi.waitFor(() => expect(root.textContent).toContain("Previous attempt closed without a saved result"));
  expect(writes()).toEqual([["recipient", "POST", "/orgs/org/handoffs/accepted/continuation/close", { version: 2, successorId: "successor" }]]);
});

it("requires a fresh model choice after discarding and preparing a different handoff step", async () => {
  const request = vi.fn(async (_account: string, method: string, path: string) => {
    if (method === "GET") return { ...receipt, preparation };
    if (path.endsWith("/cancel")) return { preparation: null, canceledSuccessorId: preparation.successorId };
    if (path.endsWith("/prepare")) return { preparation: { ...preparation, successorId: "second", instruction: "Summarize the checklist." } };
    throw new Error("Unexpected dispatch");
  });
  const catalog = vi.fn(async () => ({ textOnlyOnce: true, models: [{ id: "text", provider: "scripted", kind: "ollama" }] }));
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { catalog, complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(button("Choose model for this step")).toBeDefined());
  await act(async () => { button("Choose model for this step")?.click(); });
  const picker = need(root.querySelector("select"), "picker");
  await act(() => { picker.value = "0"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Start text-only step")?.disabled).toBe(false);
  await act(async () => { button("Discard preparation")?.click(); });
  const field = need(root.querySelector("textarea"), "next instruction");
  await act(() => { field.value = "Summarize the checklist."; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Prepare next step")?.click(); });
  expect(root.textContent).toContain("Summarize the checklist.");
  expect(button("Start text-only step")).toBeUndefined();
  await act(async () => { button("Choose model for this step")?.click(); });
  expect(button("Start text-only step")?.disabled).toBe(true);
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(complete).not.toHaveBeenCalled();
  expect(request.mock.calls.filter((c) => c[1] === "POST").map((c) => c[2])).toEqual([
    "/orgs/org/handoffs/accepted/continuation/cancel", "/orgs/org/handoffs/accepted/continuation/prepare",
  ]);
});

it("does not reuse the model choice when another accepted handoff opens in the same pane", async () => {
  const request = vi.fn(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    return path.includes("/second/") ? {
      preview: { ...receipt.preview, handoffId: "second", task: "Review launch checklist" },
      preparation: { ...preparation, successorId: "second-step" },
    } : { ...receipt, preparation };
  });
  const catalog = vi.fn(async () => ({ textOnlyOnce: true, models: [{ id: "text", provider: "scripted", kind: "ollama" }] }));
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { catalog, complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(button("Choose model for this step")).toBeDefined());
  await act(async () => { button("Choose model for this step")?.click(); });
  const picker = need(root.querySelector("select"), "picker");
  await act(() => { picker.value = "0"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Start text-only step")?.disabled).toBe(false);
  await act(async () => { render(<HandoffPreview mini={mini as never} params={{ ...id, handoffId: "second" }} />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Review launch checklist"));
  expect(button("Start text-only step")).toBeUndefined();
  await act(async () => { button("Choose model for this step")?.click(); });
  expect(button("Start text-only step")?.disabled).toBe(true);
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(complete).not.toHaveBeenCalled();
  expect(request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
});

it("keeps unsaved instructions when checking an unconfirmed preparation finds no saved step", async () => {
  const request = vi.fn(async (_account: string, method: string) => {
    if (method === "GET") return receipt;
    throw new Error("Preparation was not confirmed");
  });
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
  const field = need(root.querySelector("textarea"), "next instruction");
  await act(() => { field.value = "Keep these words for retry."; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Prepare next step")?.click(); });
  expect(root.textContent).toContain("Portal did not confirm");
  await act(async () => { button("Check Portal")?.click(); });
  await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")?.value).toBe("Keep these words for retry."));
  expect(button("Prepare next step")?.disabled).toBe(false);
  expect(request.mock.calls.map((c) => c[1])).toEqual(["GET", "POST", "GET"]);
  expect(complete).not.toHaveBeenCalled();
});

it.each(["retry", "leave project"] as const)("keeps the exact private handoff instruction copyable during a failed check (%s)", async (next) => {
  let reads = 0;
  let failRead!: (reason: Error) => void;
  const heldRead = new Promise<never>((_resolve, reject) => { failRead = reject; });
  const request = vi.fn(async (_account: string, method: string) => {
    if (method !== "GET") throw new Error("Preparation response was lost");
    if (++reads === 2) return heldRead;
    return receipt;
  });
  let contextChanged: (() => void) | undefined;
  const complete = vi.fn();
  const mini = { context: { ...context }, on: (_: string, listener: () => void) => {
    contextChanged = listener;
    return () => {};
  }, ...previewTransport(request), portal: { request }, model: { complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const exact = "  Keep my exact words.\nIncluding the next line.  ";
  const recoverable = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Your instruction (preparation unconfirmed)"]');
  await act(() => render(<HandoffPreview mini={mini as never} params={id} />, root));
  const field = await vi.waitFor(() => need(root.querySelector("textarea"), "instruction"));
  await act(() => { field.value = exact; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => need(button("Prepare next step"), "Prepare").click());
  await act(() => need(button("Check Portal"), "read-only Check Portal").click());
  expect(recoverable()?.value).toBe(exact);
  expect(recoverable()?.readOnly).toBe(true);
  await act(async () => failRead(new Error("Fixture Portal unavailable")));
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture Portal unavailable"));
  expect(recoverable()?.value).toBe(exact);
  expect(button("Prepare next step")).toBeUndefined();
  expect(request.mock.calls.map(c => c[1])).toEqual(["GET", "POST", "GET"]);

  if (next === "retry") {
    await act(async () => need(button("Check again"), "same handoff retry").click());
    await vi.waitFor(() => expect(root.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")?.value).toBe(exact));
    expect(recoverable()).toBeNull();
    expect(root.querySelector("textarea")?.readOnly).toBe(false);
    expect(request.mock.calls.map(c => c[1])).toEqual(["GET", "POST", "GET", "GET"]);
  } else {
    await act(() => { mini.context.project = "another"; contextChanged?.(); });
    expect(root.querySelector("textarea")).toBeNull();
    expect(root.textContent).not.toContain("Keep my exact words.");
    expect(request.mock.calls).toHaveLength(3);
  }
  expect(complete).not.toHaveBeenCalled();
});

it("does not reload or lose the selected model when the same handoff reference is refreshed", async () => {
  const request = vi.fn(async () => ({ ...receipt, preparation }));
  const catalog = vi.fn(async () => ({ textOnlyOnce: true, models: [{ id: "text", provider: "scripted", kind: "ollama" }] }));
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { catalog, complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  const show = (params: typeof id) => act(async () => { render(<HandoffPreview mini={mini as never} params={params} />, root); });
  await show(id);
  await vi.waitFor(() => expect(button("Choose model for this step")).toBeDefined());
  await act(async () => { button("Choose model for this step")?.click(); });
  const picker = need(root.querySelector("select"), "picker");
  await act(() => { picker.value = "0"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(button("Start text-only step")?.disabled).toBe(false);
  await show({ ...id });
  expect(request).toHaveBeenCalledTimes(1);
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(button("Start text-only step")?.disabled).toBe(false);
  expect(complete).not.toHaveBeenCalled();
});

it("lets a new handoff choose a model while the previous handoff is still loading choices", async () => {
  const request = vi.fn(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected write");
    return path.includes("/second/") ? {
      preview: { ...receipt.preview, handoffId: "second", task: "Review launch checklist" },
      preparation: { ...preparation, successorId: "second-step" },
    } : { ...receipt, preparation };
  });
  const choices = (provider: string) => ({ textOnlyOnce: true, models: [{ id: "text", provider, kind: "ollama" }] });
  let finishFirst!: (value: ReturnType<typeof choices>) => void;
  const first = new Promise<ReturnType<typeof choices>>((resolve) => { finishFirst = resolve; });
  const catalog = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(choices("current-provider"));
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { catalog, complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  const show = (params: typeof id) => act(async () => { render(<HandoffPreview mini={mini as never} params={params} />, root); });
  await show(id);
  await vi.waitFor(() => expect(button("Choose model for this step")).toBeDefined());
  await act(() => { button("Choose model for this step")?.click(); });
  expect(catalog).toHaveBeenCalledTimes(1);
  await show({ ...id, handoffId: "second" });
  await vi.waitFor(() => expect(root.textContent).toContain("Review launch checklist"));
  expect(button("Choose model for this step")?.disabled).toBe(false);
  await act(async () => { button("Choose model for this step")?.click(); });
  await act(async () => { finishFirst(choices("old-provider")); await first; });
  expect(root.querySelector("select")?.textContent).toContain("current-provider");
  expect(root.querySelector("select")?.textContent).not.toContain("old-provider");
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(complete).not.toHaveBeenCalled();
  expect(request.mock.calls.map((c) => c[1])).toEqual(["GET", "GET"]);
});

it("can check again for models after an empty handoff catalogue without starting work", async () => {
  const request = vi.fn(async () => ({ ...receipt, preparation }));
  const catalog = vi.fn().mockResolvedValueOnce({ textOnlyOnce: true, models: [] })
    .mockResolvedValueOnce({ textOnlyOnce: true, models: [{ id: "text", provider: "ready", kind: "ollama" }] });
  const complete = vi.fn();
  const mini = { context, on: () => () => {}, ...previewTransport(request), portal: { request }, model: { catalog, complete } };
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  await act(async () => { render(<HandoffPreview mini={mini as never} params={id} />, root); });
  await vi.waitFor(() => expect(button("Choose model for this step")).toBeDefined());
  await act(async () => { button("Choose model for this step")?.click(); });
  expect(root.textContent).toContain("No model is available");
  const retry = need(button("Check models again"), "catalogue retry");
  await act(async () => { retry.click(); retry.click(); });
  expect(root.querySelector("select")?.textContent).toContain("ready");
  expect(button("Start text-only step")?.disabled).toBe(true);
  expect(catalog).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledTimes(1);
  expect(complete).not.toHaveBeenCalled();
});

describe("the saved Portal record", () => {
  const at = Date.UTC(2030, 0, 1, 9);
  const completed = { ...preparation, preparedAt: at + 60_000, startedAt: at + 70_000, finishedAt: at + 80_000,
    state: "completed", output: "Saved fictional handoff result." };
  const previous = { successorId: "previous-step", state: "closed_unconfirmed", startedAt: at, closedAt: at + 12_000 };
  const recorded = { ...receipt, preparation: completed, supportsCloseUnconfirmed: true, closedAttempt: previous };
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Portal record");
  const group = (name: string) => root.querySelector(`[aria-label="${name}"]`);
  const dates = (name: string) => [...(group(name)?.querySelectorAll("time") ?? [])].map(time => time.getAttribute("datetime"));
  const iso = (...ms: number[]) => ms.map(value => new Date(value).toISOString());
  const readCalls = (...handoffs: string[]) => handoffs.map(handoffId => ["recipient", "GET", `/orgs/org/handoffs/${handoffId}/continuation`]);
  function fixture(read: (path: string) => unknown = () => recorded) {
    const request = vi.fn(async (_account: string, method: string, path: string) => {
      if (method !== "GET") throw new Error("Only fixture reads are allowed");
      return read(path);
    });
    const catalog = vi.fn(), complete = vi.fn();
    let changed: (() => void) | undefined;
    const mini = { context: { ...context }, ...previewTransport(request), portal: { request }, model: { catalog, complete },
      on: (_event: string, fn: () => void) => { changed = fn; return () => { if (changed === fn) changed = undefined; }; } };
    const show = async (params = id, wait = true) => {
      await act(async () => { render(<HandoffPreview mini={mini as never} params={params} />, root); });
      if (wait) await vi.waitFor(() => expect(root.textContent).toContain(receipt.preview.task));
    };
    const open = () => act(() => need(button(), "Portal record disclosure").click());
    return { mini, request, show, open, changed: () => changed?.(), catalog, complete };
  }

  it("shows the exact current result and the separate prior closure when the handoff reopens", async () => {
    const { show, open, request, catalog, complete } = fixture();
    await show();
    expect(button()?.getAttribute("aria-expanded")).toBe("false");
    expect(group("Current step")).toBeNull();
    await open();
    expect(button()?.getAttribute("aria-expanded")).toBe("true");
    expect(group("Current step")?.textContent).toContain("Start receipt recorded");
    expect(group("Current step")?.textContent).toContain("Result saved");
    expect(dates("Current step")).toEqual(iso(completed.preparedAt, completed.startedAt, completed.finishedAt));
    expect(dates("Most recent closed attempt")).toEqual(iso(previous.startedAt, previous.closedAt));
    expect(group("Most recent closed attempt")?.textContent).toContain("Closed without a saved result");
    expect(root.textContent).toContain("A start receipt does not confirm the model ran.");
    expect(request.mock.calls).toEqual(readCalls("accepted"));
    await act(() => render(null, root));
    await show();
    expect(button()?.getAttribute("aria-expanded")).toBe("false");
    await open();
    expect(dates("Current step")).toEqual(iso(completed.preparedAt, completed.startedAt, completed.finishedAt));
    expect(dates("Most recent closed attempt")).toEqual(iso(previous.startedAt, previous.closedAt));
    expect(request.mock.calls).toEqual(readCalls("accepted", "accepted"));
    expect(catalog).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it("keeps legacy times unconfirmed and never paints an unconfirmed result as saved", async () => {
    const { show, open, request } = fixture(path => path.includes("/legacy/")
      ? { preview: { ...receipt.preview, handoffId: "legacy" },
        preparation: { ...completed, startedAt: undefined, finishedAt: undefined }, closedAttempt: previous }
      : { ...receipt, preparation: { ...completed, state: "unconfirmed", finishedAt: null, output: null } });
    await show({ ...id, handoffId: "legacy" });
    await open();
    expect(group("Current step")?.textContent).toContain("Result saved");
    expect(dates("Current step")).toEqual(iso(completed.preparedAt));
    expect(group("Current step")?.textContent).toContain("Time not confirmed");
    expect(group("Most recent closed attempt")).toBeNull();
    await show();
    expect(button()?.getAttribute("aria-expanded")).toBe("false");
    await open();
    expect(dates("Current step")).toEqual(iso(completed.preparedAt, completed.startedAt));
    expect(group("Current step")?.textContent).not.toContain("Result saved");
    expect(request.mock.calls).toEqual(readCalls("legacy", "accepted"));
  });

  it.each([
    { example: "finish before the start", data: { ...receipt, preparation: { ...completed, finishedAt: at } }, section: "Current step" },
    { example: "start on a merely prepared step", data: { ...receipt, preparation: { ...completed, state: "prepared", finishedAt: null, output: null } }, section: "Current step" },
    { example: "non-displayable timestamp", data: { ...receipt, preparation: { ...completed, startedAt: 8_700_000_000_000_000, finishedAt: null } }, section: "Current step" },
    { example: "closure before its start", data: { ...recorded, closedAttempt: { ...previous, closedAt: at - 1 } }, section: "Most recent closed attempt" },
    { example: "previous closure after the new preparation", data: { ...recorded, closedAttempt: { ...previous, closedAt: at + 65_000 } }, section: "Current step" },
  ])("does not display inconsistent dates: $example", async ({ data, section }) => {
    const { show, open, request } = fixture(() => data);
    await show();
    await open();
    expect(dates(section)).toEqual([]);
    expect(group(section)?.textContent).toContain("Recorded times could not be confirmed.");
    expect(request.mock.calls).toEqual(readCalls("accepted"));
  });

  it("does not let a held record fill a replacement handoff or appear after leaving its project", async () => {
    let finish!: (value: typeof recorded) => void;
    const held = new Promise<typeof recorded>(resolve => { finish = resolve; });
    const next = { ...receipt, preview: { ...receipt.preview, handoffId: "another" }, preparation: { ...completed, preparedAt: at + 92_000,
      startedAt: null, finishedAt: null, state: "prepared", output: null } };
    const { show, open, mini, changed, request } = fixture(path => path.includes("/another/") ? next : held);
    try {
      await show(id, false);
      await show({ ...id, handoffId: "another" });
      await open();
      await act(async () => { finish(recorded); await held; });
      expect(dates("Current step")).toEqual(iso(next.preparation.preparedAt));
      expect(group("Most recent closed attempt")).toBeNull();
      expect(root.textContent).not.toContain(completed.output);
      await act(() => { mini.context.project = "other-project"; changed(); });
      expect(button()).toBeUndefined();
      expect(root.querySelector("time")).toBeNull();
      expect(request.mock.calls).toEqual(readCalls("accepted", "another"));
    } finally { finish(recorded); }
  });

  it("can review the previous closure without changing an unsent instruction", async () => {
    const { show, open, request, complete } = fixture(() => ({ ...recorded, preparation: null }));
    await show();
    const field = need(root.querySelector("textarea"), "next instruction");
    await act(() => {
      field.value = "Private unsent fixture words.";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await open();
    expect(dates("Most recent closed attempt")).toEqual(iso(previous.startedAt, previous.closedAt));
    expect(root.querySelector("textarea")?.value).toBe("Private unsent fixture words.");
    expect(request.mock.calls).toEqual(readCalls("accepted"));
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("checking the selected handoff result", () => {
  const pending = { ...preparation, state: "unconfirmed", startedAt: 2 };
  const stepB = { ...preparation, successorId: "another-step", preparedAt: 5, instruction: "Review the other outline.",
    state: "completed", startedAt: 6, finishedAt: 7, output: "Separate saved answer from B." };
  const closedA = { successorId: pending.successorId, state: "closed_unconfirmed", startedAt: 2, closedAt: 4 };
  const initial = { ...receipt, preparation: pending, supportsCloseUnconfirmed: true };
  const replacement = { ...initial, preparation: stepB, closedAttempt: closedA };
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const click = (name: string) => act(() => need(button(name), name).click());
  const text = (value: string) => vi.waitFor(() => expect(root.textContent).toContain(value));
  const calls = (...ids: string[]) => ids.map(handoffId => ["recipient", "GET", `/orgs/org/handoffs/${handoffId}/continuation`]);
  function fixture() {
    const request = vi.fn(async (_account: string, method: string, _path: string): Promise<unknown> => {
      if (method === "GET") return initial;
      throw new Error("A fixture result check cannot write");
    });
    const catalog = vi.fn(), complete = vi.fn();
    let contextChange: (() => void) | undefined;
    const mini = { context: { ...context }, ...previewTransport(request), portal: { request }, model: { catalog, complete },
      on: (_event: string, fn: () => void) => { contextChange = fn; return () => { if (contextChange === fn) contextChange = undefined; }; } };
    const show = (params = id) => act(async () => { render(<HandoffPreview mini={mini as never} params={params} />, root); });
    return { request, catalog, complete, mini, show, changed: () => contextChange?.() };
  }
  function readOnlyOutcome() {
    for (const name of ["Check for saved result", "Choose model for this step", "Start text-only step", "Discard preparation",
      "Review closing this attempt", "Close attempt without a result", "Prepare next step", "Prepare separate step"]) {
      expect(button(name), name).toBeUndefined();
    }
    expect(root.querySelector("textarea, select")).toBeNull();
  }

  it("reports A's confirmed closure but doesn't disclose a same-handoff replacement B until deliberate reload", async () => {
    const { request, catalog, complete, show } = fixture();
    request.mockResolvedValueOnce(initial).mockResolvedValueOnce(replacement).mockResolvedValueOnce(replacement);
    await show();
    await text("Portal has one start receipt");
    await click("Review closing this attempt");
    const oldCheck = need(button("Check for saved result"), "check A");
    const oldClose = need(button("Close attempt without a result"), "close A");
    await act(() => { oldCheck.click(); oldCheck.click(); oldClose.click(); });
    await text("Portal confirmed the selected attempt closed without a saved result.");
    expect(root.textContent).not.toContain(stepB.instruction);
    expect(root.textContent).not.toContain(stepB.output);
    readOnlyOutcome();
    expect(request.mock.calls).toEqual(calls("accepted", "accepted"));
    await act(() => { const reload = need(button("Reload handoff"), "separate reload"); reload.click(); reload.click(); });
    await text(stepB.output);
    expect(root.textContent).toContain(stepB.instruction);
    expect(request.mock.calls).toEqual(calls("accepted", "accepted", "accepted"));
    expect(catalog).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it.each([
    { case: "another result with no exact closure", data: { ...replacement, closedAttempt: { ...closedA, successorId: "wrong-closure" } } },
    { case: "a closure for a different handoff version", data: { ...replacement, preview: { ...receipt.preview, version: 3 } } },
    { case: "a closure with contradictory evidence", data: { ...replacement, closedAttempt: { ...closedA, startedAt: 3 } } },
    { case: "no selected or closed record", data: { ...initial, preparation: null } },
    { case: "the same id regressed to prepared", data: { ...initial, preparation: { ...pending, state: "prepared", startedAt: null } } },
    { case: "the same id returned a different instruction", data: { ...initial, preparation: { ...stepB, successorId: pending.successorId, preparedAt: pending.preparedAt } } },
  ])("keeps controls inert when Portal returns $case", async ({ data }) => {
    const { request, catalog, complete, show } = fixture();
    request.mockResolvedValueOnce(initial).mockResolvedValueOnce(data);
    await show();
    await text("Portal has one start receipt");
    await click("Check for saved result");
    await text("Mini could not confirm the selected attempt.");
    expect(root.textContent).not.toContain("Portal confirmed the selected attempt closed");
    expect(root.textContent).not.toContain(stepB.output);
    readOnlyOutcome();
    expect(button("Reload handoff")).toBeDefined();
    expect(request.mock.calls).toEqual(calls("accepted", "accepted"));
    expect(catalog).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(["unconfirmed", "closed"] as const)("does not allow the same %s attempt to become actionable on reload", async result => {
    const regressed = { ...initial, preparation: { ...pending, state: "prepared", startedAt: null } };
    const staleCompleted = { ...initial, preparation: { ...pending, state: "completed", finishedAt: 3, output: "Do not reopen closed A." } };
    const { request, catalog, complete, show } = fixture();
    request.mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(result === "closed" ? replacement : regressed)
      .mockResolvedValueOnce(result === "closed" ? staleCompleted : regressed);
    await show();
    await text("Portal has one start receipt");
    await click("Check for saved result");
    await text(result === "closed" ? "Portal confirmed the selected attempt closed" : "Mini could not confirm the selected attempt.");
    await click("Reload handoff");
    await text("Mini could not confirm the current handoff step.");
    expect(root.textContent).not.toContain(staleCompleted.preparation.output);
    expect(root.textContent).not.toContain(stepB.output);
    readOnlyOutcome();
    expect(button("Reload handoff")).toBeDefined();
    expect(request.mock.calls).toEqual(calls("accepted", "accepted", "accepted"));
    expect(catalog).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"] as const)("separates a held retry from the previous current-step reload failure (%s)", async outcome => {
    const { request, catalog, complete, show } = fixture();
    let release = () => {};
    const held = new Promise<typeof replacement>((resolve, reject) => {
      release = () => outcome === "success" ? resolve(replacement) : reject(new Error("Offline again"));
    });
    const settled = held.catch(() => {});
    request.mockResolvedValueOnce(initial).mockResolvedValueOnce(replacement)
      .mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(held);
    await show();
    await text("Portal has one start receipt");
    await click("Check for saved result");
    await text("Portal confirmed the selected attempt closed without a saved result.");
    await click("Reload handoff");
    const failure = "Mini could not confirm the current handoff step.";
    await text(failure);
    try {
      await act(() => { const retry = need(button("Reload handoff"), "retry the current step"); retry.click(); retry.click(); });
      expect(request.mock.calls).toEqual(calls("accepted", "accepted", "accepted", "accepted"));
      expect(root.textContent).not.toContain(failure);
      expect([...root.querySelectorAll('[role="status"]')].map(node => node.textContent)).toContain("Checking Portal for the current handoff step…");
      expect(root.textContent).toContain("Portal confirmed the selected attempt closed without a saved result.");
      expect(root.textContent).not.toContain(stepB.output);
      readOnlyOutcome();
    } finally { await act(async () => { release(); await settled; }); }
    expect(root.textContent).not.toContain("Checking Portal for the current handoff step");
    if (outcome === "success") {
      await text(stepB.output);
      expect(root.textContent).not.toContain(failure);
    } else {
      await text(failure);
      expect(root.textContent).not.toContain(stepB.output);
      expect(button("Reload handoff")).toBeDefined();
      readOnlyOutcome();
    }
    expect(request.mock.calls).toEqual(calls("accepted", "accepted", "accepted", "accepted"));
    expect(catalog).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it("shows a pending read before recovering only the exact selected handoff result", async () => {
    const same = { ...initial, preparation: { ...pending, state: "completed", finishedAt: 3, output: "Exact checked answer from A." } };
    const { request, catalog, complete, show } = fixture();
    let release = () => {};
    const pendingResult = new Promise<typeof same>(resolve => { release = () => resolve(same); });
    request.mockResolvedValueOnce(initial).mockReturnValueOnce(pendingResult);
    await show();
    await text("Portal has one start receipt");
    const check = need(button("Check for saved result"), "check for saved result");
    try {
      await act(() => { check.click(); check.click(); });
      expect(request.mock.calls).toEqual(calls("accepted", "accepted"));
      expect([...root.querySelectorAll('[role="status"]')].map(node => node.textContent)).toContain("Checking Portal for the selected attempt’s saved result…");
      expect(root.textContent).not.toContain(same.preparation.output);
      expect(check.disabled).toBe(true);
    } finally { await act(async () => { release(); await pendingResult; }); }
    await text(same.preparation.output);
    expect(root.textContent).not.toContain("Checking Portal for the selected attempt’s saved result");
    expect(button("Reload handoff")).toBeUndefined();
    expect(request.mock.calls).toEqual(calls("accepted", "accepted"));
    expect(catalog).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
  });

  it("does not apply an old selected result check after the opening or observed project changes", async () => {
    let finish!: (value: typeof replacement) => void;
    const held = new Promise<typeof replacement>(resolve => { finish = resolve; });
    const fresh = { ...receipt, preview: { ...receipt.preview, handoffId: "fresh", task: "Other handoff" } };
    const { request, catalog, complete, show, mini, changed } = fixture();
    request.mockResolvedValueOnce(initial).mockReturnValueOnce(held).mockResolvedValueOnce(fresh);
    try {
      await show();
      await text("Portal has one start receipt");
      await click("Check for saved result");
      await show({ ...id, handoffId: "fresh" });
      await text("Other handoff");
      await act(async () => { finish(replacement); await held; });
      expect(root.textContent).not.toContain(stepB.output);
      expect(button("Reload handoff")).toBeUndefined();
      await act(() => { mini.context.project = "different-project"; changed(); });
      expect(root.textContent).toContain("active project changed");
      expect(button("Reload handoff")).toBeUndefined();
      expect(request.mock.calls).toEqual(calls("accepted", "accepted", "fresh"));
      expect(catalog).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    } finally { finish(replacement); }
  });
});

describe("recovering a private draft after a lost Prepare reply", () => {
  const mine = "  My local wording.\nKeep this line too.  ";
  const started = { ...preparation, state: "unconfirmed", startedAt: 2 };
  const finished = { ...started, state: "completed", finishedAt: 3, output: "Other view result." };
  const denial = Object.assign(new Error("No access"), { status: 403 });
  const button = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === label), label);
  const press = (label: string) => act(async () => { const b = button(label); b.click(); b.click(); });
  const local = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Your instruction (different from the saved step)"]');
  const wait = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
  async function lost() {
    const request = vi.fn().mockResolvedValueOnce(receipt).mockRejectedValueOnce(new Error("Prepare reply lost"));
    const catalog = vi.fn(), complete = vi.fn();
    let changed: (() => void) | undefined;
    const mini = { context: { ...context }, on: (_: string, fn: () => void) => { changed = fn; return () => {}; },
      ...previewTransport(request), portal: { request }, model: { catalog, complete } };
    await act(() => render(<HandoffPreview mini={mini as never} params={id} />, root));
    const field = await vi.waitFor(() => need(root.querySelector("textarea"), "instruction"));
    await act(() => { field.value = mine; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await press("Prepare next step");
    await wait("Portal did not confirm");
    return { request, leave: (key: keyof typeof context) => act(() => { mini.context[key] = "different"; changed?.(); }),
      check: (reads: number, writes: string[] = []) => {
        const methodList = request.mock.calls.map(([, method]) => method);
        expect(methodList.filter(method => method === "GET")).toHaveLength(1 + reads);
        expect(methodList.filter(method => method !== "GET")).toEqual(["POST", ...writes]);
        expect(catalog).not.toHaveBeenCalled();
        expect(complete).not.toHaveBeenCalled();
      } };
  }

  it.each([started, finished])("keeps distinct local wording copyable beside the other view's $state step", async step => {
    const { request, check } = await lost();
    request.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ ...receipt, preparation: step });
    await press("Check Portal");
    await wait("Offline");
    expect(root.querySelector("textarea")?.value).toBe(mine);
    await press("Check again");
    await wait(step.state === "completed" ? finished.output : "Portal has one start receipt");
    expect(root.textContent).toContain(step.instruction);
    expect(local()?.value).toBe(mine);
    expect(local()?.readOnly).toBe(true);
    expect(root.querySelector("textarea:not([readonly]), select")).toBeNull();
    check(2);
  });

  it.each([started, finished])("does not duplicate equivalent wording for a $state step", async step => {
    const { request, check } = await lost();
    request.mockResolvedValueOnce({ ...receipt, preparation: { ...step, instruction: mine.trim() } });
    await press("Check Portal");
    await wait(mine.trim());
    expect(root.querySelector("textarea")).toBeNull();
    check(1);
  });

  it.each(["account", "org", "project", "workspace"] as const)("hides both during a held check after a change of %s", async key => {
    const { request, leave, check } = await lost();
    let finish!: (value: unknown) => void;
    const held = new Promise(resolve => { finish = resolve; });
    request.mockReturnValueOnce(held);
    await press("Check Portal");
    await leave(key);
    await act(async () => { finish({ ...receipt, preparation: finished }); await held; });
    await wait("active project changed");
    expect(root.querySelector("textarea")).toBeNull();
    expect(root.textContent).not.toContain(finished.output);
    check(1);
  });

  it.each(["denied", "wrong handoff", "wrong version", "denied on result check"] as const)(
    "hides both until a fresh same-scope read succeeds (%s)", async kind => {
      const { request, check } = await lost();
      const later = kind === "denied on result check";
      if (later) request.mockResolvedValueOnce({ ...receipt, preparation: started });
      if (kind === "wrong handoff" || kind === "wrong version") request.mockResolvedValueOnce({
        preview: { ...receipt.preview, ...(kind === "wrong handoff" ? { handoffId: "other" } : { version: 3 }) },
        preparation: finished,
      });
      else request.mockRejectedValueOnce(denial);
      request.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ ...receipt, preparation: finished });
      await press("Check Portal");
      if (later) {
        await wait("Portal has one start receipt");
        expect(local()?.value).toBe(mine);
        await press("Check for saved result");
      }
      await wait("Handoff preview unavailable");
      const retry = later ? "Check Portal" : "Check again";
      for (let i = 0; i < 2; i++) {
        await vi.waitFor(() => expect(button(retry).disabled).toBe(false));
        expect(root.querySelector("textarea")).toBeNull();
        expect(root.textContent).not.toContain(receipt.preview.answer);
        expect(root.textContent).not.toContain(finished.instruction);
        await press(retry);
      }
      await wait(finished.output);
      expect(local()?.value).toBe(mine);
      check(later ? 4 : 3);
    });

  it.each(["exact fallback", "offline fallback"] as const)(
    "withholds an ambiguous close receipt until continuation rechecks access (%s)", async kind => {
      const { request, check } = await lost();
      const reopened = { ...receipt, preparation: started, supportsCloseUnconfirmed: true };
      const denied = kind === "offline fallback";
      const missing = Object.assign(new Error(denied ? "This handoff is not available to continue." :
        "Portal has no closed attempt with this identity."), { status: 404, code: "not_found" });
      let deliver!: (reply: typeof reopened) => void;
      let fail!: (err: Error) => void;
      const held = new Promise<typeof reopened>((resolve, reject) => { deliver = resolve; fail = reject; });
      const settled = held.catch(() => null);
      request.mockResolvedValueOnce(reopened).mockRejectedValueOnce(new Error("Close reply lost"))
        .mockRejectedValueOnce(missing).mockReturnValueOnce(held)
        .mockRejectedValueOnce(missing).mockResolvedValueOnce(reopened);
      await press("Check Portal");
      await wait("Portal has one start receipt");
      expect(local()?.value).toBe(mine);
      await press("Review closing this attempt");
      await press("Close attempt without a result");
      await wait("Portal did not confirm closure");
      await press("Check Portal");
      const base = "/orgs/org/handoffs/accepted/continuation";
      const routes = () => request.mock.calls.slice(3).map(([, method, path]) => [method, path]);
      const firstRead = [["POST", base + "/close"], ["GET", base + "/closed/successor"], ["GET", base]];
      try {
        await vi.waitFor(() => expect(routes()).toEqual(firstRead));
        expect(root.querySelector("textarea")).toBeNull();
        expect(root.textContent).not.toContain(receipt.preview.answer);
        expect(root.textContent).not.toContain(started.instruction);
        if (kind === "exact fallback") await act(async () => { deliver(reopened); await settled; });
        else {
          await act(async () => { fail(new Error("Network unavailable")); await settled; });
          await wait("Mini couldn't check the attempt");
          expect(root.querySelector("textarea")).toBeNull();
          expect(root.textContent).not.toContain(receipt.preview.answer);
          await press("Check Portal");
        }
        await wait("Portal has one start receipt");
        expect(root.textContent).not.toContain("Handoff preview unavailable");
        expect(local()?.value).toBe(mine);
        expect(routes()).toEqual(kind === "exact fallback" ? firstRead : [...firstRead, ...firstRead.slice(1)]);
        expect(button("Check for saved result").disabled).toBe(false);
        check(kind === "exact fallback" ? 3 : 5, ["POST"]);
      } finally { await act(async () => { deliver(reopened); await settled; }); }
    });
});
