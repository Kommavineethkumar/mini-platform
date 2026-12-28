// @vitest-environment happy-dom
// What a team says about a record of a made app is one conversation: in the app's comments, and in Mini's discussion of it, which is
// what the inbox shows. Several people against a small stand-in for the Portal (recordPeople.fixture.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("./recordPeople.fixture");
  return { ...m, req: w.req, api: { ...m.api, portal: w.portal, actions: async () => w.world.apps } };
});

import { APP, KEY, TEAM, comments, deliver, discussion, messages, newWorld, record, say, settleAll, takeBack, tree, world, write } from "./recordPeople.fixture";
import { resetDiscussionsForTests, talkScope } from "./itemDiscussions";
import { mayBeSaid } from "./recordLinksOpen";
import { resetTalkForTests } from "./recordTalk";
import { readAnew } from "./sameRead";
import { contexts, status, toasts } from "./store";

const ROOM = `${TEAM}.comments`;
const comment = (who: string, text: string, id = "c-1", r = "r1") => write(who, APP, ROOM, [{ op: "set", id, value: { t: "leads", r, text, by: world.names[who] } }]);
const lead = (o: object = {}, id = "r1") => { write("sara", APP, `${TEAM}.t-leads`, [{ op: "set", id, value: { name: "Acme", stage: "New", ...o } }]); };
const words = () => messages().map((m) => `${m.from.slice(5)}: ${m.body}`);
const said = () => comments().map((c) => `${c.by}: ${c.text}`);

beforeEach(() => {
  vi.useFakeTimers(); newWorld(); resetTalkForTests(); resetDiscussionsForTests(); readAnew();
  status.value = "online" as never; toasts.value = []; contexts.value = tree(); lead();
});
afterEach(() => { vi.useRealTimers(); });

describe("a comment on a record that names a teammate", () => {
  it("reaches their inbox once, is answered there, and the answer stands beside the record", async () => {
    comment("sara", "@Ben can you check this?"); await settleAll();
    expect(messages()).toMatchObject([{ from: "user:sara", body: "@{user:ben} can you check this?", mentions: ["user:ben"], clientId: "rcm-c-1" }]);
    expect(world.talks[0]?.title).toBe(`comments:${APP}:${KEY}`);
    expect(world.rooms["core/items"]).toMatchObject({ [Object.keys(world.rooms["core/items"] ?? {})[0] ?? ""]: { value: { title: "Acme" } } });

    // Ben has never opened the app: he answers in Mini's inbox.
    say(discussion(), "ben", { body: "@{user:sara} yes, all good", clientId: "inbox-1" }); await settleAll();
    expect(said()).toEqual(["Sara Lind: @Ben can you check this?", "Ben Ode: @Sara Lind yes, all good"]);
    expect(comments()[1]).toMatchObject({ r: "r1", who: "ben" });
    // Sara goes on in the app, naming nobody: it is in the discussion too, and nothing is there twice.
    comment("sara", "Thank you", "c-2"); await settleAll();
    expect(words()).toEqual(["sara: @{user:ben} can you check this?", "ben: @{user:sara} yes, all good", "sara: Thank you"]);
    expect(said()).toHaveLength(3);
    expect(toasts.value).toEqual([]);
  });

  it("is the same where the team chose who can do what in the app", async () => {
    world.levels = true;
    comment("sara", "@Ben can you check this?"); await settleAll();
    expect(words()).toEqual(["sara: @{user:ben} can you check this?"]);
    say(discussion(), "ben", { body: "Yes, all good", clientId: "inbox-1" }); await settleAll();
    comment("sara", "Thank you", "c-2"); await settleAll();
    expect(words()).toEqual(["sara: @{user:ben} can you check this?", "ben: Yes, all good", "sara: Thank you"]); expect(said()).toHaveLength(3);
  });

  it("goes once, however often it is heard of", async () => {
    comment("sara", "@Ben look"); await deliver("sara"); world.seen = {}; await settleAll(); world.seen = {}; await settleAll();
    expect(words()).toEqual(["sara: @{user:ben} look"]); expect(said()).toHaveLength(1);
  });

  it("is only the business of whoever wrote it", async () => {
    comment("sara", "@Ben look"); await deliver("ben"); await deliver("priya");
    expect(messages()).toEqual([]);
  });

  it("a comment that names nobody starts no discussion", async () => {
    comment("sara", "Called them, mail ben@acme.example"); await settleAll();
    expect(world.talks).toEqual([]);
  });

  it("tells nobody where a name could be two people, and says how to say which", async () => {
    world.names.ben2 = "Ben Small"; contexts.value = tree();
    comment("sara", "@Ben look"); await deliver("sara");
    expect(messages()).toEqual([]);
    expect(toasts.value.map((t) => t.text)).toEqual(["More than one of your team is called Ben. Write the whole name after the @ to tell one of them."]);
    comment("sara", "@Ben Small look", "c-2"); await settleAll();
    expect(messages()[0]?.mentions).toEqual(["user:ben2"]);
  });

  it("says so when it could not be sent, and the comment stays", async () => {
    comment("sara", "@Ben look"); world.away = true; await deliver("sara");
    expect(messages()).toEqual([]); expect(said()).toHaveLength(1);
    expect(toasts.value.map((t) => t.text)).toEqual(["Your comment is there, but Mini could not reach your team, so nobody it names was told."]);
  });

  it("whoever may only look tells nobody", async () => {
    world.viewers.add("priya"); contexts.value = tree();
    comment("priya", "@Ben look"); await settleAll();
    expect(messages()).toEqual([]);
    expect(world.did.filter((d) => d.startsWith("priya"))).toEqual([`priya set ${ROOM} c-1`]);
  });

  it("never brings along what is said of a record that is not shared", async () => {
    comment("sara", "@Ben look", "c-1", "private1"); await settleAll();
    expect(world.talks).toEqual([]);
  });
});

describe("what is said in the discussion", () => {
  const open = () => discussion();
  it("is a comment of whoever said it, with names as people read them", async () => {
    say(open(), "ben", { body: "First\nthen @{user:sara}" }); await settleAll();
    expect(said()).toEqual(["Ben Ode: First\nthen @Sara Lind"]);
  });

  it("leaves out questions and what an agent wrote for somebody", async () => {
    say(open(), "ben", { body: "When?\n1. Mon\n2. Tue", subject: "question" }); say(open(), "ben", { body: "Done", via: "Helper" }); await settleAll();
    expect(comments()).toEqual([]);
  });

  it("is not written by someone who may only look, nor for a record or an app that is not here", async () => {
    world.viewers.add("ben"); contexts.value = tree();
    say(open(), "ben", { body: "Hello" }); say(discussion("record:leads:gone"), "sara", { body: "Hello" }); say(discussion("board", "dev.mini.canvas"), "sara", { body: "Hello" }); await settleAll();
    expect(comments()).toEqual([]);
  });

  it("asks nothing of the Portal where nobody's app shares records", () => {
    expect(mayBeSaid({ type: "portal.message.created", mine: true, scope: { kind: "project" }, data: { kind: "channel" } } as never)).toBeNull();
    expect(mayBeSaid({ type: "portal.message.created", mine: true, scope: { kind: "workspace" }, data: { kind: "direct" } } as never)).toBeNull();
    expect(mayBeSaid({ type: "portal.message.created", mine: false, scope: { kind: "workspace" }, data: { kind: "channel" } } as never)).toBeNull();
  });

  it("is cut where a comment in the app has to end", async () => {
    say(open(), "ben", { body: "x".repeat(1200) }); await settleAll();
    expect(comments()[0]?.text).toHaveLength(1000); expect(comments()[0]?.text.endsWith("…")).toBe(true);
  });
});

describe("taken back", () => {
  it("in the app, it goes from the discussion and the inbox", async () => {
    comment("sara", "@Ben look"); await settleAll();
    write("sara", APP, ROOM, [{ op: "del", id: "c-1" }]); await settleAll();
    expect(messages()[0]?.removed).toBeGreaterThan(0); expect(comments()).toEqual([]);
  });

  it("in the discussion, it goes from the app, whichever of the two it was said in", async () => {
    comment("sara", "@Ben look"); await settleAll(); say(discussion(), "ben", { body: "Yes" }); await settleAll();
    expect(comments()).toHaveLength(2);
    for (const m of messages()) takeBack(m);
    await settleAll();
    expect(comments()).toEqual([]);
  });

  it("many comments going at once are the app making room, and stay said", async () => {
    comment("sara", "@Ben look"); comment("sara", "@Ben and this", "c-2"); await settleAll();
    write("sara", APP, ROOM, [{ op: "del", id: "c-1" }, { op: "del", id: "c-2" }]); await settleAll();
    expect(messages().every((m) => !m.removed)).toBe(true);
  });
});

describe("handed over, and taken in the inbox", () => {
  const take = async () => { say(discussion(), "sara", { body: "@{user:ben} this is with you now.", subject: "handover" }); await settleAll(); say(discussion(), "ben", { body: "@{user:sara} I have this." }); await settleAll(); };
  it("the record says who has it, and the app that they took it", async () => {
    await take();
    expect(record()).toEqual({ name: "Acme", stage: "New", owner: "Ben Ode" });
    expect(said().at(-1)).toBe("Ben Ode: @Sara Lind I have this.");
  });

  it("their name goes in the place of whoever handed it over", async () => {
    lead({ owner: "Sara Lind" }); await take();
    expect(record()?.owner).toBe("Ben Ode");
  });

  it("somebody else's name stays", async () => {
    lead({ owner: "Priya Shah" }); await take();
    expect(record()?.owner).toBe("Priya Shah");
  });

  it("someone who may only look changes nothing of the record", async () => {
    world.viewers.add("ben"); contexts.value = tree(); await take();
    expect(record()?.owner).toBeUndefined();
  });
});

describe("where a record is discussed", () => {
  it("is the workspace, also with its app open in a project", async () => {
    contexts.value = tree("pr");
    const scope = { kind: "project", key: "j:sara/org/ws/pr", account: "sara", orgId: "org", workspaceId: "sara/ws", projectId: "sara/pr" } as never;
    expect(talkScope({ scope, appId: APP, key: KEY }).kind).toBe("workspace");
    expect(talkScope({ scope, appId: APP, key: "page1" }).kind).toBe("project");
    expect(talkScope({ scope, appId: "dev.mini.canvas", key: KEY }).kind).toBe("project");
  });
});
