import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEntries, planAction } from "./core/sidebar";

const setMuted = vi.fn();
const evalFn = vi.fn();
const quietToast = vi.fn();
vi.mock("./webview", () => ({ wv: { setMuted: (...a: unknown[]) => setMuted(...a), eval: (...a: unknown[]) => evalFn(...a) } }));
vi.mock("./live", () => ({ quietToast: (...a: unknown[]) => quietToast(...a) }));

const A = await import("./pageAudio");
afterEach(() => { vi.useRealTimers(); });

function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const hear = (tabId: string) => { A.audible.value = new Set([...A.audible.value, tabId]); };
const status = (tabId: string) => A.muteStatus.value[tabId];

beforeEach(() => {
  setMuted.mockReset(); evalFn.mockReset(); quietToast.mockReset();
  for (const id of ["wv1", "wv2", "wv3"]) A.forgetPageAudio(id);
  A.audible.value = new Set();
  A.muteStatus.value = {};
});

describe("mutePage", () => {
  it("keeps the tab audible and pending until muteState confirms", async () => {
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", documents: 1, pending: 1 });
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    expect(A.audible.value.has("t1")).toBe(true);
    // Native audible events keep reporting what the documents hear meanwhile.
    A.handleAudible("wv1", "t1", { audible: true, muted: true }, true);
    expect(A.audible.value.has("t1")).toBe(true);
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
    expect(evalFn).not.toHaveBeenCalled();
  });

  it("shows an actionable failure when a pending mute fails, and retries the same state", async () => {
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    A.handleMuteState("wv1", { muted: true, state: "failed", error: "frame refused" });
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: "frame refused" });
    expect(A.audible.value.has("t1")).toBe(true);
    expect(quietToast).toHaveBeenCalledWith("This tab couldn't be muted.", expect.objectContaining({ label: "Try again" }), 8000);
    setMuted.mockResolvedValueOnce({ ok: true, muted: true, state: "confirmed" });
    quietToast.mock.calls[0][1].run();
    await vi.waitFor(() => expect(status("t1")).toBeUndefined());
    expect(setMuted).toHaveBeenLastCalledWith("wv1", true, expect.any(String));
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("stays silent when another view instance holds the page, and does not ask again for the same state", async () => {
    setMuted.mockRejectedValueOnce(Object.assign(new Error("That page belongs to another view instance."), { code: "forbidden" }));
    await A.mutePage("wv1", false, "t1", { ifChanged: true });
    expect(status("t1")).toBeUndefined();
    expect(quietToast).not.toHaveBeenCalled();
    expect(evalFn).not.toHaveBeenCalled();
    await A.mutePage("wv1", false, "t1", { ifChanged: true });
    expect(setMuted).toHaveBeenCalledTimes(1);
  });

  it("treats a host refusal as a visible failure without the eval fallback", async () => {
    setMuted.mockRejectedValueOnce(Object.assign(new Error("The page was not muted everywhere"), { code: "upstream_error" }));
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toMatchObject({ state: "failed", muted: true });
    expect(evalFn).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledTimes(1);
  });

  it("is pending while in flight and drops audibility on a confirmed answer", async () => {
    hear("t1");
    const d = deferred<unknown>(); setMuted.mockReturnValueOnce(d.promise);
    const run = A.mutePage("wv1", true, "t1");
    expect(status("t1")?.state).toBe("pending");
    expect(A.audible.value.has("t1")).toBe(true);
    d.resolve({ ok: true, muted: true, state: "confirmed", documents: 2 });
    await run;
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("applies a muteState that outran its pending answer", async () => {
    const d = deferred<unknown>(); setMuted.mockReturnValueOnce(d.promise);
    const run = A.mutePage("wv1", true, "t1");
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    expect(status("t1")?.state).toBe("pending");
    d.resolve({ ok: false, muted: true, state: "pending", pending: 1 });
    await run;
    expect(status("t1")).toBeUndefined();
  });

  it("ignores answers and events of a superseded request", async () => {
    hear("t1");
    const first = deferred<unknown>(); setMuted.mockReturnValueOnce(first.promise);
    const muting = A.mutePage("wv1", true, "t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: false, state: "pending", pending: 1 });
    await A.mutePage("wv1", false, "t1");
    first.resolve({ ok: true, muted: true, state: "confirmed" });
    await muting;
    expect(status("t1")).toEqual({ muted: false, state: "pending" });
    expect(A.audible.value.has("t1")).toBe(true);
    // A late event for the mute must not settle the unmute.
    A.handleMuteState("wv1", { muted: true, state: "failed", error: "late" });
    expect(status("t1")).toEqual({ muted: false, state: "pending" });
    expect(quietToast).not.toHaveBeenCalled();
    A.handleMuteState("wv1", { muted: false, state: "confirmed" });
    expect(status("t1")).toBeUndefined();
  });

  it("ignores a rejection of a superseded request", async () => {
    const first = deferred<unknown>(); setMuted.mockReturnValueOnce(first.promise);
    const muting = A.mutePage("wv1", true, "t1");
    setMuted.mockResolvedValueOnce({ ok: true, muted: false, state: "confirmed" });
    await A.mutePage("wv1", false, "t1");
    first.reject(Object.assign(new Error("refused"), { code: "upstream_error" }));
    await muting;
    expect(status("t1")).toBeUndefined();
    expect(quietToast).not.toHaveBeenCalled();
    expect(evalFn).not.toHaveBeenCalled();
  });

  it("forgets a pending request when the page goes away", async () => {
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    A.forgetPageAudio("wv1");
    expect(status("t1")).toBeUndefined();
    A.handleMuteState("wv1", { muted: true, state: "failed" });
    expect(status("t1")).toBeUndefined();
  });
});

describe("older hosts", () => {
  it("takes an answer without state as applied", async () => {
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: true, muted: true });
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
    setMuted.mockResolvedValueOnce({ muted: false });
    await A.mutePage("wv1", false, "t1");
    expect(status("t1")).toBeUndefined();
    expect(evalFn).not.toHaveBeenCalled();
  });

  it("falls back to media-element muting when setMuted is missing", async () => {
    setMuted.mockRejectedValueOnce(Object.assign(new Error("unknown op"), { code: "unsupported_role" }));
    evalFn.mockResolvedValueOnce(undefined);
    await A.mutePage("wv1", true, "t1");
    expect(evalFn).toHaveBeenCalledWith("wv1", expect.stringContaining("el.muted = true"));
    expect(status("t1")).toBeUndefined();
  });

  it("falls back on an older desktop that has no setMuted operation", async () => {
    setMuted.mockRejectedValueOnce(Object.assign(new Error("host.webview has no operation setMuted."), { code: "not_found" }));
    evalFn.mockResolvedValueOnce(undefined);
    await A.mutePage("wv1", true, "t1");
    expect(evalFn).toHaveBeenCalledTimes(1);
    expect(status("t1")).toBeUndefined();
  });

  it("reports a failure when the fallback cannot reach the page", async () => {
    setMuted.mockRejectedValueOnce(Object.assign(new Error("unknown op"), { code: "unsupported_role" }));
    evalFn.mockRejectedValueOnce(new Error("page inaccessible"));
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toMatchObject({ state: "failed", error: "page inaccessible" });
  });

  it.each([
    ["a timeout", Object.assign(new Error("The host did not answer in time."), { code: "timeout" })],
    ["a refused grant", Object.assign(new Error("Not allowed."), { code: "forbidden" })],
    ["a lost connection", new Error("The connection to Mini was lost.")],
    ["a missing page", Object.assign(new Error("No such page."), { code: "not_found" })],
  ])("shows %s as a failure without the partial eval fallback", async (_what, err) => {
    hear("t1");
    setMuted.mockRejectedValueOnce(err);
    await A.mutePage("wv1", true, "t1");
    expect(evalFn).not.toHaveBeenCalled();
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: (err as Error).message });
    expect(A.audible.value.has("t1")).toBe(true);
    expect(quietToast).toHaveBeenCalledWith("This tab couldn't be muted.", expect.objectContaining({ label: "Try again" }), 8000);
  });

  it("does not confirm, or eval, an answer that neither applied nor named a state", async () => {
    setMuted.mockResolvedValueOnce({ ok: false });
    await A.mutePage("wv1", true, "t1");
    expect(evalFn).not.toHaveBeenCalled();
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: A.UNCONFIRMED });
  });

  it("keeps hiding audible events without a muted field once a mute is settled", async () => {
    setMuted.mockResolvedValueOnce({ ok: true, muted: true });
    await A.mutePage("wv1", true, "t1");
    A.handleAudible("wv1", "t1", { audible: true }, true);
    expect(A.audible.value.has("t1")).toBe(false);
    A.handleAudible("wv2", "t2", { audible: true }, false);
    expect(A.audible.value.has("t2")).toBe(true);
  });
});

describe("syncPageAudio", () => {
  const page = (wvId: string) => ({ wvId, loading: false }) as never;

  it("sends each desired state once and does not drop audibility before confirmation", async () => {
    hear("t1");
    setMuted.mockResolvedValue({ ok: false, muted: true, state: "pending", pending: 1 });
    A.syncPageAudio({ t1: page("wv1") }, [{ id: "t1", muted: true } as never]);
    A.syncPageAudio({ t1: page("wv1") }, [{ id: "t1", muted: true } as never]);
    await vi.waitFor(() => expect(setMuted).toHaveBeenCalledTimes(1));
    expect(A.audible.value.has("t1")).toBe(true);
  });

  it("drops audibility of a muted tab without a page", () => {
    hear("t1");
    A.syncPageAudio({}, [{ id: "t1", muted: true } as never]);
    expect(A.audible.value.has("t1")).toBe(false);
  });
});

describe("unconfirmed and superseded requests", () => {
  it("reads as failed, not confirmed, when no muteState arrives in time, and still takes a late one", async () => {
    vi.useFakeTimers();
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    vi.advanceTimersByTime(A.MUTE_CONFIRM_TIMEOUT - 1);
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    vi.advanceTimersByTime(1);
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: A.UNCONFIRMED });
    expect(A.audible.value.has("t1")).toBe(true);
    expect(quietToast).toHaveBeenCalledWith("This tab's mute wasn't confirmed.", expect.objectContaining({ label: "Try again" }), 8000);
    // The host waits far longer than the Browser does: its late outcome still settles the request.
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
    const retry = quietToast.mock.calls[0]?.[1] as { run: () => void };
    retry.run();
    expect(setMuted).toHaveBeenCalledTimes(1);
  });

  it("stops the confirmation timer once the request settles or the page goes away", async () => {
    vi.useFakeTimers();
    setMuted.mockResolvedValue({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    await A.mutePage("wv2", true, "t2");
    A.forgetPageAudio("wv2");
    vi.advanceTimersByTime(A.MUTE_CONFIRM_TIMEOUT * 2);
    expect(quietToast).not.toHaveBeenCalled();
    expect(status("t1")).toBeUndefined();
    expect(status("t2")).toBeUndefined();
  });

  it("does not take the replaced request's muteState as a same-value retry's outcome", async () => {
    vi.useFakeTimers();
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    vi.advanceTimersByTime(A.MUTE_CONFIRM_TIMEOUT);
    expect(status("t1")?.state).toBe("failed");
    const retry = deferred<unknown>(); setMuted.mockReturnValueOnce(retry.promise);
    const run = A.mutePage("wv1", true, "t1");
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    // The first request's outcome arrives before the retry is answered: it carries no id, so it cannot settle the retry.
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    retry.resolve({ ok: false, muted: true, state: "pending", pending: 1 });
    await run;
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    expect(A.audible.value.has("t1")).toBe(true);
    // Once answered, the host has superseded the first request: the next event is the retry's.
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("still takes an early muteState when no same-value request was replaced", async () => {
    setMuted.mockResolvedValueOnce({ ok: true, muted: false, state: "confirmed" });
    await A.mutePage("wv1", false, "t1");
    const d = deferred<unknown>(); setMuted.mockReturnValueOnce(d.promise);
    const run = A.mutePage("wv1", true, "t1");
    A.handleMuteState("wv1", { muted: true, state: "failed", error: "frame refused" });
    d.resolve({ ok: false, muted: true, state: "pending", pending: 1 });
    await run;
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: "frame refused" });
  });
});

/** The `requestId` the `n`th `setMuted` call carried (from the end when negative). */
const requestOf = (n: number) => setMuted.mock.calls.at(n)![2] as string;

describe("request correlation", () => {
  it("sends a distinct request id with every request", async () => {
    setMuted.mockResolvedValue({ ok: true, muted: true, state: "confirmed" });
    await A.mutePage("wv1", true, "t1");
    await A.mutePage("wv1", true, "t1");
    expect(requestOf(0)).toEqual(expect.any(String));
    expect(requestOf(1)).not.toBe(requestOf(0));
  });

  it("settles a same-value retry only by its own id, whatever order the events come in", async () => {
    vi.useFakeTimers();
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    const first = requestOf(-1);
    vi.advanceTimersByTime(A.MUTE_CONFIRM_TIMEOUT);
    expect(status("t1")?.state).toBe("failed");
    const retry = deferred<unknown>(); setMuted.mockReturnValueOnce(retry.promise);
    const run = A.mutePage("wv1", true, "t1");
    const second = requestOf(-1);
    // The retry's own outcome outruns its answer, ahead of the first request's: kept, although a same-value request was replaced.
    A.handleMuteState("wv1", { muted: true, state: "failed", error: "frame refused", requestId: second });
    A.handleMuteState("wv1", { muted: true, state: "confirmed", requestId: first });
    retry.resolve({ ok: false, muted: true, state: "pending", pending: 1, requestId: second });
    await run;
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: "frame refused" });
    expect(A.audible.value.has("t1")).toBe(true);
  });

  it("does not confirm a pending request on another request's same-value event", async () => {
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    const first = requestOf(-1);
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    const second = requestOf(-1);
    A.handleMuteState("wv1", { muted: true, state: "confirmed", requestId: first });
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    expect(A.audible.value.has("t1")).toBe(true);
    A.handleMuteState("wv1", { muted: true, state: "confirmed", requestId: second });
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("ignores an answer that names another request", async () => {
    setMuted.mockResolvedValueOnce({ ok: true, muted: true, state: "confirmed", requestId: "someone-else" });
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
  });

  it("makes an unmatched mute reply retryable without accepting anonymous confirmation", async () => {
    vi.useFakeTimers();
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: true, muted: true, state: "confirmed", requestId: "old-request" });
    await A.mutePage("wv1", true, "t1");
    const owner = requestOf(-1);
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    expect(status("t1")?.state).toBe("pending");
    vi.advanceTimersByTime(A.MUTE_CONFIRM_TIMEOUT);
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: A.UNCONFIRMED });
    expect(A.audible.value.has("t1")).toBe(true);
    A.handleMuteState("wv1", { muted: true, state: "confirmed", requestId: owner });
    expect(status("t1")).toBeUndefined();
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("shows a superseded answer as not confirmed, with a retry", async () => {
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "superseded" });
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: A.UNCONFIRMED });
    expect(A.audible.value.has("t1")).toBe(true);
    expect(quietToast).toHaveBeenCalledWith("This tab's mute wasn't confirmed.", expect.objectContaining({ label: "Try again" }), 8000);
  });
});

describe("page replacement", () => {
  it("keeps the replacement page's status when the old page goes away or reports late", async () => {
    const old = deferred<unknown>(); setMuted.mockReturnValueOnce(old.promise);
    const oldRun = A.mutePage("wv1", true, "t1");
    // The tab's page is replaced (moved, engine switch) while the old page's request is unsettled.
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv2", true, "t1");
    const replacement = requestOf(-1);
    // The old page's late refusal does not overwrite the replacement's status...
    old.reject(Object.assign(new Error("refused"), { code: "upstream_error" }));
    await oldRun;
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    // ...nor does the old page going away clear it.
    A.forgetPageAudio("wv1");
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    A.handleMuteState("wv2", { muted: true, state: "confirmed", requestId: replacement });
    expect(status("t1")).toBeUndefined();
  });

  it("shows the old page's failed mute again when its replacement is rolled back", async () => {
    // The old page's mute failed; a deferred engine switch makes a replacement that takes over the tab's status.
    setMuted.mockRejectedValueOnce(Object.assign(new Error("frame refused"), { code: "upstream_error" }));
    await A.mutePage("wv1", true, "t1");
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: "frame refused" });
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv2", true, "t1");
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    const retry = quietToast.mock.calls[0]?.[1] as { run: () => void };
    retry.run();
    expect(setMuted).toHaveBeenCalledTimes(2);
    expect(status("t1")).toEqual({ muted: true, state: "pending" });
    // The replacement fails to load and is rolled back: the old page is the tab's again, and its mute still failed.
    A.forgetPageAudio("wv2");
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: "frame refused" });
    expect(A.muteSettled("t1")).toBe(false);
    // Its retry still reaches the old page.
    setMuted.mockResolvedValueOnce({ ok: true, muted: true, state: "confirmed" });
    retry.run();
    await vi.waitFor(() => expect(status("t1")).toBeUndefined());
    expect(setMuted.mock.calls.at(-1)![0]).toBe("wv1");
  });

  it("records the old page's late failure for a rollback without alarming the replacement page", async () => {
    const old = deferred<unknown>(); setMuted.mockReturnValueOnce(old.promise);
    const oldRun = A.mutePage("wv1", true, "t1");
    setMuted.mockResolvedValueOnce({ ok: true, muted: true, state: "confirmed" });
    await A.mutePage("wv2", true, "t1");
    old.reject(Object.assign(new Error("frame refused"), { code: "upstream_error" }));
    await oldRun;
    expect(status("t1")).toBeUndefined();
    expect(quietToast).not.toHaveBeenCalled();
    A.forgetPageAudio("wv2");
    expect(status("t1")).toEqual({ muted: true, state: "failed", error: "frame refused" });
  });

  it("keeps replacement audio visible until reverting to the page whose mute was confirmed", async () => {
    setMuted.mockResolvedValueOnce({ state: "pending", muted: true });
    await A.mutePage("wv1", true, "t1");
    const oldRequest = requestOf(-1);
    setMuted.mockResolvedValueOnce({ state: "pending", muted: true });
    await A.mutePage("wv2", true, "t1");
    A.handleAudible("wv2", "t1", { audible: true, muted: false }, true);
    expect(A.audible.value.has("t1")).toBe(true);
    A.handleMuteState("wv1", { state: "confirmed", muted: true, requestId: oldRequest });
    expect(A.audible.value.has("t1")).toBe(true);
    expect(status("t1")?.state).toBe("pending");
    A.forgetPageAudio("wv2");
    expect(A.audible.value.has("t1")).toBe(false);
    expect(status("t1")).toBeUndefined();
  });

  it("clears the status when its own page goes away", async () => {
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv3", true, "t1");
    A.forgetPageAudio("wv3");
    expect(status("t1")).toBeUndefined();
  });
});

describe("retries asked by any view", () => {
  const page = (wvId: string) => ({ wvId, loading: false }) as never;

  it("sends the same state again for a new muteAsk, and only once per ask", async () => {
    setMuted.mockResolvedValue({ ok: false, muted: true, state: "failed", error: "no" });
    A.syncPageAudio({ t1: page("wv1") }, [{ id: "t1", muted: true } as never]);
    await vi.waitFor(() => expect(status("t1")?.state).toBe("failed"));
    A.syncPageAudio({ t1: page("wv1") }, [{ id: "t1", muted: true } as never]);
    expect(setMuted).toHaveBeenCalledTimes(1);
    setMuted.mockResolvedValue({ ok: true, muted: true, state: "confirmed" });
    A.syncPageAudio({ t1: page("wv1") }, [{ id: "t1", muted: true, muteAsk: 1 } as never]);
    A.syncPageAudio({ t1: page("wv1") }, [{ id: "t1", muted: true, muteAsk: 1 } as never]);
    await vi.waitFor(() => expect(status("t1")).toBeUndefined());
    expect(setMuted).toHaveBeenCalledTimes(2);
  });

  it("skips an unchanged request with ifChanged, and sends one when asked directly", async () => {
    setMuted.mockResolvedValue({ ok: true, muted: true, state: "confirmed" });
    await A.mutePage("wv1", true, "t1", { ask: 2 });
    await A.mutePage("wv1", true, "t1", { ask: 2, ifChanged: true });
    expect(setMuted).toHaveBeenCalledTimes(1);
    await A.mutePage("wv1", true, "t1", { ask: 2 });
    expect(setMuted).toHaveBeenCalledTimes(2);
  });
});

describe("sidebar entries follow the mute status", () => {
  const s = { tabs: [{ id: "t1", url: "https://a.example/", title: "A", muted: true, lastActive: 1 }], groups: [] } as never;
  const entry = () => buildEntries(s, { now: 1, audible: A.audible.value, mute: A.muteStatus.value })[0]!;
  const ids = () => entry().actions!.map((a) => a.id);

  it("keeps a muted tab audible while its mute is pending, then hides it once confirmed", async () => {
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    expect(entry()).toMatchObject({ subtitle: "Muting…", state: { audible: true } });
    expect(ids()).not.toContain("retryMute");
    A.handleMuteState("wv1", { muted: true, state: "confirmed" });
    expect(entry().state?.audible).toBeUndefined();
    expect(entry().subtitle).toBeUndefined();
  });

  it("offers a retry of the same state when the mute failed or was never confirmed", async () => {
    vi.useFakeTimers();
    hear("t1");
    setMuted.mockResolvedValueOnce({ ok: false, muted: true, state: "pending", pending: 1 });
    await A.mutePage("wv1", true, "t1");
    vi.advanceTimersByTime(A.MUTE_CONFIRM_TIMEOUT);
    expect(entry()).toMatchObject({ subtitle: "Couldn't mute", state: { audible: true } });
    expect(entry().actions).toEqual(expect.arrayContaining([{ id: "retryMute", label: "Try muting again" }, { id: "unmute", label: "Unmute tab" }]));
    const plan = planAction(s, (s as { tabs: never[] }).tabs[0]!, "retryMute", { now: 1, uid: () => "x" });
    expect(plan.effects).toEqual([{ kind: "retryMute", id: "t1" }]);
  });

  it("joins the mute note to an existing subtitle", async () => {
    setMuted.mockResolvedValueOnce({ ok: false, muted: false, state: "pending", pending: 1 });
    await A.mutePage("wv1", false, "t1");
    const sleeping = { tabs: [{ id: "t1", url: "https://a.example/", title: "A", sleeping: true, lastActive: 1 }], groups: [] } as never;
    expect(buildEntries(sleeping, { now: 1, mute: A.muteStatus.value })[0]!.subtitle).toBe("Sleeping · Unmuting…");
  });
});

it.each([
  { loading: true, loadStart: 200, loadCompletion: 1 },
  { loading: false, loadStart: 100, loadCompletion: 2 },
])("drops a delayed audio sample from the previous document in the same view: %j", async changes => {
  let page = { wvId: "wv1", loading: false, loadStart: 100, loadCompletion: 1 };
  const sample = deferred<boolean>();
  const read = vi.fn(() => sample.promise);
  const evaluate = <T>() => read() as Promise<T>;
  const pending = A.pollPageAudio(() => ({ t1: page }), () => [], evaluate);
  expect(read).toHaveBeenCalledTimes(1);
  page = { ...page, ...changes };
  sample.resolve(true);
  await pending;
  expect(A.audible.value.has("t1")).toBe(false);

  page = { ...page, loading: false };
  await A.pollPageAudio(() => ({ t1: page }), () => [], evaluate);
  expect(A.audible.value.has("t1")).toBe(true);
});

describe("pollPageAudio asks only pages that can answer", () => {
  const page = (engine: string) => ({ wvId: "wv1", loading: false, engine, adapter: "native" as const });
  const view = (answers: boolean, shown: boolean) => ({ answersScripts: vi.fn(() => answers), shown: vi.fn(() => shown) });
  const evaluate = vi.fn(async () => true);
  beforeEach(() => { evaluate.mockClear(); });
  const poll = (engine: string, v: ReturnType<typeof view>) => A.pollPageAudio(() => ({ t1: page(engine) }), () => [], evaluate as never, v);

  it("does not poll a hidden CEF tab, even on an engine that returns script values", async () => {
    await poll("cef", view(true, false));
    expect(evaluate).not.toHaveBeenCalled();
    expect(A.audible.value.has("t1")).toBe(false);
  });

  it("does not poll a CEF tab whose engine returns no script values, shown or not", async () => {
    await poll("cef", view(false, true));
    await poll("cef", view(false, false));
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("still polls a shown CEF tab once its engine returns script values", async () => {
    await poll("cef", view(true, true));
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(A.audible.value.has("t1")).toBe(true);
  });

  it("still polls a hidden tab on an engine that returns script values", async () => {
    await poll("system", view(true, false));
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(A.audible.value.has("t1")).toBe(true);
  });

  it("asks the view about the tab id and the view id it is polling", async () => {
    const v = view(true, true);
    await poll("cef", v);
    expect(v.answersScripts).toHaveBeenCalledWith("t1");
    expect(v.shown).toHaveBeenCalledWith("wv1");
  });

  it("leaves the last known sound state alone when it does not ask", async () => {
    hear("t1");
    await poll("cef", view(false, false));
    expect(A.audible.value.has("t1")).toBe(true);
  });

  it("asks every page when the caller gives no view", async () => {
    await A.pollPageAudio(() => ({ t1: page("cef") }), () => [], evaluate as never);
    expect(evaluate).toHaveBeenCalledTimes(1);
  });
});

describe("pages Mini paused", () => {
  const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.example/`, title: id, ...extra }) as never;
  const pageOf = (wvId: string, loadStart = 5) => ({ wvId, loadStart }) as never;
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(100_000); A.clearMediaPaused("t1"); });

  it("marks a tab, drops it from the audible set, and clears it", () => {
    hear("t1");
    A.markMediaPaused("t1", "wv1", 5, Date.now());
    expect(A.mediaPaused.value.has("t1")).toBe(true);
    expect(A.audible.value.has("t1")).toBe(false);
    A.clearMediaPaused("t1");
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("ignores sound reported inside the settle window, and clears the mark for sound after it", () => {
    A.markMediaPaused("t1", "wv1", 5, Date.now());
    vi.setSystemTime(100_000 + A.MEDIA_SETTLE_MS);
    A.handleAudible("wv1", "t1", { audible: true }, false);
    expect(A.audible.value.has("t1")).toBe(false);
    expect(A.mediaPaused.value.has("t1")).toBe(true);
    vi.setSystemTime(100_000 + A.MEDIA_SETTLE_MS + 1);
    A.handleAudible("wv1", "t1", { audible: true }, false);
    expect(A.audible.value.has("t1")).toBe(true);
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("keeps the mark while the page and load are the ones paused", () => {
    A.markMediaPaused("t1", "wv1", 5, Date.now());
    A.syncPageAudio({ t1: pageOf("wv1") }, [tab("t1")]);
    expect(A.mediaPaused.value.has("t1")).toBe(true);
  });

  it.each([
    ["the page is replaced", { t1: pageOf("wv2") }, [tab("t1")]],
    ["a new load starts", { t1: pageOf("wv1", 6) }, [tab("t1")]],
    ["the tab has no page", {}, [tab("t1")]],
    ["the tab is gone", { t1: pageOf("wv1") }, []],
    ["the tab sleeps", { t1: pageOf("wv1") }, [tab("t1", { sleeping: true })]],
  ])("forgets the pause when %s", (_name, pages, tabs) => {
    A.markMediaPaused("t1", "wv1", 5, Date.now());
    A.syncPageAudio(pages as never, tabs as never);
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });

  it("forgets the pause when that page is forgotten", () => {
    A.markMediaPaused("t1", "wv1", 5, Date.now());
    A.forgetPageAudio("wv2");
    expect(A.mediaPaused.value.has("t1")).toBe(true);
    A.forgetPageAudio("wv1");
    expect(A.mediaPaused.value.has("t1")).toBe(false);
  });
});
