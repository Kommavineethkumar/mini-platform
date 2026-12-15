// The run on the phone, the Mac's side (state/runCard.ts, state/runCardStore.ts): a card for each live Agent run, built from the
// sidebar's run rows and the Agent's read-only `agent.run.get.v1 {card: true}`, published only when a step changes; a Stop or
// Steer from the paired phone acts only on a run on a card, through the sidebar's own Stop and the Agent's own steer action, and
// a steer that needs an approval is said, never approved. With the lab off nothing is asked or published.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InvokeResponse } from "@mini/types";
import type { SbEntry } from "./sidebarModel";
import { STEER_CHIPS } from "../../../../apps/remote/src/runcard";
import { labRunCard } from "./labSignals";
import { cardOf, parseAgentCard, steerOutcome, whereOf } from "./runCard";
import {
  GET_ACTION, POLL_MS, __resetRunCardForTests, liveRuns, pollRunCards, runCardDigest, runCardLast, runCards, setRunCardDepsForTest,
  takeRunCardFromPhone, wireRunCard,
} from "./runCardStore";

const h = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] }, locked: null as unknown as { value: boolean }, relay: null as unknown as { value: string | null } }));
vi.mock("./sidebar", async () => {
  const { signal } = await import("@preact/signals");
  h.entries = signal<SbEntry[]>([]);
  return { entries: h.entries };
});
vi.mock("./audience", async () => {
  const { signal, computed } = await import("@preact/signals");
  h.locked = signal(false);
  return { lockedNow: h.locked, audienceContext: computed(() => ({ locked: h.locked.value, presenting: false, widgetsWhenLocked: "hide", policy: {} })) };
});
vi.mock("./store", async () => {
  const { signal } = await import("@preact/signals");
  h.relay = signal<string | null>(null);
  const app = (id: string, name: string, actions: string[]) => [id, { id, manifest: { name, actions: actions.map((a) => ({ id: a })) } }] as const;
  return {
    appById: signal(new Map([app("dev.mini.notes", "Notes", ["notes.update.v1"]), app("dev.mini.browser", "Browser", ["browser.read.v1"])])),
    layout: signal({ items: [{ id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }),
    relaySessionId: h.relay,
  };
});
vi.mock("../api/client", () => ({ api: { invoke: vi.fn() } }));
vi.mock("../frame/sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const row = (runId: string, chat = "Fix the rail contrast", o: Partial<SbEntry> = {}): SbEntry => ({
  appId: "dev.mini.agent", id: `run:${runId}`, kind: "run", title: "Working…", subtitle: chat,
  state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop run", destructive: true }], ...o,
});
const agentCard = (o: Record<string, unknown> = {}) => ({
  title: "Fix the rail contrast", from: "plan",
  steps: [{ title: "Read sidebar.css", state: "done" }, { title: "Edit the Dusk rail contrast", state: "now" }, { title: "Write the summary", state: "next" }],
  current: 1, done: 1, total: 3, waiting: false, lastAction: "notes.update.v1", ...o,
});
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i1" });
const flush = async () => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0); };

describe("the card model", () => {
  it("reads the Agent's card defensively", () => {
    expect(parseAgentCard({ card: agentCard() })).toMatchObject({ title: "Fix the rail contrast", current: 1, done: 1, total: 3, lastAction: "notes.update.v1" });
    expect(parseAgentCard({ status: "done" })).toBeNull();
    expect(parseAgentCard({ card: agentCard({ lastAction: "../x y", current: 9, done: 7 }) })).toMatchObject({ current: -1, done: 3 });
    expect(parseAgentCard({ card: agentCard({ private: true }) })).toMatchObject({ title: "", steps: [{ title: "" }, { title: "" }, { title: "" }], private: true });
  });

  it("names the app the run used last, as a pane when it is open", () => {
    const apps = [{ id: "dev.mini.notes", name: "Notes", actions: ["notes.update.v1"] }, { id: "dev.mini.browser", name: "Browser", actions: ["browser.read.v1"] }];
    expect(whereOf("notes.update.v1", apps, new Set(["dev.mini.notes"]))).toBe("Notes pane");
    expect(whereOf("browser.read.v1", apps, new Set(["dev.mini.notes"]))).toBe("Browser");
    expect(whereOf("other.v1", apps, new Set())).toBe("");
    expect(whereOf(undefined, apps, new Set())).toBe("");
  });

  it("keeps no words on a private row's card, or while Mini hides them when locked", () => {
    const run = { appId: "dev.mini.agent", runId: "r1", entry: row("r1"), title: "Fix", waiting: false };
    const info = parseAgentCard({ card: agentCard() });
    expect(cardOf(run, info, "Notes pane", { hide: false, stopping: false })).toMatchObject({ title: "Fix the rail contrast", where: "Notes pane", state: "running", steer: true });
    expect(cardOf(run, info, "Notes pane", { hide: true, stopping: false })).toMatchObject({ title: "", where: "", private: true, steps: [{ title: "" }, { title: "" }, { title: "" }] });
    expect(cardOf({ ...run, entry: row("r1", "x", { private: true }) }, info, "", { hide: false, stopping: false }).private).toBe(true);
    expect(cardOf(run, null, "", { hide: false, stopping: true })).toMatchObject({ title: "Fix", steps: [], state: "stopping", steer: false });
    expect(cardOf({ ...run, waiting: true }, null, "", { hide: false, stopping: false }).state).toBe("waiting");
  });

  it("says what a steer came to, and an approval approves nothing", () => {
    expect(steerOutcome({ status: "pending", request: "q1", expiresAt: 1, invocation: "i" })).toMatchObject({ state: "approval" });
    expect(steerOutcome({ status: "pending", request: "q1", expiresAt: 1, invocation: "i" }).say).toContain("nothing was approved here");
    expect(steerOutcome({ status: "denied", error: { code: "permission_denied", message: "Not in read mode." }, invocation: "i" } as unknown as InvokeResponse)).toEqual({ state: "denied", say: "Not in read mode." });
    expect(steerOutcome(ok({ steered: false }))).toMatchObject({ state: "ended" });
    expect(steerOutcome(ok({ steered: true }))).toMatchObject({ state: "steered" });
  });
});

describe("the store", () => {
  let get: ReturnType<typeof vi.fn>, stop: ReturnType<typeof vi.fn>, steer: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    __resetRunCardForTests();
    h.entries.value = [];
    h.locked.value = false;
    h.relay.value = null;
    labRunCard.value = false;
    get = vi.fn(async () => ok({ card: agentCard() }));
    stop = vi.fn(async () => null);
    steer = vi.fn(async () => ok({ steered: true }));
    setRunCardDepsForTest({ get, stop, steer });
    wireRunCard();
  });
  afterEach(() => { __resetRunCardForTests(); labRunCard.value = false; vi.useRealTimers(); });

  it("with the lab off, asks nothing and publishes nothing", async () => {
    h.entries.value = [row("r1")];
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(get).not.toHaveBeenCalled();
    expect(runCardDigest.value).toBeNull();
    await takeRunCardFromPhone({ runcard: 1, kind: "stop", run: "r1", cmd: "c1" });
    expect(stop).not.toHaveBeenCalled();
  });

  it("asks about each live Agent run, and only while one is live", async () => {
    labRunCard.value = true;
    await flush();
    expect(get).not.toHaveBeenCalled();
    h.entries.value = [row("r1"), { ...row("x"), appId: "dev.mini.other" }, { ...row("done"), actions: [] }];
    await flush();
    expect(liveRuns.value.map((r) => r.runId)).toEqual(["r1"]);
    expect(get).toHaveBeenCalledWith("r1", undefined);
    expect(runCardDigest.value).toEqual({ v: 1, last: null, runs: [{
      id: "r1", title: "Fix the rail contrast", where: "Notes pane",
      steps: [{ title: "Read sidebar.css", state: "done" }, { title: "Edit the Dusk rail contrast", state: "now" }, { title: "Write the summary", state: "next" }],
      current: 1, done: 1, total: 3, state: "running", steer: true,
    }] });
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(get).toHaveBeenCalledTimes(2);
    h.entries.value = [];
    await flush();
    const n = get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(get).toHaveBeenCalledTimes(n);
    expect(runCardDigest.value?.runs).toEqual([]);
  });

  it("replaces the published cards only when a step changes", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    const first = runCards.value;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(runCards.value).toBe(first);
    get.mockImplementation(async () => ok({ card: agentCard({ steps: [{ title: "Read sidebar.css", state: "done" }, { title: "Edit the Dusk rail contrast", state: "done" }, { title: "Write the summary", state: "now" }], current: 2, done: 2 }) }));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(runCards.value).not.toBe(first);
    expect(runCards.value[0]).toMatchObject({ current: 2, done: 2 });
  });

  it("asks nothing in a Mini Relay shell", async () => {
    h.relay.value = "mrs_1";
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    expect(get).not.toHaveBeenCalled();
  });

  it("stops a run on a card with the sidebar's own Stop, once per press", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    await takeRunCardFromPhone({ runcard: 1, kind: "stop", run: "r1", cmd: "c1" });
    await takeRunCardFromPhone({ runcard: 1, kind: "stop", run: "r1", cmd: "c1" });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop.mock.calls[0]?.[0]).toMatchObject({ id: "run:r1" });
    expect(runCardLast.value).toMatchObject({ cmd: "c1", run: "r1", state: "stopping" });
    expect(runCards.value[0]).toMatchObject({ state: "stopping", steer: false });
    // A steer after Stop sends nothing.
    await takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", chip: "skip", cmd: "c2" });
    expect(steer).not.toHaveBeenCalled();
  });

  it("steers with the chip's own fixed words, as the person, with the press's id so it delivers once", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    await takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", chip: "ask", cmd: "c3" });
    expect(steer).toHaveBeenCalledWith("r1", STEER_CHIPS.find((c) => c.id === "ask")?.text, "phone-c3");
    expect(runCardLast.value).toMatchObject({ cmd: "c3", state: "steered" });
  });

  it("says when a steer needs an approval, and approves nothing", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    steer.mockImplementation(async () => ({ status: "pending", request: "q1", expiresAt: 1, invocation: "i" }));
    await takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", chip: "wrap", cmd: "c4" });
    expect(runCardLast.value).toMatchObject({ cmd: "c4", state: "approval" });
    expect(runCardLast.value?.say).toContain("nothing was approved here");
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it("ignores free words, unknown chips and runs on no card", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    await takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", text: "delete everything", cmd: "c5" });
    await takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", chip: "approve", cmd: "c6" });
    expect(steer).not.toHaveBeenCalled();
    await takeRunCardFromPhone({ runcard: 1, kind: "stop", run: "r9", cmd: "c7" });
    expect(stop).not.toHaveBeenCalled();
    expect(runCardLast.value).toMatchObject({ cmd: "c7", state: "ended" });
  });

  it("keeps no words while Mini is locked and hides them there", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    h.locked.value = true;
    await flush();
    expect(runCards.value[0]).toMatchObject({ title: "", where: "", private: true });
    expect(runCards.value[0]?.steps.every((s) => s.title === "")).toBe(true);
  });

  it("reads the Agent through its read-only run action, and a failed read leaves the row's own title", async () => {
    expect(GET_ACTION).toBe("agent.run.get.v1");
    labRunCard.value = true;
    get.mockImplementation(async () => { throw new Error("offline"); });
    h.entries.value = [row("r1")];
    await flush();
    await pollRunCards();
    expect(runCards.value[0]).toMatchObject({ title: "Fix the rail contrast", steps: [] });
  });

  it("retains the same placeholder and Stop during startup, then fills the real progress at the normal polling cadence", async () => {
    labRunCard.value = true;
    get.mockResolvedValueOnce(ok({ available: false }));
    h.entries.value = [row("r1", "Fix the rail contrast", { parentId: "c1" })];
    await flush();
    expect(get).toHaveBeenCalledWith("r1", "c1");
    expect(runCards.value[0]).toMatchObject({ title: "Fix the rail contrast", steps: [] });
    await takeRunCardFromPhone({ runcard: 1, kind: "stop", run: "r1", cmd: "stop-startup" });
    expect(stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(runCards.value[0]?.steps).toHaveLength(3);
  });

  it("takes the card away when the lab goes off mid-run, and nothing more is asked or acted on", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    expect(runCardDigest.value?.runs).toHaveLength(1);
    labRunCard.value = false;
    await flush();
    expect(runCardDigest.value).toBeNull();
    expect(runCards.value).toEqual([]);
    const n = get.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(get).toHaveBeenCalledTimes(n);
    await takeRunCardFromPhone({ runcard: 1, kind: "stop", run: "r1", cmd: "c20" });
    await takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", chip: "skip", cmd: "c21" });
    expect(stop).not.toHaveBeenCalled();
    expect(steer).not.toHaveBeenCalled();
  });

  it("keeps nothing that lands after the lab went off, so it cannot come back when turned on again", async () => {
    labRunCard.value = true;
    h.entries.value = [row("r1")];
    await flush();
    // A steer and a read in flight when the lab goes off.
    let answerSteer: (r: InvokeResponse) => void = () => {};
    steer.mockImplementation(() => new Promise<InvokeResponse>((res) => { answerSteer = res; }));
    let answerGet: (r: InvokeResponse) => void = () => {};
    get.mockImplementation(() => new Promise<InvokeResponse>((res) => { answerGet = res; }));
    const pressed = takeRunCardFromPhone({ runcard: 1, kind: "steer", run: "r1", chip: "ask", cmd: "c22" });
    const asked = pollRunCards();
    labRunCard.value = false;
    await flush();
    answerSteer(ok({ steered: true }));
    answerGet(ok({ card: agentCard({ title: "Old words from before" }) }));
    await pressed;
    await asked;
    // Back on, with the Agent not answering yet: no old outcome, no old card words.
    get.mockImplementation(() => new Promise<InvokeResponse>(() => {}));
    labRunCard.value = true;
    await flush();
    expect(runCardDigest.value?.last).toBeNull();
    expect(runCards.value[0]?.title).not.toBe("Old words from before");
  });
});
