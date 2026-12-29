// @vitest-environment happy-dom
// What a team says about a record of a made app is one conversation: in the app's comments, and in Mini's discussion of it, which is
// what the inbox shows. Several people against a small stand-in for the Portal (recordPeople.fixture.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("./recordPeople.fixture");
  return { ...m, req: w.req, api: { ...m.api, portal: w.portal, actions: async () => w.world.apps } };
});

import { APP, KEY, TEAM, comments, correct, deliver, discussion, messages, newWorld, record, say, settleAll, takeBack, tree, world, write } from "./recordPeople.fixture";
import { resetDiscussionsForTests, talkScope } from "./itemDiscussions";
import { mayBeSaid } from "./recordLinksOpen";
import { resetTalkForTests } from "./recordTalk";
import { readAnew } from "./sameRead";
import { contexts, eventTaps, status, toasts } from "./store";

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
    expect(messages()).toMatchObject([{ from: "user:sara", body: "@{user:ben} can you check this?", mentions: ["user:ben"], clientId: `rcm-c-1_${TEAM}` }]);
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

  describe("where somebody in the workspace cannot see the app's records", () => {
    const level = (id: string, can: string) => write("sara", APP, `${TEAM}.sharing`, [{ op: "set", id: `role-${id}`, value: { can } }]);
    beforeEach(() => {
      world.levels = true;
      write("sara", APP, `${TEAM}.sharing`, [{ op: "set", id: "roles", value: { all: "edit", owner: { id: "sara", name: "Sara Lind" } } }]); level("priya", "none");
    });

    it("whoever is named gets it in a direct message, and nothing is said where everybody can read", async () => {
      comment("sara", "@Ben can you check this?"); await settleAll();
      expect(world.talks).toMatchObject([{ dm: true, title: "user:ben and user:sara" }]);
      expect(messages()).toMatchObject([{ from: "user:sara", body: `About “Acme” in Leads: @Ben can you check this?\nmini://open?app=${APP}&item=record%3Aleads%3Ar1&ws=ws` }]);
      expect(world.rooms["core/items"] ?? {}).toEqual({}); expect(toasts.value).toEqual([]);
      // Whoever is answered hears of it the same way, with no name in it.
      write("ben", APP, `${TEAM}.comments`, [{ op: "set", id: "c-9", value: { t: "leads", r: "r1", text: "All good", re: "c-1", by: "Ben Ode" } }]); await settleAll();
      expect(messages()[1]).toMatchObject({ from: "user:ben", conversation: messages()[0]?.conversation });
      comment("sara", "Thanks", "c-3"); await settleAll();
      expect(messages()).toHaveLength(2);
    });

    it("whoever cannot see them is not told, and the person hears that", async () => {
      comment("sara", "@Priya can you check this?"); await deliver("sara");
      expect(world.talks).toEqual([]);
      expect(toasts.value.map((t) => t.text)).toEqual(["Your comment is there, but Priya Shah cannot see these records, so Mini did not tell them."]);
    });

    it("other words go after it, and it goes when the comment does", async () => {
      comment("sara", "@Ben can you check this?"); await settleAll();
      write("sara", APP, `${TEAM}.comments`, [{ op: "set", id: "c-1", value: { t: "leads", r: "r1", text: "@Ben can you check this today?", by: "Sara Lind", said: 1 } }]); await settleAll();
      expect(messages()).toHaveLength(1); expect(messages()[0]?.body).toContain("today?");
      write("sara", APP, `${TEAM}.comments`, [{ op: "del", id: "c-1" }]); await settleAll();
      expect(messages()[0]?.removed).toBeTruthy();
    });
  });

  describe("to a teammate who does not have the app", () => {
    const app = (has: boolean) => { world.apps = has ? HAS : []; for (const t of eventTaps) t({ type: "apps.changed" } as never); };
    const HAS = world.apps;
    afterEach(() => app(true));

    it("can be answered all the same, changed and taken back, and stands with the comments", async () => {
      comment("sara", "@Ben can you check this?"); await settleAll();
      app(false);
      const answer = say(discussion(), "ben", { body: "Yes, all good", clientId: "inbox-1", replyTo: messages()[0]?.id }); await deliver("ben");
      expect(said()).toEqual(["Sara Lind: @Ben can you check this?", "Ben Ode: Yes, all good"]);
      expect(comments()[1]).toMatchObject({ r: "r1", re: "c-1", who: "ben" });
      correct(answer, "Yes, but late"); await deliver("ben");
      expect(said()[1]).toBe("Ben Ode: Yes, but late");
      takeBack(answer); await deliver("ben");
      expect(said()).toHaveLength(1);
      expect(toasts.value).toEqual([]);
    });

    it("goes nowhere when what is said there names comments that are not about this record", async () => {
      write("sara", APP, `${TEAM}.t-leads`, [{ op: "set", id: "r2", value: { name: "Other" } }]);
      comment("sara", "About the other one", "c-9", "r2"); await settleAll();
      app(false);
      say(discussion(), "sara", { body: "look", clientId: `rcm-c-9_${TEAM}` }); say(discussion(), "ben", { body: "Hello", clientId: "inbox-1" }); await deliver("ben");
      expect(said()).toHaveLength(1);
    });

    it("stays in the inbox alone when the record is gone, or its comment", async () => {
      comment("sara", "@Ben look"); await settleAll();
      app(false); write("sara", APP, `${TEAM}.t-leads`, [{ op: "del", id: "r1" }]);
      say(discussion(), "ben", { body: "Yes", clientId: "inbox-1" }); await deliver("ben");
      expect(said()).toEqual(["Sara Lind: @Ben look"]);
    });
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

  it("still comes along when the record was made one with another since", async () => {
    comment("sara", "@Ben can you check this?"); await settleAll();
    lead({ name: "Acme Ltd", "~:joined": ["r1"] }, "r2"); write("sara", APP, `${TEAM}.t-leads`, [{ op: "del", id: "r1" }]); await settleAll();
    say(discussion(), "ben", { body: "Yes, all good", clientId: "inbox-1" }); await settleAll();
    // It keeps the name of the record it was said about, by which the one that stays finds it.
    expect(comments().at(-1)).toMatchObject({ r: "r1", text: "Yes, all good", who: "ben" });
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

describe("an answer to one comment", () => {
  const answer = (who: string, text: string, re: string, id: string) => write(who, APP, ROOM, [{ op: "set", id, value: { t: "leads", r: "r1", text, by: world.names[who], re } }]);

  it("in the app, it tells whoever is answered, with no name in it", async () => {
    comment("sara", "@Ben who calls them?"); await settleAll();
    answer("ben", "I do", "c-1", "c-2"); await settleAll();
    expect(messages()[1]).toMatchObject({ from: "user:ben", body: "I do", replyTo: messages()[0]?.id });
    // Sara goes on in the talk: Ben is who hears, by what he said last.
    answer("sara", "When?", "c-1", "c-3"); await settleAll();
    expect(messages()[2]).toMatchObject({ from: "user:sara", body: "When?", replyTo: messages()[1]?.id });
    expect(said()).toHaveLength(3); expect(toasts.value).toEqual([]);
  });

  it("tells them also where nobody was named before, and there is no discussion yet", async () => {
    comment("sara", "Who calls them?"); await settleAll();
    expect(world.talks).toEqual([]);
    answer("ben", "I do", "c-1", "c-2"); await settleAll();
    expect(messages()).toMatchObject([{ from: "user:ben", body: "@{user:sara} I do", mentions: ["user:sara"] }]);
    // The app keeps the words as they were written.
    expect(said()).toEqual(["Sara Lind: Who calls them?", "Ben Ode: I do"]);
  });

  it("tells them too when whoever answers was not in that discussion before", async () => {
    comment("sara", "@Ben who calls them?"); await settleAll();
    world.names.priya = "Priya Rao";
    answer("priya", "I can", "c-1", "c-2"); await settleAll();
    expect(messages()[1]).toMatchObject({ from: "user:priya", body: "I can", replyTo: messages()[0]?.id });
    // A comment that is not in the discussion is answered by name.
    write("sara", APP, ROOM, [{ op: "set", id: "c-3", value: { t: "leads", r: "r1", text: "Any news?", by: "Sara Lind" } }]); await settleAll();
    expect(toasts.value).toEqual([]);
  });

  it("to oneself tells nobody, and makes no discussion", async () => {
    comment("sara", "Who calls them?"); answer("sara", "I do", "c-1", "c-2"); await settleAll();
    expect(world.talks).toEqual([]);
  });

  it("from the inbox, it stands in the talk it answers", async () => {
    comment("sara", "@Ben who calls them?"); await settleAll();
    say(discussion(), "ben", { body: "I do", clientId: "inbox-1", replyTo: messages()[0]?.id ?? "" }); await settleAll();
    expect(comments()[1]).toMatchObject({ text: "I do", re: "c-1", who: "ben" });
    // An answer to that answer is in the same talk.
    say(discussion(), "sara", { body: "When?", replyTo: messages()[1]?.id ?? "" }); await settleAll();
    expect(comments()[2]).toMatchObject({ text: "When?", re: "c-1" });
    expect(messages()).toHaveLength(3);
  });

  it("to something that is no comment stands for itself", async () => {
    const q = say(discussion(), "sara", { body: "When?\n1. Mon\n2. Tue", subject: "question" }); await settleAll();
    say(discussion(), "ben", { body: "Tuesday", replyTo: q.id }); await settleAll();
    expect(comments()).toMatchObject([{ text: "Tuesday" }]); expect(comments()[0]?.re).toBeUndefined();
  });
});

describe("changed words", () => {
  const change = (who: string, id: string, text: string) => write(who, APP, ROOM, [{ op: "set", id, value: { t: "leads", r: "r1", text, by: world.names[who], said: 1 } }]);

  it("in the app, they change in the discussion, and whoever is named there now is told", async () => {
    comment("sara", "@Ben look"); await settleAll();
    change("sara", "c-1", "@Priya look"); await settleAll();
    expect(messages()).toMatchObject([{ body: "@{user:priya} look", mentions: ["user:priya"], clientId: `rcm-c-1_${TEAM}` }]);
    expect(said()).toEqual(["Sara Lind: @Priya look"]);
  });

  it("in the app, also of what was said in the inbox", async () => {
    comment("sara", "@Ben look"); await settleAll(); say(discussion(), "ben", { body: "Yes" }); await settleAll();
    change("ben", comments()[1]?.id ?? "", "Yes, done"); await settleAll();
    expect(messages().map((m) => m.body)).toEqual(["@{user:ben} look", "Yes, done"]);
  });

  it("in the discussion, they change in the app, and it stands where it was said", async () => {
    comment("sara", "@Ben look"); await settleAll();
    const at = Object.values(world.rooms[`${APP}/${ROOM}`] ?? {})[0]?.at, m = messages()[0];
    if (m) correct(m, "@{user:ben} look again"); await settleAll();
    expect(comments()).toMatchObject([{ text: "@Ben Ode look again", said: at }]);
    expect(world.did.filter((d) => d.includes("corrects"))).toHaveLength(1);
  });

  it("naming somebody for the first time tells them, and nobody else hears of the change", async () => {
    comment("sara", "Look"); await settleAll();
    change("sara", "c-1", "Look here"); await settleAll();
    expect(world.talks).toEqual([]);
    change("sara", "c-1", "@Ben look here"); await settleAll();
    expect(messages()).toMatchObject([{ body: "@{user:ben} look here" }]);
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
