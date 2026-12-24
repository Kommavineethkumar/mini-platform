// What may go to another workspace, and what Mini says of a move (state/pagesAcrossWords.ts).
import { describe, expect, it } from "vitest";
import { ACROSS_MAX as BROWSER_MAX } from "../../../../apps/browser/src/core/across";
import { ACROSS_MAX, canGoAcross, movedWords, moveLabel, notSureWords, undoneWords, type Stay } from "./pagesAcrossWords";
import type { SbEntry } from "./sidebarModel";

const row = (o: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "a", kind: "tab", title: "A", url: "https://a.example/", ...o });
const said = (o: Partial<Parameters<typeof movedWords>[0]>) => movedWords({ to: "Work", titles: ["Docs"], added: 1, closed: 1, stays: [], ...o });
const stay = (why: Stay["why"], o: Partial<Stay> = {}): Stay => ({ why, title: "Docs", ...o });

it("the shell and the Browser agree on how many", () => { expect(ACROSS_MAX).toBe(BROWSER_MAX); });

it("only a web page of the person's own may go", () => {
  expect(canGoAcross(row())).toBe(true);
  const no: Partial<SbEntry>[] = [{ private: true }, { redacted: true }, { state: { agent: true } }, { snoozedUntil: 5 }, { kind: "item" }, { appId: "dev.mini.notes" }, { url: undefined }, { url: "mini://newtab" }, { url: "file:///x" }, { id: "closed:1" }];
  for (const o of no) expect(canGoAcross(row(o)), JSON.stringify(o)).toBe(false);
});

it("names the row for one tab, several, a group, and a choice of workspaces", () => {
  expect(moveLabel({ to: "Work" })).toBe("Move to Work");
  expect(moveLabel({ tabs: 3, to: "Work" })).toBe("Move 3 tabs to Work");
  expect(moveLabel({ group: true, tabs: 3, to: "Work" })).toBe("Move group to Work");
  expect(moveLabel({ tabs: 1 })).toBe("Move to another workspace…");
  expect(moveLabel({ to: "x".repeat(80) }).length).toBeLessThan(50);
});

describe("what happened", () => {
  it("says moved only when nothing is left behind of what arrived", () => {
    expect(said({})).toBe("Moved “Docs” to Work.");
    expect(said({ added: 3, closed: 3 })).toBe("Moved 3 tabs to Work.");
    expect(said({ closed: 0 })).toBe("Added “Docs” to Work. It is still open here too.");
    expect(said({ added: 3, closed: 0 })).toBe("Added 3 tabs to Work. They are still open here too.");
    expect(said({ added: 3, closed: 1 })).toBe("Added 3 tabs to Work. 2 are still open here too.");
    expect(said({ added: 3, closed: 2 })).toBe("Added 3 tabs to Work. 1 is still open here too.");
  });
  it("says in one sentence why some stayed", () => {
    const none = { added: 0, closed: 0 };
    expect(said({ ...none, stays: [stay("profile", { project: "Acme" })] })).toBe("“Docs” stays here. Its sign-ins belong to the project Acme, and Work has no profile for it.");
    expect(said({ added: 2, closed: 2, stays: [stay("profile", { project: "Acme" }), stay("profile", { project: "Acme" }), stay("page")] }))
      .toBe("Moved 2 tabs to Work. 2 tabs stay here. Their sign-ins belong to the project Acme, and Work has no profile for it. 1 tab stays here: only web pages of your own move.");
    expect(said({ ...none, stays: [stay("profile")] })).toBe("“Docs” stays here. The project profile it was opened in is gone, so Mini can't tell whose sign-ins it has.");
    expect(said({ ...none, stays: [stay("private")] })).toBe("Private tabs never leave their workspace.");
  });
  it("says what Undo did", () => {
    expect(undoneWords({ to: "Work", back: 3, lost: 0, kept: 0 })).toBe("Brought back 3 tabs.");
    expect(undoneWords({ to: "Work", back: 0, lost: 0, kept: 2 })).toBe("2 tabs stay in Work, because you used them there.");
    expect(undoneWords({ to: "Work", back: 1, lost: 1, kept: 0 })).toBe("Brought back 1 tab. 1 tab could not be reopened here. Look in the Browser's history.");
    expect(undoneWords({ to: "Work", back: 0, lost: 0, kept: 0 })).toBe("Those tabs are not in Work any more.");
    expect(notSureWords("Work", 2)).toBe("Mini couldn't confirm that Work has the tabs, so they stay open here.");
  });
  it("uses no dash and no exclamation mark", () => {
    const all = [said({}), said({ closed: 0 }), ...(["private", "agent", "snoozed", "page", "profile", "policy"] as const).map((w) => said({ added: 0, closed: 0, stays: [stay(w, { project: "Acme" })] })), undoneWords({ to: "Work", back: 1, lost: 1, kept: 1 })];
    for (const t of all) expect(t).not.toMatch(/[–—!]/);
  });
});
