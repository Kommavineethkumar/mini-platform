// "Write it with the Agent" (src/commit/messageAsk.ts): what goes along, what stays here, and what may come back. Pure.
import { describe, expect, it } from "vitest";
import { MAX_ASK_CHARS } from "../src/ask";
import { messageAsk, messageGiven, withoutSecretLines } from "../src/commit/messageAsk";
import { branchChanges, describeAsk, mainOf, metAt } from "../src/commit/describeAsk";
import type { Change } from "../src/commit/model";

const change = (path: string, o: Partial<Change> = {}): Change => ({ path, kind: "changed", paths: [path], untracked: false, staged: "no", ...o });
const patch = (path: string, ...lines: string[]) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,${lines.length} @@\n${lines.join("\n")}\n`;
const ask = (o: Partial<Parameters<typeof messageAsk>[0]>) => messageAsk({ patch: "", chosen: [], subjects: [], unsaved: [], ref: "ws", ...o });

describe("what the Agent is asked", () => {
  it("the changes, the last subjects as the example, a chat of its own and the way back", () => {
    const d = ask({ patch: patch("src/a.ts", "-a", "+b"), chosen: [change("src/a.ts")], subjects: ["Cart: count twice", "Fix the total"] })?.data;
    expect(d?.prompt).toMatch(/^Write a commit message for these changes, in the style of the last commits here\. Answer with the message alone, in one code block/);
    expect([d?.chat, d?.reply]).toEqual(["new", { intent: "commit.message", ref: "ws" }]);
    expect(d?.attachments.map((a) => a?.title)).toEqual(["Changes in this commit", "First lines of the last commits"]);
    expect(d?.attachments[0]?.text).toContain("+b");
    expect(d?.attachments[1]?.text).toBe("Cart: count twice\nFix the total");
  });
  it("a file that may hold secrets is only counted, also by its old name, and all of them are not asked about", () => {
    const d = ask({ patch: patch("src/a.ts", "+b") + patch(".env", "+KEY=1"), chosen: [change("src/a.ts"), change(".env"), change("x.txt", { from: ".npmrc", kind: "renamed" })] });
    expect(d?.data.prompt).toContain("2 changed files are not attached, because they may hold passwords or keys.");
    expect(JSON.stringify(d)).not.toMatch(/\.env|KEY=1|npmrc|x\.txt/);
    expect(ask({ patch: patch(".env", "+KEY=1"), chosen: [change(".env")] })).toBeNull();
  });
  it("a line that may hold a key, and all of a private key, are left out of the changes and the subjects", () => {
    const key = withoutSecretLines(patch("a.ts", " const a = 1;", '+const api_key = "sk_live_1234567890abcdef";', "+-----BEGIN RSA PRIVATE KEY-----", "+abc", "+-----END RSA PRIVATE KEY-----", "+const b = 2;"));
    expect(key).not.toMatch(/sk_live|\+abc|PRIVATE KEY/);
    expect(key).toContain("+++ b/a.ts");
    expect(key).toContain(" const a = 1;\n+(a line that may hold");
    expect(key).toContain("+const b = 2;");
    const d = ask({ patch: patch("a.ts", "+b"), chosen: [change("a.ts")], subjects: ["Use password = hunter22 for now", "Fix"] });
    expect(d?.data.attachments[1]?.text).toBe("Fix");
  });
  it("a picture has only its name to go by; a long change is cut and says so; unsaved edits are named", () => {
    expect(ask({ chosen: [change("logo.png", { kind: "new", binary: true })] })?.data.attachments).toEqual([{ kind: "file", title: "Files in this commit", text: "new: logo.png" }]);
    const long = ask({ patch: patch("a.ts", ...Array.from({ length: 9000 }, (_, i) => `+line ${i}`)), chosen: [change("a.ts")], unsaved: ["src/b.ts"] });
    expect(long?.data.attachments[0]?.text?.length).toBeLessThanOrEqual(MAX_ASK_CHARS);
    expect(long?.data.prompt).toContain("Only the first part of a.ts is attached.");
    expect(long?.data.prompt).toContain("b.ts has edits that are not saved, so they are not in here.");
  });
});

it("what comes back is text with its lines kept, and nothing that can't be seen", () => {
  expect(messageGiven({ text: "\n\nFix the total\r\n\r\n- a\r\n  - b\n\n", ref: "ws" })).toEqual({ text: "Fix the total\n\n- a\n  - b", ref: "ws" });
  expect(messageGiven({ text: "Fix\u202e it\u0007", ref: 3 })).toEqual({ text: "Fix it" });
  for (const bad of [null, {}, { text: 4 }, { text: " \n " }, { text: "x".repeat(20_001) }]) expect(messageGiven(bad)).toBeNull();
});

describe("a branch described for a pull request", () => {
  const remote = (name: string) => ({ name, remote: true }), local = (name: string) => ({ name, remote: false });
  it("is told from the main branch as the server has it, and never on the main branch itself", () => {
    expect(mainOf([local("main"), remote("origin/main"), local("fix")], "fix")).toBe("origin/main");
    expect(mainOf([local("master"), local("fix")], "fix")).toBe("master");
    expect([mainOf([local("main")], "main"), mainOf([local("trunk"), local("fix")], "fix"), mainOf([local("main")], null)]).toEqual([null, null, null]);
  });
  it("is compared from where it last met the main branch, also after main was merged into it", () => {
    expect(metAt([{ sha: "c", parents: ["b"] }, { sha: "b", parents: ["m1"] }])).toBe("m1");
    expect(metAt([{ sha: "d", parents: ["c", "m9"] }, { sha: "c", parents: ["b"] }, { sha: "b", parents: ["m1"] }])).toBe("m9");
    expect(metAt([{ sha: "a", parents: [] }])).toBeNull();
  });
  it("carries the commits in their order with what stands under them, and no file or line that may hold a key", () => {
    const files = branchChanges([{ path: "src/a.ts", additions: 1, deletions: 0, binary: false }, { path: ".env", additions: 1, deletions: 0, binary: false }]);
    const { data } = describeAsk({ branch: "fix", commits: [{ subject: "Second" }, { subject: "First", body: "Because.\n\npassword = hunter22x\n" }], patch: patch("src/a.ts", "+b") + patch(".env", "+KEY=1"), files });
    expect(data.prompt).toMatch(/^Write a title and a description for a pull request from these 2 commits on the branch fix\./);
    expect(data).toMatchObject({ chat: "new", attachments: [{ text: "- First\n  Because.\n\n- Second" }, { title: "What they changed together" }] });
    expect(data).not.toHaveProperty("reply");
    expect(JSON.stringify(data)).not.toMatch(/hunter22x|KEY=1|\.env/);
  });
});
