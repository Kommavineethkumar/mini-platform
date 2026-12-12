// Tab for the desk (labs.desktab), the pure part: what counts as the same move done twice, what the next one is, and which steps
// are never suggested.
import { describe, expect, it } from "vitest";
import { FRESH_MS, MAX_LOG, SPAN_MS, emptyLog, findMove, logStep, moveWords, nextValue, nextWord, pageWords, refusal, stepWords, type DeskLog, type DeskStep } from "./deskTab";

const T0 = Date.UTC(2026, 11, 9, 9, 0);
const NOTES = "dev.mini.notes";
const SHEET = "dev.mini.sheet";
const BROWSER = "dev.mini.browser";
const act = (at: number, input: Record<string, unknown>, extra: Partial<Extract<DeskStep, { kind: "action" }>> = {}): DeskStep => ({
  kind: "action", at, appId: NOTES, appName: "Notes", action: "notes.appendLine.v1", title: "Add a line", sideEffect: "local", input, ...extra,
});
const nav = (at: number, url: string, pane = "b1"): DeskStep => ({ kind: "navigate", at, appId: BROWSER, appName: "Browser", pane, url });
const logOf = (...steps: DeskStep[]): DeskLog => steps.reduce((l, s) => logStep(l, s), emptyLog());

describe("carrying a value one step further", () => {
  it("keeps what stayed the same, and moves numbers, days and the one number inside a text on by the same step", () => {
    expect(nextValue("Groceries", "Groceries")).toBe("Groceries");
    expect(nextValue({ a: [1] }, { a: [1] })).toEqual({ a: [1] });
    expect(nextValue(12, 15)).toBe(18);
    expect(nextValue("Row 9", "Row 10")).toBe("Row 11");
    expect(nextValue("item-007", "item-008")).toBe("item-009");
    expect(nextValue("https://ex.com/issues/41", "https://ex.com/issues/42")).toBe("https://ex.com/issues/43");
    expect(nextValue("https://ex.com/list?page=2&sort=new", "https://ex.com/list?page=3&sort=new")).toBe("https://ex.com/list?page=4&sort=new");
    expect(nextValue("2026-02-27", "2026-02-28")).toBe("2026-03-01");
    expect(nextValue("2026-12-01", "2026-12-08")).toBe("2026-12-15");
  });

  it("is unknown when the change cannot be followed: two numbers moved, words changed, a number went below zero, a date that is not one", () => {
    expect(nextValue("Row 1 col 1", "Row 2 col 2")).toBeUndefined();
    expect(nextValue("Apples", "Pears")).toBeUndefined();
    expect(nextValue("Step 1", "Step 0")).toBeUndefined();
    expect(nextValue("2026-02-30", "2026-02-31")).toBeUndefined();
    expect(nextValue(1, "2")).toBeUndefined();
    expect(nextValue({ a: 1 }, { a: 2 })).toBeUndefined();
  });

  it("moves a letter along the alphabet, in the same case and by the same step, and never past its end", () => {
    expect(nextValue("a", "b")).toBe("c");
    expect(nextValue("A", "B")).toBe("C");
    expect(nextValue("A", "C")).toBe("E");
    expect(nextValue("c", "b")).toBe("a");
    expect(nextValue("y", "z")).toBeUndefined();
    expect(nextValue("b", "a")).toBeUndefined();
    expect(nextValue("a", "B")).toBeUndefined();
    expect(nextValue("Part A", "Part B")).toBe("Part C");
    expect(nextValue("https://ex.com/section/a", "https://ex.com/section/b")).toBe("https://ex.com/section/c");
    expect(nextValue("Row a col 1", "Row b col 1")).toBe("Row c col 1");
  });

  it("moves a weekday round the week, written the way the person wrote it", () => {
    expect(nextValue("Mon", "Tue")).toBe("Wed");
    expect(nextValue("Monday", "Tuesday")).toBe("Wednesday");
    expect(nextValue("monday", "wednesday")).toBe("friday");
    expect(nextValue("SAT", "SUN")).toBe("MON");
    expect(nextValue("Sunday", "Saturday")).toBe("Friday");
    expect(nextValue("Standup Mon", "Standup Tue")).toBe("Standup Wed");
    expect(nextValue("Mon", "Tuesday")).toBeUndefined();
  });

  it("is unknown when a word changed that is not a letter or a weekday, or two words changed", () => {
    expect(nextValue("ab", "ac")).toBeUndefined();
    expect(nextValue("Part A, Mon", "Part B, Tue")).toBeUndefined();
    expect(nextValue("Plan Mon", "Plan Moon")).toBeUndefined();
    expect(nextWord("Jan", "Feb")).toBeUndefined();
  });

  it("takes the next row of a list the shell shows, and nothing past its end", () => {
    const list = ["Apples", "Pears", "Plums", "Figs"];
    expect(nextValue("Apples", "Pears", [list])).toBe("Plums");
    expect(nextValue("Plums", "Figs", [list])).toBeUndefined();
    const links = ["https://a.example/one", "https://b.example/two", "https://c.example/three"];
    expect(nextValue(links[0], links[1], [links])).toBe(links[2]);
  });
});

describe("the move done twice", () => {
  it("one action twice with the next row: the third carries it on, and lands in that app", () => {
    const sg = findMove(logOf(act(T0, { list: "Groceries", text: "Row 3" }), act(T0 + 5_000, { list: "Groceries", text: "Row 4" })), T0 + 6_000);
    expect(sg).not.toBeNull();
    expect(sg?.size).toBe(1);
    expect(sg?.steps[0]).toMatchObject({ kind: "action", action: "notes.appendLine.v1", input: { list: "Groceries", text: "Row 5" } });
    expect(sg?.changes).toEqual([{ step: 0, key: "text", from: "Row 4", to: "Row 5" }]);
    expect(sg?.landsIn).toEqual({ appId: NOTES });
    expect(sg && moveWords(sg)).toBe("Add a line with “Row 5”");
  });

  it("the next page in the same Browser pane", () => {
    const sg = findMove(logOf(nav(T0, "https://ex.com/issues/41"), nav(T0 + 9_000, "https://ex.com/issues/42")), T0 + 10_000);
    expect(sg?.steps).toEqual([{ kind: "navigate", at: 0, appId: BROWSER, appName: "Browser", pane: "b1", url: "https://ex.com/issues/43" }]);
    expect(sg?.landsIn).toEqual({ appId: BROWSER, pane: "b1" });
    expect(sg && moveWords(sg)).toBe("Open ex.com/issues/43 in Browser");
  });

  it("a move across apps: a page in one pane, then a line in Notes, twice; the shortest repeating run wins", () => {
    const steps = [
      nav(T0, "https://shop.example/item/7"), act(T0 + 4_000, { list: "Compare", text: "Item 7" }, { appId: NOTES }),
      nav(T0 + 20_000, "https://shop.example/item/8"), act(T0 + 25_000, { list: "Compare", text: "Item 8" }, { appId: NOTES }),
    ];
    const sg = findMove(logOf(...steps), T0 + 26_000);
    expect(sg?.size).toBe(2);
    expect(sg?.steps.map((s) => (s.kind === "navigate" ? s.url : s.input.text))).toEqual(["https://shop.example/item/9", "Item 9"]);
    expect(sg?.landsIn).toEqual({ appId: NOTES });
  });

  it("nothing when the two were not the same move, nothing moved on, or a value changed in a way Mini cannot follow", () => {
    expect(findMove(logOf(act(T0, { text: "Row 3" })), T0)).toBeNull();
    expect(findMove(logOf(act(T0, { text: "Row 3" }), act(T0 + 1_000, { text: "Row 3" })), T0 + 2_000)).toBeNull();
    expect(findMove(logOf(act(T0, { text: "Apples" }), act(T0 + 1_000, { text: "Pears" })), T0 + 2_000)).toBeNull();
    expect(findMove(logOf(act(T0, { text: "Row 3" }), act(T0 + 1_000, { text: "Row 4" }, { action: "notes.other.v1" })), T0 + 2_000)).toBeNull();
    expect(findMove(logOf(act(T0, { text: "Row 3" }), act(T0 + 1_000, { text: "Row 4", extra: "x" })), T0 + 2_000)).toBeNull();
    expect(findMove(logOf(act(T0, { text: "Row 3" }, { appId: SHEET }), act(T0 + 1_000, { text: "Row 4" })), T0 + 2_000)).toBeNull();
    // Two panes are two places, not the same move.
    expect(findMove(logOf(nav(T0, "https://ex.com/p/1", "b1"), nav(T0 + 9_000, "https://ex.com/p/2", "b2")), T0 + 10_000)).toBeNull();
  });

  it("only when just done: stale after FRESH_MS, and both times within SPAN_MS", () => {
    const log = logOf(act(T0, { text: "Row 3" }), act(T0 + 1_000, { text: "Row 4" }));
    expect(findMove(log, T0 + 1_000 + FRESH_MS)).not.toBeNull();
    expect(findMove(log, T0 + 2_000 + FRESH_MS)).toBeNull();
    const slow = logOf(act(T0, { text: "Row 3" }), act(T0 + SPAN_MS + 1, { text: "Row 4" }));
    expect(findMove(slow, T0 + SPAN_MS + 2)).toBeNull();
  });

  it("the log keeps the recorder's tidying (a page twice in a row is one, a quick redirect is the later one) and its last MAX_LOG steps", () => {
    let log = logOf(nav(T0, "https://ex.com/a"), nav(T0 + 10_000, "https://ex.com/a"));
    expect(log.steps).toHaveLength(1);
    log = logStep(log, nav(T0 + 2_000, "https://ex.com/b"));
    expect(log.steps.map((s) => (s.kind === "navigate" ? s.url : ""))).toEqual(["https://ex.com/b"]);
    expect(logStep(log, { kind: "open", at: T0, appId: NOTES, appName: "Notes" })).toBe(log);
    let many = emptyLog();
    for (let i = 0; i < MAX_LOG + 5; i++) many = logStep(many, act(T0 + i, { text: `Row ${i}` }));
    expect(many.steps).toHaveLength(MAX_LOG);
    expect(many.steps[0]).toMatchObject({ input: { text: "Row 5" } });
  });

  it("the same next move has the same id, a different one another", () => {
    const a = findMove(logOf(act(T0, { text: "Row 3" }), act(T0 + 1_000, { text: "Row 4" })), T0 + 2_000);
    const b = findMove(logOf(act(T0 + 50, { text: "Row 3" }), act(T0 + 900, { text: "Row 4" })), T0 + 2_000);
    const c = findMove(logOf(act(T0, { text: "Row 4" }), act(T0 + 1_000, { text: "Row 5" })), T0 + 2_000);
    expect(a?.id).toBe(b?.id);
    expect(a?.id).not.toBe(c?.id);
  });
});

describe("never suggested", () => {
  it("an action that reaches outside the device, deletes, or whose name or title sends, posts, deletes or approves", () => {
    expect(refusal(act(T0, {}, { sideEffect: "external" }))).toMatch(/outside/);
    expect(refusal(act(T0, {}, { sideEffect: "destructive" }))).toMatch(/deletes/);
    for (const action of ["mail.send.v1", "chat.postMessage.v1", "notes.delete.v1", "agent.approveRequest.v1", "files.trash.v1", "shop.checkout.v1", "notes.share.v1"]) {
      expect(refusal(act(T0, {}, { action })), action).not.toBeNull();
    }
    for (const title of ["Send the reply", "Post to channel", "Remove the line", "Approve", "Pay invoice", "Submit form"]) {
      expect(refusal(act(T0, {}, { title })), title).not.toBeNull();
    }
    expect(refusal(act(T0, {}))).toBeNull();
    expect(refusal(act(T0, {}, { action: "sheet.appendRow.v1", title: "Add a row", sideEffect: "none" }))).toBeNull();
  });

  it("a page whose address reads like it sends, deletes or approves, or that is not a web page", () => {
    expect(refusal(nav(T0, "https://ex.com/items/7/delete"))).not.toBeNull();
    expect(refusal(nav(T0, "https://ex.com/mail?action=send&id=7"))).not.toBeNull();
    expect(refusal(nav(T0, "https://ex.com/requests/7/approve"))).not.toBeNull();
    expect(refusal(nav(T0, "https://ex.com/account/logout"))).not.toBeNull();
    expect(refusal(nav(T0, "file:///etc/passwd"))).not.toBeNull();
    expect(refusal(nav(T0, "https://ex.com/issues/7"))).toBeNull();
  });

  it("a move with such a step is not offered at all, even when its values would carry on", () => {
    const send = (at: number, n: number) => act(at, { to: "me@example.com", text: `Row ${n}` }, { action: "mail.send.v1", title: "Send", sideEffect: "external" });
    expect(findMove(logOf(send(T0, 1), send(T0 + 1_000, 2)), T0 + 2_000)).toBeNull();
    const del = (at: number, n: number) => act(at, { row: n }, { action: "sheet.deleteRow.v1", title: "Delete row", sideEffect: "destructive" });
    expect(findMove(logOf(del(T0, 1), del(T0 + 1_000, 2)), T0 + 2_000)).toBeNull();
    expect(findMove(logOf(nav(T0, "https://ex.com/r/1/approve"), nav(T0 + 9_000, "https://ex.com/r/2/approve")), T0 + 10_000)).toBeNull();
    // The page would move on to one that deletes: not offered.
    const list = ["https://ex.com/a", "https://ex.com/b", "https://ex.com/delete-all"];
    expect(findMove(logOf(nav(T0, list[0] as string), nav(T0 + 9_000, list[1] as string)), T0 + 10_000, [list])).toBeNull();
  });
});

describe("never suggested, in every form the word takes", () => {
  it("refuses the other forms of a final word, in a title or an id, and a title joined with a slash or a dash", () => {
    for (const title of ["Deleting notes", "Deleted items", "Deletion", "Removal of a row", "Removing a row", "Unsubscribed", "Resend the invite", "Unshare", "Emptying the bin",
      "Kill the session", "Overwrite the file", "Cancel the order", "Terminate", "Sending", "Posted", "Archived", "Signing", "Replied", "Paid", "Merged", "Send/Delete", "Save-and-send"]) {
      expect(refusal(act(T0, {}, { title })), title).not.toBeNull();
    }
    for (const action of ["notes.deletingAll.v1", "files.rm.v1", "term.killSession.v1", "files.overwrite.v1", "mail.resendDraft.v1", "x.item_removal.v1"]) {
      expect(refusal(act(T0, {}, { action })), action).not.toBeNull();
    }
  });

  it("still offers ordinary words that only look like one", () => {
    for (const title of ["Add a line", "Open the signal page", "Postpone", "Design a card", "Show the orderly list", "Payload", "Formal note", "Next row", "Dropdown value"]) {
      expect(refusal(act(T0, {}, { title })), title).toBeNull();
    }
  });

  it("refuses an action whose app did not say it stays on this device", () => {
    expect(refusal(act(T0, {}, { sideEffect: undefined }))).toMatch(/cannot tell/);
    expect(refusal(act(T0, {}, { sideEffect: "something-new" }))).toMatch(/cannot tell/);
    expect(refusal(act(T0, {}, { sideEffect: "local" }))).toBeNull();
    expect(refusal(act(T0, {}, { sideEffect: "none" }))).toBeNull();
  });
});

describe("a number with a decimal point", () => {
  it("moves on by the same step without the float's tail", () => {
    expect(nextValue(0.1, 0.2)).toBe(0.3);
    expect(nextValue(1.5, 2)).toBe(2.5);
    expect(nextValue(1.25, 1.5)).toBe(1.75);
    expect(nextValue(10, 20)).toBe(30);
  });
});

describe("words", () => {
  it("names a page by host and path, and an action by its title and the values that move on", () => {
    expect(pageWords("https://www.ex.com/issues/43?tab=files")).toBe("ex.com/issues/43?tab=files");
    expect(pageWords("https://ex.com/")).toBe("ex.com");
    expect(stepWords(act(T0, { text: "Row 5" }), [{ step: 0, key: "text", from: "Row 4", to: "Row 5" }], 0)).toBe("Add a line with “Row 5”");
    expect(stepWords(act(T0, { text: "Row 5" }), [], 0)).toBe("Add a line");
  });
});
