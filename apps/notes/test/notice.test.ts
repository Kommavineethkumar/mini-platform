// The words, the id and the link of a notice (src/notices/notice.ts).
import { describe, expect, it } from "vitest";
import { parseItemLink } from "@mini/types/itemLink";
import { NOTICE_CHARS, bodyOf, channelFor, linkTo, missedText, noticeId, partKey, partOf, wordsNaming, type Notice } from "../src/notices/notice";

const PRIYA = { id: "usr_priya", name: "Priya" }, BEN = { id: "usr_ben", name: "Ben" };

describe("a notice", () => {
  it("has the same id every time, another for another thing or another try, in the shape the portal takes", () => {
    const all = [noticeId("t.1"), noticeId("t.2"), noticeId("t.1", 1)];
    expect(noticeId("t.1")).toBe(all[0]);
    expect(new Set(all).size).toBe(3);
    for (const id of all) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("names only the people picked, whatever else was typed", () => {
    expect(wordsNaming("@{user:usr_priya} ask @Ben, @{user:usr_ben}, ben@example.com and @{x}", [PRIYA])).toBe("@{user:usr_priya} ask Ben, , ben@example.com and {x}");
  });
  it("is cut short, never short of a person", () => {
    const words = wordsNaming(`${"word ".repeat(80)}@{user:usr_priya} @{user:usr_ben}`, [PRIYA, BEN]);
    expect(words).toContain("@{user:usr_priya}");
    expect(words).toContain("@{user:usr_ben}");
    expect(words.length).toBeLessThan(NOTICE_CHARS + 60);
  });
  it("says what it is about on one line, and the link on the next", () => {
    expect(bodyOf("the\nred @Ben balloon", "hello", "mini://x")).toBe("On “the red Ben balloon”: hello\nmini://x");
    expect(bodyOf("  ", "hello", "")).toBe("hello");
  });
  it("keeps the channel's title readable: no names called, nothing hidden, never too long", () => {
    expect(channelFor("comments on the note", "Plan @Ben\u202e")).toBe("comments on the note “Plan Ben”");
    expect(channelFor("comments on the note", " ")).toBe("comments on the note “Untitled”");
    expect([...channelFor("comments on the note", "é".repeat(500))].length).toBeLessThan(100);
  });
  it("links to the place in the note, in the project it is in, and to the note alone when the place has no room", () => {
    const scope = { workspaceId: "acc_1/ws_1", projectId: "acc_1/prj_1" };
    expect(parseItemLink(linkTo(scope, "n_a", "t.12345678"))).toEqual({ app: "dev.mini.notes", key: "n_a#t.12345678", workspace: "ws_1", project: "prj_1" });
    const long = "n".repeat(115);
    expect(parseItemLink(linkTo(scope, long, "t.12345678"))?.key).toBe(long);
  });
  it("reads the place back from a key", () => {
    expect(partOf(partKey("n#a", "t.1"))).toEqual({ note: "n#a", part: "t.1" });
    expect([partOf("n_a"), partOf("#t.1"), partOf("n_a#")]).toEqual([null, null, null]);
  });
  it("says who was not told", () => {
    const n = (...people: (typeof PRIYA)[]): Notice => ({ seed: "s", people, channel: "c", body: "b" });
    expect(missedText([n(PRIYA, BEN)], "Your comment", "comments")).toBe("Your comment is saved, but Priya and Ben were not told about it.");
    expect(missedText([n(PRIYA), n(PRIYA)], "Your comment", "comments")).toBe("2 comments are saved, but Priya was not told about them.");
  });
});
