// @vitest-environment happy-dom
// Picking an answer, at work: what reaches the Portal when a person presses quickly and closes the discussion.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@mini/types";
import { writeCoreRoom } from "./coreRooms";
import { followPicks, making, pick, resetQuestionsForTests } from "./itemQuestions";
import type { Thread } from "./itemThread";

vi.mock("./coreRooms", async (orig) => ({ ...(await orig<typeof import("./coreRooms")>()), readCoreRoom: vi.fn(async () => null), writeCoreRoom: vi.fn() }));
const writes = vi.mocked(writeCoreRoom);
const scope = { key: "k", kind: "workspace", account: "acc", orgId: "org", workspaceId: "acc/ws", self: { id: "u_me", name: "Sara" }, capabilities: { canWrite: true } } as never;
const thread = { ref: "r", item: { scope }, canWrite: true, messages: [], looked: {} } as unknown as Thread;
const question = { id: "msg_1", conversation: "cnv_1", seq: 7, from: "user:priya", body: "Blue or green?\n1. Blue\n2. Green", subject: "question", mentions: [], hops: 0, at: 1 } as unknown as Message;

afterEach(() => { resetQuestionsForTests(); writes.mockReset(); });

describe("picking an answer", () => {
  it("ends as the last press, also when the discussion is closed before the first one arrived", async () => {
    const answers: (() => void)[] = [];
    writes.mockImplementation((_s, _r, _w, ops) => new Promise((done) => { answers.push(() => done({ applied: ops.map((_, i) => ({ i, seq: answers.length })), rejected: [] } as never)); }));
    const close = followPicks(scope), said = pick(thread, question, [0]);
    void pick(thread, question, [1]);
    close();
    answers[0]?.();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.();
    expect(await said).toBeNull();
    expect(writes.mock.calls.map((c) => (c[3][0] as { value?: { picks?: unknown } }).value?.picks)).toEqual([[0], [1]]);
    expect(making.value.size).toBe(0);
  });
});
