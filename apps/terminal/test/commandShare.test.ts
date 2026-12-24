import { describe, expect, it } from "vitest";
import {
  COMMAND_MAX, COVERED, NOTE_MAX, OUTPUT_BYTES, OUTPUT_LINES, REPLY_MAX, coverText, draftOfCommand, draftOfText, isReplyKey, lastThatFits, plainName, plainText, problemWith,
  readShared, replyKey, runLine, secretsIn, shareIdOf, shareKey, stored,
} from "../src/commandShare";

const entry = { command: "npm test", untold: null, running: false, exit: 1, startedAt: 1000, endedAt: 4200 } as const;
const share = { v: 1, kind: "command", by: "Kim", at: 5, command: "ls", output: "a\nb", left: 0, run: { exit: 0, took: 5 }, note: "" };
const TO = `${"a".repeat(16)}~usr_kim`;
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

describe("what goes", () => {
  it("is the command, its output, how it ended and how long it took, and no folder", () => {
    const d = draftOfCommand(entry, { text: "one\ntwo", cut: false }, 9999);
    expect(d).toEqual({ command: "npm test", output: "one\ntwo", left: 0, covered: 0, run: { exit: 1, took: 3200 } });
    expect(runLine(d.run)).toBe("Failed with exit code 1, took 3s");
    expect(draftOfCommand({ ...entry, running: true, exit: null, endedAt: null }, null, 6000)).toMatchObject({ run: { exit: null, took: 5000, running: true }, gone: "all" });
  });

  it("covers what looks like a secret in both, and counts it", () => {
    const d = draftOfCommand({ ...entry, command: `curl -H "Authorization: Bearer ${TOKEN}" x.dev` }, { text: `ok\nAPI_KEY=${TOKEN}\nPASSWORD=hunter2 done`, cut: true }, 0);
    expect(JSON.stringify(d)).not.toContain("ghp_");
    expect(JSON.stringify(d)).not.toContain("hunter2");
    expect(d.command).toContain(COVERED);
    expect(d).toMatchObject({ covered: 3, gone: "start" });
    expect(secretsIn(d.command ?? "", d.output)).toBe(0);
  });

  it("counts a private key once", () => {
    const key = ["-----BEGIN OPENSSH PRIVATE KEY-----", ...Array.from({ length: 6 }, () => "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW"), "-----END OPENSSH PRIVATE KEY-----"].join("\n");
    const d = draftOfText(`${key}\nafter`);
    expect(d.output).not.toContain("b3Blbn");
    expect(d.output.endsWith("after")).toBe(true);
    expect(d.covered).toBe(1);
  });

  it("never has the text of a command the shell kept private", () => {
    for (const untold of ["private", "long", "unnamed"] as const) expect(draftOfCommand({ ...entry, command: null, untold }, { text: "x", cut: false }, 0)).toMatchObject({ command: "", untold });
  });

  it("sees a secret that was typed in afterwards", () => {
    expect(secretsIn("npm test", "fine")).toBe(0);
    expect(secretsIn(`export GITHUB_TOKEN=${TOKEN}`, "")).toBe(1);
    expect(secretsIn("", `x\nurl postgres://me:pa55word@db/x`)).toBe(1);
    const fixed = coverText(`export GITHUB_TOKEN=${TOKEN}`).text;
    expect(fixed).toBe(`export GITHUB_TOKEN=${COVERED}`);
    expect(secretsIn(fixed, "")).toBe(0);
  });

  it("keeps the end of a long output and says how much is missing", () => {
    const many = draftOfText(Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n"));
    expect(many.output.split("\n")).toHaveLength(OUTPUT_LINES);
    expect(many.output.endsWith("line 4999")).toBe(true);
    expect(many.left).toBe(4000);
    const wide = lastThatFits(Array.from({ length: 300 }, () => "é\"".repeat(200)).join("\n"));
    expect(stored(wide.text)).toBeLessThanOrEqual(OUTPUT_BYTES + 2);
    expect(wide.left + wide.text.split("\n").length).toBe(300);
    const one = lastThatFits(`a\n${"😀".repeat(40_000)}end`);
    expect(one.left).toBe(1);
    expect(one.text.endsWith("end")).toBe(true);
    expect(stored(one.text)).toBeLessThanOrEqual(OUTPUT_BYTES);
    expect(one.text).not.toMatch(/\p{Cs}/u);
  });

  it("always fits one entry of the room, whatever the characters", () => {
    const d = draftOfCommand({ ...entry, command: "漢".repeat(COMMAND_MAX) }, { text: Array.from({ length: 2000 }, () => "漢\\\"\t".repeat(30)).join("\n"), cut: false }, 0);
    expect(stored({ ...share, by: "漢".repeat(60), command: d.command, output: d.output, note: "漢".repeat(NOTE_MAX) })).toBeLessThan(64 * 1024);
    expect(problemWith(d.command ?? "", d.output)).toBeNull();
  });

  it("says why an edited text cannot go", () => {
    expect(problemWith(" ", "\n")).toBe("There is nothing to share.");
    expect(problemWith("x".repeat(COMMAND_MAX + 1), "")).toContain("4,000 characters");
    expect(problemWith("ls", "\n".repeat(OUTPUT_LINES))).toBe("This is 1 line too long to share. Take some out.");
    expect(problemWith("ls", "x".repeat(60_000))).toContain("too long");
  });
});

describe("what comes in", () => {
  it("is read when it is one of ours", () => {
    expect(readShared(share)).toEqual(share);
    expect(readShared({ v: 1, kind: "reply", by: "Kim", at: 5, to: TO, text: " Try with sudo -E " })).toMatchObject({ text: "Try with sudo -E" });
  });

  it("is dropped when it is not", () => {
    for (const bad of [null, 1, "x", [], {}, { ...share, v: 2 }, { ...share, kind: "stream" }, { ...share, command: 3 }, { ...share, output: ["a"] }, { ...share, command: "", output: " \n" },
      { ...share, command: "x".repeat(COMMAND_MAX + 1) }, { v: 1, kind: "reply", to: "../x", text: "hi" }, { v: 1, kind: "reply", to: "a".repeat(16), text: "hi" }, { v: 1, kind: "reply", to: `${TO}${"x".repeat(300)}`, text: "hi" }, { v: 1, kind: "reply", to: { toString: () => TO }, text: "hi" },
      JSON.parse('{"__proto__":{"v":1,"kind":"command","command":"ls","output":""}}'), { ...share, command: null }, { ...share, output: undefined }, { v: 1, kind: "reply", to: TO, text: "\u200b\u202e" }]) expect(readShared(bad), JSON.stringify(bad)?.slice(0, 80)).toBeNull();
  });

  it("holds nothing that hides: no control, direction, zero-width, tag or blank letters", () => {
    const hidden = "\u0000\u0007\u001b\u0003\u007f\u009b\u00ad\u200b\u200d\u200f\u202a\u202e\u2066\u2069\u2060\ufeff\u115f\u3164\uffa0\u{e0041}\ud800";
    const s = readShared({ ...share, command: `rm${hidden} -rf x\r\necho\u2028hi`, output: `${hidden}[31mred\tx`, note: `look${hidden}`, by: `K${hidden}im\nLee` });
    expect(s).toMatchObject({ command: "rm -rf x\necho\nhi", output: "[31mred\tx" });
    expect(s?.by.replaceAll("\u200d", "")).toBe("Kim Lee");
    expect((s as { note: string }).note.replaceAll("\u200d", "")).toBe("look");
    expect(plainText("a\u001b[2Jb")).toBe("a[2Jb");
  });

  it("is bounded", () => {
    const s = readShared({ ...share, output: `${"\n".repeat(60_000)}end`, note: "n".repeat(9999), by: "b".repeat(9999), left: -4, run: { exit: 1.5, took: Number.POSITIVE_INFINITY, running: "yes" } });
    expect(s).toMatchObject({ run: { exit: null, took: null }, left: 59_001 });
    if (s?.kind !== "command") throw new Error("not a command");
    expect(s.output.split("\n")).toHaveLength(OUTPUT_LINES);
    expect([s.note.length, s.by.length]).toEqual([NOTE_MAX, 60]);
    expect((readShared({ v: 1, kind: "reply", by: "", at: -1, to: TO, text: "t".repeat(9999) }) as { text: string }).text).toHaveLength(REPLY_MAX);
    expect(plainName({ toString: () => "x" })).toBe("");
  });

  it("belongs to who the workspace says wrote it", () => {
    const key = shareKey("usr_kim");
    expect(shareIdOf(key, "usr_kim")).toBe(key.slice(2));
    expect(key).not.toBe(shareKey("usr_kim"));
    expect(shareIdOf(key, "usr_lee")).toBeNull();
    expect(shareIdOf("s~x~usr_kim", "usr_kim")).toBeNull();
    expect(shareIdOf("s~__proto__~usr_kim", "usr_kim")).toBeNull();
    // A copied id under another name is another share, so it does not take the replies of the first.
    expect(shareIdOf(key.replace("usr_kim", "usr_lee"), "usr_lee")).not.toBe(shareIdOf(key, "usr_kim"));
    expect(readShared({ v: 1, kind: "reply", by: "Lee", at: 5, to: shareIdOf(key, "usr_kim"), text: "hi" })).not.toBeNull();
    expect(isReplyKey(replyKey("usr_kim"), "usr_kim")).toBe(true);
    expect(isReplyKey(replyKey("usr_kim"), "usr_lee")).toBe(false);
    expect(isReplyKey(key, "usr_kim")).toBe(false);
  });
});
