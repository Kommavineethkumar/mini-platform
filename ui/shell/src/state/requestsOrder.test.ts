// @vitest-environment happy-dom
// Two reads of the open requests may answer out of turn (one ends as the next is asked): the newer list stays. A read that fails
// takes no request away, and is made again: a request that waits on the host is always shown somewhere.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest, ContextsTree, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { connection, handleEvent, loadContext, pendingRequests, refreshRequests, requestAnswered } from "./store";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); pendingRequests.value = []; connection.value = "online"; });

const asks = (id: string) => ({ id, kind: "capability", status: "pending", actor: { kind: "app", appId: "dev.mini.files" }, summary: "Files asks to use your files", risk: "medium", detail: {}, createdAt: 1, expiresAt: Date.now() + 60_000, routedTo: "user" } as unknown as ApprovalRequest);
const shown = () => pendingRequests.value.map((r) => r.id);

it("an older answer that lands late does not take a new request away", async () => {
  const answers: ((list: ApprovalRequest[]) => void)[] = [];
  vi.spyOn(api, "requests").mockImplementation(() => new Promise((r) => { answers.push(r); }));
  const older = refreshRequests(), newer = refreshRequests();
  answers[1]?.([{ id: "req_new", kind: "capability", status: "pending", actor: { kind: "app", appId: "dev.mini.files" }, summary: "Files asks to use your files", risk: "medium", detail: {}, createdAt: 1, expiresAt: Date.now() + 60_000, routedTo: "user" } as unknown as ApprovalRequest]);
  await newer;
  answers[0]?.([]);
  await older;
  expect(pendingRequests.value.map((r) => r.id)).toEqual(["req_new"]);
});

describe("switching workspace", () => {
  const tree = (workspace: string): ContextsTree => ({ local: [{ id: "local:a", name: "A" }, { id: "local:b", name: "B" }], accounts: [], active: { workspace } });
  const go = async (to: string) => {
    vi.spyOn(api, "contexts").mockResolvedValue(tree(to));
    vi.stubGlobal("fetch", async () => new Response("[]", { headers: { "Content-Type": "application/json" } }));
    vi.spyOn(api, "layout").mockResolvedValue(null as never);
    vi.spyOn(api, "sessions").mockResolvedValue([]);
    await loadContext(false, true);
  };

  it("a read that began with the switch and lands late does not take a new request away", async () => {
    vi.spyOn(api, "requests").mockResolvedValue([]);
    await go("local:a");
    let late: ((list: ApprovalRequest[]) => void) | undefined;
    vi.mocked(api.requests).mockImplementationOnce(() => new Promise((r) => { late = r; }));
    await go("local:b");
    // Asked while the panes swap: the event has the list read again, and that answer is in first.
    vi.mocked(api.requests).mockResolvedValue([asks("req_new")]);
    await refreshRequests();
    expect(shown()).toEqual(["req_new"]);
    late?.([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(shown()).toEqual(["req_new"]);
  });

  it("a read that fails leaves the requests that wait, and is made again", async () => {
    vi.spyOn(api, "requests").mockResolvedValue([]);
    await go("local:b");
    pendingRequests.value = [asks("req_1")];
    vi.useFakeTimers();
    vi.mocked(api.requests).mockRejectedValueOnce(new Error("busy")).mockResolvedValue([asks("req_1"), asks("req_2")]);
    await go("local:a");
    await vi.advanceTimersByTimeAsync(0);
    expect(shown()).toEqual(["req_1"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(shown()).toEqual(["req_1", "req_2"]);
  });
});

it("a new request is shown although the first read after its event failed", async () => {
  vi.useFakeTimers();
  const read = vi.spyOn(api, "requests").mockRejectedValueOnce(new Error("busy")).mockRejectedValueOnce(new Error("busy")).mockResolvedValue([asks("req_1")]);
  connection.value = "online";
  handleEvent({ type: "request.created", at: Date.now(), request: { id: "req_1" } } as unknown as MiniEvent);
  await vi.advanceTimersByTimeAsync(100);
  expect(shown()).toEqual([]);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(shown()).toEqual(["req_1"]);
  // Once it is in, it stops asking.
  const n = read.mock.calls.length;
  await vi.advanceTimersByTimeAsync(120_000);
  expect(read.mock.calls.length).toBe(n);
});

it("an answer the host took is one, although the list could not be read after it", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  pendingRequests.value = [asks("req_1"), asks("req_2")];
  vi.spyOn(api, "requests").mockRejectedValue(new Error("busy"));
  await expect(requestAnswered("req_1")).resolves.toBeUndefined();
  expect(shown()).toEqual(["req_2"]);
});
