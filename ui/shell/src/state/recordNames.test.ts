// @vitest-environment happy-dom
// Whoever is named in a note of a made app's shared record hears of it once, in Mini's inbox, and only if they may open the record.
// Several people against a small stand-in for the Portal (recordPeople.fixture.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>(), w = await import("./recordPeople.fixture");
  return { ...m, req: w.req, api: { ...m.api, portal: w.portal, actions: async () => w.world.apps } };
});

import { APP, KEY, TEAM, comments, deliver, messages, newWorld, record, rest, settleAll, tree, world, write } from "./recordPeople.fixture";
import type { OrgNotification } from "@mini/types";
import { holdApps } from "./inboxAppsLogic";
import { leadsTo, toItems } from "./inboxLogic";
import { resetDiscussionsForTests } from "./itemDiscussions";
import { NAMES_KEY, resetNamesForTests, resumeNames } from "./recordNames";
import { resetTalkForTests } from "./recordTalk";
import { readAnew } from "./sameRead";
import { contexts, status, toasts } from "./store";

const ROOM = `${TEAM}.t-leads`, MIN = 60_000;
/** Somebody saves the record's form: every field goes along, as the app's page does it. */
const save = (who: string, o: object, id = "r1") => write(who, APP, ROOM, [{ op: "set", id, value: { name: "Acme", stage: "New", createdAt: Date.now(), ...record(id), ...o } }]);
const words = () => messages().map((m) => `${m.from.slice(5)}: ${m.body}`);
/** Everything Mini said to the person at the foot of the window: a line there goes away by itself. */
const lines = new Map<unknown, string>();
toasts.subscribe((all) => { for (const t of all) lines.set(t.id, t.text); });
const warned = () => [...lines.values()];

beforeEach(async () => {
  vi.useFakeTimers(); newWorld(); world.keeps = true; resetTalkForTests(); resetNamesForTests(); resetDiscussionsForTests(); readAnew();
  status.value = "online" as never; toasts.value = []; lines.clear(); contexts.value = tree();
  save("sara", { notes: "Met them in May." }); await settleAll(); await rest(20 * MIN);
});
afterEach(() => { vi.useRealTimers(); });

describe("a note that names a teammate", () => {
  it("tells them once, in the record's discussion, which opens the record", async () => {
    save("sara", { notes: "Met them in May.\n- [ ] @Ben to send the price" }); await settleAll();
    expect(messages()).toMatchObject([{ from: "user:sara", body: "Notes: @{user:ben} to send the price", mentions: ["user:ben"] }]);
    expect(messages()[0]?.clientId).toMatch(/^rnm-[\w-]{1,60}$/);
    expect(world.talks[0]?.title).toBe(`comments:${APP}:${KEY}`);
    // The note says it already: the record's comments don't say it again.
    expect(comments()).toEqual([]); expect(warned()).toEqual([]); expect(localStorage.getItem(NAMES_KEY)).toBeNull();
  });

  it("does not tell them again when the same text is saved again, by anyone, soon or later", async () => {
    save("sara", { notes: "@Ben to send the price" }); await settleAll();
    save("sara", { stage: "Approved" }); await settleAll(); await rest(20 * MIN);
    save("sara", { notes: "@Ben to send the price" }); await settleAll();
    save("sara", { notes: "@Ben to send the new price" }); await settleAll();
    save("priya", { notes: "@Ben to send the new price, today" }); await settleAll();
    // Moved to another field, or taken out and put back.
    await rest(20 * MIN); save("sara", { notes: "", nextSteps: "@Ben to send the new price" }); await settleAll();
    await rest(20 * MIN); save("sara", { nextSteps: "" }); await settleAll();
    await rest(20 * MIN); save("sara", { notes: "@Ben to send the price" }); await settleAll();
    expect(words()).toEqual(["sara: Notes: @{user:ben} to send the price"]);
  });

  it("is the same message from a second window, or after Mini was started again", async () => {
    save("sara", { notes: "@Ben to send the price" }); await settleAll();
    resetNamesForTests(); resetTalkForTests(); world.seen.sara = 0;
    await settleAll();
    expect(messages()).toHaveLength(1);
    // Mini was started again, and the same line goes on.
    resetNamesForTests(); save("sara", { notes: "@Ben to send the price by Friday" }); await settleAll();
    expect(messages()).toHaveLength(1); expect(warned()).toEqual([]);
  });

  it("tells whoever is named later, and each of two people for themselves", async () => {
    save("sara", { notes: "@Ben to send the price" }); await settleAll();
    save("sara", { notes: "@Ben to send the price", nextSteps: "Ask @Priya Shah and @Ben first" }); await settleAll();
    // Ben has a message of this change already.
    expect(words()).toEqual(["sara: Notes: @{user:ben} to send the price", "sara: Next steps: Ask @{user:priya} and Ben first"]);
    // The Portal would tell Ben again of an "@Ben" that stood in the words for Priya.
    expect(messages()[1]?.mentions).toEqual(["user:priya"]);
    await rest(20 * MIN);
    save("ben", { nextSteps: "Ask @Priya Shah and @Ben first\n@Sara did it. @Priya, anything else?" }); await settleAll();
    expect(words().slice(2)).toEqual(["ben: Next steps: @{user:sara} did it. Priya, anything else?", "ben: Next steps: Sara did it. @{user:priya}, anything else?"].sort((a, b) => (a.includes("{user:sara}") ? -1 : 1) - (b.includes("{user:sara}") ? -1 : 1)));
  });

  it("waits until the person has come to the end of the name, and forgets one that is taken out at once", async () => {
    world.names.ben2 = "Benita Roy"; contexts.value = tree();
    save("sara", { notes: "@Ben" }); await deliver("sara", 2000);
    save("sara", { notes: "@Benita to call" }); await deliver("sara", 2000);
    expect(messages()).toEqual([]);
    await settleAll();
    expect(words()).toEqual(["sara: Notes: @{user:ben2} to call"]);
    save("sara", { notes: "@Benita to call @Priya" }); await deliver("sara", 1000); save("sara", { notes: "@Benita to call" }); await settleAll();
    expect(messages()).toHaveLength(1);
  });

  it("says so when two people share the name, and tells nobody of themselves", async () => {
    world.names.ben2 = "Ben Roy"; contexts.value = tree();
    save("sara", { notes: "@Ben or me, @Sara" }); await settleAll();
    expect(messages()).toEqual([]);
    expect(warned()).toEqual(["More than one of your team is called Ben. Write the whole name after the @ to tell one of them."]);
    save("sara", { notes: "@Ben or me, @Sara. Soon." }); await settleAll(); await rest(20 * MIN); save("sara", { stage: "Approved" }); await settleAll();
    expect(messages()).toEqual([]);
  });

  it("mentions nobody but by an @ name", async () => {
    save("sara", { notes: "@Ben and @{user:priya}, mail kim@ben.example" }); await settleAll();
    expect(messages()).toMatchObject([{ mentions: ["user:ben"] }]);
  });
});

describe("where somebody in the workspace cannot see the app's records", () => {
  beforeEach(async () => {
    world.levels = true;
    write("sara", APP, `${TEAM}.sharing`, [{ op: "set", id: "roles", value: { all: "edit", owner: { id: "sara", name: "Sara Lind" } } }, { op: "set", id: "role-priya", value: { can: "none" } }]);
    await settleAll();
  });
  it("whoever may open the record gets a direct message, and nothing is said where everybody can read", async () => {
    save("sara", { notes: "@Ben to send the price" }); await settleAll();
    expect(world.talks).toMatchObject([{ dm: true, title: "user:ben and user:sara" }]);
    expect(messages()).toMatchObject([{ from: "user:sara", body: `About “Acme” in Leads, under Notes: @Ben to send the price\nmini://open?app=${APP}&item=record%3Aleads%3Ar1&ws=ws` }]);
    expect(world.rooms["core/items"] ?? {}).toEqual({}); expect(comments()).toEqual([]); expect(warned()).toEqual([]);
    resetNamesForTests(); resetTalkForTests(); save("sara", { notes: "@Ben to send the price by Friday" }); await settleAll();
    await rest(20 * MIN); save("sara", { stage: "Approved" }); await settleAll();
    expect(messages()).toHaveLength(1); expect(warned()).toEqual([]);
  });
  it("whoever may not is not told, and the person hears that", async () => {
    save("sara", { notes: "@Priya to send the price" }); await settleAll();
    expect(messages()).toEqual([]);
    expect(warned()).toEqual(["Your note is saved, but Priya Shah cannot see these records, so Mini did not tell them."]);
  });
});

it("counts as the app's in the inbox, so whoever chose to be sent nothing by it finds the word of it there and not among what is new", async () => {
  save("sara", { notes: "@Ben to call" }); await settleAll();
  write("sara", APP, `${TEAM}.sharing`, [{ op: "set", id: "roles", value: { all: "edit", owner: { id: "sara", name: "Sara Lind" } } }, { op: "set", id: "role-priya", value: { can: "none" } }]); await settleAll();
  save("sara", { notes: "@Ben to call" }, "r2"); await settleAll();
  const rows = toItems("ben", "org", "Acme", messages().map((m) => ({ id: m.id, kind: "message", conversationId: m.conversation, messageId: m.id, title: world.talks.find((t) => t.id === m.conversation && !t.dm)?.title ?? "", sender: "Sara Lind", body: m.body, workspaceId: "ws", projectId: null, createdAt: m.at, readAt: null }) as OrgNotification));
  const words = { app: () => "Leads", item: () => undefined }, choice = (level: "all" | "none") => [{ account: "ben", org: "org", app: APP, name: "Leads", level, at: 1 }];
  expect(rows).toHaveLength(2);
  expect(rows.map((r) => leadsTo(r.note, words)?.key)).toEqual([undefined, "record:leads:r2"]); // the first is the record's own discussion
  expect(holdApps(rows, choice("none"), words).heard).toEqual([]);
  expect(holdApps(rows, choice("all"), words).heard).toHaveLength(2); expect(holdApps(rows, [], words).heard).toHaveLength(2);
});

describe("nobody is told of what nobody wrote just now", () => {
  const many = (n: number, from = 0) => write("sara", APP, ROOM, Array.from({ length: n }, (_, i) => ({ op: "set", id: `n${from + i}`, value: { name: `Lead ${i}`, notes: "@Ben to call", createdAt: Date.now() } })));
  it("records brought in from a file, also in parts", async () => {
    many(11); await deliver("sara"); many(3, 20); await settleAll();
    expect(messages()).toEqual([]);
    await rest(MIN); many(2, 40); await settleAll();
    expect(messages()).toHaveLength(2);
  });
  it("examples, the next of a series, a record from before it was shared, and one that is put back", async () => {
    save("sara", { notes: "@Ben to call", demo: true }, "r2"); save("sara", { notes: "@Ben to call" }, "r1_r2");
    save("sara", { notes: "@Ben to call", createdAt: Date.now() - 48 * 60 * MIN }, "r4"); await settleAll();
    expect(messages()).toEqual([]);
    save("sara", { notes: "@Ben to call" }, "r5"); await settleAll();
    const was = record("r5"); write("sara", APP, ROOM, [{ op: "del", id: "r5" }]); await settleAll();
    write("sara", APP, ROOM, [{ op: "set", id: "r5", value: was }]); await settleAll();
    expect(messages()).toHaveLength(1);
  });
  it("a teammate's name that was there before, when another record is joined to it", async () => {
    save("sara", { notes: "Met them in May.\n@Ben to call", "~:joined": ["r7"] }); await settleAll();
    expect(messages()).toEqual([]);
  });
  it("a short text", async () => {
    save("sara", { owner: "@Ben" }); await settleAll();
    expect(messages()).toEqual([]);
  });
});

describe("when Mini cannot do it at once", () => {
  it("tells them after Mini was closed, and when the team can be reached again", async () => {
    save("sara", { notes: "@Ben to call" }); await deliver("sara");
    const left = localStorage.getItem(NAMES_KEY) ?? ""; expect(left).toContain("r1");
    resetNamesForTests(); await rest(MIN); expect(messages()).toEqual([]);
    localStorage.setItem(NAMES_KEY, left); world.out = true; resumeNames(); await rest(3 * MIN);
    expect(messages()).toEqual([]); expect(warned()).toEqual(["Your note is saved, but Mini could not reach your team. Whoever it names is told when it can."]);
    // The rooms answer again, and the discussions do not yet.
    world.out = false; world.away = true; resumeNames(); await rest(8000); world.away = false; await rest(15_000);
    expect(words()).toEqual(["sara: Notes: @{user:ben} to call"]); expect(localStorage.getItem(NAMES_KEY)).toBeNull();
  });
  it("tells of a new record alone where the Portal keeps nothing of what a record was", async () => {
    world.keeps = false;
    save("sara", { notes: "@Ben to call" }); await settleAll();
    expect(messages()).toEqual([]);
    save("sara", { notes: "@Ben to call", addedById: "sara", createdAt: Date.now() }, "r9"); await settleAll();
    save("sara", { notes: "@Ben to call soon" }, "r9"); await settleAll();
    expect(words()).toEqual(["sara: Notes: @{user:ben} to call"]);
  });
});
