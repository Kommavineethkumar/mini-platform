import { beforeEach, describe, expect, it } from "vitest";
import type { TaskComment } from "../src/answer";
import { answerAt, forgetAnswers } from "../src/answerStore";
import { looksGoodBody, openAsk, readyBody, remindBody, type OpenAsk } from "../src/handover";
import { remind, type RemindPorts } from "../src/remind";

const asha = { id: "usr_a", name: "Asha" }, ben = { id: "usr_b", name: "Ben" };
const DAY = 86_400_000, lost = { status: 0, message: "No answer" };
let comments: TaskComment[], task: { column: string }, posts: [string, string | undefined][], on: (call: "read" | "say") => "lost" | undefined, sent: number, n = 0;
const say = (author: typeof asha, body: string, at = Date.now(), parentId?: string) => { const c: TaskComment = { id: `c${++n}`, author, from: null, body, createdAt: at, thread: { parentId: parentId ?? null } }; comments.push(c); return c; };
const ports: RemindPorts<{ column: string }> = {
  read: async () => { on("read"); return structuredClone({ task, comments }); },
  comments: async () => { on("read"); return structuredClone(comments); },
  comment: async (body, parentId) => { const how = on("say"); posts.push([body, parentId]); const c = say(asha, body, Date.now(), parentId); if (how) throw lost; return c; },
};
let ask: OpenAsk;
const press = () => remind({ id: "k", ask, to: ben, name: "Ben", due: null, meId: "acct/usr_a", may: true, ports, over: t => t.column === "review" ? undefined : "This is not in review any more", seen: () => {}, sent: () => { sent++; } });
beforeEach(() => {
  forgetAnswers(); comments = []; posts = []; sent = 0; on = () => undefined; task = { column: "review" };
  say(asha, readyBody(ben.id), Date.now() - 9 * DAY);
  const open = openAsk(comments, "look");
  if (!open) throw new Error("no ask");
  ask = open;
});

describe("reminding somebody", () => {
  it("writes one comment under the ask for two presses, and none for a third", async () => {
    await Promise.all([press(), press()]);
    await press();
    expect(posts).toEqual([[remindBody(ben.id, "look"), ask.id]]);
    expect([answerAt("k").phase, sent]).toEqual(["done", 1]);
  });
  it("writes none when they answered, were reminded from elsewhere, or were asked anew since it was drawn", async () => {
    const was = [...comments];
    for (const said of [() => say(ben, looksGoodBody(asha.id)), () => say(asha, remindBody(ben.id, "look")), () => say(asha, readyBody(ben.id))]) {
      comments = [...was]; said();
      await press();
      expect(answerAt("k")).toMatchObject({ phase: "idle", notice: "" });
    }
    expect([posts, sent]).toEqual([[], 0]);
  });
  it("says why when the task moved on, and when it cannot be read", async () => {
    task = { column: "doing" };
    await press();
    expect(answerAt("k").notice).toBe("This is not in review any more, so Ben was not reminded.");
    on = () => { throw new Error("Mini is offline."); };
    await press();
    expect(answerAt("k").notice).toBe("Ben was not reminded. Mini is offline.");
    expect(posts).toEqual([]);
  });
  it("finds a reminder whose answer was lost, and sends no second one", async () => {
    on = call => (call === "say" ? "lost" : undefined);
    await press();
    expect([answerAt("k").phase, sent]).toEqual(["done", 1]);
    forgetAnswers(); on = () => undefined;
    await press();
    expect(posts).toHaveLength(1);
  });
  it("does not say it was sent when nobody knows, and a new press looks first", async () => {
    let reads = 0;
    on = call => { if (call === "say") return "lost"; if (++reads > 1) throw new Error("offline"); return undefined; };
    await press();
    expect([answerAt("k").phase, sent]).toEqual(["unclear", 0]);
    on = () => undefined;
    await press();
    expect([posts.length, answerAt("k").phase]).toEqual([1, "idle"]);
  });
  it("sends nothing when the Portal refuses, and says so", async () => {
    on = call => { if (call === "say") throw Object.assign(new Error("You can no longer comment on this task."), { status: 403 }); return undefined; };
    await press();
    expect(answerAt("k")).toMatchObject({ phase: "idle", notice: "Not sent. You can no longer comment on this task." });
    expect(sent).toBe(0);
  });
});
