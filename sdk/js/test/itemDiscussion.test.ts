// The title of an item's discussion (@mini/types/itemDiscussion): one item, one title, and words for people instead of it.
import { describe, expect, it } from "vitest";
import { DISCUSSION_TITLE_MAX, conversationPhrase, conversationWords, discussionEntryId, discussionTitle, parseDiscussionTitle, shortHash } from "@mini/types/itemDiscussion";
import { SHARED_KEY_MAX } from "@mini/types/sharedItem";

const APP = "dev.mini.canvas";

describe("an item's channel title", () => {
  it("holds the app and the key, and reads back as them", () => {
    expect(discussionTitle(APP, "board-1")).toBe("comments:dev.mini.canvas:board-1");
    for (const key of ["board-1", "Plans/Q3: launch.md", "a:b:c", "ünï côdé"]) expect(parseDiscussionTitle(discussionTitle(APP, key))).toEqual({ appId: APP, key });
  });

  it("uses a hash of the key when the title would not fit, the same every time and different per key", () => {
    const appId = `dev.example.${"x".repeat(90)}`;
    const a = "k".repeat(SHARED_KEY_MAX), b = `${"k".repeat(SHARED_KEY_MAX - 1)}j`;
    const title = discussionTitle(appId, a);
    expect(title.length).toBeLessThanOrEqual(DISCUSSION_TITLE_MAX);
    expect(discussionTitle(appId, a)).toBe(title);
    expect(discussionTitle(appId, b)).not.toBe(title);
    expect(parseDiscussionTitle(title)).toEqual({ appId, key: null });
  });

  it("never lets a key pass for a hash", () => {
    const title = discussionTitle(APP, "~abc");
    expect(title).toBe(`comments:${APP}:~${shortHash("~abc")}`);
    expect(parseDiscussionTitle(title)).toEqual({ appId: APP, key: null });
  });

  it("reads nothing out of any other title", () => {
    for (const t of [undefined, 3, "", "design", "canvas:room", "comments:", "comments::k", "comments:app", "comments:app:", "comments:a b:k", "comments:app: k", "comments:app:k\u0007", "comments:app:~", "comments:app:~A B", `comments:app:${"k".repeat(SHARED_KEY_MAX + 1)}`, `comments:app:${"k".repeat(400)}`]) {
      expect(parseDiscussionTitle(t), String(t)).toBeNull();
    }
  });

  it("gives each item its own index id", () => {
    expect(discussionEntryId(APP, "k")).toBe(discussionEntryId(APP, "k"));
    expect(discussionEntryId(APP, "k")).not.toBe(discussionEntryId("dev.mini.notes", "k"));
    expect(discussionEntryId("a", "bc")).not.toBe(discussionEntryId("ab", "c"));
    expect(discussionEntryId(APP, "k")).toMatch(/^[0-9a-z]{22}$/);
  });

  it("hashes many near-alike keys apart", () => {
    expect(new Set(Array.from({ length: 20_000 }, (_, i) => shortHash(`board-${i}`))).size).toBe(20_000);
  });
});

describe("the words shown instead of the title", () => {
  it("names the app, from its own name or its id", () => {
    expect(conversationWords("comments:dev.mini.canvas:k", () => "Canvas Studio")).toBe("Discussion in Canvas Studio");
    expect(conversationWords("comments:dev.mini.canvas:k")).toBe("Discussion in Canvas");
    expect(conversationWords("comments:dev.mini.check-ins:k", () => undefined)).toBe("Discussion in Check ins");
    expect(conversationWords("canvas:abc")).toBe("Canvas chat");
  });

  it("fits inside a sentence", () => {
    expect(conversationPhrase("comments:dev.mini.canvas:k")).toBe("a discussion in Canvas");
    expect(conversationPhrase("comments:<x>")).toBe("a discussion");
    expect(conversationPhrase("canvas:abc")).toBe("the canvas chat");
    expect(conversationPhrase("design")).toBeNull();
  });

  it("never shows a title it cannot read, and leaves people's own titles alone", () => {
    expect(conversationWords("comments:<x>")).toBe("Discussion");
    expect(conversationWords("design")).toBeNull();
    expect(conversationWords(undefined)).toBeNull();
  });
});
