// @vitest-environment happy-dom
// Signing in to an assistant in the Terminal is noticed without a press: the agent gets its models and is told once.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type DetectedAgent, type DetectedView } from "../api/client";
import { connectModelAsk } from "./connectModel";
import { watchSignIn } from "./signInWatch";
import { sessions, toasts } from "./store";

const agent = (signedIn: boolean): DetectedAgent => ({ id: "claude", name: "Claude Code", binaryPath: "/bin/claude", state: "checking", reason: null, command: "claude", args: [], registration: { id: "acp_1" } as never, ...(signedIn ? { signedIn } : {}) });
const view = (...agents: DetectedAgent[]): DetectedView => ({ locked: false, agents, envProviders: [] });
const session = { id: "s1", appId: "dev.mini.terminal", title: "claude", status: "running" as const, startedAt: 1 };
const status = (models: string[]) => ({ models, authMethodsOffered: false, usage: null, checkedAt: 1 });
const said = () => toasts.value.map((t) => t.text);
let stop: () => void = () => {};
const sign = (used = true) => { stop = watchSignIn({ id: "acp_1", sessionId: "s1", name: "Claude Code", used }); };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers(); toasts.value = []; sessions.value = []; connectModelAsk.value = null;
  vi.spyOn(api, "detected").mockResolvedValue(view(agent(false)));
  vi.spyOn(api, "sessions").mockResolvedValue([session]);
  vi.spyOn(api, "checkAcp").mockResolvedValue(status(["opus"]));
});
afterEach(() => { stop(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("checks the assistant by itself once its sign-in shows, says so once, and stops looking", async () => {
  sign();
  await pass(60_000);
  expect(api.checkAcp).not.toHaveBeenCalled(); // still being typed in the Terminal
  vi.mocked(api.detected).mockResolvedValue(view(agent(true)));
  await pass(5_000);
  expect(api.checkAcp).toHaveBeenCalledExactlyOnceWith("acp_1", { quiet: true });
  expect(said()).toEqual(["Claude Code is connected. The agent can use it now."]);
  const looks = vi.mocked(api.detected).mock.calls.length;
  await pass(60_000);
  expect(vi.mocked(api.detected).mock.calls.length).toBe(looks);
});

it("looks at once when the Terminal session ends, and offers the way back when nobody signed in", async () => {
  sign();
  await pass(10);
  vi.mocked(api.sessions).mockResolvedValue([]);
  sessions.value = [{ ...session, id: "other" }]; // the list was read again
  await pass(10);
  expect(said()).toEqual(["Claude Code is not signed in yet."]);
  expect(api.checkAcp).not.toHaveBeenCalled();
  toasts.value[0]?.onAction?.();
  expect(connectModelAsk.value).toEqual({ first: "found" });
});

it("signing in again to one whose old sign-in stopped working waits for the end of it", async () => {
  vi.mocked(api.detected).mockResolvedValue(view(agent(true)));
  vi.mocked(api.checkAcp).mockRejectedValueOnce(new Error("Please run /login"));
  sign(false);
  await pass(10_000);
  expect(api.checkAcp).not.toHaveBeenCalled();
  await pass(25_000);
  expect(api.checkAcp).toHaveBeenCalledTimes(1); // tried once in a while, and the old one says no
  vi.mocked(api.sessions).mockResolvedValue([]);
  await pass(5_000);
  expect(api.checkAcp).toHaveBeenLastCalledWith("acp_1", { quiet: false });
  expect(said()).toEqual(["Signed in to Claude Code."]);
});

it("one Mini cannot look at is tried now and then, and when its session ends", async () => {
  vi.mocked(api.detected).mockResolvedValue(view());
  vi.mocked(api.checkAcp).mockRejectedValueOnce(new Error("not yet"));
  sign();
  await pass(33_000);
  expect(api.checkAcp).toHaveBeenCalledTimes(1);
  await pass(33_000);
  expect(api.checkAcp).toHaveBeenCalledTimes(2);
  expect(said()).toEqual(["Claude Code is connected. The agent can use it now."]);
});

it("gives up after a while without a word", async () => {
  sign();
  await pass(21 * 60_000);
  const looks = vi.mocked(api.detected).mock.calls.length;
  await pass(60_000);
  expect(vi.mocked(api.detected).mock.calls.length).toBe(looks);
  expect(said()).toEqual([]);
});
