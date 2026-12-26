// What a person made in the Agent beside their chats: schedules, rules, a bot's older versions and wake-ups, and what the memory
// used to say. Cut short, or kept by a newer Mini, it is never written over, and one odd row takes no other along.
import { describe, expect, it } from "vitest";
import { recordBotVersion, readBotHistory } from "../src/core/bot-history";
import { addBotWake, botWakesKey, readBotWakes } from "../src/core/bot-wakes";
import { DEFAULT_MEMORY_CONFIG, KEY, MemoryEngine } from "../src/core/memory";
import { AgentStore, K, MemoryKv } from "../src/core/store";
import type { ChatSchedule, Conversation } from "../src/core/types";
import { addWorkspaceRule, removeWorkspaceRule, WORKSPACE_RULES_KEY } from "../src/core/workspace-rules";

const NOT_READ = "could not be read. Nothing was changed";

describe("schedules set in chats", () => {
  const SCHEDULES = "agent:schedules:v1";
  const schedule = (id: string): ChatSchedule => ({ id, chatId: "conv_a", expression: "every 1d", prompt: "Read me the news", enabled: true, nextRunAt: 5, createdAt: 1 }) as unknown as ChatSchedule;
  it("one that cannot be read stays, and takes no other along", async () => {
    const kv = new MemoryKv(), store = new AgentStore(kv), odd = { id: "s_new", when: { days: [1, 3] } };
    await kv.set(SCHEDULES, [null, odd, schedule("s_1")]);
    expect((await store.listSchedules()).map((s) => s.id)).toEqual(["s_1"]);
    await store.saveSchedule(schedule("s_2"));
    await store.deleteSchedule("s_1");
    expect(await kv.get(SCHEDULES)).toEqual([schedule("s_2"), odd]);
  });
  it("a list that cannot be read is not written over, the person is told, and the rest of the Agent opens", async () => {
    const kv = new MemoryKv(), store = new AgentStore(kv), newer = { v: 2, byChat: { conv_a: [schedule("s_1")] } };
    await kv.set(SCHEDULES, newer);
    expect(await store.listSchedules()).toEqual([]);
    await expect(store.saveSchedule(schedule("s_2"))).rejects.toThrow(NOT_READ);
    expect(await kv.get(SCHEDULES)).toEqual(newer);
  });
});

it("a permission rule that cannot be read stays when another is added or removed", async () => {
  const kv = new MemoryKv(), odd = { id: "r_new", pattern: { app: "mail", verbs: ["send"] }, decision: "deny" };
  await kv.set(WORKSPACE_RULES_KEY, [odd]);
  await addWorkspaceRule(kv, { actionPattern: "notes.*", decision: "ask" } as never, "r_1", 1);
  await removeWorkspaceRule(kv, "r_1");
  expect(await kv.get(WORKSPACE_RULES_KEY)).toEqual([odd]);
});

describe("a bot's older versions", () => {
  const bot = (role: string): Conversation => ({ id: "conv_b", title: "Scout", bot: true, botRole: role, createdAt: 1, updatedAt: 1, items: [] }) as unknown as Conversation;
  it("are not begun again over a list that cannot be read, and the save goes on", async () => {
    const kv = new MemoryKv(), newer = { v: 2, versions: { 1: { role: "The first" } } };
    await kv.set(K.botHistory("conv_b"), newer);
    expect(await recordBotVersion(kv, "conv_b", bot("Old"), bot("New"), 100)).toEqual([]);
    expect(await kv.get(K.botHistory("conv_b"))).toEqual(newer);
  });
  it("one of them that cannot be read stays behind the others", async () => {
    const kv = new MemoryKv(), odd = { at: 1, name: "Scout", parts: ["The first"] };
    await kv.set(K.botHistory("conv_b"), [odd]);
    await recordBotVersion(kv, "conv_b", bot("Old"), bot("New"), 100);
    expect((await kv.get<unknown[]>(K.botHistory("conv_b")))?.at(-1)).toEqual(odd);
    expect(await readBotHistory(kv, "conv_b")).toHaveLength(2);
  });
});

it("a bot's wake-up that cannot be read stays until its time is long over, and a list that cannot be read is left alone", async () => {
  const kv = new MemoryKv(), now = 1_700_000_000_000, id = (p: string) => `${p}_1`, odd = { id: "selfwake_9", at: now + 60_000, words: ["Look at the build"] };
  await kv.set(botWakesKey("conv_b"), [odd, { ...odd, at: 5 }]);
  await addBotWake(kv, "conv_b", { at: now + 600_000, note: "Check the price" }, now, id);
  expect(await kv.get(botWakesKey("conv_b"))).toEqual([expect.objectContaining({ note: "Check the price" }), odd]);
  await kv.set(botWakesKey("conv_b"), { v: 2 });
  await expect(addBotWake(kv, "conv_b", { at: now + 600_000, note: "Check the price" }, now, id)).rejects.toThrow(NOT_READ);
  expect(await readBotWakes(kv, "conv_b", now)).toEqual([]);
  expect(await kv.get(botWakesKey("conv_b"))).toEqual({ v: 2 });
});

it("what the memory used to say is not begun again over a history that cannot be read", async () => {
  const kv = new MemoryKv(), e = new MemoryEngine({ kv, config: { ...DEFAULT_MEMORY_CONFIG }, now: () => 1_700_000_000_000 }), ctx = { workspace: "w1", chatId: "c1" };
  const newer = { v: 9, log: [{ id: "k1", said: "Orion is staging" }] };
  await kv.set(KEY.hist, newer);
  const { item } = await e.save({ text: "The staging server is called Orion", scope: "workspace" }, ctx, { author: "person" });
  await e.dreamApply({ ops: [{ op: "rewrite", id: item?.id ?? "", text: "The staging server is Vega" }], pages: {} }, ctx, { run: "d1" });
  expect(await kv.get(KEY.hist)).toEqual(newer);
});
