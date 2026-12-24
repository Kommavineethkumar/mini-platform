// "Add to a task…" from any app: what a sender hands over, and a title that is one line and never half an emoji.
import { afterEach, describe, expect, it, vi } from "vitest";
import { intentOf, parseIntentBack } from "../src/index";
import { TASK_LINK_ICON, TASK_LINK_INTENT, TASK_LINK_LABEL, TASK_LINK_TITLE_MAX, taskLink, taskLinkTitle } from "../src/taskLink";

afterEach(() => { vi.unstubAllGlobals(); });

describe("taskLink", () => {
  it("is an intent Mini can carry, with a title and the way back and nothing else", () => {
    const back = { view: "main", params: { path: "docs/plan.md" }, secret: "words" };
    const sent = taskLink("plan.md", back);
    expect(sent).toEqual({ intent: "task.link", data: { title: "plan.md", back: { view: "main", params: { path: "docs/plan.md" } } } });
    expect(sent.data.back.params).not.toBe(back.params);
    expect(intentOf(sent)?.intent).toBe(TASK_LINK_INTENT);
    expect(parseIntentBack(sent.data.back)).toEqual({ view: "main", params: { path: "docs/plan.md" } });
  });
  it("has one name and icon for every app, and a title even when there are no words", () => {
    expect([TASK_LINK_LABEL, TASK_LINK_ICON]).toEqual(["Add to a task…", "kanban"]);
    expect(taskLink(" \n ", { view: "main", params: {} }).data.title).toBe("Untitled");
  });
});

describe("the title", () => {
  it("is one line, without marks nobody can see", () => {
    expect(taskLinkTitle("  Launch\n\tplan\u2028v2\u202e ")).toBe("Launch plan v2");
    expect(taskLinkTitle(`a\ud83db`)).toBe("ab");
    for (const none of [undefined, null, 4, {}, "", "\u0000\n"]) expect(taskLinkTitle(none)).toBe("");
  });
  it("is cut to its limit between characters, and says so", () => {
    expect(taskLinkTitle("x".repeat(120))).toBe("x".repeat(120));
    expect(taskLinkTitle("x".repeat(121))).toBe(`${"x".repeat(119)}…`);
    expect(taskLinkTitle("x".repeat(1_000_000))).toHaveLength(TASK_LINK_TITLE_MAX);
    const family = "👩‍👩‍👧‍👦";
    expect(taskLinkTitle(`${"x".repeat(112)}${family}${family}`)).toBe(`${"x".repeat(112)}…`);
    expect(taskLinkTitle(family)).toBe(family);
  });
  it("never leaves half a pair where the runtime cannot tell characters apart", () => {
    vi.stubGlobal("Intl", undefined);
    const cut = taskLinkTitle(`${"x".repeat(118)}😀😀`);
    expect(cut).toBe(`${"x".repeat(118)}…`);
    expect(/\p{Cs}/u.test(cut)).toBe(false);
  });
});
