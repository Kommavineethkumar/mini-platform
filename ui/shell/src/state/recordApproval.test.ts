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
import { approvalShown, askedAt, resetApprovalForTests } from "./recordApproval";
import { changedSince, linksOf, markOf, readRecordApproval } from "@mini/types/recordLinks";
import { opsHeard } from "./recordLinks";
import { resetTalkForTests } from "./recordTalk";
import { readAnew } from "./sameRead";
import { contexts, status } from "./store";

const lead = (o: object = {}) => { write("sara", APP, `${TEAM}.t-leads`, [{ op: "set", id: "r1", value: { name: "Acme", stage: "New", ...o } }]); };
type Asked = ReturnType<typeof say>;
/** As "Ask for approval" does: the question, then its entry in the room of answers. */
const ask = (who: string[], note = "", by = "sara", any = false, key = KEY): Asked => {
  const m = say(discussion(key), by, { body: questionBody(lookQuestion(who, note, any)), subject: "question" });
  write(by, "core", "picks", [{ op: "set", id: askId(m.id), value: askValue(m) }]);
  return m;
};
const pick = (who: string, m: Asked, answer: string | null) => write(who, "core", "picks", [{ op: "set", id: pickId(m.id, who), value: pickValue(m, answer === null ? [] : [answer === LOOKS_GOOD ? 0 : 1]) }]);
const close = (m: Asked, people: number) => write("sara", "core", "picks", [{ op: "set", id: askId(m.id), value: askValue(m, { people }) }]);
const scopeOf = (who: string) => teamOfRow({ account: who, org: "org", note: { workspaceId: "ws", projectId: null } as never });
const seenBy = async (who: string) => { const scope = scopeOf(who); if (scope) await approvalShown({ scope, appId: APP, key: KEY }); await rest(5000); };
/** Who said what, as it stands beside the record for everyone. */
const people = () => (approval() as { people?: { id: string; said?: string; mark?: string; note?: string; via?: string }[] } | undefined)?.people;
const said = () => people()?.map((p) => `${p.id}: ${p.said ?? "waits"}`);
const told = () => messages().filter((m) => m.clientId?.startsWith("rca-")).map((m) => `${m.from.slice(5)}: ${m.body}`);

beforeEach(() => {
  vi.useFakeTimers(); newWorld(); resetTalkForTests(); resetApprovalForTests(); resetDiscussionsForTests(); readAnew();
  status.value = "online" as never; contexts.value = tree(); lead();
});
afterEach(() => { vi.useRealTimers(); });

describe("asked for approval of a record", () => {
  it("everyone sees who is asked, and the answer given in the inbox, which whoever asked hears of", async () => {
    const m = ask(["ben"], "Is the price right?"); await settleAll();
    expect(approval()).toEqual({ v: 1, state: "asked", by: "Sara Lind", to: ["Ben Ode"], note: "Is the price right?", from: "sara", ask: m.id, people: [{ id: "ben", name: "Ben Ode" }], but: ["stage"] });
    expect(record()?.stage).toBe("New");

    pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toEqual({ v: 1, state: "approved", by: "Ben Ode", to: ["Ben Ode"], from: "sara", ask: m.id, people: [{ id: "ben", name: "Ben Ode", said: "good", at: expect.any(Number), mark: markOf({ name: "Acme" }) }], but: ["stage"] });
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
    expect(approval()).toMatchObject({ state: "changes", by: "Ben Ode", note: "the total is off", people: [{ id: "ben", said: "changes", note: "the total is off" }] });
    expect(record()?.stage).toBe("Needs changes");
    expect(told()).toEqual(["ben: @{user:sara} Needs changes."]);
  });

  it("asked again, it waits again", async () => {
    const m = ask(["ben"]); await settleAll(); pick("ben", m, NEEDS_CHANGES); await settleAll();
    const again = ask(["ben"], "Now?"); await settleAll();
    expect(approval()).toMatchObject({ state: "asked", to: ["Ben Ode"], note: "Now?" });
    // The record says so too: "Needs changes" was about what stood there before.
    expect(record()?.stage).toBe("New"); expect(said()).toEqual(["ben: waits"]);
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
    expect(approval()).toMatchObject({ state: "asked", to: ["Priya Shah"] }); expect(record()?.stage).toBe("New"); expect(said()).toEqual(["ben: good", "priya: waits"]);
    pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "approved", by: "Priya Shah", to: ["Ben Ode", "Priya Shah"] }); expect(said()).toEqual(["ben: good", "priya: good"]);
  });

  it("one who wants changes comes first", async () => {
    const m = ask(["ben", "priya"]); await settleAll(); pick("ben", m, NEEDS_CHANGES); await settleAll(); pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "changes", by: "Ben Ode" });
    expect(said()).toEqual(["ben: changes", "priya: good"]);
  });

  it("where one yes is enough, the first one approves it and nobody else is waited for", async () => {
    const m = ask(["ben", "priya"], "Is the price right?", "sara", true); await settleAll();
    expect(approval()).toMatchObject({ state: "asked", any: true, note: "Is the price right?" });
    pick("ben", m, NEEDS_CHANGES); await settleAll(); expect(approval()).toMatchObject({ state: "changes" });
    pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "approved", by: "Priya Shah", any: true }); expect(record()?.stage).toBe("Approved");
    // Whoever asked has the question closed, once.
    expect(world.did.filter((d) => d.includes(`picks ${askId(m.id)}`))).toEqual([`sara set picks ${askId(m.id)}`, `sara set picks ${askId(m.id)}`]);
    const before = world.did.length; await settleAll(); expect(world.did.length).toBe(before);
  });

  it("where one yes is enough, a yes of somebody who was not asked is none", async () => {
    const m = ask(["ben", "sara"], "", "priya", true); await settleAll(); pick("priya", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "asked" }); expect(record()?.stage).toBe("New");
  });

  it("closed early, whoever answered decides", async () => {
    const m = ask(["ben", "priya"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll(); close(m, 1); await settleAll();
    expect(approval()).toMatchObject({ state: "approved", to: ["Ben Ode"] });
  });
});

describe("changed since it was approved", () => {
  const changed = () => changedSince(readRecordApproval(approval()) as never, record() ?? {}).map((p) => p.id);
  it("each yes is about what the record said then", async () => {
    const m = ask(["ben", "priya"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(changed()).toEqual([]);
    lead({ name: "Acme Ltd" }); await settleAll(); expect(changed()).toEqual(["ben"]);
    pick("priya", m, LOOKS_GOOD); await settleAll();
    // Priya saw it as it is now, and Ben's stays what it was. That it now says "Approved" is no change to it.
    expect(record()?.stage).toBe("Approved"); expect(changed()).toEqual(["ben"]);
    lead({ stage: "Approved" }); expect(changed()).toEqual(["priya"]);
  });

  it("a yes that nobody wrote down before the record was changed counts as one from before", async () => {
    const scope = scopeOf("sara");
    if (scope) await answerThread({ scope, appId: APP, key: KEY, title: "Acme" }, "Nearly there", "t-1");
    const m = ask(["ben"]); await settleAll(); pick("ben", m, LOOKS_GOOD);
    await rest(10_000); lead({ name: "Acme Ltd" });
    await seenBy("sara");
    expect(approval()).toMatchObject({ state: "approved" }); expect(changed()).toEqual(["ben"]);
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

  it("someone who may change only what they added answers, and the record moves on all the same", async () => {
    world.adders.add("ben");
    const m = ask(["ben"]); await settleAll(); pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "approved", by: "Ben Ode" }); expect(record()?.stage).toBe("Approved");
    expect(told()).toEqual(["ben: @{user:sara} Looks good."]);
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

describe("two records made one", () => {
  const TABLE = `${TEAM}.t-leads`, OTHER = "record:leads:r2";
  const two = () => { write("sara", APP, TABLE, [{ op: "set", id: "r2", value: { name: "Acme Ltd", stage: "New" } }]); };
  /** As Builder's Records window does: r1 goes, and r2 says that it was joined from it. */
  const join = async (who = "sara") => {
    write(who, APP, TABLE, [{ op: "set", id: "r2", value: { ...record("r2"), "~:joined": ["r1"] } }, { op: "del", id: "r1" }]);
    opsHeard({ ...world.events.at(-1)?.ev, account: who, mine: true } as never); await settleAll();
  };
  const undo = async () => {
    const { "~:joined": _, ...r2 } = record("r2") ?? {};
    write("sara", APP, TABLE, [{ op: "set", id: "r1", value: { name: "Acme", stage: "New" } }, { op: "set", id: "r2", value: r2 }]); await settleAll();
  };
  const read = (who = "ben") => linksOf((id) => approval(id.split(":")[2]), { table: "leads", id: "r2" }, ["r1"], who).approval;
  const at = async (who: string) => { const scope = scopeOf(who); return scope && askedAt({ scope, appId: APP, key: OTHER }); };

  it("an open ask on the one that goes stays open on the one that is kept, and is answered where it was asked", async () => {
    two(); const m = ask(["ben"], "Is the price right?"); await settleAll(); await join();
    expect(approval()).toMatchObject({ state: "asked", ask: m.id }); expect(read()).toMatchObject({ state: "asked", to: ["Ben Ode"], note: "Is the price right?" });
    expect(await at("ben")).toBe(KEY);
    pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(read()).toMatchObject({ state: "approved", by: "Ben Ode" }); expect(record("r2")?.stage).toBe("Approved");
    expect(told()).toEqual(["ben: @{user:sara} Looks good."]);
    const before = world.did.length; world.seen = {}; await settleAll(); expect(world.did.length).toBe(before);
  });

  it("each of two open asks waits for its own answer, and the record is approved once both are", async () => {
    two(); const one = ask(["ben"]), other = ask(["priya"], "And the name?", "sara", false, OTHER); await settleAll(); await join();
    expect([await at("ben"), await at("priya")]).toEqual([KEY, OTHER]);
    pick("ben", one, LOOKS_GOOD); await settleAll();
    expect(read("priya")).toMatchObject({ state: "asked", ask: other.id, to: ["Priya Shah"] }); expect(record("r2")?.stage).toBe("New");
    pick("priya", other, LOOKS_GOOD); await settleAll();
    expect(read()).toMatchObject({ state: "approved" }); expect(record("r2")?.stage).toBe("Approved");
  });

  it("one that wants changes is asked again where it was asked", async () => {
    two(); const m = ask(["ben"]); await settleAll(); await join(); pick("ben", m, NEEDS_CHANGES); await settleAll();
    expect(read()).toMatchObject({ state: "changes" }); expect(await at("sara")).toBe(KEY);
    ask(["ben"], "Now?"); await settleAll(); expect(read()).toMatchObject({ state: "asked", note: "Now?" });
  });

  it("taken apart again, each record has its own", async () => {
    two(); const m = ask(["ben"]), other = ask(["priya"], "", "sara", false, OTHER); await settleAll(); await join(); await undo();
    pick("ben", m, LOOKS_GOOD); await settleAll();
    expect(approval()).toMatchObject({ state: "approved" }); expect(approval("r2")).toMatchObject({ state: "asked", ask: other.id });
    expect([record()?.stage, record("r2")?.stage]).toEqual(["Approved", "New"]);
  });

  it("an answer that nobody wrote down is, once the record that is kept is looked at", async () => {
    const scope = scopeOf("sara");
    if (scope) await answerThread({ scope, appId: APP, key: KEY, title: "Acme" }, "Nearly there", "t-1");
    two(); const m = ask(["ben"]); await settleAll(); await join();
    pick("ben", m, LOOKS_GOOD);
    if (scope) await approvalShown({ scope, appId: APP, key: OTHER });
    await rest(5000);
    expect(read()).toMatchObject({ state: "approved", by: "Ben Ode" }); expect(await at("ben")).toBe(OTHER);
  });
});
