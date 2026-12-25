// What reaches a teammate's inbox about a shared chat or a question, what never does, and when it is read there.
import type { Address, CollabScope } from "@mini/types";
import { beforeEach, describe, expect, it } from "vitest";
import { asksFor, chatsOf, clearTold, type News, questionsOf, shownOf, tellPerson, tellText, YOUNG_MS } from "../src/core/team/tell";
import { teamMessages } from "./teamMessages";

const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben" }, AT = 1_800_000_000_000;
const at = (me: { id: string; name: string }, projectId?: string) => ({ account: "acc_1", orgId: "acc_1/org_1", workspaceId: "acc_1/ws_1", ...(projectId ? { projectId } : {}), self: me }) as unknown as CollabScope;
const CHAT = "s0123456789abcdef", OTHER = "sfedcba9876543210", ASK = "q0123456789abcdef";
let net: ReturnType<typeof teamMessages>;
const as = (who: { id: string }) => net.as(`user:${who.id}` as Address), inbox = (who: { id: string }) => net.inbox(`user:${who.id}` as Address);
beforeEach(() => { net = teamMessages(); net.state.clock = AT; });
const later = AT + YOUNG_MS + 1;

describe("telling", () => {
  it("says what kind of thing happened and where, in a channel that reads as a sentence", async () => {
    expect(await tellPerson(as(BEN), at(BEN), ASHA, "suggested", CHAT)).toBe(true);
    expect(inbox(ASHA)).toEqual([`user:u_ben in chats shared by Asha: @{user:u_asha} Suggested a message for your chat.\nmini://open?app=dev.mini.agent&item=${CHAT}&ws=ws_1`]);
    await tellPerson(as(BEN), at(BEN, "acc_1/prj_1"), ASHA, "answered", ASK);
    expect(net.channels.map((c) => [c.title, c.scope])).toEqual([["chats shared by Asha", { kind: "workspace", id: "ws_1" }], ["questions from Asha", { kind: "project", id: "prj_1" }]]);
    expect(inbox(ASHA)[1]).toContain(`&item=${ASK}&ws=ws_1&prj=prj_1`);
  });
  it("points a teammate to a chat or a question in two channels of their own", async () => {
    await tellPerson(as(BEN), at(BEN), ASHA, "shown", CHAT);
    await tellPerson(as(BEN), at(BEN), ASHA, "question", ASK);
    expect(net.channels.map((c) => c.title)).toEqual([shownOf("Asha"), asksFor("Asha")]);
    expect(inbox(ASHA)).toEqual([
      `user:u_ben in chats for Asha: @{user:u_asha} Wants you to see a shared chat.\nmini://open?app=dev.mini.agent&item=${CHAT}&ws=ws_1`,
      `user:u_ben in questions for Asha: @{user:u_asha} Would like you to answer a question.\nmini://open?app=dev.mini.agent&item=${ASK}&ws=ws_1`,
    ]);
  });
  it("mentions one person, whatever they are called", () => {
    for (const news of ["suggested", "finished", "wrong", "answered", "shown", "question", "ended"] as News[]) expect(tellText({ id: "u_asha", name: "@{user:u_ben}" }, news, CHAT, at(BEN))?.match(/@/g)).toHaveLength(1);
    expect(chatsOf(" ")).toBe("chats shared by Someone");
    expect([...questionsOf("x".repeat(500))].length).toBeLessThan(100);
  });
  it("tells nobody of their own doing, nor someone who can't be named, nor in a Mini without messages", async () => {
    expect(await tellPerson(as(ASHA), at(ASHA), ASHA, "suggested", CHAT)).toBe(true);
    expect(await tellPerson(as(BEN), at(BEN), { id: "not an id", name: "?" }, "suggested", CHAT)).toBe(true);
    expect(await tellPerson(undefined, at(BEN), ASHA, "suggested", CHAT)).toBe(true);
    expect(net.state.asked).toBe(0);
  });
  it("says so when they could not be told", async () => {
    net.state.up = false;
    expect(await tellPerson(as(BEN), at(BEN), ASHA, "suggested", CHAT)).toBe(false);
  });
});

describe("reading what was dealt with", () => {
  const waiting = (...keys: string[]) => (key: string) => keys.includes(key);
  const clear = (who: typeof ASHA, waits: (key: string) => boolean, about: "chats" | "questions" = "chats", now = later) => clearTold(as(who), at(who), about, [who.name], waits, now);
  it("reads up to the first one that still waits, and the rest once that is dealt with", async () => {
    await tellPerson(as(BEN), at(BEN), ASHA, "suggested", CHAT);
    await tellPerson(as(BEN), at(BEN), ASHA, "wrong", OTHER);
    await tellPerson(as(BEN), at(BEN), ASHA, "finished", CHAT);
    await clear(ASHA, waiting(CHAT, OTHER));
    expect(inbox(ASHA)).toHaveLength(3);
    await clear(ASHA, waiting(OTHER));
    expect(inbox(ASHA)).toHaveLength(2);
    await clear(ASHA, waiting());
    expect(inbox(ASHA)).toEqual([]);
  });
  it("leaves a notice alone that may be ahead of the room, and says to look again", async () => {
    await tellPerson(as(BEN), at(BEN), ASHA, "suggested", CHAT);
    expect(await clear(ASHA, waiting(), "chats", AT + 1000)).toBe(true);
    expect(inbox(ASHA)).toHaveLength(1);
    expect(await clear(ASHA, waiting())).toBe(false);
    expect(inbox(ASHA)).toEqual([]);
  });
  it("keeps chats and questions apart, and leaves alone what someone wrote there by hand", async () => {
    await tellPerson(as(BEN), at(BEN), ASHA, "answered", ASK);
    await clear(ASHA, waiting());
    expect(inbox(ASHA)).toHaveLength(1);
    await as(BEN).open("cnv_1").send({ body: "@{user:u_asha} can you call me?", from: "user:u_ben" as Address });
    await clear(ASHA, waiting(), "questions");
    expect(inbox(ASHA)).toEqual(["user:u_ben in questions from Asha: @{user:u_asha} can you call me?"]);
  });
  it("someone who tells a teammate something keeps what waits for them", async () => {
    await tellPerson(as(BEN), at(BEN), ASHA, "suggested", CHAT);
    await tellPerson(as(ASHA), at(ASHA), BEN, "suggested", OTHER);
    expect([inbox(ASHA).length, inbox(BEN).length]).toEqual([1, 1]);
  });
  it("makes no channel, and asks for no messages when nothing is unread", async () => {
    await clear(ASHA, waiting());
    expect([net.channels.length, net.state.asked]).toEqual([0, 1]);
  });
  it("gets through more than one page", async () => {
    for (let i = 0; i < 130; i++) await tellPerson(as(BEN), at(BEN), ASHA, "suggested", CHAT);
    await clear(ASHA, waiting());
    expect(inbox(ASHA)).toEqual([]);
  });
  it("keeps two people with one name apart, so telling the other leaves one's own notices alone", async () => {
    const SAM = { id: "u_sam1", name: "Sam" }, TOO = { id: "u_sam2", name: "Sam" };
    await tellPerson(as(BEN), at(BEN), SAM, "suggested", CHAT);
    await tellPerson(as(TOO), at(TOO), SAM, "suggested", OTHER);
    await tellPerson(as(SAM), at(SAM), TOO, "suggested", CHAT);
    expect(inbox(SAM)).toHaveLength(2);
    expect(inbox(TOO)).toHaveLength(1);
    await clear(SAM, waiting());
    expect(inbox(SAM)).toEqual([]);
    expect(inbox(TOO)).toHaveLength(1);
    await clear(TOO, waiting());
    expect(inbox(TOO)).toEqual([]);
  });
  it("finds what was sent to someone the list of members has no name for", async () => {
    for (const [news, key, about] of [["asked", CHAT, "steps"], ["shown", CHAT, "shown"], ["question", ASK, "asks"]] as const) {
      await tellPerson(as(BEN), at(BEN), { id: ASHA.id, name: "a teammate" }, news, key);
      expect(inbox(ASHA)).toHaveLength(1);
      await clearTold(as(ASHA), at(ASHA), about, [], waiting(), later);
      expect(inbox(ASHA)).toEqual([]);
    }
  });
  it("goes by when each notice came, so one can wait for what an older one no longer does", async () => {
    await tellPerson(as(BEN), at(BEN), ASHA, "shown", CHAT);
    net.state.clock = AT + 10_000;
    await tellPerson(as(BEN), at(BEN), ASHA, "shown", CHAT);
    await clearTold(as(ASHA), at(ASHA), "shown", ["Asha"], (key, came) => key === CHAT && came > AT + 5000, later + 10_000);
    expect(inbox(ASHA)).toHaveLength(1);
  });
});
