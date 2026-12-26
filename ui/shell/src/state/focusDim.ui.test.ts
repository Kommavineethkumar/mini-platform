// @vitest-environment happy-dom
// Focus dims the world (Labs), wired: with the switch off nothing starts. On, a block dims every pane but the lit one (the root's
// scrim attributes, at the dial's strength), holds notices for the digest unless they answer your click, keeps requests out of
// the toasts and the island's banner as a soft dot (never answered), lets mentions and reviews from the inbox through as a dot,
// follows the Focus app's timer (start, pause, resume, end), and ends with a digest. Nothing is sent: the only call it makes is
// finishing the Focus app's own timer when you end its block early.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { ApprovalRequest, OrgNotification } from "@mini/types";
import { api } from "../api/client";
import { labFocusDim, labQuiet } from "./labSignals";
import { emptyActivities } from "@mini/sdk/activities";
import { activityState, receiveActivity } from "./islandActivities";
import { dismissedRequests, focusedId, islandEntries, islands, layout, pendingRequests, tide, toast, toasts } from "./store";
import { inboxItems } from "./inbox";
import type { InboxItem } from "./inboxLogic";
import {
  endFocus, focusDigest, focusDigestOpen, focusDigestShown, focusLog, focusPrefs, focusRun, focusWaiting, lightPane, resetFocusDimForTest, setFocusPrefs, startFocus, wireFocusDim,
} from "./focusDim";
import { focusDimActive, focusDimmed, focusHeldRequests, focusLit, focusOnePane, paneDimmed } from "./focusDimSignals";
import { ANSWER_WINDOW_MS } from "./quietHourModel";
import { resetQuietForTest, startQuiet, wireQuiet } from "./quietHour";

const T0 = new Date(2026, 11, 9, 14, 0, 0).getTime();
const req = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, appId: "dev.mini.agent", summary: `Send invite ${id}`, detail: {}, risk: "medium",
  status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000, routedTo: "shell", ...over,
});
const note = (id: string, over: Partial<OrgNotification> = {}): InboxItem => ({
  key: `acct\u0000org\u0000${id}`, account: "acct", org: "org", orgName: "Atlas",
  note: { id, kind: "message", conversationId: "c1", messageId: id, body: "@you can you look?", title: "Launch", sender: "Tomas", workspaceId: null, projectId: null, createdAt: Date.now(), readAt: null, ...over } as OrgNotification,
});
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const PANES = { mode: 3 as const, items: [
  { id: "notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" as const },
  { id: "browser", appId: "dev.mini.browser", viewId: "main", slot: "pane" as const },
  { id: "focus", appId: "dev.mini.focus", viewId: "main", slot: "pane" as const },
] };

let decide: MockInstance<typeof api.decide>;
let invoke: MockInstance<typeof api.invoke>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0);
  localStorage.clear();
  resetFocusDimForTest();
  layout.value = PANES as never;
  focusedId.value = "notes";
  vi.spyOn(api, "requests").mockResolvedValue([]);
  decide = vi.spyOn(api, "decide").mockResolvedValue({} as never);
  invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {}, invocation: "i1" });
  labFocusDim.value = true;
  wireFocusDim();
});
afterEach(() => {
  resetFocusDimForTest();
  resetQuietForTest();
  labFocusDim.value = false; labQuiet.value = false;
  toasts.value = []; tide.value = []; pendingRequests.value = []; islands.value = {}; activityState.value = emptyActivities(); dismissedRequests.value = new Set(); inboxItems.value = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("focus dims the world", () => {
  it("does nothing with the lab off", () => {
    labFocusDim.value = false;
    expect(startFocus()).toBe(false);
    toast("Saved");
    expect(toasts.value).toHaveLength(1);
    expect(document.documentElement.dataset.focusdim).toBeUndefined();
  });

  it("dims every pane but the focused one, at the dial's strength", () => {
    setFocusPrefs({ scrim: 70 });
    expect(startFocus()).toBe(true);
    expect(focusDimActive.value).toBe(true);
    expect(focusLit.value).toBe("notes");
    expect([...focusDimmed.value]).toEqual(["browser", "focus"]);
    expect(focusRun.value).toMatchObject({ minutes: 25, endsAt: T0 + 25 * 60_000, scrim: 70, litName: "dev.mini.notes" });
    const root = document.documentElement;
    expect(root.dataset.focusdim).toBe("on");
    expect(root.style.getPropertyValue("--focusdim")).toBe("0.7");
    // The slider moves a running block's scrim at once; one pane lit dims everything else, the sidebar included.
    setFocusPrefs({ scrim: 30, onePaneLit: true });
    expect(root.style.getPropertyValue("--focusdim")).toBe("0.3");
    expect(root.dataset.focusdim).toBe("one");
    expect(focusOnePane.value).toBe(true);
    expect(paneDimmed("sidebar-panel", focusDimmed.value, focusLit.value, true, true)).toBe(true);
    expect(paneDimmed("notes", focusDimmed.value, focusLit.value, true, true)).toBe(false);
    // The choices stay on this device for next time.
    expect(JSON.parse(localStorage.getItem("mini.focusdim.v1") ?? "null")).toMatchObject({ scrim: 30, onePaneLit: true });
  });

  it("can light another pane, and dims nothing once the lit pane has closed", () => {
    startFocus({ lit: "browser" });
    expect(focusLit.value).toBe("browser");
    focusedId.value = "focus";
    lightPane();
    expect(focusLit.value).toBe("focus");
    expect([...focusDimmed.value]).toEqual(["notes", "browser"]);
    layout.value = { ...PANES, items: PANES.items.filter((i) => i.id !== "focus") } as never;
    expect(focusDimmed.value.size).toBe(0);
  });

  it("lifts the one-pane scrim when the lit pane closes, then dims again when another is lit", () => {
    setFocusPrefs({ onePaneLit: true });
    startFocus({ lit: "browser" });
    const dimmed = (id: string) => paneDimmed(id, focusDimmed.value, focusLit.value, focusOnePane.value, focusDimActive.value);
    expect(dimmed("notes")).toBe(true);
    layout.value = { ...PANES, items: PANES.items.filter((i) => i.id !== "browser") } as never;
    expect(dimmed("notes")).toBe(false);
    expect(dimmed("focus")).toBe(false);
    expect(document.documentElement.dataset.focusdim).toBeUndefined();
    expect(focusDimActive.value).toBe(true);
    expect(focusRun.value?.onePaneLit).toBe(true);
    lightPane("notes");
    expect(dimmed("notes")).toBe(false);
    expect(dimmed("focus")).toBe(true);
    expect(document.documentElement.dataset.focusdim).toBe("one");
  });

  it("holds a notice for the digest unless it answers your click", () => {
    startFocus();
    toast("The venue says yes for 14 May.", { from: "Mail", icon: "mail", source: { app: "dev.mini.mail" } });
    expect(toasts.value).toEqual([]);
    expect(focusLog.value).toMatchObject([{ kind: "notice", outcome: "held", from: "Mail", source: { app: "dev.mini.mail" } }]);
    window.dispatchEvent(new Event("pointerdown"));
    vi.setSystemTime(Date.now() + ANSWER_WINDOW_MS - 100);
    toast("Saved");
    expect(toasts.value.map((t) => t.text)).toEqual(["Saved"]);
    expect(focusLog.value[1]).toMatchObject({ outcome: "through" });
  });

  it("keeps a request out of the toasts and the island as a soft dot, and never answers it", async () => {
    pendingRequests.value = [req("old")];
    startFocus();
    pendingRequests.value = [req("old"), req("new")];
    await flush();
    expect([...focusHeldRequests.value]).toEqual(["new"]);
    expect(focusLog.value).toMatchObject([{ kind: "request", outcome: "dot", requestId: "new" }]);
    expect(focusWaiting.value).toHaveLength(1);
    // The island's "Needs you" banner counts only the one already waiting before the block.
    expect(islandEntries.value.find((e) => e.kind === "needs")?.requestId).toBe("old");
    // Answered elsewhere: the dot goes out.
    pendingRequests.value = [req("old")];
    expect(focusWaiting.value).toHaveLength(0);
    expect(decide).not.toHaveBeenCalled();
  });

  it("lets a mention or review through as a dot, holds the rest of the inbox", async () => {
    inboxItems.value = [note("seen")];
    startFocus();
    inboxItems.value = [note("seen"), note("m1"), note("a1", { kind: "task_assigned", taskId: "t1", assignee: "u:me" } as never), note("r1", { kind: "review_requested", taskId: "t2" } as never)];
    await flush();
    expect(focusLog.value.map((e) => [e.kind, e.outcome])).toEqual([["mention", "dot"], ["inbox", "held"], ["approval", "dot"]]);
    expect(focusWaiting.value).toHaveLength(2);
    expect(focusLog.value[0]).toMatchObject({ from: "Tomas", inboxKey: "acct\u0000org\u0000m1" });
  });

  it("lets go of an inbox row in the digest once it is not there any more", async () => {
    startFocus();
    inboxItems.value = [note("m1"), note("m2")];
    await flush();
    toast("Build finished");
    await endFocus("you");
    expect(focusDigestShown.value?.entries).toHaveLength(3);
    // Taken out of the workspace m1 is in: the inbox was read again without it.
    inboxItems.value = [note("m2")];
    expect(focusDigestShown.value?.entries.map((e) => e.kind).sort()).toEqual(["mention", "notice"]);
    inboxItems.value = [];
    expect(focusDigestShown.value?.entries.map((e) => e.kind)).toEqual(["notice"]);
  });

  it("ends with a digest that says what became of each request, and releases the hold", async () => {
    startFocus();
    pendingRequests.value = [req("a"), req("b")];
    await flush();
    toast("Build finished");
    pendingRequests.value = [req("a")];
    vi.mocked(api.requests).mockResolvedValue([req("b", { status: "allowed", decision: "allow_once" } as never)]);
    vi.setSystemTime(T0 + 10 * 60_000);
    const d = await endFocus("you");
    expect(d).toMatchObject({ endedBy: "you", startedAt: T0, endedAt: T0 + 10 * 60_000, requestState: { a: "waiting", b: "approved" } });
    expect(d?.entries).toHaveLength(3);
    expect(focusDigestOpen.value).toBe(true);
    expect(focusDimActive.value).toBe(false);
    expect(focusHeldRequests.value.size).toBe(0);
    expect(document.documentElement.dataset.focusdim).toBeUndefined();
    // Notices flow again.
    toast("Back");
    expect(toasts.value.map((t) => t.text)).toEqual(["Back"]);
    expect(invoke).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });

  it("ends on time, and when the lab is turned off", async () => {
    startFocus({ minutes: 25 });
    vi.advanceTimersByTime(25 * 60_000);
    await flush();
    expect(focusDigest.value?.endedBy).toBe("time");
    startFocus();
    labFocusDim.value = false;
    await flush();
    expect(focusDigest.value?.endedBy).toBe("lab-off");
    expect(focusRun.value).toBeNull();
  });

  it("turning the lab off opens no digest, and brings no old sheet or digest back when it is turned on", async () => {
    startFocus();
    pendingRequests.value = [req("a")];
    await flush();
    labFocusDim.value = false;
    await flush();
    expect(focusDigestOpen.value).toBe(false);
    labFocusDim.value = true;
    await flush();
    expect(focusDigestOpen.value).toBe(false);
  });

  it("a block started while the last one's digest is still settling keeps its own log, and the digest does not open over it", async () => {
    startFocus();
    pendingRequests.value = [req("a")];
    await flush();
    pendingRequests.value = [];
    let settle: (r: never[]) => void = () => {};
    vi.mocked(api.requests).mockReturnValue(new Promise<never[]>((r) => { settle = r; }));
    const ending = endFocus("you");
    expect(focusRun.value).toBeNull();
    expect(startFocus()).toBe(true);
    pendingRequests.value = [req("b")];
    await flush();
    expect(focusLog.value.map((e) => e.requestId)).toEqual(["b"]);
    settle([]);
    const d = await ending;
    expect(d?.entries.map((e) => e.requestId)).toEqual(["a"]);
    expect(focusLog.value.map((e) => e.requestId)).toEqual(["b"]);
    expect(focusDigestOpen.value).toBe(false);
    expect(focusRun.value).not.toBeNull();
  });

  it("shares the toast gate with a quiet hour: a notice is taken once", async () => {
    vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "proactive").mockRejectedValue(new Error("older host"));
    labQuiet.value = true;
    wireQuiet();
    startFocus();
    await startQuiet(30);
    toast("One");
    expect(toasts.value).toEqual([]);
    expect(focusLog.value).toHaveLength(1);
  });
});

describe("following the Focus app", () => {
  const line = (kind: string, text: string, at = Date.now()) => { islands.value = { ...islands.value, "dev.mini.focus": { appId: "dev.mini.focus", kind: kind as never, text, at } }; };

  it("starts with its timer, lighting the pane beside it, pauses and resumes with it, and ends with it", async () => {
    focusedId.value = "focus";
    line("working", "Focus · 50m left");
    expect(focusRun.value).toMatchObject({ from: "focus-app", minutes: 50, lit: "notes", endsAt: T0 + 50 * 60_000 });
    vi.setSystemTime(T0 + 60_000);
    line("working", "Focus · paused");
    expect(focusRun.value?.endsAt).toBeNull();
    vi.setSystemTime(T0 + 120_000);
    line("working", "Focus · 49m left");
    expect(focusRun.value?.endsAt).toBe(T0 + 120_000 + 49 * 60_000);
    line("done", "Focus block complete");
    await flush();
    expect(focusDigest.value?.endedBy).toBe("focus-app");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("follows Focus's live entry the same way: it starts, pauses, goes on and ends with the timer", async () => {
    const entry = (op: string, rest: Record<string, unknown>) => { receiveActivity({ v: 1, appId: "dev.mini.focus", id: "block", op, ...rest }); };
    focusedId.value = "focus";
    entry("start", { activity: { id: "block", kind: "timer", title: "Focus", priority: "normal", endsAt: T0 + 50 * 60_000 } });
    expect(focusRun.value).toMatchObject({ from: "focus-app", minutes: 50, lit: "notes", endsAt: T0 + 50 * 60_000 });
    vi.setSystemTime(T0 + 60_000);
    entry("update", { patch: { title: "Focus is paused", endsAt: null } });
    expect(focusRun.value?.endsAt).toBeNull();
    vi.setSystemTime(T0 + 120_000);
    entry("update", { patch: { title: "Focus", endsAt: T0 + 51 * 60_000 } });
    expect(focusRun.value?.endsAt).toBe(T0 + 51 * 60_000);
    entry("end", { final: { title: "Focus block complete" }, dismissAfterMs: 10_000 });
    await flush();
    expect(focusDigest.value?.endedBy).toBe("focus-app");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps the newer block’s digest when an older Focus app completion returns late", async () => {
    let finish: () => void = () => undefined;
    invoke.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ status: "ok", output: {}, invocation: "old" });
    }));
    line("working", "Focus · 50m left");
    toast("Old block");
    const old = endFocus("you");
    vi.setSystemTime(T0 + 60_000);
    expect(startFocus()).toBe(true);
    toast("New block");
    const newest = await endFocus("you");
    focusDigestOpen.value = false;
    finish();
    expect((await old)?.entries.map((e) => e.text)).toEqual(["Old block"]);
    expect(focusDigest.value).toEqual(newest);
    expect(focusDigest.value?.entries.map((e) => e.text)).toEqual(["New block"]);
    expect(focusDigestOpen.value).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("finishes the Focus app's timer when you end its block early, and says so when it cannot", async () => {
    line("working", "Focus · 25m left");
    await endFocus("you");
    expect(invoke).toHaveBeenCalledWith({ action: "focus.session.complete.v1", input: {} });
    expect(focusDigest.value?.focusAppNote).toBeUndefined();
    invoke.mockResolvedValue({ status: "denied", error: { code: "x", message: "no" }, invocation: "i2" } as never);
    line("working", "Focus · 25m left", Date.now() + 1);
    expect(focusRun.value?.from).toBe("focus-app");
    await endFocus("you");
    expect(focusDigest.value?.focusAppNote).toMatch(/may still be running/);
  });

  it("leaves a block you started alone, ignores old lines, and can be turned off", async () => {
    startFocus({ minutes: 90 });
    line("working", "Focus · 25m left");
    expect(focusRun.value).toMatchObject({ from: "shell", minutes: 90 });
    line("done", "Focus block complete");
    await flush();
    expect(focusRun.value?.from).toBe("shell");
    await endFocus("you");
    expect(invoke).not.toHaveBeenCalled();
    line("working", "Focus · 25m left", Date.now() - 5 * 60_000);
    expect(focusRun.value).toBeNull();
    setFocusPrefs({ followFocusApp: false });
    expect(focusPrefs.value.followFocusApp).toBe(false);
    line("working", "Focus · 30m left");
    expect(focusRun.value).toBeNull();
  });
});
