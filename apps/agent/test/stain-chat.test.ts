// Labs (Stain): a run names its chat to the host (`actions.invoke/stainChat`) so the host's origin index starts a follow-up
// run with what it kept for the chat's earlier runs (core/stain-chat.ts). The same chat Kin names; none across a wall.
import { describe, expect, it } from "vitest";
import { leaveStainChatIfWalled, nameStainChat, stainChatOf } from "../src/core/stain-chat";
import type { KinRun } from "../src/core/kinFound";

type Call = { task: string; chat: string | null };
const platform = (fail = false) => {
  const calls: Call[] = [];
  return {
    calls,
    async stainChat(task: string, chat: string | null) {
      calls.push({ task, chat });
      if (fail) throw new Error("actions.invoke has no operation stainChat.");
    },
  };
};
const run = (extra: Partial<KinRun> = {}): KinRun => ({ conversationId: "conv_1", steps: [], ...extra });
const privateStep = { kind: "tool", input: { incognito: true }, output: {} } as unknown as NonNullable<KinRun["steps"]>[number];

describe("stainChatOf", () => {
  it("names the run's chat, a sub-agent's root chat, and none for a run walled in a Room or a private run", () => {
    expect(stainChatOf(run())).toBe("conv_1");
    expect(stainChatOf(run({ conversationId: "sub_1", rootConversationId: "conv_1" }))).toBe("conv_1");
    expect(stainChatOf(undefined)).toBeUndefined();
    expect(stainChatOf(run({ conversationId: "  " }))).toBeUndefined();
    const ctx = (c: Record<string, unknown>) => ({ workspace: "local:ws1", ...c }) as unknown as KinRun["context"];
    expect(stainChatOf(run({ context: ctx({ room: "room_birch", roomName: "Client Birch" }) }))).toBeUndefined();
    // The hallway is no Room: its runs name their chat as a run with no Room does.
    expect(stainChatOf(run({ context: ctx({ room: "_hallway" }) }))).toBe("conv_1");
    expect(stainChatOf(run({ context: ctx({ private: true }) }))).toBeUndefined();
    expect(stainChatOf(run({ steps: [privateStep] }))).toBeUndefined();
  });
});

describe("nameStainChat and leaveStainChatIfWalled", () => {
  it("names the chat once at the start, with the run's own id", async () => {
    const p = platform();
    expect(await nameStainChat(p, "run_2", run())).toBe("conv_1");
    expect(p.calls).toEqual([{ task: "run_2", chat: "conv_1" }]);
    // A run that may still name its chat at its end changes nothing.
    await leaveStainChatIfWalled(p, "run_2", run(), "conv_1");
    expect(p.calls).toHaveLength(1);
  });

  it("names nothing for a walled run, nor on a host without the op, and an older host's refusal changes nothing", async () => {
    const p = platform();
    expect(await nameStainChat(p, "run_2", run({ steps: [privateStep] }))).toBeUndefined();
    expect(await nameStainChat({}, "run_2", run())).toBeUndefined();
    expect(p.calls).toEqual([]);
    const old = platform(true);
    expect(await nameStainChat(old, "run_2", run())).toBeUndefined();
    await leaveStainChatIfWalled(old, "run_2", run({ steps: [privateStep] }), undefined);
    expect(old.calls).toHaveLength(1);
  });

  it("a run that touched a private tab or ran Incognito after it named its chat leaves it at its end", async () => {
    const p = platform();
    const r = run();
    const named = await nameStainChat(p, "run_3", r);
    await leaveStainChatIfWalled(p, "run_3", { ...r, steps: [privateStep] }, named);
    expect(p.calls).toEqual([
      { task: "run_3", chat: "conv_1" },
      { task: "run_3", chat: null },
    ]);
    // A failure to leave is swallowed (an older host linked nothing).
    await expect(leaveStainChatIfWalled(platform(true), "run_3", { ...r, steps: [privateStep] }, named)).resolves.toBeUndefined();
  });
});
