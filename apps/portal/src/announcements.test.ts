import { describe, expect, it } from "vitest";
import { announcementOf, byMonth, byWords, draftOf, emptyDraft, excerpt, isWhole, pinUntil, problemsOf, progressWords, readDraft, toChange, toCreate, type Announcement, type MayPost } from "./announcements";
import { placeOf } from "./place";
import { formatWith } from "./writeFormat";

const NOW = new Date(2026, 5, 10, 12).getTime(), DAY = 86_400_000;
const may: MayPost = { org: true, workspaces: [{ id: "ws_1", name: "Design" }] };
const made = (o: Partial<Record<keyof Announcement, unknown>> = {}): Announcement => {
  const a = announcementOf({ id: "ann_1", title: "Office closed", body: "On Friday.", state: "live", author: { id: "u1", name: "Asha" }, revision: 2, createdAt: NOW, publishedAt: NOW, ...o });
  if (!a) throw new Error("not an announcement");
  return a;
};

describe("what the portal answers", () => {
  it("leaves out what is not an announcement, and fills in what is missing", () => {
    expect(announcementOf({ id: "x" })).toBeNull();
    expect(announcementOf({ id: "x", title: "T", state: "odd" })).toBeNull();
    expect(made()).toMatchObject({ workspaceId: null, canManage: false, toConfirm: false, pinnedUntil: null });
  });
  it("says how far it got", () => {
    expect(progressWords(made({ askConfirm: true, counts: { audience: 12, seen: 10, confirmed: 8 } }))).toBe("8 of 12 confirmed");
    expect(progressWords(made({ askConfirm: true, counts: { audience: 3, seen: 3, confirmed: 3 } }))).toBe("All 3 confirmed");
    expect(progressWords(made({ counts: { audience: 12, seen: 10, confirmed: 0 } }))).toBe("Seen by 10 of 12");
  });
  it("puts pinned ones first, then the months", () => {
    const list = [made({ id: "a" }), made({ id: "b", publishedAt: NOW - 40 * DAY, pinnedUntil: NOW + DAY }), made({ id: "c", publishedAt: NOW - 40 * DAY })];
    expect(byMonth(list, NOW).map((g) => g.list.map((a) => a.id))).toEqual([["b"], ["a"], ["c"]]);
    expect(byMonth(list, NOW).slice(0, 2).map((g) => g.label)).toEqual(["Pinned", "This month"]);
  });
  it("says a day that is past", () => {
    expect(byWords("2026-06-09", NOW)).toEqual({ text: "Was due yesterday", late: true });
    expect(byWords("2026-06-11", NOW)).toEqual({ text: "Confirm by tomorrow", late: false });
  });
});

describe("the text on a card", () => {
  it("has no marks, and says when there is more", () => {
    expect(excerpt("## Hello\n**All** of [you](https://x.y), see `this`.")).toEqual({ text: "Hello All of you, see this.", cut: false });
    expect(excerpt("word ".repeat(100)).cut).toBe(true);
  });
  it("can be confirmed from the card only when all of it is there", () => {
    expect(isWhole("On Friday the office is closed.")).toBe(true);
    expect(isWhole("- one\n- two")).toBe(false);
    expect(isWhole("Read [the plan](https://x.y)")).toBe(false);
  });
});

describe("writing one", () => {
  it("sends only what was filled in", () => {
    expect(toCreate({ ...emptyDraft(may), title: " Hi ", body: "There " }, "k", NOW)).toEqual({ title: "Hi", body: "There", guests: false, askConfirm: false, clientKey: "k" });
    const d = { ...emptyDraft(may), title: "Hi", workspace: "ws_1", askConfirm: true, confirmBy: "2026-06-12", pin: "7" as const };
    expect(toCreate(d, "k", NOW)).toMatchObject({ workspaceId: "ws_1", confirmBy: "2026-06-12", pinnedUntil: pinUntil(d, NOW) });
  });
  it("names what is missing or past", () => {
    expect(problemsOf(emptyDraft(may), NOW)).toEqual({ title: "Add a title." });
    expect(Object.keys(problemsOf({ ...emptyDraft(may), title: "T", at: "2026-06-01T09:00", askConfirm: true, confirmBy: "2026-05-31" }, NOW)).sort()).toEqual(["at", "confirmBy"]);
  });
  it("sends a correction as only what changed, and nothing when nothing did", () => {
    const a = made({ askConfirm: true });
    expect(toChange(a, draftOf(a), { askAgain: false, now: NOW })).toBeNull();
    expect(toChange(a, { ...draftOf(a), title: "Office open" }, { askAgain: true, now: NOW })).toEqual({ revision: 2, title: "Office open", askAgain: true });
  });
  it("a kept draft for a workspace that is gone falls back to a place there is", () => {
    expect(readDraft({ title: "T", workspace: "ws_9" }, may)?.workspace).toBe("");
    expect(readDraft({ title: " " }, may)).toBeNull();
  });
});

describe("the marks", () => {
  it("puts bold around the words, and takes it off again", () => {
    const on = formatWith("say hello now", 4, 10, "bold");
    expect(on.text).toBe("say **hello** now");
    expect(formatWith(on.text, on.from, on.to, "bold").text).toBe("say hello now");
  });
  it("makes a list of the lines, apart from the sentence before", () => {
    expect(formatWith("Bring:\none\ntwo", 7, 14, "list").text).toBe("Bring:\n\n- one\n- two");
    expect(formatWith("- one\n- two", 0, 11, "list").text).toBe("one\ntwo");
  });
  it("makes a link of words or of an address", () => {
    expect(formatWith("the plan", 4, 8, "link").text).toBe("the [plan](https://)");
    expect(formatWith("https://x.y", 0, 11, "link").text).toBe("[words to press](https://x.y)");
  });
});

it("a row of the inbox opens the one it is about", () => {
  expect(placeOf({ section: "announcements", announcement: "ann_1" })).toEqual({ section: "announcements", params: { announcement: "ann_1" } });
  expect(placeOf({ section: "announcements", announcement: "../x" })).toEqual({ section: "announcements", params: {} });
  expect(placeOf({ section: "people", view: "away" })).toEqual({ section: "people", params: { view: "away" } });
  expect(placeOf({ section: "people" })).toBeUndefined();
});
