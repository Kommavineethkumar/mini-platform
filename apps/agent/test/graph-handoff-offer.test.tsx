// @vitest-environment happy-dom
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { createMini } from "@mini/sdk";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { claimGraph, dispatchHandoffOffer, K_GRAPH, parseGraph, parkGraphForHandoff, reserveHandoffOffer, returnGraphToReview, type TaskGraph } from "../src/core/task-graph";
import type { KvStore } from "../src/core/types";
import { HandoffPreview, loadHandoffPreview, runHandoffText } from "../src/ui/HandoffPreview";
import { GraphHandoffOffer } from "../src/ui/GraphHandoffOffer";
import { activeHandoffScope, checkGraphHandoff, discardUnsentHandoff, returnAfterClosedOffer, sendGraphHandoff, type OfferReceipt } from "../src/ui/graphHandoffPortal";

const ctx = { account: "account", workspace: "account/workspace", org: "account/org", project: "account/project" };
const scope = need(activeHandoffScope(ctx), "handoff scope");
const copy = { task: "Shared release review", note: "The test notes are ready.", question: "Which wording should we use?" };
const panel = document.createElement("div");
afterEach(() => render(null, panel));

async function fixture() {
  const rows = new Map<string, unknown>();
  const kv: KvStore = {
    get: async <T,>(key: string) => structuredClone(rows.get(key)) as T | undefined,
    set: async (key, value) => { rows.set(key, structuredClone(value)); },
    compareExchange: async (key, expected, next) => {
      if (JSON.stringify(rows.get(key)) !== JSON.stringify(expected)) return false;
      rows.set(key, structuredClone(next)); return true;
    },
  };
  const parsed = parseGraph({ title: "Private plan title", nodes: [{ id: "review", kind: "review", title: "Private step", task: "Private source text" }] },
    { now: 1, newId: () => "graph", fromRunId: "private-run-id" });
  if (!("graph" in parsed)) throw new Error(parsed.error);
  parsed.graph.nodes[0].status = "awaiting_decision";
  await kv.set(K_GRAPH("graph"), parsed.graph);
  const graph = await parkGraphForHandoff(kv, parsed.graph, "review", "draft", 2, scope);
  let receipt: OfferReceipt | undefined;
  let fail = false;
  const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
    if (path === "/me") return { user: { id: "sender" } };
    if (path === "/projects/project/members") return { members: [
      { userId: "sender", role: "manager", name: "Sender", email: "sender@fixture.test" },
      { userId: "recipient", role: "member", name: "Recipient", email: "recipient@fixture.test" },
      { userId: "viewer", role: "viewer", name: "Viewer", email: "viewer@fixture.test" },
    ] };
    if (method === "GET") return { sent: receipt ? [receipt] : [] };
    const sent = body as { projectId: string; runId: string; toUserId: string };
    receipt = { id: "offer", orgId: "org", projectId: sent.projectId, runId: sent.runId, to: { id: sent.toUserId }, status: "offered" };
    if (fail) throw new Error("Response lost");
    return { handoff: receipt };
  });
  const mini = { context: ctx, portal: { request: request as never } };
  const read = async () => {
    const g = await kv.get<TaskGraph>(K_GRAPH("graph"));
    if (!g) throw new Error("Missing fixture plan");
    return g;
  };
  return { kv, graph, mini, read, request, lose: () => { fail = true; }, status: (s: OfferReceipt["status"]) => { if (receipt) receipt.status = s; } };
}

const posts = (request: Awaited<ReturnType<typeof fixture>>["request"]) => request.mock.calls.filter((c) => c[1] === "POST");
it("checks a lost response without a second write and only releases after authoritative withdrawal", async () => {
  const f = await fixture();
  f.lose();
  await expect(sendGraphHandoff(f.mini, f.kv, f.graph, "recipient", copy, () => {})).rejects.toThrow(/Check Portal/);
  const locked = await f.read();
  expect(locked.handoffDraft?.offering).toBeDefined();
  await expect(returnGraphToReview(f.kv, "graph", "draft")).rejects.toThrow(/Check Portal/);
  await expect(claimGraph(f.kv, "graph", "sender")).rejects.toThrow(/parked/);
  await expect(sendGraphHandoff(f.mini, f.kv, f.graph, "recipient", copy, () => {})).rejects.toThrow(/reserved/);
  expect(posts(f.request)).toHaveLength(1);
  const r = await checkGraphHandoff(f.mini, locked);
  expect(r?.runId).toBe(locked.handoffDraft?.offering?.attempt);
  expect(r?.status).toBe("offered");
  f.status("accepted");
  await expect(returnAfterClosedOffer(f.mini, f.kv, locked)).rejects.toThrow(/not confirmed/);
  expect((await f.read()).handoffDraft).toBeDefined();
  f.status("withdrawn");
  expect((await returnAfterClosedOffer(f.mini, f.kv, locked)).handoffDraft).toBeUndefined();
  expect((await f.read()).nodes).toEqual(locked.nodes);
  expect(posts(f.request)).toHaveLength(1);
});

it("retires a previously closed offer while its exact Portal receipt is rechecked", async () => {
  const f = await fixture();
  const attempt = "fixture-attempt";
  await reserveHandoffOffer(f.kv, "graph", "draft", "recipient", attempt);
  const graph = await dispatchHandoffOffer(f.kv, "graph", "draft", attempt);
  const withdrawn: OfferReceipt = { id: "offer", orgId: scope.org, projectId: scope.project, runId: attempt, to: { id: "recipient" }, status: "withdrawn" };
  let refuse!: (error: Error) => void;
  const held = new Promise<never>((_, reject) => { refuse = reject; });
  f.request.mockResolvedValueOnce({ sent: [withdrawn] }).mockReturnValueOnce(held).mockResolvedValueOnce({ sent: [withdrawn] });
  const saved = vi.fn();
  const writes = vi.spyOn(f.kv, "compareExchange");
  const click = async () => act(() => { button("Check Portal")?.click(); });
  const button = (label: string) => [...panel.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const returning = () => button("Return closed offer to local review");
  try {
    await act(() => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={graph} onSaved={saved} />, panel));
    await click();
    await vi.waitFor(() => expect(returning()).toBeDefined());
    await click();
    expect(panel.textContent).toContain("Checking this offer in Portal…");
    expect(panel.textContent).not.toContain("Portal: withdrawn");
    expect(returning()).toBeUndefined();
    await act(async () => { refuse(new Error("Fixture receipt unavailable")); await held.catch(() => undefined); });
    await vi.waitFor(() => expect(panel.textContent).toContain("Fixture receipt unavailable"));
    expect(returning()).toBeUndefined();
    expect(panel.textContent).not.toContain("Portal: withdrawn");

    await click();
    await vi.waitFor(() => expect(returning()).toBeDefined());
    const draft = need(graph.handoffDraft, "dispatching draft");
    const replacement = { ...graph, handoffDraft: { ...draft, offering: { ...need(draft.offering, "offer"), to: "different-recipient" } } };
    await act(() => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={replacement} onSaved={saved} />, panel));
    expect(returning()).toBeUndefined();
    expect(panel.textContent).not.toContain("Portal: withdrawn");
    expect(f.request.mock.calls).toHaveLength(3);
    expect(f.request.mock.calls.every(call => call[1] === "GET" && call[2] === f.request.mock.calls[0][2])).toBe(true);
    expect(saved).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(await f.read()).toEqual(graph);
  } finally { refuse(new Error("Fixture finished")); await held.catch(() => undefined); }
});

it.each(["local write refused", "local reply lost", "remote receipt mismatches"] as const)(
  "separates a fresh closed offer from local return confirmation: %s", async scenario => {
    const f = await fixture();
    const attempt = "return-attempt";
    await reserveHandoffOffer(f.kv, "graph", "draft", "recipient", attempt);
    const graph = await dispatchHandoffOffer(f.kv, "graph", "draft", attempt);
    const withdrawn: OfferReceipt = { id: "offer", orgId: scope.org, projectId: scope.project, runId: attempt,
      to: { id: "recipient" }, status: "withdrawn" };
    let release!: (value: { sent: OfferReceipt[] }) => void;
    const fresh = new Promise<{ sent: OfferReceipt[] }>(resolve => { release = resolve; });
    f.request.mockResolvedValueOnce({ sent: [withdrawn] }).mockReturnValueOnce(fresh).mockResolvedValueOnce({ sent: [withdrawn] });
    const original = need(f.kv.compareExchange, "the fixture local write");
    const localStore = { ...f.kv, compareExchange: original };
    const writes = vi.spyOn(localStore, "compareExchange").mockImplementationOnce(async (key, expected, value) => {
      if (scenario === "local reply lost") await original(key, expected, value);
      throw new Error("Fixture could not confirm its local write.");
    });
    const saved = vi.fn();
    const button = (label: string) => [...panel.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    const returnButton = () => button("Return closed offer to local review");
    try {
      await act(() => render(<GraphHandoffOffer mini={f.mini} store={localStore} graph={graph} onSaved={saved} />, panel));
      await act(async () => { need(button("Check Portal"), "check").click(); });
      await vi.waitFor(() => expect(returnButton()?.disabled).toBe(false));
      await act(() => { const action = need(returnButton(), "return"); action.click(); action.click(); });
      expect(panel.textContent).not.toContain("Portal: withdrawn");
      expect(returnButton()).toBeUndefined();
      expect(writes).not.toHaveBeenCalled();
      await act(async () => {
        release({ sent: [scenario === "remote receipt mismatches" ? { ...withdrawn, to: { id: "wrong" } } : withdrawn] });
        await fresh;
      });
      await vi.waitFor(() => expect(button("Check Portal")?.disabled).toBe(false));
      expect(saved).not.toHaveBeenCalled();
      expect(f.request).toHaveBeenCalledTimes(2);
      expect(posts(f.request)).toHaveLength(0);
      if (scenario === "remote receipt mismatches") {
        expect(panel.textContent).not.toContain("Portal: withdrawn");
        expect(panel.textContent).toContain("Portal has not confirmed an offer you can return to local review.");
        expect(writes).not.toHaveBeenCalled();
        expect(returnButton()).toBeUndefined();
        expect(await f.read()).toEqual(graph);
      } else {
        expect(panel.textContent).toContain("Portal: withdrawn. Mini couldn’t confirm returning this plan to local review.");
        expect(panel.textContent).not.toContain("The original plan is still parked.");
        expect(writes).toHaveBeenCalledTimes(1);
        if (scenario === "local write refused") {
          expect(await f.read()).toEqual(graph);
          await act(async () => { need(returnButton(), "deliberate retry").click(); });
          expect(f.request).toHaveBeenCalledTimes(3);
          await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
          expect(writes).toHaveBeenCalledTimes(2);
          expect(saved).toHaveBeenCalledExactlyOnceWith(await f.read());
        }
        expect((await f.read()).handoffDraft).toBeUndefined();
        expect((await f.read()).nodes).toEqual(graph.nodes);
        expect(posts(f.request)).toHaveLength(0);
      }
    } finally { release({ sent: [withdrawn] }); }
  },
);

it("refuses a moved project and never sends text from the original run", async () => {
  const f = await fixture();
  await expect(sendGraphHandoff({ ...f.mini, context: { ...ctx, project: "other" } }, f.kv, f.graph, "recipient", copy, () => {})).rejects.toThrow(/original Portal project/);
  expect(posts(f.request)).toHaveLength(0);
  await sendGraphHandoff(f.mini, f.kv, f.graph, "recipient", copy, () => {});
  const body = posts(f.request)[0]?.[3];
  expect(body).toEqual({ projectId: "project", runId: (await f.read()).handoffDraft?.offering?.attempt,
    toUserId: "recipient", summary: { task: copy.task, note: copy.note, decision: { question: copy.question } } });
  expect(JSON.stringify(body)).not.toMatch(/private/i);
});

it.each([false, true])("shows a manually written preview and sends only after explicit review (lost local dispatch reply: %s)", async (loseDispatchReply) => {
  const f = await fixture();
  const view = (g: TaskGraph) => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={g} onSaved={view} />, panel);
  await act(async () => { view(f.graph); });
  async function click(label: string) {
    const b = [...panel.querySelectorAll("button")].find((x) => x.textContent === label);
    expect(b, label).toBeDefined();
    await act(async () => { b?.click(); });
  }
  await click("Prepare teammate offer");
  await vi.waitFor(() => expect(panel.textContent).toContain("Recipient"));
  expect(panel.textContent).not.toContain("viewer@");
  const select = panel.querySelector("select");
  if (!select) throw new Error("Missing teammate picker");
  await act(async () => { select.value = "recipient"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  const inputs = [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  for (const [i, v] of [copy.task, copy.note, copy.question].entries()) {
    await act(async () => { inputs[i].value = v; inputs[i].dispatchEvent(new Event("input", { bubbles: true })); });
  }
  await click("Review offer");
  expect(panel.textContent).toContain(copy.question);
  expect(posts(f.request)).toHaveLength(0);
  const oldSend = need([...panel.querySelectorAll("button")].find((b) => b.textContent === "Send offer"), "previous Send");
  const edit = need([...panel.querySelectorAll("button")].find((b) => b.textContent === "Edit offer"), "Edit offer");
  await act(async () => { edit.click(); oldSend.click(); });
  expect(posts(f.request)).toHaveLength(0);
  expect((await f.read()).handoffDraft?.offering).toBeUndefined();
  await click("Review offer");
  if (loseDispatchReply) {
    const swap = need(f.kv.compareExchange, "fixture compare-exchange");
    let lost = false;
    f.kv.compareExchange = async (key, before, after) => {
      const saved = await swap(key, before, after);
      if (!lost && saved && key === K_GRAPH("graph") && (after as TaskGraph).handoffDraft?.offering?.state === "dispatching") {
        lost = true;
        throw new Error("Lost local dispatch reply");
      }
      return saved;
    };
    await click("Send offer");
    await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')).not.toBeNull());
    expect(lost).toBe(true);
    expect(posts(f.request)).toHaveLength(0);
    expect((await f.read()).handoffDraft?.offering).toBeUndefined();
    expect(panel.textContent).toContain("Lost local dispatch reply");
    expect(panel.querySelector<HTMLInputElement>("input")?.value).toBe(copy.task);
    await click("Review offer");
  }
  await click("Send offer");
  await vi.waitFor(() => expect(panel.textContent).toContain("Portal: offered"));
  expect(posts(f.request)).toHaveLength(1);
});

it.each(["teammates", "empty", "moved focus", "failed"] as const)("P3809 announces the exact initial roster read and keeps keyboard focus (%s)", async (result) => {
  const f = await fixture();
  const onSaved = vi.fn();
  const compare = vi.spyOn(f.kv, "compareExchange");
  const set = vi.spyOn(f.kv, "set");
  const team = { members: [{ userId: "recipient", role: "member", name: "Recipient", email: "recipient@fixture.test" }] };
  let finish!: (value: typeof team) => void;
  let fail!: (error: Error) => void;
  const held = new Promise<typeof team>((resolve, reject) => { finish = resolve; fail = reject; });
  const request = vi.fn(async (_account: string, method: string, path: string) => {
    if (method !== "GET") throw new Error("Unexpected fixture write");
    if (path === "/me") return { user: { id: "sender" } };
    if (path === "/projects/project/members") return held;
    throw new Error("Unexpected fixture read");
  });
  const mini = { ...f.mini, portal: { request: request as never } };
  const outside = document.createElement("button");
  document.body.append(panel, outside);
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(el => el.textContent === label), label);
  try {
    await act(() => render(<GraphHandoffOffer mini={mini} store={f.kv} graph={f.graph} onSaved={onSaved} />, panel));
    const prepare = button("Prepare teammate offer");
    await act(() => { prepare.focus(); prepare.click(); prepare.click(); });
    expect(request.mock.calls).toEqual([[ctx.account, "GET", "/me"], [ctx.account, "GET", "/projects/project/members"]]);
    expect.soft(panel.querySelector('[role="status"]')?.textContent, "announce that the first roster is checking").toBe("Checking for project teammates…");
    expect(document.activeElement).toBe(prepare);
    expect(panel.querySelector("select")).toBeNull();
    await act(async () => {
      if (result === "moved focus") outside.focus();
      if (result === "failed") fail(new Error("The fixture roster was unavailable."));
      else finish(result === "empty" ? { members: [] } : team);
      await held.catch(() => {});
    });
    await vi.waitFor(() => {
      if (result === "failed") expect(panel.querySelector('[role="alert"]')).not.toBeNull();
      else if (result === "empty") expect(panel.textContent).toContain("There is no other member or manager");
      else expect(panel.querySelector("select")).not.toBeNull();
    });
    expect(panel.textContent).not.toContain("Checking for project teammates");
    if (result === "failed") {
      expect(panel.querySelector('[role="alert"]')?.textContent).toBe("The fixture roster was unavailable.");
      expect(button("Prepare teammate offer")).toBe(prepare);
      expect(document.activeElement).toBe(prepare);
      expect(panel.querySelector("select")).toBeNull();
    } else if (result === "empty") {
      const empty = need(panel.querySelector('[role="status"]'), "confirmed empty roster");
      expect(empty.textContent).toContain("There is no other member or manager");
      expect.soft(document.activeElement === empty, "focus confirmed empty status from Prepare").toBe(true);
      expect(button("Check teammates again").disabled).toBe(false);
    } else {
      const picker = need(panel.querySelector("select"), "fresh roster picker");
      expect.soft(document.activeElement === (result === "moved focus" ? outside : picker), "focus fresh roster only from owned Prepare").toBe(true);
      expect(picker.value).toBe("");
      expect(button("Review offer").disabled).toBe(true);
    }
    expect(request).toHaveBeenCalledTimes(2);
    expect(onSaved).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(await f.read()).toEqual(f.graph);
  } finally {
    finish(team);
    await act(() => render(null, panel));
    panel.remove();
    outside.remove();
  }
});

it.each([
  ["missing", {}],
  ["null", { members: null }],
] as const)("leaves a %s project teammate roster unconfirmed until an explicit recheck", async (_case, incomplete) => {
  const f = await fixture();
  const roster = "/projects/project/members";
  const onSaved = vi.fn();
  let rosterReads = 0;
  const request = vi.fn(async (_account: string, method: string, path: string): Promise<unknown> => {
    if (method !== "GET") throw new Error("Unexpected fixture write");
    if (path === "/me") return { user: { id: "sender" } };
    if (path !== roster) throw new Error("Unexpected fixture read");
    const attempt = ++rosterReads;
    if (attempt === 1) return incomplete;
    if (attempt === 2) return { members: [] };
    return { members: [{ userId: "recipient", role: "member", name: "Recipient", email: "recipient@fixture.test" }] };
  });
  const mini = { ...f.mini, portal: { request: request as never } };
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  const label = () => panel.querySelector('[role="alert"], [role="status"]')?.textContent;
  await act(() => render(<GraphHandoffOffer mini={mini} store={f.kv} graph={f.graph} onSaved={onSaved} />, panel));
  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(label()).toMatch(/Could not read|There is no other/));
  expect(rosterReads).toBe(1);
  expect(label()).toBe("Could not read project teammates.");
  expect(panel.textContent).not.toContain("There is no other member or manager");
  expect(panel.querySelector("select")).toBeNull();

  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(label()).toContain("There is no other member or manager"));
  expect(panel.querySelector('[role="alert"]')).toBeNull();
  await act(() => button("Check teammates again").click());
  await vi.waitFor(() => expect(panel.querySelector('option[value="recipient"]')?.textContent).toContain("Recipient"));
  expect(panel.querySelector("select")?.value).toBe("");
  expect(button("Review offer").disabled).toBe(true);
  expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () => [
    [ctx.account, "GET", "/me"], [ctx.account, "GET", roster],
  ]).flat());
  expect(onSaved).not.toHaveBeenCalled();
  expect(await f.read()).toEqual(f.graph);
});

it("finds a newly eligible teammate while the parked offer remains open", async () => {
  const f = await fixture();
  const original = need(f.request.getMockImplementation(), "fixture request");
  const roster = "/projects/project/members";
  let reads = 0;
  let finish: (() => void) | undefined;
  f.request.mockImplementation(async (account, method, path, body) => {
    if (path === roster) {
      reads++;
      if (reads === 1) return { members: [
        { userId: "sender", role: "manager", name: "Sender", email: "sender@fixture.test" },
        { userId: "viewer", role: "viewer", name: "Viewer", email: "viewer@fixture.test" },
      ] };
      await new Promise<void>(resolve => { finish = resolve; });
    }
    return original(account, method, path, body);
  });
  const onSaved = vi.fn();
  await act(() => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={f.graph} onSaved={onSaved} />, panel));
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(panel.textContent).toContain("There is no other member or manager"));
  const retry = button("Check teammates again");
  await act(() => { retry.click(); retry.click(); });
  expect(reads).toBe(2);
  expect(panel.textContent).toContain("Checking for project teammates");
  await act(() => need(finish, "pending roster check")());
  await vi.waitFor(() => expect(panel.querySelector("select option[value=recipient]")?.textContent).toContain("Recipient"));
  expect(panel.querySelector("select option[value=viewer]")).toBeNull();
  expect(panel.querySelector("select")?.value).toBe("");
  expect(f.request.mock.calls.every(([account, method]) => account === ctx.account && method === "GET")).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();
  expect(await f.read()).toEqual(f.graph);
});

it("hides an obsolete selected teammate while refreshing or when the check fails without losing the offer draft", async () => {
  const f = await fixture();
  const onSaved = vi.fn();
  const roster = "/projects/project/members";
  const person = (id: string, name: string) => ({ userId: id, role: "member", name, email: `${id}@fixture.test` });
  let fail = () => {};
  const held = new Promise<never>((_, reject) => { fail = () => reject(new Error("Could not read project teammates.")); });
  const settled = held.catch(() => {});
  let reads = 0;
  const request = vi.fn(async (_account: string, method: string, path: string): Promise<unknown> => {
    if (method !== "GET") throw new Error("Unexpected fixture write");
    if (path === "/me") return { user: { id: "sender" } };
    if (path !== roster) throw new Error("Unexpected fixture read");
    if (++reads === 2) return held;
    return { members: reads === 1 ? [person("prior", "Earlier teammate")] : [person("fresh", "Current teammate")] };
  });
  const mini = { ...f.mini, portal: { request: request as never } };
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  const fields = () => [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  const wording = [copy.task, copy.note, copy.question];
  await act(() => render(<GraphHandoffOffer mini={mini} store={f.kv} graph={f.graph} onSaved={onSaved} />, panel));
  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(panel.querySelector('option[value="prior"]')).not.toBeNull());
  await act(() => {
    const select = need(panel.querySelector("select"), "teammate");
    select.value = "prior";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    fields().forEach((field, i) => { field.value = wording[i]; field.dispatchEvent(new Event("input", { bubbles: true })); });
  });
  expect(panel.querySelector("select")?.value).toBe("prior");
  const recheck = button("Check teammates again");
  try {
    await act(() => {
      const oldReview = button("Review offer");
      recheck.click();
      recheck.click();
      oldReview.click();
    });
    expect(reads).toBe(2);
    expect(panel.textContent).not.toContain("Review for Earlier teammate");
    expect(panel.querySelector('option[value="prior"]')).toBeNull();
    expect(panel.querySelector('[role="status"]')?.textContent).toContain("Checking for project teammates");
    expect(fields().map(field => field.value)).toEqual(wording);
    expect(button("Review offer").disabled).toBe(true);
  } finally { await act(async () => { fail(); await settled; }); }
  await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')?.textContent).toBe("Could not read project teammates."));
  expect(panel.querySelector("select")).toBeNull();
  expect(panel.querySelector('[role="status"]')?.textContent ?? "").not.toContain("Checking");
  expect(fields().map(field => field.value)).toEqual(wording);

  await act(() => button("Check teammates again").click());
  await vi.waitFor(() => expect(panel.querySelector('option[value="fresh"]')).not.toBeNull());
  expect(panel.querySelector('option[value="prior"]')).toBeNull();
  expect(panel.querySelector("select")?.value).toBe("");
  expect(panel.querySelector('[role="alert"]')).toBeNull();
  expect(fields().map(field => field.value)).toEqual(wording);
  expect(button("Review offer").disabled).toBe(true);
  expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () => [
    [ctx.account, "GET", "/me"], [ctx.account, "GET", roster],
  ]).flat());
  expect(onSaved).not.toHaveBeenCalled();
  expect(await f.read()).toEqual(f.graph);
});

it("can recheck a changed teammate list without losing the private offer wording", async () => {
  const f = await fixture();
  const request = need(f.request.getMockImplementation(), "fixture request");
  const replacement = { userId: "replacement", role: "member", name: "New teammate", email: "new@fixture.test" };
  const sender = { userId: "sender", role: "manager", name: "Sender", email: "sender@fixture.test" };
  let checks = 0;
  f.request.mockImplementation(async (account, method, path, body) => {
    if (path === "/projects/project/members") {
      checks++;
      if (checks === 2) throw new Error("Could not read project teammates.");
      if (checks === 3) return { members: [sender] };
      if (checks === 4) return { members: [sender, replacement] };
    }
    if (method === "POST" && (body as { toUserId: string }).toUserId === "recipient")
      throw Object.assign(new Error("The original teammate can no longer receive this offer."), { status: 403 });
    return request(account, method, path, body);
  });
  const view = (graph: TaskGraph) => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={graph} onSaved={view} />, panel);
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  const click = async (label: string) => await act(async () => { button(label).click(); });
  const fields = () => [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  const wording = [copy.task, copy.note, copy.question];
  const pick = (id: string) => {
    const select = need(panel.querySelector("select"), "current teammate picker");
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  await act(() => view(f.graph));
  await click("Prepare teammate offer");
  await vi.waitFor(() => expect(panel.querySelector("select")).not.toBeNull());
  await act(() => {
    pick("recipient");
    fields().forEach((field, i) => {
      field.value = wording[i];
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
  await click("Review offer");
  await click("Send offer");
  await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')?.textContent).toContain("can no longer receive"));
  expect(fields().map(field => field.value)).toEqual(wording);
  expect(posts(f.request)).toHaveLength(1);
  const afterRefusal = await f.read();
  expect(afterRefusal.handoffDraft?.offering).toBeUndefined();

  const reload = button("Check teammates again");
  await act(async () => { reload.click(); reload.click(); });
  expect(checks).toBe(2);
  await vi.waitFor(() => expect(panel.querySelector('[role="alert"]')?.textContent).toBe("Could not read project teammates."));
  expect(button("Review offer").disabled).toBe(true);
  expect(fields().map(field => field.value)).toEqual(wording);

  await click("Check teammates again");
  await vi.waitFor(() => expect(panel.textContent).toContain("There is no other member or manager"));
  expect(fields().map(field => field.value)).toEqual(wording);
  expect(button("Review offer").disabled).toBe(true);

  await click("Check teammates again");
  expect(checks).toBe(4);
  await vi.waitFor(() => expect(panel.querySelector('option[value="replacement"]')).not.toBeNull());
  expect(panel.querySelector('option[value="recipient"]')).toBeNull();
  expect(panel.querySelector("select")?.value).toBe("");
  expect(fields().map(field => field.value)).toEqual(wording);
  expect(button("Review offer").disabled).toBe(true);
  expect(await f.read(), "rechecking the list must not reserve or change the parked plan").toEqual(afterRefusal);
  expect(posts(f.request)).toHaveLength(1);

  await act(() => pick("replacement"));
  await click("Review offer");
  expect(panel.textContent).toContain("Review for New teammate");
  expect(posts(f.request)).toHaveLength(1);
  await click("Send offer");
  await vi.waitFor(() => expect(panel.textContent).toContain("Portal: offered"));
  expect(posts(f.request)).toHaveLength(2);
  expect(posts(f.request)[1]?.[3]).toMatchObject({ toUserId: "replacement", summary: {
    task: copy.task, note: copy.note, decision: { question: copy.question },
  } });
});

it("does not send or reserve an offer from a closed Agent handoff panel", async () => {
  const f = await fixture();
  const view = (g: TaskGraph) => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={g} onSaved={view} />, panel);
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => view(f.graph));
  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(panel.querySelector("select")).not.toBeNull());
  const select = need(panel.querySelector("select"), "teammate picker");
  const inputs = [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  await act(() => {
    select.value = "recipient";
    select.dispatchEvent(new Event("change", { bubbles:true }));
    for (const [i, text] of [copy.task, copy.note, copy.question].entries()) {
      inputs[i].value = text;
      inputs[i].dispatchEvent(new Event("input", { bubbles:true }));
    }
  });
  await act(() => button("Review offer").click());
  const stale = button("Send offer");
  const calls = f.request.mock.calls.length;
  await act(async () => { render(null, panel); stale.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(f.request.mock.calls).toHaveLength(calls);
  expect((await f.read()).handoffDraft?.offering).toBeUndefined();
});

it.each(["owned", "moved"] as const)("moves teammate offer review focus only when the trigger still owns it (%s)", async (focus) => {
  const f = await fixture();
  const outside = document.createElement("button");
  document.body.append(panel, outside);
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  try {
    await act(() => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={f.graph} onSaved={vi.fn()} />, panel));
    await act(() => button("Prepare teammate offer").click());
    await vi.waitFor(() => expect(panel.querySelector("select")).not.toBeNull());
    const select = need(panel.querySelector("select"), "teammate picker");
    const inputs = [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
    await act(() => {
      select.value = "recipient";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      for (const [i, text] of [copy.task, copy.note, copy.question].entries()) {
        inputs[i].value = text;
        inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    const review = button("Review offer");
    await act(() => {
      review.focus();
      review.click();
      if (focus === "moved") outside.focus();
    });
    const destination = need([...panel.querySelectorAll("p")].find(p => p.textContent?.startsWith("Review for Recipient")), "review recipient");
    expect(document.activeElement).toBe(focus === "owned" ? destination : outside);
    const edit = button("Edit offer");
    await act(() => { edit.focus(); edit.click(); });
    expect(document.activeElement).toBe(button("Review offer"));
    expect([...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].map(input => input.value))
      .toEqual([copy.task, copy.note, copy.question]);
    expect(posts(f.request)).toEqual([]);
    expect((await f.read()).handoffDraft?.offering).toBeUndefined();
  } finally {
    await act(() => render(null, panel));
    panel.remove();
    outside.remove();
  }
});

it("previews the latest teammate offer fields together before repaint", async () => {
  const f = await fixture();
  const view = (g: TaskGraph) => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={g} onSaved={view} />, panel);
  await act(() => view(f.graph));
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(panel.querySelector("select")).not.toBeNull());
  const select = need(panel.querySelector("select"), "teammate picker");
  const inputs = [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  const set = (i: number, value: string) => {
    inputs[i].value = value;
    inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => {
    select.value = "recipient";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    set(0, "Original title");
  });
  await act(() => set(2, "Original question"));
  const latest = { task: "Updated release review", note: "Current private review wording", question: "Which new wording should we use?" };
  const preview = button("Review offer");
  await act(() => {
    set(0, latest.task); set(1, latest.note); set(2, latest.question);
    preview.click();
  });
  expect(panel.textContent).toContain(latest.task);
  expect(panel.textContent).toContain(latest.note);
  expect(panel.textContent).toContain(latest.question);
  expect(posts(f.request)).toEqual([]);
  await act(() => button("Send offer").click());
  await vi.waitFor(() => expect(posts(f.request)).toHaveLength(1));
  expect(posts(f.request)[0]?.[3]).toMatchObject({ toUserId: "recipient", summary: {
    task: latest.task, note: latest.note, decision: { question: latest.question },
  } });
});

it("waits for composed handoff wording before reviewing or sending it", async () => {
  const f = await fixture();
  const view = (g: TaskGraph) => render(<GraphHandoffOffer mini={f.mini} store={f.kv} graph={g} onSaved={view} />, panel);
  const button = (label: string) => need([...panel.querySelectorAll("button")].find(b => b.textContent === label), label);
  await act(() => view(f.graph));
  await act(() => button("Prepare teammate offer").click());
  await vi.waitFor(() => expect(panel.querySelector("select")).not.toBeNull());
  const select = need(panel.querySelector("select"), "teammate picker");
  const [title, , decision] = [...panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
  const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => {
    select.value = "recipient";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    type(title, "Release review");
    type(decision, "Original question");
  });
  const review = button("Review offer");
  await act(() => {
    decision.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    type(decision, "途中");
    review.click();
  });
  expect(panel.textContent).not.toContain("Send offer");
  expect(review.disabled).toBe(true);
  expect(posts(f.request)).toEqual([]);
  const finalDecision = "どの案を選びますか？";
  await act(() => {
    decision.value = finalDecision;
    decision.dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  await act(() => review.click());
  expect(panel.textContent).toContain(finalDecision);
  expect(posts(f.request)).toEqual([]);
  await act(() => button("Send offer").click());
  await vi.waitFor(() => expect(posts(f.request)).toHaveLength(1));
  expect(posts(f.request)[0]?.[3]).toMatchObject({ summary: { decision: { question: finalDecision } } });
});

// Opt-in: exercise the actual offer/receipt service against a disposable closed Portal and real teammate identities.
const binary = process.env.MINI_P43_OFFER_PORTAL;
it.skipIf(!binary)("recovers the real teammate offer after losing its response", async () => {
  if (!binary) throw new Error("Missing fixture binary");
  const home = await mkdtemp(join(tmpdir(), "mini-agent-offer-"));
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const origin = `http://127.0.0.1:${address.port}/portal/v1`;
  const processFixture = spawn(binary, ["portal", "--closed", "--data", join(home, "portal"), "--listen", `127.0.0.1:${address.port}`], {
    cwd: home, env: { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let setupCode: string | undefined;
  let output = "";
  processFixture.stdout?.on("data", (data) => { output += String(data); setupCode = /Setup code:\s*([\w-]+)/.exec(output)?.[1]; });
  processFixture.stderr?.resume();
  try {
    await vi.waitFor(() => expect(Boolean(setupCode)).toBe(true), { timeout: 4000 });
    const call = async (method: string, path: string, token?: string, body?: unknown) => {
      const r = await fetch(origin + path, { method, signal: AbortSignal.timeout(4000),
        headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body) });
      const value = await r.json();
      if (!r.ok) throw Object.assign(new Error(value.error?.message ?? "Fixture response failed"), { status: r.status });
      return value;
    };
    const password = () => randomBytes(24).toString("base64url");
    const a = await call("POST", "/auth/register", undefined, { email: "author@fixture.test", name: "Author", password: password(), setupCode });
    const org = (await call("POST", "/orgs", a.token, { name: "Offer fixture", slug: "agent-offer" })).org.id;
    const ws = (await call("POST", `/orgs/${org}/workspaces`, a.token, { name: "Team" })).workspace.id;
    const project = (await call("POST", `/workspaces/${ws}/projects`, a.token, { name: "Release" })).project.id;
    const invite = await call("POST", `/orgs/${org}/invites`, a.token, { email: "recipient@fixture.test", role: "member", workspaceIds: [ws] });
    const recipientPassword = password();
    const b = await call("POST", "/auth/register", undefined, { email: "recipient@fixture.test", name: "Recipient", password: recipientPassword, inviteToken: invite.token });
    await call("PUT", `/projects/${project}/members`, a.token, { members: [{ userId: a.user.id, role: "manager" }, { userId: b.user.id, role: "member" }] });

    const f = await fixture();
    await returnGraphToReview(f.kv, f.graph.id, "draft");
    const context = { account: "fixture-author", workspace: `fixture-author/${ws}`, org, project };
    const ready = await f.read();
    const parked = await parkGraphForHandoff(f.kv, ready, "review", "fixture-draft-live", 3, activeHandoffScope(context));
    let sent = 0;
    const author = { context, portal: { request: async <T,>(_account: string, method: string, route: string, body?: unknown): Promise<T> => {
      const result = await call(method, route, a.token, body);
      if (method === "POST") { sent++; throw new Error("Lost offer response after Portal commit"); }
      return result;
    } } };
    await expect(sendGraphHandoff(author, f.kv, parked, b.user.id, copy, () => {})).rejects.toThrow(/Check Portal/);
    const locked = await f.read();
    const found = await checkGraphHandoff(author, locked);
    expect(sent).toBe(1);
    const inbox = await call("GET", `/orgs/${org}/handoffs`, b.token);
    expect(inbox.received).toHaveLength(1);
    expect(inbox.received[0]).toMatchObject({ id: found?.id, status: "offered", task: copy.task, note: copy.note, decision: { question: copy.question } });
    expect(JSON.stringify(inbox.received[0])).not.toContain("Private source text");
    await call("POST", `/orgs/${org}/handoffs/${found?.id}/decline`, b.token, { version: 1 });
    const returned = await returnAfterClosedOffer(author, f.kv, locked);
    expect(returned.handoffDraft).toBeUndefined();
    expect(sent).toBe(1);
    expect(returned.nodes).toEqual(parked.nodes);

    const newPark = await parkGraphForHandoff(f.kv, returned, "review", "accepted-preview-draft", 4, activeHandoffScope(context));
    await expect(sendGraphHandoff(author, f.kv, newPark, b.user.id, copy, () => {})).rejects.toThrow(/Check Portal/);
    const acceptedDraft = await f.read();
    const acceptedOffer = await checkGraphHandoff(author, acceptedDraft);
    if (!acceptedOffer) throw new Error("Missing second fixture offer");
    await call("POST", `/orgs/${org}/handoffs/${acceptedOffer.id}/accept`, b.token, { version: 1, choice: "Ship plain release notes." });
    const sourceRef = { account: context.account, org, project, handoffId: acceptedOffer.id };
    await expect(loadHandoffPreview(author, sourceRef)).rejects.toMatchObject({ status: 404 });
    const recipientContext = { ...context, account: "fixture-recipient", workspace: `fixture-recipient/${ws}` };
    let loseCloseResponse = false;
    const request = vi.fn(async (_account: string, method: string, route: string, body?: unknown) => {
      const result = await call(method, route, b.token, body);
      if (loseCloseResponse && method === "POST" && route.endsWith("/close")) {
        loseCloseResponse = false;
        throw new Error("Fixture lost the closure response after Portal stored it.");
      }
      return result;
    });
    const localModel = vi.fn(async function* (_input: unknown) {
      yield { type: "text", text: "One separate checklist." };
      yield { type: "done", stopReason: "stop" };
    });
    const recipient = { context: recipientContext, on: () => () => {}, portal: { request: request as never },
      model: { catalog: async () => ({ textOnlyOnce: true, models: [{ id: "fixture-text", provider: "fixture-local", kind: "openai_compatible" }] }),
        complete: localModel } };
    await act(async () => { render(<HandoffPreview mini={recipient as never} params={{ ...sourceRef, account: recipientContext.account }} />, panel); });
    await vi.waitFor(() => expect(panel.textContent).toContain("Ship plain release notes."));
    expect(panel.textContent).toContain("Nothing is running.");
    const continuation = `/orgs/${org}/handoffs/${acceptedOffer.id}/continuation`;
    expect(request.mock.calls).toEqual([[recipientContext.account, "GET", continuation]]);
    const textarea = panel.querySelector("textarea");
    if (!textarea) throw new Error("Missing preparation text field");
    await act(async () => { textarea.value = "Draft the release note from the shared decision."; textarea.dispatchEvent(new Event("input", { bubbles: true })); });
    const prepare = [...panel.querySelectorAll("button")].find((button) => button.textContent === "Prepare next step");
    expect(prepare).toBeDefined();
    await act(async () => { prepare?.click(); });
    await vi.waitFor(() => expect(panel.textContent).toContain("Saved in Portal. Nothing has started."));
    const prepared = (await call("GET", continuation, b.token)).preparation;
    expect(prepared).toMatchObject({ instruction: "Draft the release note from the shared decision.", state: "prepared" });
    expect(request.mock.calls.filter((c) => c[1] === "POST").map((c) => c[2])).toEqual([`${continuation}/prepare`]);
    await expect(returnAfterClosedOffer(author, f.kv, acceptedDraft)).rejects.toThrow(/not confirmed/);
    expect((await f.read()).handoffDraft?.offering?.state).toBe("dispatching");
    expect(sent).toBe(2);

    if (process.env.MINI_P98_CLOSE_UI) {
      const other = await call("POST", "/auth/login", undefined, { email: "recipient@fixture.test", password: recipientPassword });
      expect(other.token).not.toBe(b.token);
      const successor = prepared.successorId;
      await call("POST", `${continuation}/start`, other.token,
        { version: 2, successorId: successor, dispatchId: "isolated-start" });
      const button = (label: string) => [...panel.querySelectorAll("button")].find(node => node.textContent === label);
      const push = async (label: string) => {
        await vi.waitFor(() => expect(button(label)?.disabled, label).toBe(false));
        await act(async () => button(label)?.click());
      };
      await act(async () => { render(null, panel); });
      await act(async () => { render(<HandoffPreview mini={recipient as never} params={{ ...sourceRef, account: recipientContext.account }} />, panel); });
      await push("Check for saved result");
      await vi.waitFor(() => expect(panel.textContent).toContain("Portal has one start receipt"));
      await push("Review closing this attempt");
      expect(panel.textContent).toContain("does not stop a model");
      expect(request.mock.calls.filter(([, method, route]) => method === "POST" && route.endsWith("/close"))).toHaveLength(0);
      loseCloseResponse = true;
      await push("Close attempt without a result");
      await vi.waitFor(() => expect(panel.textContent).toContain("Portal did not confirm closure"));
      expect(button("Prepare next step")).toBeUndefined();
      await push("Check Portal");
      await vi.waitFor(() => expect(panel.textContent).toContain("Previous attempt closed without a saved result"));
      expect(request.mock.calls.filter(([, method, route]) => method === "GET" && route.endsWith(`/closed/${successor}`))).toHaveLength(1);
      const exact = await call("GET", `${continuation}/closed/${successor}`, other.token);
      expect(exact.closedAttempt).toMatchObject({ state: "closed_unconfirmed", successorId: successor });
      const newDraft = panel.querySelector("textarea");
      if (!newDraft) throw new Error("Missing separate draft field");
      expect(newDraft.value).toBe("");
      await act(async () => { newDraft.value = "Write a separate checklist."; newDraft.dispatchEvent(new Event("input", { bubbles: true })); });
      await push("Prepare separate step");
      await vi.waitFor(() => expect(panel.textContent).toContain("Saved in Portal. Nothing has started."));
      const replacement = await call("GET", continuation, other.token);
      expect(replacement.preparation.successorId).not.toBe(successor);
      expect(replacement.preparation).toMatchObject({ state: "prepared", instruction: "Write a separate checklist." });
      expect(request.mock.calls.filter(([, method]) => method === "POST").map(([, , route]) => route)).toEqual([
        `${continuation}/prepare`, `${continuation}/close`, `${continuation}/prepare`,
      ]);
      expect(localModel).not.toHaveBeenCalled();
      await push("Choose model for this step");
      const picker = panel.querySelector("select");
      if (!picker) throw new Error("Missing model picker for the separate step");
      await act(async () => { picker.value = "0"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
      await push("Start text-only step");
      await vi.waitFor(() => expect(panel.textContent).toContain("One separate checklist."));
      expect(localModel).toHaveBeenCalledTimes(1);
      expect(localModel.mock.calls[0]?.[0]).toMatchObject({ provider: "fixture-local", model: "fixture-text", tools: [], textOnly: true });
      const final = await call("GET", continuation, other.token);
      expect(final.preparation).toMatchObject({ successorId: replacement.preparation.successorId, state: "completed", output: "One separate checklist." });
      expect(final.closedAttempt).toEqual(exact.closedAttempt);
    }

    const pack = process.env.MINI_P43_TEXT_AGENT_PACKAGE;
    if (pack) {
      const calls: { model: string; messages: { role: string; content: string }[]; tools?: unknown[] }[] = [];
      const provider = createHttpServer(async (req, res) => {
        if (req.method === "GET") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "fixture-text" }] })); return; }
        let body = "";
        for await (const x of req) body += String(x);
        const input = JSON.parse(body);
        calls.push(input);
        res.writeHead(200, { "content-type": "text/event-stream" });
        const chunk = (choices: unknown[]) => res.write(`data: ${JSON.stringify({ id: "fixture-result", object: "chat.completion.chunk", model: input.model, choices })}\n\n`);
        chunk([{ index: 0, delta: { content: "The teammate’s text result." } }]);
        chunk([{ index: 0, delta: {}, finish_reason: "stop" }]);
        res.end("data: [DONE]\n\n");
      });
      provider.listen(0, "127.0.0.1");
      await once(provider, "listening");
      const address = provider.address();
      if (!address || typeof address === "string") throw new Error("No model fixture port");
      const reservation = createServer();
      reservation.listen(0, "127.0.0.1");
      await once(reservation, "listening");
      const hostAddr = reservation.address();
      if (!hostAddr || typeof hostAddr === "string") throw new Error("No host fixture port");
      await new Promise<void>((resolve) => reservation.close(() => resolve()));
      const hostUrl = `http://127.0.0.1:${hostAddr.port}`;
      const agentHost = spawn(binary, ["serve", "--dev", "--profile", join(home, "recipient-host-profile"), "--port", String(hostAddr.port)], {
        cwd: home, env: { PATH: "/usr/bin:/bin", HOME: home, MINI_HOME: home, MINI_KEYSTORE: "keyfile", MINI_SHELL_ENV: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let hostLog = "";
      agentHost.stdout?.on("data", (x) => { hostLog += String(x); });
      agentHost.stderr?.on("data", (x) => { hostLog += String(x); });
      const oldUrl = window.location.href;
      const setFixtureUrl = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
      try {
        await vi.waitFor(() => expect(hostLog.includes("Mini host running")).toBe(true), { timeout: 5000 });
        // The app's dev shell token requires requests from the local host's own document.
        setFixtureUrl(hostUrl);
        const shellResponse = await fetch(`${hostUrl}/api/v1/dev/shell-token`, { signal: AbortSignal.timeout(4000) });
        if (!shellResponse.ok) throw new Error(`Fixture shell token returned ${shellResponse.status}`);
        const shell = (await shellResponse.json()).token;
        const admin = async (method: string, path: string, body?: unknown) => {
          const r = await fetch(`${hostUrl}/api/v1${path}`, { method, signal: AbortSignal.timeout(5000),
            headers: { Authorization: `Bearer ${shell}`, "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body) });
          if (!r.ok) throw new Error(`Fixture host ${method} ${path} returned ${r.status}: ${(await r.json()).error?.message ?? "Unknown"}`);
          return r.json();
        };
        const account = (await admin("POST", "/accounts", { portalUrl: new URL(origin).origin, email: "recipient@fixture.test", password: recipientPassword })).id;
        const context = { account, org, workspace: `${account}/${ws}`, project };
        await admin("PUT", "/contexts/active", context);
        await admin("POST", "/models/providers", { id: "recipient-fixture", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, models: ["fixture-text"], default: true });
        const install = await admin("POST", "/apps/install", { source: { kind: "file", path: pack } });
        if (install.status === "review") await admin("POST", "/apps/install/confirm", { reviewId: install.review.id,
          grants: install.review.capabilities.filter((c: { autoGranted: boolean; id: string }) => !c.autoGranted && ["model", "portal.api"].includes(c.id)).map((c: { id: string }) => c.id) });
        const token = (await admin("POST", "/apps/dev.mini.agent/token", {})).token;
        const client = createMini({ fetch: globalThis.fetch, WebSocket: undefined });
        await client.ready({ standalone: { hostUrl, token, context, app: { id: "dev.mini.agent", version: "fixture" },
          view: { id: "handoff-preview", instance: "fixture", slot: "pane" } } });
        const ref = { ...sourceRef, account };
        const exact = await loadHandoffPreview(client, ref);
        const duplicateView = await loadHandoffPreview(client, ref);
        const result = await runHandoffText(client, ref, exact, { provider: "recipient-fixture", id: "fixture-text" });
        expect(result.output).toBe("The teammate’s text result.");
        await expect(runHandoffText(client, ref, duplicateView, { provider: "recipient-fixture", id: "fixture-text" })).rejects.toThrow();
        expect(calls).toHaveLength(1);
        expect(calls[0].tools ?? []).toEqual([]);
        expect(JSON.stringify(calls[0].messages)).toContain("Draft the release note from the shared decision.");
        expect(JSON.stringify(calls[0].messages)).not.toContain("Private source text");
        expect((await call("GET", continuation, b.token)).preparation.state).toBe("completed");
        await expect(claimGraph(f.kv, newPark.id, "stale-author")).rejects.toThrow(/parked/);
      } finally {
        setFixtureUrl(oldUrl);
        provider.closeAllConnections();
        await new Promise<void>((resolve) => provider.close(() => resolve()));
        if (agentHost.exitCode === null && agentHost.signalCode === null) {
          const exited = once(agentHost, "exit");
          agentHost.kill("SIGTERM");
          await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 1200))]);
          // This is only the disposable child spawned inside this test.
          if (agentHost.exitCode === null && agentHost.signalCode === null) agentHost.kill("SIGKILL");
          await exited;
        }
      }
    }
  } finally {
    if (processFixture.exitCode === null && processFixture.signalCode === null) {
      const exited = once(processFixture, "exit");
      processFixture.kill("SIGTERM");
      await exited;
    }
    await rm(home, { recursive: true, force: true });
  }
}, 15000);

it("keeps an unconfirmed reservation parked, but a definite refusal allows editing again", async () => {
  const f = await fixture();
  f.request.mockRejectedValueOnce(new Error("connection state unknown"));
  await expect(sendGraphHandoff(f.mini, f.kv, f.graph, "recipient", copy, () => {})).rejects.toThrow(/Check Portal/);
  const reserved = await f.read();
  expect(await checkGraphHandoff(f.mini, reserved)).toBeUndefined();
  await expect(returnAfterClosedOffer(f.mini, f.kv, reserved)).rejects.toThrow(/not confirmed/);
  expect((await f.read()).handoffDraft?.offering).toBeDefined();

  const next = await fixture();
  next.request.mockRejectedValueOnce(Object.assign(new Error("Recipient no longer works on the project"), { status: 403 }));
  await expect(sendGraphHandoff(next.mini, next.kv, next.graph, "recipient", copy, () => {})).rejects.toThrow(/no longer/);
  const unsent = await next.read();
  expect(unsent.handoffDraft?.offering).toBeUndefined();
  expect(unsent.handoffDraft?.id).toBe("draft");
});

it("can clear a preparation that never reached dispatch, but not once dispatch has the fence", async () => {
  const f = await fixture();
  const prepared = await reserveHandoffOffer(f.kv, "graph", "draft", "recipient", "reserved-1");
  expect((await discardUnsentHandoff(f.mini, f.kv, prepared)).handoffDraft).toBeUndefined();
  await expect(dispatchHandoffOffer(f.kv, "graph", "draft", "reserved-1")).rejects.toThrow(/changed/);
  expect(posts(f.request)).toHaveLength(0);

  const next = await fixture();
  const copy = await reserveHandoffOffer(next.kv, "graph", "draft", "recipient", "reserved-2");
  await dispatchHandoffOffer(next.kv, "graph", "draft", "reserved-2");
  await expect(discardUnsentHandoff(next.mini, next.kv, copy)).rejects.toThrow(/changed/);
  expect((await next.read()).handoffDraft?.offering?.state).toBe("dispatching");
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
