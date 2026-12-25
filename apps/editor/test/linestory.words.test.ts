// The line that names a commit's task (commit/trailer.ts), and the words of the story of a line (linestory/words.ts).
import { describe, expect, it } from "vitest";
import { bodyWords, sameTitle, searchFor, taskLine, tasksIn, withTask } from "../src/commit/trailer";
import { isMine, lineBefore, localDay, meetingsBefore, meIn, notesIn, plainStory } from "../src/linestory/words";

describe("a commit's Task line", () => {
  it("goes under the message, after an empty line", () => {
    expect(withTask("Fix it", "Fix the price table")).toBe("Fix it\n\nTask: Fix the price table");
    expect(withTask("Fix it\r\n\r\nBecause of the market.  \r\n", "A")).toBe("Fix it\n\nBecause of the market.\n\nTask: A");
    expect(withTask("  \n ", "A")).toBe("");
  });
  it("joins the trailers that are there, and is never there twice", () => {
    const signed = "Fix it\n\nWhy.\n\nSigned-off-by: Ada <a@x>\nFixes: #12";
    expect(withTask(signed, "A")).toBe(`${signed}\nTask: A`);
    expect(withTask(withTask(signed, "Fix  The table"), "fix the TABLE")).toBe(`${signed}\nTask: Fix The table`);
    expect(withTask("Fix it\r\n\r\nReviewed-by: Bo\r\n", "A")).toBe("Fix it\n\nReviewed-by: Bo\nTask: A");
    expect(withTask("Fix it\n\nTask: Another one", "A")).toBe("Fix it\n\nTask: Another one\nTask: A");
  });
  it("does not take a subject, or a paragraph with a colon in it, for trailers", () => {
    expect(withTask("fix: the price", "A")).toBe("fix: the price\n\nTask: A");
    expect(withTask("Fix it\n\nNote: this one\nhas more words", "A")).toBe("Fix it\n\nNote: this one\nhas more words\n\nTask: A");
    expect(tasksIn("Task: do not read\nthis as one")).toEqual([]);
  });
  it("is one line, whatever the title holds", () => {
    expect(taskLine("Ship:\r\nnow\u0007 \u2028then")).toBe("Task: Ship: now then");
    expect(tasksIn(withTask("x", "Ship: the thing: today").split("\n").slice(1).join("\n"))).toEqual(["Ship: the thing: today"]);
    const long = "வி".repeat(200);
    expect(taskLine(long).length).toBeLessThanOrEqual(206);
    expect(new TextEncoder().encode(searchFor(long)).length).toBeLessThanOrEqual(200);
    expect(taskLine(long).startsWith(searchFor(long))).toBe(true);
    expect(searchFor("Fix it")).toBe("Task: Fix it");
  });
  it("is read back from the body, with Windows line ends too, and left out of what is read", () => {
    const body = "It drifted.\r\n\r\nFixes: #12\r\ntask:  Fix the table \r\nCo-authored-by: Bo <b@x>\r\n";
    expect(tasksIn(body)).toEqual(["Fix the table"]);
    expect(bodyWords(body)).toBe("It drifted.\n\nFixes: #12");
    expect(bodyWords("Task: A")).toBe("");
    expect(sameTitle("Fix  the Table", "fix the table ")).toBe(true);
    expect(sameTitle("Fix the table", "Fix the tables")).toBe(false);
  });
});

describe("the line before a change", () => {
  const patch = (body: string) => ({ patch: `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n${body}` });
  it("is the removed line that reads like it, wherever it stood in the part", () => {
    const d = patch("@@ -3,2 +3,4 @@\n-const gap = minutes(20);\n-const wide = metres(4);\n+// how long\n+// and how wide\n+const wide = metres(5);\n+const gap = minutes(25);\n");
    expect([5, 6].map((n) => lineBefore(d, "a.ts", n))).toEqual([4, 3]);
    expect(lineBefore(d, "a.ts", 3)).toBeNull();
  });
  it("is the one at the same step when as many went as came", () => {
    expect(lineBefore(patch("@@ -7 +7 @@\n-  20,\n+  one,\n"), "a.ts", 7)).toBe(7);
  });
  it("is none for a line the change brought, or a file it made", () => {
    expect(lineBefore(patch("@@ -3,0 +4,2 @@\n+one\n+two\n"), "a.ts", 5)).toBeNull();
    expect(lineBefore({ patch: "diff --git a/a.ts b/a.ts\nnew file mode 100644\n--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+one\n" }, "a.ts", 1)).toBeNull();
    expect(lineBefore({ patch: "" }, "a.ts", 1)).toBeNull();
  });
  it("counts from the parts above it for a line outside them", () => {
    expect(lineBefore(patch("@@ -2,0 +3,2 @@\n+one\n+two\n@@ -9,3 +12,0 @@\n-a\n-b\n-c\n"), "a.ts", 20)).toBe(21);
  });
});

describe("whose commit it is", () => {
  const steps = "0000 aaaa Maya L <maya@x> 170 +0000\tcommit (initial): one\naaaa bbbb Asha Rao <asha@x> 171 +0000\tcommit: two\n";
  it("is told by the folder's own settings, else by who last did something here", () => {
    expect(meIn('[core]\n\tbare = false\n[user]\n\tname = Asha\n\temail = "ASHA@x"\n', steps)).toEqual({ name: "Asha", email: "ASHA@x" });
    expect(meIn("[core]\n\temail = no@x\n", steps)).toEqual({ name: "Asha Rao", email: "asha@x" });
    expect(meIn("", "")).toBeNull();
  });
  it("goes by the address, and by the name only without one", () => {
    expect(isMine({ author: "Someone", email: "asha@X" }, { email: "ASHA@x" })).toBe(true);
    expect(isMine({ author: "Asha Rao", email: "other@x" }, { name: "Asha Rao", email: "asha@x" })).toBe(false);
    expect(isMine({ author: "Asha Rao", email: "" }, { name: "Asha Rao" })).toBe(true);
    expect(isMine({ author: "Asha Rao", email: "a@x" }, null)).toBe(false);
  });
});

describe("the hours before it", () => {
  const at = new Date(2026, 11, 3, 12, 0).getTime(), on = (h: string) => `2026-12-03T${h}`;
  const ev = (title: string, start: string, end: string, more = {}) => ({ title, start: on(start), end: on(end), ...more });
  it("names what ended in the three hours before, the latest first, two at most", () => {
    const events = [ev("Too early", "08:00", "09:00"), ev("Stand-up", "09:00", "09:15"), ev("Harbour review", "10:00", "11:00"), ev("Call", "11:30", "11:45"), ev("Still on", "11:50", "12:30"), ev("Theirs", "11:00", "11:50", { yours: false }), { title: "All day", start: "2026-12-02T00:00", end: on("11:59") }];
    const words = meetingsBefore({ events }, at);
    expect(words).toHaveLength(2);
    expect(words[0]).toMatch(/^After Call, 11:30.* to 11:45/);
    expect(words[1]).toMatch(/^After Harbour review, 10:00.* to 11:00/);
  });
  it("never says what a private one is about", () => {
    const words = meetingsBefore({ events: [ev("Doctor", "10:00", "11:00", { private: true }), ev("A private event", "11:00", "11:30", { busy: true })] }, at);
    expect(words.join()).not.toContain("Doctor");
    for (const w of words) expect(w).toMatch(/^After a private event, /);
  });
  it("reads nothing out of what is not an answer", () => {
    for (const v of [null, "x", { events: 3 }, { events: [null, 4, { title: "x" }] }]) expect(meetingsBefore(v, at)).toEqual([]);
    expect(localDay(at)).toBe("2026-12-03");
  });
});

it("reads the notes that name lines, and drops the rest", () => {
  const notes = [{ id: "n1", title: " Gaps ", code: [{ line: 3, to: 4, text: "x" }, { line: 0, to: 2 }] }, { id: "n2", title: "No lines" }, { id: "", code: [{ line: 1, to: 1 }] }, { id: "n3", title: "", code: [{ line: 5, to: 5 }] }];
  expect(notesIn({ sections: [{ notes }] })).toEqual([{ id: "n1", title: "Gaps", code: [{ line: 3, to: 4, text: "x" }] }, { id: "n3", title: "Untitled note", code: [{ line: 5, to: 5 }] }]);
  expect([notesIn(null), notesIn({ sections: "no" })]).toEqual([[], []]);
});

it("copies as three plain lines, without notes or meetings", () => {
  const lines = plainStory({ path: "src/a.ts", line: 12, subject: "Fix it", author: "Maya L", at: Date.UTC(2026, 10, 3, 12), short: "abc1234", task: "Fix the table" }).split("\n");
  expect(lines).toHaveLength(3);
  expect(lines.slice(0, 2)).toEqual(["src/a.ts, line 12", "Fix it"]);
  expect(lines[2]).toMatch(/^Maya L, .*2026.* \(abc1234\), for Fix the table$/);
});
