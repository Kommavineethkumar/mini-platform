import { beforeEach, describe, expect, it } from "vitest";
import type { TaskComment } from "../src/answer";
import { answerAt, checkAnswer, forgetAnswers } from "../src/answerStore";
import { canHelpBody, stuckOf, trackBody } from "../src/handover";
import { offerHelp, type HelpPorts, type HelpTask } from "../src/help";

const asha = { id: "usr_a", name: "Asha" }, ben = { id: "usr_b", name: "Ben" }, cy = { id: "usr_c", name: "Cy" };
let comments: TaskComment[], task: HelpTask, writes: string[], over: string[], n = 0;
/** Before a read or a write: throw to refuse it, or answer "lost" to do it and lose the answer. */
let on: (call: "read" | "say") => "lost" | undefined;
const say = (author: typeof ben, body: string, parentId?: string) => { const c: TaskComment = { id: `c${++n}`, author, from: null, body, createdAt: Date.now(), thread: { parentId: parentId ?? null } }; comments.push(c); return c; };
const portal = (me: typeof cy): HelpPorts => ({
  read: async () => { on("read"); return structuredClone({ task, comments }); },
  comments: async () => { on("read"); return structuredClone(comments); },
  comment: async (body, parentId) => { const how = on("say"); writes.push(`${me.name} under ${parentId}: ${body}`); const c = say(me, body, parentId); if (how) throw { status: 0 }; return c; },
});
let first: string;
const seenBy = () => { const s = stuckOf(comments, ben.id); if (!s) throw new Error("not stuck"); return s; };
const offer = (me = cy, stuck = seenBy()) => offerHelp(`${me.id}:${stuck.id}`, { ports: portal(me), meId: me.id, stuck, seen: () => {}, over: (w) => { over.push(w); } });
const at = (me = cy) => answerAt(`${me.id}:${first}`);

beforeEach(() => { forgetAnswers(); comments = []; writes = []; over = []; on = () => undefined; task = { assignee: "user:usr_b", assigneeLabel: "Ben", columnName: "Doing" }; first = say(ben, "I'm stuck: no key\nStatus: Doing").id; });

describe("I can help", () => {
  it("sends one comment under what they said for two presses, and a second person can still offer", async () => {
    await Promise.all([offer(), offer()]);
    await offer(asha);
    expect(writes).toEqual([`Cy under ${first}: ${canHelpBody(ben.id)}`, `Asha under ${first}: ${canHelpBody(ben.id)}`]);
    expect(seenBy().helpers.map((h) => h.name)).toEqual(["Cy", "Asha"]);
    expect(at().phase).toBe("done");
  });
  it("sends nothing twice from another window", async () => {
    const stuck = seenBy();
    say(cy, canHelpBody(ben.id), first);
    await offer(cy, stuck);
    expect(writes).toEqual([]);
    expect(at().phase).toBe("done");
  });
  it.each<[string, () => void, string]>([
    ["they are on track again", () => { say(ben, trackBody(asha.id)); }, "Ben is not stuck any more, so nothing was sent."],
    ["somebody else has it", () => { task = { ...task, assignee: "user:usr_a", assigneeLabel: "Asha" }; }, "Asha has this task now, so nothing was sent."],
    ["nobody has it", () => { task = { ...task, assignee: null, assigneeLabel: null }; }, "Nobody has this task now, so nothing was sent."],
    ["it is finished", () => { task = { ...task, done: true }; }, "This task is finished, so nothing was sent."],
    ["they wrote something new", () => { say(ben, "I'm stuck: no door either\nStatus: Doing"); }, "Ben wrote something new about it, so nothing was sent. Read it first."],
  ])("sends nothing when meanwhile %s, and says so", async (_, change, words) => {
    const stuck = seenBy();
    change();
    await offer(cy, stuck);
    expect(writes).toEqual([]);
    expect(over).toEqual([words]);
    expect(at().phase).toBe("idle");
  });
  it("never says that it was sent when it was refused or could not be read, and goes with the next press", async () => {
    on = () => { throw Object.assign(new Error("You are offline."), { status: 0 }); };
    await offer();
    expect(at()).toMatchObject({ phase: "idle", notice: "Nothing was sent. You are offline." });
    on = (call) => { if (call === "say") throw Object.assign(new Error("You can only read this board."), { status: 403 }); return undefined; };
    await offer();
    expect(at()).toMatchObject({ phase: "idle", notice: "Not sent. You can only read this board." });
    on = () => undefined;
    await offer();
    expect(writes).toHaveLength(1);
  });
  it("finds the one whose answer was lost instead of sending another", async () => {
    let reads = 0;
    on = (call) => { if (call === "say") return "lost"; if (++reads === 2) throw new Error("offline"); return undefined; };
    await offer();
    expect(at().phase).toBe("unclear");
    await checkAnswer(`${cy.id}:${first}`, portal(cy), cy.id);
    expect(at().phase).toBe("done");
    expect(writes).toHaveLength(1);
  });
});
