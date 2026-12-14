// Assistant closes tabs with approval: browser.tabs.close.v1. The approval card is the agent's own (the action is `destructive`);
// here: only the tabs the rule allows close, the person's own tabs need the per-run yes first, every closed tab lands in recently
// closed tabs, ONE Browser toast offers ONE Undo (plus one text-only shell notice), and nothing from a page reaches the answer.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const posted: Record<string, unknown>[] = [];
vi.mock("./shell", async (orig) => ({ ...(await orig<typeof import("./shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

// closeUnpinnedTabs can be replaced for one test (a batch that closes nothing); every other test runs the real one.
const override: { closeUnpinnedTabs?: (ids: readonly string[]) => Promise<{ closed: string[]; evicted: number }> } = {};
vi.mock("./tabActions", async (orig) => {
  const real = await orig<typeof import("./tabActions")>();
  return { ...real, closeUnpinnedTabs: (ids: readonly string[]) => (override.closeUnpinnedTabs ?? real.closeUnpinnedTabs)(ids) };
});

import { Main } from "./ui/Main";
import { ready as init, mini } from "./mini";
import { boot, dispatch, tabs } from "./state";
import { toasts } from "./live";
import { accessRequests, answerAccess, grants, revokeAccess } from "./access";
import { closeTabsAction } from "./agentCloseAction";
import { closedList, closeUnpinnedTabs, loadClosed } from "./tabActions";
import { owners } from "./pages";
import { AGENT_CLOSE_MAX } from "./core/agentClose";
import { CLOSED_CAP } from "./core/closed";
import { grant, runKey } from "./core/access";
import { KV } from "./core/types";
import manifest from "../manifest.json";

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
let root: HTMLElement;
let clock = 0;
let notifies: string[] = [];
let capSpy: { mockRestore(): void };

const open = (id: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/`, now: Date.now() + ++clock, ...extra } as Parameters<typeof dispatch>[0]);
const ids = () => tabs.peek().tabs.map((t) => t.id).filter((id) => !id.startsWith("t_"));
/** The person has already said yes for this run. */
const allow = (run?: string) => { grants.value = grant(grants.value, runKey(run), Date.now()); };
/** Answer the question the assistant is waiting on. */
const answerFirst = (yes: boolean) => {
  const ask = accessRequests.value[0];
  if (!ask) throw new Error("No question is waiting");
  answerAccess(ask.id, yes);
};
const run = async (input: unknown) => { let out: Awaited<ReturnType<typeof closeTabsAction>> | undefined; await act(async () => { out = await closeTabsAction(input as never); await wait(30); }); return out as NonNullable<typeof out>; };
const fails = async (input: unknown) => { let err: unknown; await act(async () => { try { await closeTabsAction(input as never); } catch (e) { err = e; } await wait(30); }); return err as { code: string; message: string } | undefined; };
/** The test host has no error toast and hands out a fresh `ui` each time, so give the whole `ui` one for the test (undone by restoreAllMocks). */
const stubToastError = () => {
  const fn = vi.fn(), ui = { ...mini.ui, toastError: fn };
  vi.spyOn(mini, "ui", "get").mockReturnValue(ui as never);
  return fn;
};
/** Each id left out, with its reason. */
const reasons = (r: { skipped: { id: string; reason: string }[] }) => Object.fromEntries(r.skipped.map((s) => [s.id, s.reason]));

beforeEach(async () => {
  posted.length = 0; toasts.value = []; notifies = []; override.closeUnpinnedTabs = undefined;
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  await mini.kv.set(KV.closed, []); await mini.kv.set(KV.agentStop, 0); await loadClosed();
  owners.value = {};
  revokeAccess(); accessRequests.value = [];
  const cap = mini.cap.bind(mini);
  capSpy = vi.spyOn(mini, "cap").mockImplementation(((c: string, m: string, a: { text?: string }) => {
    if (c === "notify") { notifies.push(String(a?.text ?? "")); return Promise.resolve(undefined); }
    return (cap as (...x: unknown[]) => unknown)(c, m, a);
  }) as never);
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await wait(60); });
});
afterEach(() => { render(null, root); root.remove(); capSpy.mockRestore(); vi.restoreAllMocks(); document.body.innerHTML = ""; toasts.value = []; owners.value = {}; revokeAccess(); });

it("closes the picked tabs into recently closed tabs and answers counts and ids only", async () => {
  await open("a"); await open("b"); await open("c"); allow();
  const r = await run({ tabIds: ["a", "b"] });
  expect(r).toMatchObject({ ok: true, closed: 2, closedIds: ["a", "b"], skipped: [] });
  expect(ids()).toEqual(["c"]);
  expect(closedList.peek()).toHaveLength(2);
  expect(r).not.toHaveProperty("undo");
  expect(typeof (r as { note?: string }).note).toBe("string");
});

it("leaves pinned, snoozed, agent, private, Peek, blank and unknown ids open and says why", async () => {
  await open("pn"); await dispatch({ type: "pin", id: "pn", pinned: true });
  await open("sn"); await dispatch({ type: "snooze", id: "sn", until: Date.now() + 3_600_000, now: Date.now() });
  await open("ag", { agent: true }); await open("pv", { private: true });
  await open("bl", { url: "mini://newtab" }); await open("ok"); await open("pk", { peek: true }); allow();
  expect(ids()).toContain("pk");
  const r = await run({ tabIds: ["pn", "sn", "ag", "pv", "pk", "bl", "nope", "ok"] });
  expect(r.closedIds).toEqual(["ok"]);
  expect(reasons(r)).toEqual({ pn: "pinned", sn: "snoozed", ag: "agent", pv: "not_found", pk: "not_found", bl: "blank", nope: "not_found" });
  expect(ids().sort()).toEqual(["ag", "bl", "pk", "pn", "pv", "sn"]);
});

it("reads a private tab's id as not_found, the same as an id that does not exist", async () => {
  await open("pv", { private: true }); await open("ok"); allow();
  const r = await run({ tabIds: ["pv", "ghost", "ok"] });
  expect(reasons(r)).toEqual({ pv: "not_found", ghost: "not_found" });
});

it(`closes at most ${AGENT_CLOSE_MAX} tabs per call and says too_many for the rest`, async () => {
  const n = AGENT_CLOSE_MAX + 2;
  for (let i = 0; i < n; i++) await open(`m${String(i).padStart(2, "0")}`);
  allow();
  const all = ids();
  const r = await run({ tabIds: all });
  expect(r.closed).toBe(AGENT_CLOSE_MAX);
  expect(r.skipped).toHaveLength(2);
  expect(r.skipped.every((s) => s.reason === "too_many")).toBe(true);
  expect(ids()).toEqual(r.skipped.map((s) => s.id));
  expect(closedList.peek().length).toBeLessThanOrEqual(CLOSED_CAP);
});

it("closes a duplicate id once and treats __proto__ and constructor as unknown ids", async () => {
  await open("a"); allow();
  const r = await run({ tabIds: ["a", "a", "__proto__", "constructor"] });
  expect(r.closedIds).toEqual(["a"]);
  expect(r.skipped).toEqual([{ id: "__proto__", reason: "not_found" }, { id: "constructor", reason: "not_found" }]);
  expect(closedList.peek()).toHaveLength(1);
});

it("asks about the person's own tab first, and a no closes nothing", async () => {
  await open("a"); await open("b");
  let result: unknown; let error: unknown;
  const call = closeTabsAction({ tabIds: ["a", "b"], runId: "task-1" }).then((v) => { result = v; }, (e) => { error = e; });
  await act(async () => { await wait(60); });
  expect(accessRequests.value).toHaveLength(1);
  expect(ids()).toEqual(["a", "b"]);
  answerFirst(false);
  await call;
  expect(result).toBeUndefined();
  expect((error as { code: string }).code).toBe("request_denied");
  expect(ids()).toEqual(["a", "b"]);
  expect(closedList.peek()).toHaveLength(0);
  // A second call in the same run asks again: the browser does not remember a no (the Agent app does, for the task).
  const again = closeTabsAction({ tabIds: ["a"], runId: "task-1" }).catch(() => undefined);
  await act(async () => { await wait(60); });
  expect(accessRequests.value).toHaveLength(1);
  answerFirst(false);
  await again;
  expect(ids()).toEqual(["a", "b"]);
});

it("a yes closes the tabs, covers a second call in the same run, and a different run asks again", async () => {
  await open("a"); await open("b"); await open("c");
  const first = closeTabsAction({ tabIds: ["a"], runId: "task-1" });
  await act(async () => { await wait(60); });
  expect(accessRequests.value).toHaveLength(1);
  answerFirst(true);
  expect((await first).closedIds).toEqual(["a"]);
  const second = await run({ tabIds: ["b"], runId: "task-1" });
  expect(second.closedIds).toEqual(["b"]);
  expect(accessRequests.value).toHaveLength(0);
  const other = closeTabsAction({ tabIds: ["c"], runId: "task-2" }).catch(() => undefined);
  await act(async () => { await wait(60); });
  expect(accessRequests.value).toHaveLength(1);
  expect(ids()).toEqual(["c"]);
  answerFirst(false);
  await other;
});

it("asks again after Stop takes the yes back, and refuses at once in the minute after Stop", async () => {
  await open("a"); await open("b"); allow("task-1");
  expect((await run({ tabIds: ["a"], runId: "task-1" })).closedIds).toEqual(["a"]);
  revokeAccess();
  const again = closeTabsAction({ tabIds: ["b"], runId: "task-1" }).catch(() => undefined);
  await act(async () => { await wait(60); });
  expect(accessRequests.value).toHaveLength(1);
  answerFirst(false);
  await again;
  await mini.kv.set(KV.agentStop, Date.now());
  const err = await fails({ tabIds: ["b"], runId: "task-1" });
  expect(err?.code).toBe("request_denied");
  expect(accessRequests.value).toHaveLength(0);
  expect(ids()).toEqual(["b"]);
});

it("does not ask when nothing can be closed", async () => {
  await open("pn"); await dispatch({ type: "pin", id: "pn", pinned: true }); await open("pv", { private: true });
  const r = await run({ tabIds: ["pn", "pv", "ghost"] });
  expect(r).toMatchObject({ ok: true, closed: 0, closedIds: [] });
  expect(r.skipped).toHaveLength(3);
  expect(accessRequests.value).toHaveLength(0);
  expect(toasts.value).toHaveLength(0);
  expect(notifies).toEqual([]);
});

it("keeps a tab that was pinned while the question was open", async () => {
  await open("a"); await open("b");
  const call = closeTabsAction({ tabIds: ["a", "b"], runId: "task-1" });
  await act(async () => { await wait(60); });
  await dispatch({ type: "pin", id: "a", pinned: true });
  answerFirst(true);
  const r = await call;
  expect(r.closedIds).toEqual(["b"]);
  expect(reasons(r)).toEqual({ a: "pinned" });
  expect(ids()).toEqual(["a"]);
});

it("shows one Browser toast with one Undo that brings every closed tab back", async () => {
  await open("a"); await open("b"); await open("c"); allow();
  await run({ tabIds: ["a", "b", "c"] });
  expect(toasts.value).toHaveLength(1);
  expect(toasts.value[0]?.text).toBe("The agent closed 3 tabs.");
  expect(toasts.value[0]?.action?.label).toBe("Undo");
  expect(ids()).toEqual([]);
  await act(async () => { toasts.value[0]?.action?.run(); await wait(150); });
  expect(ids().sort()).toEqual(["a", "b", "c"]);
});

it("says “1 tab” for one tab", async () => {
  await open("a"); allow();
  await run({ tabIds: ["a"] });
  expect(toasts.value[0]?.text).toBe("The agent closed 1 tab.");
});

it("sends one text-only shell notice with the count, and a failing notice does not fail the action", async () => {
  await open("a"); await open("b"); allow();
  await run({ tabIds: ["a", "b"] });
  expect(notifies).toHaveLength(1);
  expect(notifies[0]).toContain("2 tabs");
  capSpy.mockRestore();
  vi.spyOn(mini, "cap").mockRejectedValue(new Error("no shell") as never);
  await open("c");
  const r = await run({ tabIds: ["c"] });
  expect(r.closedIds).toEqual(["c"]);
});

it("puts no page title or address in the answer, the toast or the notice", async () => {
  await open("a"); await dispatch({ type: "update", id: "a", patch: { title: "SECRET-TITLE-123", url: "https://secret.example/x" } }); allow();
  const r = await run({ tabIds: ["a"] });
  const seen = JSON.stringify([r, toasts.value.map((t) => t.text), notifies]);
  expect(r.closedIds).toEqual(["a"]);
  expect(seen).not.toContain("SECRET-TITLE-123");
  expect(seen).not.toContain("secret.example");
});

it("reports in_use and raises no toast or notice when every tab was pinned during the close", async () => {
  await open("a"); await open("b"); allow();
  override.closeUnpinnedTabs = async () => {
    await dispatch({ type: "pin", id: "a", pinned: true }, { type: "pin", id: "b", pinned: true });
    return { closed: [], evicted: 0 };
  };
  const r = await run({ tabIds: ["a", "b"] });
  expect(r).toMatchObject({ ok: true, closed: 0, closedIds: [], note: "Nothing was closed. Those tabs were in use." });
  expect(reasons(r)).toEqual({ a: "in_use", b: "in_use" });
  expect(toasts.value).toHaveLength(0);
  expect(notifies).toEqual([]);
  expect(ids()).toEqual(["a", "b"]);
});

it("closes the free tabs and names the one that was pinned during the close", async () => {
  await open("a"); await open("b"); await open("c"); allow();
  override.closeUnpinnedTabs = async (list) => {
    override.closeUnpinnedTabs = undefined;
    await dispatch({ type: "pin", id: "b", pinned: true });
    return closeUnpinnedTabs(list);
  };
  const r = await run({ tabIds: ["a", "b", "c"] });
  expect(r.closed).toBe(2);
  expect([...r.closedIds].sort()).toEqual(["a", "c"]);
  expect(reasons(r)).toEqual({ b: "in_use" });
  expect(ids()).toEqual(["b"]);
  expect(toasts.value).toHaveLength(1);
  expect(toasts.value[0]?.text).toBe("The agent closed 2 tabs.");
  expect(notifies[0]).toContain("2 tabs");
});

it("does not count a tab the person closed by hand while the batch ran", async () => {
  await open("a"); await open("b"); await open("c"); allow();
  override.closeUnpinnedTabs = async (list) => {
    override.closeUnpinnedTabs = undefined;
    await dispatch({ type: "close", id: "b" });
    return closeUnpinnedTabs(list);
  };
  const r = await run({ tabIds: ["a", "b", "c"] });
  expect(r.closed).toBe(2);
  expect([...r.closedIds].sort()).toEqual(["a", "c"]);
  expect(reasons(r)).toEqual({ b: "not_found" });
  expect(toasts.value[0]?.text).toBe("The agent closed 2 tabs.");
  expect(notifies[0]).toContain("2 tabs");
  expect(closedList.peek().map((e) => e.tabId).sort()).toEqual(["a", "c"]);
});

it("refuses in the minute after Stop and closes nothing", async () => {
  await open("a"); allow();
  await mini.kv.set(KV.agentStop, Date.now());
  const err = await fails({ tabIds: ["a"] });
  expect(err?.code).toBe("request_denied");
  expect(ids()).toEqual(["a"]);
});

it.each([[undefined], [{}], [{ tabIds: [] }], [{ tabIds: "a" }], [{ tabIds: [1, 2] }]])("rejects tab ids that are not a list of ids (%j)", async (input) => {
  await open("a"); allow();
  const err = await fails(input);
  expect(err?.code).toBe("invalid_input");
  expect(err?.message).toBe("tabIds must list at least one tab id from the tab list.");
  expect(ids()).toEqual(["a"]);
});

it("says Browser could not close the tabs, not that they were in use, when the close cannot be written", async () => {
  await open("a"); await open("b"); allow();
  const set = mini.kv.set.bind(mini.kv);
  vi.spyOn(mini.kv, "set").mockImplementation(((k: string, v: unknown) => (k === KV.closed ? Promise.reject(new Error("disk")) : set(k, v))) as never);
  const err = await fails({ tabIds: ["a", "b"] });
  expect(err?.code).toBe("internal");
  expect(err?.message).toBe("Browser couldn’t close those tabs just now. Nothing was closed.");
  expect(ids()).toEqual(["a", "b"]);
  expect(toasts.value).toHaveLength(0);
  expect(notifies).toEqual([]);
});

it("Undo says so when the tabs can no longer be brought back", async () => {
  await open("a"); await open("b"); allow();
  await run({ tabIds: ["a", "b"] });
  const toastError = stubToastError();
  await mini.kv.set(KV.closed, []);
  await act(async () => { toasts.value[0]?.action?.run(); await wait(150); });
  expect(toastError).toHaveBeenCalledWith("Those tabs can’t be brought back now. They may be open again already.");
  expect(ids()).toEqual([]);
});

it("Undo says how many came back when only some can", async () => {
  await open("a"); await open("b"); await open("c"); allow();
  await run({ tabIds: ["a", "b", "c"] });
  const stored = (await mini.kv.get(KV.closed)) as unknown[];
  expect(stored).toHaveLength(3);
  await mini.kv.set(KV.closed, stored.slice(1));
  await act(async () => { toasts.value[0]?.action?.run(); await wait(150); });
  expect(ids()).toHaveLength(2);
  expect(toasts.value.map((t) => t.text)).toContain("Brought back 2 of 3 tabs.");
});

it("Undo says it could not confirm when reopening fails", async () => {
  await open("a"); await open("b"); allow();
  await run({ tabIds: ["a", "b"] });
  const toastError = stubToastError();
  const set = mini.kv.set.bind(mini.kv);
  vi.spyOn(mini.kv, "set").mockImplementation(((k: string, v: unknown) => (k === KV.closed ? Promise.reject(new Error("disk")) : set(k, v))) as never);
  await act(async () => { toasts.value[0]?.action?.run(); await wait(150); });
  expect(toastError).toHaveBeenCalledWith("Browser couldn’t confirm Undo. Check which tabs reopened before trying again.");
  expect(ids()).toEqual([]);
});

it("is in the manifest as a destructive UI action that needs tabIds, with no preview or titles", () => {
  const entry = manifest.actions.find((a) => a.id === "browser.tabs.close.v1") as unknown as Record<string, unknown> & { description: string; input: { required: string[]; properties: Record<string, { maxLength?: number }> } };
  expect(entry).toBeTruthy();
  expect(entry.handler).toBe("ui");
  expect(entry.sideEffect).toBe("destructive");
  expect(entry.input.required).toEqual(["tabIds"]);
  expect(entry.input.properties.runId?.maxLength).toBe(80);
  // The words the assistant reads must name the real limit.
  expect(entry.description).toContain(`at most ${AGENT_CLOSE_MAX} tabs`);
  expect(entry.input.properties).not.toHaveProperty("titles");
  expect(entry).not.toHaveProperty("preview");
  expect(manifest.actions.filter((a) => a.id === "browser.tabs.close.v1")).toHaveLength(1);
});
