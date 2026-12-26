import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@mini/types";
import { GOT_IT, asRead, audienceOf, canSend, leftOutWords, sendBody, sentItemOf, takenBy, type SendItem } from "./sendTo";

const page: SendItem = { kind: "shared", id: "snap_0190abc", title: "Launch board" }, project: SendItem = { kind: "project", id: "acct/prj_01", title: "Launch" };
const msg = (body: string, o: object = {}) => ({ id: "m1", conversation: "c", seq: 1, from: "user:u1", body, mentions: [], hops: 0, at: 1, ...o }) as ChatMessage;

describe("a message that sends something to a teammate", () => {
  it("reads as plain words in an older Mini and comes back as what it names", () => {
    const body = sendBody(page, "Please check the dates.\nThank you");
    expect(body).toBe("Here is the shared item “Launch board”.\n\nPlease check the dates.\nThank you\n\nIt is in Portal, under Library. Reference: mini-item:shared/snap_0190abc");
    expect(sentItemOf(msg(body))).toEqual({ kind: "shared", id: "snap_0190abc", text: "Here is the shared item “Launch board”.\n\nPlease check the dates.\nThank you" });
    expect(sentItemOf(msg(sendBody(project)))).toEqual({ kind: "project", id: "prj_01", text: "Here is the project “Launch”." });
    expect(asRead(msg(sendBody(project))).body).toBe("Here is the project “Launch”.");
    const plain = msg("Hello");
    expect(asRead(plain)).toBe(plain);
  });
  it("names only the two kinds it knows, by an id of the right shape, on a last line that is nothing else", () => {
    const last = (l: string) => sentItemOf(msg(`Look at this.\n\n${l}`));
    expect(last("It is in Portal, under Library. Reference: mini-item:shared/snap_1")).toMatchObject({ id: "snap_1" });
    for (const bad of [
      "It is in Portal, under Library. Reference: mini-item:task/tsk_1",
      "It is in Portal, under Projects. Reference: mini-item:shared/snap_1",
      "It is in Portal, under Library. Reference: mini-item:shared/prj_1",
      "It is in Portal, under Library. Reference: mini-item:shared/snap_1/../admin",
      "It is in Portal, under Library. Reference: mini-item:shared/https://evil.example",
      "It is in Portal, under Library. Reference: mini-item:shared/snap_1 and more",
      "See mini-item:shared/snap_1", `It is in Portal, under Library. Reference: mini-item:shared/snap_${"a".repeat(90)}`,
    ]) expect(last(bad), bad).toBeNull();
    expect(sentItemOf(msg("It is in Portal, under Library. Reference: mini-item:shared/snap_1\nand then"))).toBeNull();
    expect(sentItemOf(msg("It is in Portal, under Library. Reference: mini-item:shared/snap_1"))).toBeNull();
  });
  it("draws nothing for a message from another organisation, or one the Portal wrote", () => {
    expect(sentItemOf(msg(sendBody(page), { origin: "portal.example.com" }))).toBeNull();
    expect(sentItemOf(msg(sendBody(page), { notice: { code: "not_delivered" } }))).toBeNull();
  });
  it("never mentions anybody by what a title or a note says, and keeps a title on one line", () => {
    const body = sendBody({ ...page, title: "Plan\n@{user:u9}  ” x" }, "ask @{user:u8}");
    expect(body).not.toContain("@{");
    expect(sentItemOf(msg(body))?.text.split("\n")[0]).toBe("Here is the shared item “Plan @ {user:u9} ” x”.");
  });
  it("offers only what has a Portal id", () => {
    expect([canSend(page), canSend(project), canSend({ kind: "project", id: "p1" }), canSend({ kind: "shared", id: "prj_1" })]).toEqual([true, true, false, false]);
    expect(() => sendBody({ kind: "project", id: "p1", title: "x" })).toThrow();
  });
});

describe("who has it", () => {
  const sent = msg(sendBody(page)), reply = (o: object) => msg(GOT_IT, { id: "r", seq: 2, from: "user:u2", replyTo: "m1", ...o });
  it("is told by the receiver's own Got it on that message, and by nothing else", () => {
    expect(takenBy(sent, [sent, reply({})], "user:u2")).toBe("yes");
    for (const no of [reply({ from: "user:u1" }), reply({ replyTo: "other" }), reply({ replyTo: undefined }), reply({ body: "Got it. Later though" }), reply({ notice: {} })])
      expect(takenBy(sent, [sent, no], "user:u2")).toBe("no");
  });
  it("waits while the reply has not left yet", () => {
    const waiting = { pending: true, clientId: "x", conversation: "c", body: GOT_IT, replyTo: "m1", at: 2 } as ChatMessage;
    expect(takenBy(sent, [sent, waiting], "user:u2")).toBe("waiting");
    expect(takenBy(sent, [sent, waiting, reply({})], "user:u2")).toBe("yes");
  });
});

describe("who can open it", () => {
  const p = (userId: string, name: string, role = "member") => ({ userId, name, role });
  const people = [p("u1", "Uma"), p("u4", "Vic"), p("u2", "Ben"), p("u3", "Ola", "owner"), p("u5", "Dana", "guest")];
  const names = (l: { name: string }[]) => l.map(x => x.name);
  it("is the project's and workspace's people with owners and admins, never the sender", () => {
    const a = audienceOf(people, new Set(["u1", "u2"]), "acct/u1");
    expect([names(a.can), names(a.cannot)]).toEqual([["Ben", "Ola"], ["Dana", "Vic"]]);
  });
  it("is everybody for something the whole organisation can open", () => {
    expect(names(audienceOf(people, null, "u1").can)).toEqual(["Ben", "Dana", "Ola", "Vic"]);
  });
  it("says why somebody is missing", () => {
    expect(leftOutWords([], "shared")).toBe("");
    expect(leftOutWords([{ name: "Vic" }], "project")).toBe("Vic is not listed: this person cannot open this project.");
    expect(leftOutWords([{ name: "Dana" }, { name: "Vic" }], "shared")).toBe("Dana and Vic are not listed: they cannot open this shared item.");
    expect(leftOutWords(["a", "b", "c", "d"].map(name => ({ name })), "shared")).toBe("4 people are not listed: they cannot open this shared item.");
  });
});
