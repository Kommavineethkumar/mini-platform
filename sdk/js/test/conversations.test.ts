// A messages screen's pure logic (@mini/sdk/conversations): names of local, remote and bot addresses, titles and previews, the list's filter, @mentions,
// paging back (including a late joiner's floor), and recipients typed by hand.
import { describe, expect, it } from "vitest";
import type { Address, ChatMessage, MailItem, Message } from "@mini/types";
import {
  outsideHosts,
  addressLabel, canWrite, conversationTitle, encodeMentions, filterConversations, lastLine, mentionPeople, mentionQuery, mergeOlder,
  olderPage, oldestSeq, previewText, resolveRecipient, segments, splitItems, suggest, withItems, unreadOf, upsert, whoText, type Names, type Person,
} from "../src/conversations";

const me = "user:amy" as Address;
const names: Names = { "user:amy": "Amy", "user:bea": "Bea Lund", "bot:bea/scout": "scout" };
const conv = (o: Partial<MailItem>): MailItem => ({
  id: "c", org: "o", kind: "channel", scope: { kind: "org", id: "o" }, members: [me], createdBy: "amy", createdAt: 1, head: 0, lastAt: 1, mine: [{ address: me, readSeq: 0, unread: 0 }], unread: 0, ...o,
});
const msg = (seq: number, o: Partial<Message> = {}): Message => ({ id: `m${seq}`, conversation: "c", seq, from: "user:bea" as Address, body: `m${seq}`, mentions: [], hops: 0, at: seq, ...o } as Message);
const people: Person[] = [
  { address: "user:amy" as Address, name: "Amy", email: "amy@acme.test" },
  { address: "user:bea" as Address, name: "Bea Lund", email: "bea@acme.test" },
  { address: "user:cal" as Address, name: "Cal", email: "cal@acme.test" },
];

describe("outside hosts (PTL-03)", () => {
  it("names each other portal once, in order, and none for addresses here", () => {
    expect(outsideHosts(["user:amy", "bot:amy/scout"] as Address[])).toEqual([]);
    expect(outsideHosts(["user:zed@other.example", "user:amy", "bot:zed/helper@other.example", "user:kim@third.example"] as Address[])).toEqual(["other.example", "third.example"]);
  });
});

describe("addresses", () => {
  it("names people, bots and remote addresses, never looking a remote one up here", () => {
    expect(whoText("user:bea", names)).toBe("Bea Lund");
    expect(whoText("user:amy", names, me)).toBe("You");
    expect(whoText("bot:bea/scout", names)).toBe("scout (Bea Lund's bot)");
    // the same id on another portal is someone else: id and host only
    expect(whoText("user:bea@other.example", { ...names, "user:bea@other.example": "Impostor" } as Names)).toBe("bea@other.example");
    expect(addressLabel("bot:zed/helper@other.example", names)).toEqual({ name: "helper", host: "other.example", bot: true, owner: "zed" });
    expect(whoText("system:federation", names)).toBe("system:federation");
  });
});

describe("conversations", () => {
  it("titles a channel, a DM by the other person, and mail by its subject", () => {
    expect(conversationTitle(conv({ kind: "channel", title: "design" }), names, me)).toBe("design");
    expect(conversationTitle(conv({ kind: "channel", title: "comments:dev.mini.notes:Plans/q3.md" }), names, me)).toBe("Discussion in Notes");
    expect(conversationTitle(conv({ kind: "channel", title: "canvas:room-1" }), names, me)).toBe("Canvas chat");
    expect(conversationTitle(conv({ kind: "dm", members: [me, "user:bea@other.example" as Address] }), names, me)).toBe("bea@other.example");
    expect(conversationTitle(conv({ kind: "mail", title: "Launch", last: { id: "x", seq: 1, from: me, at: 1, preview: "", subject: "Launch notes" } }), names, me)).toBe("Launch notes");
    expect(conversationTitle(conv({ kind: "mail" }), names, me)).toBe("(no subject)");
  });

  it("counts only the person's own unread and lets only a member write", () => {
    const c = conv({ members: ["bot:amy/helper" as Address], mine: [{ address: "bot:amy/helper" as Address, readSeq: 0, unread: 4 }], unread: 4 });
    expect(unreadOf(c, me)).toBe(0);
    expect(canWrite(c, me)).toBe(false);
    expect(unreadOf(conv({ mine: [{ address: me, readSeq: 2, unread: 3 }] }), me)).toBe(3);
  });

  it("filters by kind and searches titles and members", () => {
    const list = [conv({ id: "a", kind: "channel", title: "design" }), conv({ id: "b", kind: "dm", members: [me, "user:bea" as Address] }), conv({ id: "c", kind: "mail", title: "Launch", members: [me, "user:zed@other.example" as Address] })];
    expect(filterConversations(list, "mail", "", names, me).map((c) => c.id)).toEqual(["c"]);
    expect(filterConversations(list, "all", "lund", names, me).map((c) => c.id)).toEqual(["b"]);
    expect(filterConversations(list, "all", "other.example", names, me).map((c) => c.id)).toEqual(["c"]);
    expect(filterConversations(list, "channel", "lund", names, me)).toEqual([]);
  });

  it("previews a body with mentions as names, and a notice as the portal's line", () => {
    expect(previewText("hi @{user:bea}\n\nlook", names)).toBe("hi @Bea Lund look");
    expect(lastLine(msg(1, { body: "ok @{user:amy}" }), names, me)).toBe("Bea Lund: ok @Amy");
    const notice = { ...msg(2), from: "system:federation", notice: { code: "not_delivered", message: "m1", to: ["user:zed@other.example"], reasons: [{ to: "user:zed@other.example", code: "federation_denied" }] } } as unknown as ChatMessage;
    expect(lastLine(notice, names, me)).toBe("Portal: Not delivered to user:zed@other.example (their organisation does not accept mail from yours).");
  });
});

describe("items in a message", () => {
  const task = { kind: "task", id: "t_1" } as const, project = { kind: "project", id: "p-2" } as const;

  it("sends them as links under what is written, and reads them back", () => {
    const body = withItems("Can you look?\n", [task, project]);
    expect(body).toBe("Can you look?\nmini://open?app=dev.mini.teamboard&item=task%3At_1\nmini://open?app=dev.mini.portal&item=project%3Ap-2");
    expect(splitItems(body)).toEqual({ text: "Can you look?", items: [task, project] });
    expect(splitItems(withItems("", [task]))).toEqual({ text: "", items: [task] });
    // the link says where the item is, as one copied from its view does, and one of those counts the same
    const placed = { ...task, workspace: "ws_1", project: "p1" };
    expect(withItems("", [placed])).toBe("mini://open?app=dev.mini.teamboard&item=task%3At_1&ws=ws_1&prj=p1");
    expect(splitItems("mini://open?app=dev.mini.teamboard&view=main&item=task:t_1&ws=ws_1&prj=p1").items).toEqual([placed]);
  });

  it("leaves text alone: a link in a sentence, above other words, for another app, or with more in it", () => {
    for (const body of ["see mini://open?app=dev.mini.teamboard&item=task%3At_1", `${withItems("", [task])}\nwhat about this`, "mini://open?app=dev.mini.portal&item=task%3At_1", "mini://open?app=dev.mini.canvas&item=board%3A1",
      "mini://open?app=dev.mini.teamboard&item=task%3At_1&title=Launch", "mini://open?app=dev.mini.teamboard&item=task%3A..%2Fx", "just words\n"]) expect(splitItems(body)).toEqual({ text: body, items: [] });
    expect(withItems("hi", [{ kind: "task", id: "a b&c=d" }])).toBe("hi");
  });

  it("shows one named twice once, and carries five at most", () => {
    expect(splitItems(withItems("x", [task, task])).items).toEqual([task]);
    expect(splitItems(withItems("x", [1, 2, 3, 4, 5, 6, 7].map((n) => ({ kind: "task", id: `t${n}` })))).items).toHaveLength(5);
  });

  it("previews what was written, or says what was shared without naming it", () => {
    expect(previewText(withItems("Can you look?", [task]), names)).toBe("Can you look?");
    expect(previewText(withItems("", [task]), names)).toBe("Shared a task");
    expect(previewText(withItems("", [project, { kind: "project", id: "p3" }]), names)).toBe("Shared 2 projects");
    expect(lastLine(msg(1, { body: withItems("", [task, project]) }), names, me)).toBe("Bea Lund: Shared 2 items");
    // a mail's preview arrives cut to a length
    expect(previewText("Can you look?\nmini://open?app=dev.mini.teamb", names)).toBe("Can you look?");
    expect(previewText("Can you look?\nmini://open?app=dev.mini.teamboard&item=task%3At_1&w", names)).toBe("Can you look?");
    expect(previewText("It is at\nmini://settings", names)).toBe("It is at mini://settings");
  });
});

describe("mentions", () => {
  it("finds the @word being typed, suggests people, and sends them by address", () => {
    expect(mentionQuery("hi @Be", 6)).toEqual({ start: 3, query: "Be" });
    expect(mentionQuery("mail amy@acme.test", 18)).toBeNull();
    expect(suggest(people, "lu").map((p) => p.name)).toEqual(["Bea Lund"]);
    expect(suggest(people, "cal@").map((p) => p.name)).toEqual(["Cal"]);
    expect(encodeMentions("hi @Bea Lund, and @Cal.", people)).toBe("hi @{user:bea}, and @{user:cal}.");
    expect(segments("a @{user:bea} b")).toEqual([{ text: "a " }, { mention: "user:bea" }, { text: " b" }]);
  });

  it("suggests the conversation's members and the org's people, never the reader or a remote address", () => {
    const got = mentionPeople([me, "user:bea" as Address, "user:zed@other.example" as Address, "bot:bea/scout" as Address], names, people, me);
    expect(got.map((p) => p.address)).toEqual(["user:bea", "bot:bea/scout", "user:cal"]);
  });
});

describe("the thread", () => {
  it("keeps one row per send from pending to stored, stored first", () => {
    let l: ChatMessage[] = [];
    l = upsert(l, { pending: true, clientId: "k", conversation: "c", body: "x", at: 9 });
    l = upsert(l, msg(1));
    expect(l.map((m) => (m.pending ? "p" : m.seq))).toEqual([1, "p"]);
    l = upsert(l, msg(2, { clientId: "k" }));
    expect(l.map((m) => (m.pending ? "p" : m.seq))).toEqual([1, 2]);
    l = upsert(l, { pending: true, clientId: "k", conversation: "c", body: "x", at: 9 });
    expect(l).toHaveLength(2);
  });

  it("pages back from the oldest message and stops at the start or at a late joiner's floor", () => {
    expect(olderPage(61, 50)).toEqual({ since: 10, limit: 50 });
    expect(olderPage(11, 50)).toEqual({ since: 0, limit: 10 });
    expect(olderPage(1)).toBeNull();
    const held = [msg(11), msg(12)];
    const r = mergeOlder(held, [msg(9), msg(10)], 11);
    expect(r.list.map((m) => (m.pending ? 0 : m.seq))).toEqual([9, 10, 11, 12]);
    expect(r.more).toBe(true);
    // asked from 0, the portal answered from the joiner's floor: what came back is already held
    const floor = mergeOlder(held, [msg(11), msg(12)], 11);
    expect(floor).toEqual({ list: held, more: false });
    expect(oldestSeq([{ pending: true, clientId: "k", conversation: "c", body: "", at: 1 }, msg(4)])).toBe(4);
  });
});

describe("recipients", () => {
  const off = { outside: false, remote: true, orgName: "Acme" };
  it("takes addresses, emails and full names of people in the org", () => {
    expect(resolveRecipient("user:cal", people, off)).toEqual({ address: "user:cal", label: "Cal" });
    expect(resolveRecipient("BEA@acme.test", people, off)).toEqual({ address: "user:bea", label: "Bea Lund" });
    expect(resolveRecipient("@cal", people, off)).toEqual({ address: "user:cal", label: "Cal" });
    expect(resolveRecipient("bot:bea/scout", people, off)).toEqual({ address: "bot:bea/scout", label: "scout (bea's bot)" });
    expect(resolveRecipient("nobody", people, off)).toEqual({ error: expect.stringContaining("Nobody in Acme is called nobody") });
    expect(resolveRecipient("user:has space", people, off)).toEqual({ error: expect.stringContaining("is not an address") });
  });

  it("takes a remote address only when the org exchanges mail outside, and never for a channel", () => {
    expect(resolveRecipient("user:zed@other.example", people, off)).toEqual({ error: expect.stringContaining("Acme does not exchange mail with other organisations") });
    expect(resolveRecipient("user:zed@other.example", people, { ...off, outside: true })).toEqual({ address: "user:zed@other.example", label: "zed@other.example" });
    expect(resolveRecipient("bot:zed/helper@other.example:8443", people, { ...off, outside: true })).toEqual({ address: "bot:zed/helper@other.example:8443", label: "helper@other.example:8443 (zed's bot)" });
    expect(resolveRecipient("user:zed@other.example", people, { ...off, outside: true, remote: false })).toEqual({ error: expect.stringContaining("Channels stay inside") });
    expect(resolveRecipient("user:zed@Not_A_Host", people, { ...off, outside: true })).toEqual({ error: expect.stringContaining("is not an address") });
  });
});
