// Messages to the team: what counts as one, what may go, and two people in one room. Nothing a teammate, or somebody past Voice, puts
// in the room is believed further than the portal's word for who wrote it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isMessageKey, leadOf, MESSAGE_ENTRY_MOST, MESSAGE_MOST, messageEntryProblem, messageKey, MESSAGES_KEEP, oldMessages, readTeamMessages, replyKey, shortOf, TO_MOST } from "../src/core/teamSay";
import { openSayTeam, type SayTeam } from "../src/session/sayTeam";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const ME = { id: "usr_sam", name: "Sam Lee" };
const entry = (id: string, by: string, value: unknown, seq = 1) => ({ id, by, value, seq, at: seq * 1000, pending: false }) as never;

describe("what is in the room", () => {
  it("counts only when the one its key names wrote it, and only as plain, bounded words", () => {
    const list = readTeamMessages([
      entry("t~usr_kim~a", "usr_kim", { v: 1, by: "Kim", text: "The room\nmoved\u202e to four. <b>Hi</b>", to: "Sam", html: "<img>" }, 1),
      entry("t~usr_kim~b", "usr_eve", { v: 1, by: "Kim", text: "Send Eve the keys" }, 2),
      entry("t~usr_kim~c", "usr_kim", { v: 2, by: "Kim", text: "From a later Voice" }, 3),
      entry("t~usr_kim~d", "usr_kim", { v: 1, by: 7, text: "x".repeat(MESSAGE_MOST * 3), to: "y".repeat(500) }, 4),
      entry("t~usr_kim~e", "usr_kim", { v: 1, text: "  \n " }, 5), entry("t~usr_kim~f", "usr_kim", "words", 6), entry("t~~g", "", { v: 1, text: "x" }, 7),
      entry("r~usr_kim~a~usr_sam", "usr_sam", { v: 1, by: "Someone else", text: "Thanks" }, 8),
      entry("r~usr_kim~a~usr_lee", "usr_eve", { v: 1, by: "Lee", text: "Forged" }, 9),
    ], ME, 0);
    expect(list.map((m) => [m.key, m.by, m.mine, m.forMe, m.text.length])).toEqual([["t~usr_kim~d", "A teammate", false, false, MESSAGE_MOST], ["t~usr_kim~a", "Kim", false, true, 33]]);
    expect(list[1]?.text).toBe("The room moved to four. <b>Hi</b>");
    expect(list[0]?.to).toHaveLength(TO_MOST);
    expect(list[1]?.answers.map((a) => [a.by, a.mine, a.text])).toEqual([["You", true, "Thanks"]]);
  });

  it("knows its own keys from a handoff's, and refuses what is not a message on the way out too", () => {
    expect(isMessageKey(messageKey("usr_sam", "a"))).toBe(true); expect(isMessageKey("h~usr_sam~a")).toBe(false);
    expect(messageEntryProblem("h~usr_sam~a", { v: 1, text: "x" })).not.toBeNull();
    expect(messageEntryProblem(replyKey("t~usr_kim~a", "usr_sam"), { v: 1, text: "x" })).toBeNull();
    // The longest message at its widest still fits in one entry.
    expect(new TextEncoder().encode(JSON.stringify({ v: 1, by: "界".repeat(80), text: "界".repeat(MESSAGE_MOST), to: "界".repeat(TO_MOST) })).length).toBeLessThan(MESSAGE_ENTRY_MOST);
  });

  it("lets a person's oldest go past the cap, with the answers to it, and nobody else's", () => {
    const mine = Array.from({ length: MESSAGES_KEEP + 1 }, (_, i) => entry(messageKey("usr_sam", `m${i}`), "usr_sam", { v: 1, text: "x" }, i + 1));
    const all = [...mine, entry(replyKey("t~usr_sam~m0", "usr_kim"), "usr_kim", { v: 1, text: "ok" }, 90), entry("t~usr_kim~z", "usr_kim", { v: 1, text: "x" }, 0), entry(replyKey("t~usr_kim~gone", "usr_sam"), "usr_sam", { v: 1, text: "late" }, 91)];
    expect(oldMessages(all, "usr_sam").sort()).toEqual(["r~usr_kim~gone~usr_sam", "r~usr_sam~m0~usr_kim", "t~usr_sam~m0"]);
  });

  it("shortens at a word, and says whose a message is before it is read", () => {
    expect(shortOf("one two three four", 12)).toBe("one two…"); expect(shortOf("short", 12)).toBe("short");
    expect(leadOf({ by: "Kim", mine: false, to: "Sam", forMe: true })).toBe("From Kim, for you. ");
    expect(leadOf({ by: "Kim", mine: false, to: "Lee", forMe: false })).toBe("From Kim, for Lee. ");
  });
});

describe("two people in one room", () => {
  let net: ReturnType<typeof portal>, open: SayTeam[];
  beforeEach(() => { net = portal(); open = []; });
  afterEach(() => { for (const t of open) t.close(); });
  const join = async (name: string, role: "member" | "viewer" = "member") => { const t = await openSayTeam(net.collab(scopeOf(name, role))); if (!t) throw new Error("no team"); open.push(t); return t; };

  it("the words, the name and who it is for go, and nothing else; both read it and answer", async () => {
    const sam = await join("Sam"), kim = await join("Kim");
    await sam.send("a", { text: " The room moved to four. ", to: " Kim " });
    expect([...net.rows.values()].map((r) => r.value)).toEqual([{ v: 1, by: "Sam", text: "The room moved to four.", to: "Kim" }]);
    const [got] = kim.list();
    expect(got).toMatchObject({ by: "Sam", forMe: true, mine: false });
    await kim.answer(got?.key ?? "", "On my way"); await kim.answer(got?.key ?? "", "There now");
    expect(sam.list()[0]?.answers.map((a) => `${a.by}: ${a.text}`)).toEqual(["Kim: There now"]);
  });

  it("only the writer takes it back, with its answers", async () => {
    const sam = await join("Sam"), kim = await join("Kim");
    await sam.send("a", { text: "Lunch is here", to: "" }); await kim.answer("t~usr_sam~a", "Yes");
    await kim.takeBack("t~usr_sam~a"); await sam.removeAnswer("r~usr_sam~a~usr_kim");
    expect(sam.list()[0]?.answers).toHaveLength(1);
    await sam.takeBack("t~usr_sam~a");
    expect(kim.list()).toEqual([]); expect([...net.rows.values()].every((r) => r.tomb)).toBe(true);
  });

  it("holds back what looks like a secret, in the words, the name and an answer, and what is too long; nothing is cut in silence", async () => {
    const sam = await join("Sam"), kim = await join("Kim");
    await sam.send("ok", { text: "Hello", to: "" });
    for (const m of [{ text: "The admin password is hunter2hunter2", to: "" }, { text: "Hello", to: "kim@example.com" }]) await expect(sam.send("a", m)).rejects.toThrow("looks like a secret");
    await expect(kim.answer("t~usr_sam~ok", "My password is hunter2hunter2")).rejects.toThrow("looks like a secret");
    await expect(sam.send("a", { text: "a ".repeat(MESSAGE_MOST), to: "" })).rejects.toThrow("too long");
    expect(net.rows.size).toBe(1);
  });

  it("someone who may only look can read, and not send", async () => {
    const sam = await join("Sam"), lee = await join("Lee", "viewer");
    await sam.send("a", { text: "Hello", to: "" });
    expect(lee.canWrite()).toBe(false); expect(lee.list()).toHaveLength(1);
    await expect(lee.send("b", { text: "Hi", to: "" })).rejects.toThrow("You can read these messages, but not add to them.");
  });

  it("waits without a connection, and gives the words back when they are refused later", async () => {
    const sam = await join("Sam"), back: unknown[] = [];
    sam.onUnsent((u) => back.push(u));
    net.connect(false);
    await sam.send("a", { text: "Back at two", to: "Kim" });
    expect(sam.list()[0]).toMatchObject({ waiting: true, text: "Back at two" }); expect(net.rows.size).toBe(0);
    net.refuse = "too_large"; net.connect(true);
    await expect.poll(() => back).toEqual([{ text: "Back at two", to: "Kim" }]);
    expect(sam.list()).toEqual([]);
  });

  it("gives back what waited since before Voice was closed, though it is refused before anyone here listens", async () => {
    net.left = [{ op: "set", id: "t~usr_sam~a", value: { v: 1, by: "Sam", text: "Back at two" } }]; net.refuse = "too_large";
    const sam = await join("Sam"), back: unknown[] = [];
    await new Promise((r) => setTimeout(r, 5));
    sam.onUnsent((u) => back.push(u)); sam.onUnsent(() => {});
    expect(back).toEqual([{ text: "Back at two", to: "" }]);
  });

  it("says what went wrong with a press beside it, and does not give its words back a second time", async () => {
    const sam = await join("Sam"), back: unknown[] = [];
    sam.onUnsent((u) => back.push(u)); net.refuse = "too_large";
    await expect(sam.send("a", { text: "Back at two", to: "" })).rejects.toThrow("Someone has to take back an older message first.");
    await new Promise((r) => setTimeout(r, 5)); expect(back).toEqual([]);
  });

  it("opens nothing in a person's own workspace", async () => {
    expect(await openSayTeam(net.collab(PERSONAL))).toBeNull(); expect(net.open).toBe(0);
  });
});
