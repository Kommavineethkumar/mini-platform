// @vitest-environment happy-dom
// Quiet hour (Labs): with the switch off nothing is held. On, starting an hour turns Do Not Disturb on for the same time; a notice
// is held unless it answers what you just did; a request is held (never answered, only kept out of the island and the toast
// stack) unless it holds up a running task; a toast that would have collected in the missed-notices line goes into the account;
// and ending the hour opens an account that says what became of each held request and what the host's Do Not Disturb counted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { labQuiet, labTide, labTideLine } from "./labSignals";
import { dismissedRequests, islandEntries, islands, pendingRequests, tide, toast, toastTimedOut, toasts } from "./store";
import { applyProactiveSettings, dnd, dndEnds, setDnd } from "./proactive";
import { endQuiet, noteInput, quietAccount, quietAccountOpen, quietLog, quietRun, resetQuietForTest, startQuiet, wireQuiet } from "./quietHour";
import { quietActive, quietHeldRequests } from "./quietSignals";
import { ANSWER_WINDOW_MS } from "./quietHourModel";

const T0 = new Date(2026, 11, 9, 14, 0, 0).getTime();
const req = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, appId: "dev.mini.agent", summary: `Send invite ${id}`, detail: {}, risk: "medium",
  status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "shell", ...over,
});
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

let saved: Record<string, unknown>[];
let proactiveCalls = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0);
  resetQuietForTest();
  applyProactiveSettings({});
  saved = [];
  proactiveCalls = 0;
  vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch: Record<string, unknown>) => { saved.push(patch); return {} as never; });
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  vi.spyOn(api, "proactive").mockImplementation(async () => {
    proactiveCalls++;
    return { dnd: true, apps: [{ appId: "dev.mini.mail", name: "Mail", dropped: { dnd: proactiveCalls === 1 ? 2 : 5 } }] };
  });
  vi.spyOn(api, "requests").mockResolvedValue([]);
  labQuiet.value = true;
  wireQuiet();
});
afterEach(() => {
  resetQuietForTest();
  labQuiet.value = false; labTide.value = false; labTideLine.value = false;
  toasts.value = []; tide.value = []; pendingRequests.value = []; islands.value = {}; dismissedRequests.value = new Set();
  applyProactiveSettings({});
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("quiet hour", () => {
  it("does nothing with the lab off", async () => {
    labQuiet.value = false;
    expect(await startQuiet(60)).toBe(false);
    toast("Saved");
    expect(toasts.value).toHaveLength(1);
    expect(saved).toEqual([]);
  });

  it("turns Do Not Disturb on for the hour and holds a notice that does not answer you", async () => {
    expect(await startQuiet(60)).toBe(true);
    expect(saved[0]).toEqual({ "dnd.enabled": false, "dnd.until": T0 + 3_600_000 });
    expect(dnd.value).toBe(true);
    expect(dndEnds.value).toBe(T0 + 3_600_000);
    expect(quietActive.value).toBe(true);

    vi.setSystemTime(T0 + 60_000);
    toast("The venue says yes for 14 May.", { from: "Mail", icon: "mail" });
    expect(toasts.value).toEqual([]);
    expect(quietLog.value).toMatchObject([{ kind: "notice", outcome: "held", from: "Mail", text: "The venue says yes for 14 May." }]);
  });

  it("lets through a notice that answers your own click, with the reason", async () => {
    await startQuiet(60);
    noteInput(Date.now());
    vi.setSystemTime(Date.now() + ANSWER_WINDOW_MS - 100);
    toast("Saved");
    expect(toasts.value.map((t) => t.text)).toEqual(["Saved"]);
    expect(quietLog.value[0]).toMatchObject({ outcome: "through", why: "It answered something you had just done." });
  });

  it("holds a request that can wait, unanswered, and lets through one that holds up a running task", async () => {
    pendingRequests.value = [req("old")];
    await startQuiet(60);
    islands.value = { "dev.mini.agent": { appId: "dev.mini.agent", kind: "working", text: "Drafting", at: Date.now() } };
    pendingRequests.value = [req("old"), req("wait"), req("block", { task: "t1" })];
    await flush();
    expect([...quietHeldRequests.value]).toEqual(["wait"]);
    const byId = Object.fromEntries(quietLog.value.map((e) => [e.requestId, e]));
    expect(byId.old).toBeUndefined();
    expect(byId.wait).toMatchObject({ outcome: "held", text: "Send invite wait" });
    expect(byId.block).toMatchObject({ outcome: "through", why: expect.stringMatching(/holds up a task that is running/) });
    // Held: it stays pending, never decided, only kept out of the island.
    expect(api.requests).not.toHaveBeenCalled();
    expect(islandEntries.value.find((e) => e.appId === "core.requests")?.text).toBe("2 requests need you");
  });

  it("takes a toast that would have collected in the missed-notices line", async () => {
    labTide.value = true; labTideLine.value = true;
    // The window is in the background, so the notice counts as missed when it runs out.
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const id = toast("Build finished", { from: "Terminal" });
    await startQuiet(60);
    vi.setSystemTime(Date.now() + 10_000);
    toastTimedOut(id);
    expect(tide.value).toEqual([]);
    expect(quietLog.value).toMatchObject([{ kind: "missed", outcome: "held", from: "Terminal", text: "Build finished" }]);
  });

  it("ends on time with an account of each held request and the host's count", async () => {
    await startQuiet(30);
    vi.setSystemTime(T0 + 60_000);
    pendingRequests.value = [req("a"), req("b")];
    await flush();
    toast("Fare fell to 94", { from: "Agent", action: "Book", onAction: () => {} });
    // b was declined from the phone meanwhile; a still waits.
    pendingRequests.value = [req("a")];
    vi.mocked(api.requests).mockResolvedValue([req("a"), req("b", { status: "denied", decision: "deny" })]);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await flush();
    const a = quietAccount.value!;
    expect(quietRun.value).toBeNull();
    expect(quietAccountOpen.value).toBe(true);
    expect(a.endedBy).toBe("time");
    expect(a.requestState).toEqual({ a: "waiting", b: "denied" });
    expect(a.dndHeld).toEqual([{ appId: "dev.mini.mail", name: "Mail", n: 3 }]);
    expect(a.entries.filter((e) => e.outcome === "held")).toHaveLength(3);
    // Released: the request that still waits is back in the island.
    expect(quietHeldRequests.value.size).toBe(0);
    expect(islandEntries.value.find((e) => e.appId === "core.requests")?.text).toBe("Send invite a");
  });

  it("ending early puts Do Not Disturb back as it stood", async () => {
    await startQuiet(60);
    await endQuiet("you");
    expect(saved.at(-1)).toEqual({ "dnd.enabled": false, "dnd.until": null });
    expect(quietAccount.value?.endedBy).toBe("you");
  });

  it("leaves a Do Not Disturb that was already on alone, and ends when it is turned off by hand", async () => {
    await setDnd(true);
    saved = [];
    await startQuiet(60);
    expect(saved).toEqual([]);
    vi.setSystemTime(T0 + 5 * 60_000);
    await setDnd(false);
    await flush();
    expect(quietRun.value).toBeNull();
    expect(quietAccount.value?.endedBy).toBe("dnd-off");
  });

  it("does not start when Do Not Disturb cannot be turned on", async () => {
    vi.mocked(api.saveCoreSettings).mockRejectedValue(new Error("offline"));
    expect(await startQuiet(60)).toBe(false);
    expect(quietRun.value).toBeNull();
    expect(dnd.value).toBe(false);
  });

  it("ends, with its account, when the lab is turned off", async () => {
    await startQuiet(60);
    labQuiet.value = false;
    await flush();
    expect(quietRun.value).toBeNull();
    expect(quietAccount.value?.endedBy).toBe("lab-off");
  });

  it("starts one hour when asked twice before Do Not Disturb is saved", async () => {
    let release = () => {};
    vi.spyOn(api, "saveCoreSettings").mockImplementation((patch: Record<string, unknown>) => new Promise((res) => { saved.push(patch); release = () => res({} as never); }));
    const first = startQuiet(60);
    const second = startQuiet(15);
    expect(await second).toBe(false);
    release();
    expect(await first).toBe(true);
    expect(saved).toHaveLength(1);
    expect(quietRun.value?.minutes).toBe(60);
  });

  it("starts no hour when the lab is turned off while Do Not Disturb is being saved, and puts Do Not Disturb back", async () => {
    let release = () => {};
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementation((patch: Record<string, unknown>) => new Promise((res) => { saved.push(patch); release = () => res({} as never); }));
    const start = startQuiet(60);
    labQuiet.value = false;
    save.mockImplementation(async (patch: Record<string, unknown>) => { saved.push(patch); return {} as never; });
    release();
    expect(await start).toBe(false);
    await flush();
    expect(quietRun.value).toBeNull();
    expect(quietActive.value).toBe(false);
    expect(dnd.value).toBe(false);
    toast("Saved");
    expect(toasts.value).toHaveLength(1);
  });

  it("a late account cannot replace or reopen the newer hour's dismissed account", async () => {
    await startQuiet(60);
    toast("First hour", { from: "Mail" });
    let release = () => {};
    vi.mocked(api.proactive).mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ dnd: false, apps: [] } as never);
    }));
    const ending = endQuiet("you");
    await flush();
    vi.setSystemTime(T0 + 60_000);
    expect(await startQuiet(15)).toBe(true);
    toast("Second hour", { from: "Chat" });
    const latest = await endQuiet("you");
    expect(latest?.entries.map((e) => e.text)).toEqual(["Second hour"]);
    expect(quietAccountOpen.value).toBe(true);
    quietAccountOpen.value = false;
    release();
    expect((await ending)?.entries.map((e) => e.text)).toEqual(["First hour"]);
    expect(quietAccount.value).toBe(latest);
    expect(quietAccountOpen.value).toBe(false);
  });

  it("an hour started while the last one's account is still being put together keeps its own log", async () => {
    await startQuiet(60);
    toast("First hour", { from: "Mail" });
    let answer = (_: never) => {};
    vi.spyOn(api, "proactive").mockImplementationOnce(() => new Promise((res) => { answer = res as (_: never) => void; }));
    const ending = endQuiet("you");
    await flush();
    expect(quietRun.value).toBeNull();
    expect(await startQuiet(60)).toBe(true);
    toast("Second hour", { from: "Chat" });
    answer({ dnd: false, apps: [] } as never);
    const account = await ending;
    expect(account?.entries.map((e) => e.text)).toEqual(["First hour"]);
    expect(quietLog.value.map((e) => e.text)).toEqual(["Second hour"]);
    expect(quietAccount.value).toBe(account);
    expect(quietAccountOpen.value).toBe(false);
  });
});
