// @vitest-environment happy-dom
// Approval of a record of a made app: asked in Mini, answered anywhere, and standing beside the record for everyone. Several people
// against a small stand-in for the Portal (recordPeople.fixture.ts).
import { LOOKS_GOOD, NEEDS_CHANGES, askId, askValue, lookQuestion, pickId, pickValue, questionBody } from "@mini/types/itemQuestion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("./recordPeople.fixture");
  return { ...m, req: w.req, api: { ...m.api, portal: w.portal, actions: async () => w.world.apps } };
});

import { APP, KEY, TEAM, approval, comments, discussion, messages, newWorld, record, rest, say, settleAll, takeBack, tree, world, write } from "./recordPeople.fixture";
import { resetDiscussionsForTests, teamOfRow } from "./itemDiscussions";
import { answerThread } from "./itemThread";
import { approvalShown, resetApprovalForTests } from "./recordApproval";
import { opsHeard } from "./recordLinks";
import { resetTalkForTests } from "./recordTalk";
import { readAnew } from "./sameRead";
import { contexts, status } from "./store";

const lead = (o: object = {}) => { write("sara", APP, `${TEAM}.t-leads`, [{ op: "set", id: "r1", value: { name: "Acme", stage: "New", ...o } }]); };
type Asked = ReturnType<typeof say>;
/** As "Ask for approval" does: the question, then its entry in the room of answers. */
const ask = (who: string[], note = "", by = "sara"): Asked => {
  const m = say(discussion(), by, { body: questionBody(lookQuestion(who, note)), subject: "question" });
  write(by, "core", "picks", [{ op: "set", id: askId(m.id), value: askValue(m) }]);
  return m;
};
const pick = (who: string, m: Asked, answer: string | null) => write(who, "core", "picks", [{ op: "set", id: pickId(m.id, who), value: pickValue(m, answer === null ? [] : [answer === LOOKS_GOOD ? 0 : 1]) }]);
const close = (m: Asked, people: number) => write("sara", "core", "picks", [{ op: "set", id: askId(m.id), value: askValue(m, { people }) }]);
const scopeOf = (who: string) => teamOfRow({ account: who, org: "org", note: { workspaceId: "ws", projectId: null } as never });
const seenBy = async (who: string) => { const scope = scopeOf(who); if (scope) await approvalShown({ scope, appId: APP, key: KEY }); await rest(5000); };
const told = () => messages().filter((m) => m.clientId?.startsWith("rca-")).map((m) => `${m.from.slice(5)}: ${m.body}`);

beforeEach(() => {
  vi.useFakeTimers(); newWorld(); resetTalkForTests(); resetApprovalForTests(); resetDiscussionsForTests(); readAnew();
  status.value = "online" as never; contexts.value = tree(); lead();
});
afterEach(() => { vi.useRealTimers(); });

describe("asked for approval of a record", () => {
  it("everyone sees who is asked, and the answer given in the inbox, which whoever asked hears of", async () => {
    const m = ask(["ben"], "Is the price right?"); await settleAll();
    expect(approval()).toEqual({ v: 1, state: "asked", by: "Sara Lind", to: ["Ben Ode"], note: "Is the price right?" });
    expect(record()?.stage).toBe("New");

    pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toEqual({ v: 1, state: "approved", by: "Ben Ode", to: ["Ben Ode"] });
    expect(record()).toEqual({ name: "Acme", stage: "Approved" });
    expect(told()).toEqual(["ben: @{user:sara} Looks good."]);
    expect(messages().at(-1)?.mentions).toEqual(["user:sara"]);
    // Each did their own: Sara asked, Ben answered.
    expect(world.did.filter((d) => /\.links|t-leads/.test(d))).toEqual([
      "sara set k3y9k3y9.t-leads r1", "sara set k3y9k3y9.links approval:leads:r1", "ben set k3y9k3y9.links approval:leads:r1", "ben set k3y9k3y9.t-leads r1",
    ]);
    // The line beside the record says it: it is no comment as well.
    expect(comments()).toEqual([]);
  });

  it("changes nothing more when it is all heard again", async () => {
    const m = ask(["ben"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll();
    const before = world.did.length; world.seen = {}; await settleAll();
    await seenBy("sara"); await seenBy("ben"); await seenBy("priya");
    expect(world.did.length).toBe(before);
  });

  it("asks for changes in their own words", async () => {
    const m = ask(["ben"]); await settleAll();
    pick("ben", m, NEEDS_CHANGES); say(discussion(), "ben", { body: "@{user:sara} the total is off" }); await settleAll();
    expect(approval()).toEqual({ v: 1, state: "changes", by: "Ben Ode", note: "the total is off" });
    expect(record()?.stage).toBe("Needs changes");
    expect(told()).toEqual(["ben: @{user:sara} Needs changes."]);
  });

  it("asked again, it waits again", async () => {
    const m = ask(["ben"]); await settleAll(); pick("ben", m, NEEDS_CHANGES); await settleAll();
    const again = ask(["ben"], "Now?"); await settleAll();
    expect(approval()).toMatchObject({ state: "asked", to: ["Ben Ode"], note: "Now?" });
    pick("ben", again, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "approved" }); expect(record()?.stage).toBe("Approved");
    expect(told()).toHaveLength(2);
  });

  it("an answer taken back is no answer", async () => {
    const m = ask(["ben"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll(); pick("ben", m, null); await settleAll();
    expect(approval()).toMatchObject({ state: "asked", to: ["Ben Ode"] });
    expect(told()).toHaveLength(1);
  });
});

describe("several people asked", () => {
  it("it is approved once everybody said so", async () => {
    const m = ask(["ben", "priya"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "asked", to: ["Priya Shah"] }); expect(record()?.stage).toBe("New");
    pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toEqual({ v: 1, state: "approved", by: "Priya Shah", to: ["Ben Ode", "Priya Shah"] });
  });

  it("one who wants changes comes first", async () => {
    const m = ask(["ben", "priya"]); await settleAll(); pick("ben", m, NEEDS_CHANGES); await settleAll(); pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "changes", by: "Ben Ode" });
  });

  it("closed early, whoever answered decides", async () => {
    const m = ask(["ben", "priya"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll(); close(m, 1); await settleAll();
    expect(approval()).toMatchObject({ state: "approved", to: ["Ben Ode"] });
  });
});

describe("who may say it", () => {
  it("whoever was not asked does not approve it", async () => {
    const m = ask(["ben"]); await settleAll(); pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "asked", to: ["Ben Ode"] }); expect(record()?.stage).toBe("New");
  });

  it("someone who may only look writes nothing, and their answer counts: whoever asked has it written down", async () => {
    world.viewers.add("ben"); contexts.value = tree();
    const m = ask(["ben"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "approved", by: "Ben Ode" }); expect(record()?.stage).toBe("Approved");
    expect(world.did.filter((d) => d.startsWith("ben") && !d.includes("picks"))).toEqual([]);
    const before = world.did.length; await settleAll(); expect(world.did.length).toBe(before);
  });

  it("someone who may only look and asks changes nothing", async () => {
    world.viewers.add("priya"); contexts.value = tree(); ask(["ben"], "", "priya"); await settleAll();
    expect(approval()).toBeUndefined();
  });
});

describe("ended", () => {
  it("closed with no answer, nothing is said of it any more", async () => {
    const m = ask(["ben"]); await settleAll(); close(m, 0); await settleAll();
    expect(approval()).toBeUndefined();
  });

  it("the ask was taken back", async () => {
    const m = ask(["ben"]); await settleAll(); takeBack(m); await settleAll();
    expect(approval()).toBeUndefined();
  });

  it("the record is gone, and so is what was asked of it", async () => {
    ask(["ben"]); await settleAll();
    write("sara", APP, `${TEAM}.t-leads`, [{ op: "del", id: "r1" }]);
    opsHeard({ ...world.events.at(-1)?.ev, account: "sara", mine: true } as never); await rest(1000);
    expect(approval()).toBeUndefined();
  });

  it("nothing is said of a record that is not shared", async () => {
    const t = discussion("record:leads:private1"), m = say(t, "sara", { body: questionBody(lookQuestion(["ben"], "")), subject: "question" });
    write("sara", "core", "picks", [{ op: "set", id: askId(m.id), value: askValue(m) }]); await settleAll();
    expect(approval("private1")).toBeUndefined();
  });
});

describe("nobody's Mini wrote it down", () => {
  it("the next one of the discussion to look at the record has it said, and the record itself stays as it is", async () => {
    const scope = scopeOf("sara");
    if (scope) await answerThread({ scope, appId: APP, key: KEY, title: "Acme" }, "Nearly there", "t-1");
    const m = ask(["ben"]); await settleAll(); pick("ben", m, LOOKS_GOOD);
    // Whoever is not in the discussion cannot read what was asked there.
    await seenBy("priya"); expect(approval()).toMatchObject({ state: "asked" });
    await seenBy("sara");
    expect(approval()).toMatchObject({ state: "approved", by: "Ben Ode" }); expect(record()?.stage).toBe("New");
  });
});
