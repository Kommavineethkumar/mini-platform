import { describe, expect, it } from "vitest";
import { parseLaunch, MAX_ATTACHMENT_TEXT } from "../../agent/src/core/launch";
import { askSend, editorSend, fileSend, MAX_ASK_TEXT, opensAsText, terminalSend } from "../src/handoff/sends";
import { firstInView, lineAt } from "../src/handoff/lineInView";
import { previewOf } from "../src/core";
import { WORKSPACE } from "../src/policy";

describe("Open in Editor", () => {
  it("sends the file as text, at the line when there is one", () => {
    expect(editorSend("src/Makefile", 12)).toEqual({ intent: "open.file", data: { path: `${WORKSPACE}/src/Makefile`, mime: "text/plain", page: { line: 12 } } });
    expect(editorSend("a.ts")).toEqual({ intent: "open.file", data: { path: `${WORKSPACE}/a.ts`, mime: "text/plain" } });
  });
  it.each([["a.ts", "x", true], ["Makefile", "all:", true], ["rows.csv", "a,b", true], ["logo.svg", "<svg/>", true], ["photo.png", "", false], ["book.pdf", "", false], ["odd.txt", "a\0b", false], [".env", "KEY=1", false], ["server.key", "x", false], [".ssh/config", "x", false]])("%s", (path, text, want) => {
    expect(opensAsText(path, previewOf(path, text))).toBe(want);
  });
  it("goes by the name for a row that was not read", () => {
    expect(["src/a.rs", "Makefile", "logo.svg", ".gitignore"].filter((p) => !opensAsText(p))).toEqual([]);
    expect(["a.zip", "a.PNG", "a.pdf", "lib.so", ".env.local", "tokens/a.txt"].filter((p) => opensAsText(p))).toEqual([]);
  });
});

it("Open a terminal here goes to the folder, and carries no command", () => {
  expect(terminalSend("src/a.ts", "file")).toEqual({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/src` } });
  expect(terminalSend("src/lib", "dir").data).toEqual({ cwd: `${WORKSPACE}/src/lib` });
  expect(terminalSend("a.ts", "file").data).toEqual({ cwd: `${WORKSPACE}/` });
  expect(terminalSend("", "dir").data).toEqual({ cwd: `${WORKSPACE}/` });
});

describe("Ask the Agent about this file", () => {
  /** What the Agent makes of it: the same reader it opens with. */
  const arrives = (path: string, text: string, unsaved = false) => {
    const sent = askSend(path, text, unsaved);
    if (!sent) throw new Error("nothing was sent");
    return parseLaunch(sent);
  };
  it("arrives as a question to send and the file attached, and is not sent by itself", () => {
    const got = arrives("src/a.ts", "const a = 1;\n");
    expect(got.send).toBe(false);
    expect(got.prefill).toBe("Tell me about `src/a.ts`: what it is for and what stands out.");
    expect(got.attachments).toEqual([{ kind: "file", label: "src/a.ts", text: "```ts\nconst a = 1;\n```" }]);
  });
  it("cuts a long file at a whole line, keeps the closing fence, and says so", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `line ${i + 1} of the file`).join("\n");
    const got = arrives("long.txt", text), shown = got.attachments[0]?.text ?? "";
    expect(shown.length).toBeLessThanOrEqual(MAX_ATTACHMENT_TEXT);
    expect(MAX_ASK_TEXT).toBe(MAX_ATTACHMENT_TEXT);
    expect(shown.endsWith(" of the file\n```")).toBe(true);
    const lines = shown.split("\n").length - 2;
    expect(got.prefill).toContain(`Only the first ${lines.toLocaleString("en-US")} of 5,000 lines are attached.`);
  });
  it("cuts one endless line too, and says that", () => {
    const got = arrives("min.js", "x".repeat(90_000));
    expect(got.attachments[0]?.text.endsWith("\n```")).toBe(true);
    expect(got.prefill).toContain("Only the start of the file is attached.");
  });
  it("keeps a fence in the file from closing the one around it", () => {
    expect(arrives("a.md", "```js\n1\n```\n").attachments[0]?.text).toBe("````md\n```js\n1\n```\n````");
  });
  it("names a deep file by its own name, which the Agent would cut off", () => {
    expect(arrives(`${"deep/".repeat(20)}a.ts`, "x").attachments[0]?.label).toBe("a.ts");
  });
  it("says when the edits are not saved", () => {
    expect(arrives("a.ts", "x", true).prefill).toContain("not saved yet");
  });
  it.each([".env", ".env.local", "deploy/server.pem", "id.key", ".ssh/config", "credentials/aws.txt", ".config/gcloud/a.json"])("never hands on %s", (path) => {
    expect(askSend(path, "SECRET=1")).toBeNull();
  });
  it("asks nothing about an empty file", () => { expect(askSend("a.ts", " \n")).toBeNull(); expect(askSend("a.png", undefined)).toBeNull(); });
});

describe("the line in sight", () => {
  it("counts lines up to a letter", () => {
    expect([0, 1, 2, 4].map((at) => lineAt("a\nb\nc", at))).toEqual([1, 1, 2, 3]);
  });
  it("finds the first line that is not above the top, with wrapped and unplaced lines among them", () => {
    const tops = [0, 20, 60, undefined, 100, 120]; // the second wraps; the fourth is empty
    expect(firstInView(6, (l) => tops[l], -2)).toBe(1);
    expect(firstInView(6, (l) => tops[l], 18)).toBe(2);
    expect(firstInView(6, (l) => tops[l], 30)).toBe(3);
    expect(firstInView(6, (l) => tops[l], 90)).toBeLessThanOrEqual(5);
    expect(firstInView(6, (l) => tops[l], 90)).toBeGreaterThanOrEqual(4);
    expect(firstInView(6, (l) => tops[l], 999)).toBe(6);
    expect(firstInView(1, () => undefined, 5)).toBe(1);
  });
});

describe("a file with no words, to an app the person picks", () => {
  it("goes as where it is and the way back, with nothing of what is in it", () => {
    expect(fileSend("Pictures/Floor plan.png")).toEqual({
      intent: "share.file", choose: true, data: { path: `${"$"}{workspace}/Pictures/Floor plan.png`, back: { view: "main", params: { path: "Pictures/Floor plan.png" } } },
    });
  });
});
