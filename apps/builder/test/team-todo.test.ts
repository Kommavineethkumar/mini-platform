// What the maker makes of the team's comments: the words for the box, and which comments a new version answers.
import { describe, expect, it } from "vitest";
import { commit, undo } from "../src/core/app/history";
import { notePin, pinOfComment, withPointed } from "../src/core/point";
import { newSince } from "../src/core/teamSuggest";
import type { TeamComment } from "../src/core/teamApps";
import { askedSince, askLineOf, changeAsk, openComments } from "../src/core/teamTodo";
import type { AppDraft } from "../src/core/types";

const say = (id: string, text: string, more: Partial<TeamComment> = {}): TeamComment => ({ id, app: "k", text, by: "Ben", mine: false, at: 1, number: 1, version: "v", done: false, ...more });
const made = async (...asks: string[]) => {
  let app: AppDraft | undefined;
  for (const [i, ask] of asks.entries()) app = await commit(app, { ...(i ? {} : { header: { name: "List", description: "", icon: "", permissions: [] } }), html: `<!doctype html><html><body>${i}</body></html>`, ask, status: "done", at: i + 1 });
  return app;
};
/** A version as the team has it: its number, and the page it was. */
const at = (app: AppDraft | undefined, number: number) => ({ number, version: app?.turns[number - 1]?.sha ?? "" });
const title = say("a", "Bigger title.", { part: { label: "Heading", path: "h1" } }), sort = say("b", "Sort it\nby name"), due = say("c", "Add a due date");

describe("changing what the team asked for", () => {
  it("takes up what others said and is not done, without the answers", () => {
    expect(openComments([title, { ...sort, mine: true }, { ...due, done: true }, say("d", "Yes", { to: "a" })])).toEqual([title]);
  });
  it("puts one comment in the box as it was written, and several as a list", () => {
    expect(changeAsk([title])).toBe("On “Heading”: Bigger title.");
    expect(changeAsk([sort])).toBe("Sort it\nby name");
    expect(changeAsk([title, sort])).toBe("Change what the team asked for:\n- On “Heading”: Bigger title.\n- Sort it by name");
  });
  it("knows the comments that were asked for since a version, by their own words", async () => {
    const all = [title, sort, due], app = await made("A list", changeAsk([title, sort]), "Add a due date");
    expect([...askedSince(app, at(app, 1), all)]).toEqual(["a", "b", "c"]);
    expect([...askedSince(app, at(app, 2), all)]).toEqual(["c"]);
    expect([...askedSince(app && undo(app), at(app, 1), all)]).toEqual(["a", "b"]);
    expect([...askedSince(app, at(app, 3), all)]).toEqual([]); expect([...askedSince(undefined, at(app, 1), all)]).toEqual([]);
    // Words that only hold a comment's are another ask.
    const not = await made("A list", "Don't add a due date");
    expect([...askedSince(not, at(not, 1), all)]).toEqual([]);
    // Version 2 was undone, and what is version 2 now was asked for after it.
    const again = app && await commit({ ...app, head: 0 }, { html: "<!doctype html><html><body>again</body></html>", ask: "Add a due date", status: "done", at: 9 });
    expect([...askedSince(again, at(app, 2), all)]).toEqual(["c"]);
  });
  it("knows a comment that went as a part in the list by the chat box, alone or with others", async () => {
    const pins = [pinOfComment({ text: title.text, by: "Ben", part: { label: "Heading", path: "h1" } })], two = notePin(pins, { kind: "button", text: "Go", path: "#go", html: "" }, "make it green");
    for (const [list, line] of [[pins, "On the heading: Bigger title"], [two, "On the heading: Bigger title; On the button “Go”: make it green"]] as const) {
      const app = await made("A list", withPointed("", list));
      expect([...askedSince(app, at(app, 1), [title, sort])]).toEqual(["a"]);
      expect(askLineOf(withPointed("", list))).toBe(line);
    }
  });
  it("says what is new without the line that starts a list", async () => {
    expect(askLineOf(changeAsk([title, sort]))).toBe("On “Heading”: Bigger title; Sort it by name");
    const app = await made("A list", changeAsk([title, sort]), "Blue buttons.");
    expect(newSince(app, at(app, 1))).toBe("On “Heading”: Bigger title; Sort it by name; Blue buttons");
  });
});
