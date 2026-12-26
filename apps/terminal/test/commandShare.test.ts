import { describe, expect, it } from "vitest";
import {
  COMMAND_MAX, COVERED, NOTE_MAX, OUTPUT_BYTES, OUTPUT_LINES, coverSnippet, coverText, draftOfCommand, draftOfSnippet, draftOfText, isShareKey, lastThatFits, plainName, plainText, problemWith,
  readShared, readSharedSnippet, runLine, secretsIn, secretsInSnippet, shareKey, shareTitle, stored,
} from "../src/commandShare";

const entry = { command: "npm test", untold: null, running: false, exit: 1, startedAt: 1000, endedAt: 4200 } as const;
const share = { v: 1, kind: "command", by: "Kim", at: 5, command: "ls", output: "a\nb", left: 0, run: { exit: 0, took: 5 }, note: "" };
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

  it("sees a secret behind characters that cannot be seen, which do not go", () => {
    const hidden = `${TOKEN.slice(0, 9)}\u200b${TOKEN.slice(9)}`;
    expect(secretsIn("", hidden)).toBe(1);
    expect(coverText(`with ${hidden}`).text).toBe(`with ${COVERED}`);
    expect(coverText("a\u200cb")).toEqual({ text: "a\u200cb", n: 0 }); // words with nothing to cover stay as they were written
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
  });

  it("is dropped when it is not", () => {
    for (const bad of [null, 1, "x", [], {}, { ...share, v: 2 }, { ...share, kind: "stream" }, { ...share, command: 3 }, { ...share, output: ["a"] }, { ...share, command: "", output: " \n" },
      { ...share, command: "x".repeat(COMMAND_MAX + 1) }, { v: 1, kind: "reply", by: "Kim", at: 5, to: "a".repeat(16), text: "from an older Terminal" },
      JSON.parse('{"__proto__":{"v":1,"kind":"command","command":"ls","output":""}}'), { ...share, command: null }, { ...share, output: undefined }]) expect(readShared(bad), JSON.stringify(bad)?.slice(0, 80)).toBeNull();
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
    if (!s) throw new Error("not a command");
    expect(s.output.split("\n")).toHaveLength(OUTPUT_LINES);
    expect([s.note.length, s.by.length]).toEqual([NOTE_MAX, 60]);
    expect(plainName({ toString: () => "x" })).toBe("");
  });

  it("belongs to who the workspace says wrote it", () => {
    const key = shareKey("usr_kim");
    expect(isShareKey(key, "usr_kim")).toBe(true);
    expect(key).not.toBe(shareKey("usr_kim"));
    for (const [k, by] of [[key, "usr_lee"], ["s~x~usr_kim", "usr_kim"], ["s~__proto__~usr_kim", "usr_kim"], [key.replace("s~", "r~"), "usr_kim"]] as const) expect(isShareKey(k, by)).toBe(false);
  });

  it("is named by one line", () => {
    expect(shareTitle({ command: "make", output: "x" })).toBe("make");
    expect(shareTitle({ command: "make \\\n  all", output: "" })).toBe("make \\ …");
    expect(shareTitle({ command: "", output: "\nfirst\nsecond" })).toBe("first");
    expect(shareTitle({ command: "x".repeat(300), output: "" }, 80)).toBe(`${"x".repeat(80)}…`);
  });
});

describe("a snippet", () => {
  it("does not take a part to fill in for a secret, and makes a secret one", () => {
    for (const fine of ["deploy --token {{token}}", "curl -H 'Authorization: Bearer {{ key }}' x", "API_KEY={{key}} make deploy", "> out", "psql postgres://me:{{password}}@h/db"]) {
      expect(secretsInSnippet("Deploy", fine), fine).toBe(0);
      expect(coverSnippet(fine)).toEqual({ text: fine, n: 0 });
    }
    expect(secretsInSnippet("Deploy", "deploy --token abc123")).toBe(1);
    expect(coverSnippet("deploy --token abc123 --env {{env}}")).toEqual({ text: "deploy --token {{secret}} --env {{env}}", n: 1 });
    expect(coverSnippet("cd x\nTOKEN=abc123 make deploy")).toEqual({ text: "cd x\nTOKEN={{secret}} make deploy", n: 1 });
    const pem = `cat > k <<E\n-----BEGIN PRIVATE KEY-----\n${"MIIEvQ".repeat(10)}\n-----END PRIVATE KEY-----\nE`;
    expect(coverSnippet(pem).text).not.toContain("MIIE");
    // Two are two parts, and none takes the name of one that is there.
    const two = coverSnippet("A_TOKEN=one B_TOKEN=two x {{secret}}");
    expect(two).toEqual({ text: "A_TOKEN={{secret_2}} B_TOKEN={{secret_3}} x {{secret}}", n: 2 });
    expect(secretsInSnippet("", two.text)).toBe(0);
    expect(draftOfSnippet({ name: " Log\nin ", text: " login --password hunter22 " })).toEqual({ name: "Log in", text: "login --password {{secret}}", covered: 1 });
  });

  it("comes in cleaned, bounded, and with no word on running", () => {
    const sent = { v: 1, kind: "snippet", by: "Kim", at: 5, name: "Deploy", text: "make deploy" };
    expect(readSharedSnippet(sent)).toEqual(sent);
    expect(readSharedSnippet({ ...sent, run: true, id: "x" })).toEqual(sent);
    expect(readSharedSnippet({ ...sent, name: "De\u202eploy\nnow", text: "\u200bmake\u001b[A\u0003\r\nx\r\n" })).toMatchObject({ name: "Deploy now", text: "make[A\nx" });
    expect(readSharedSnippet({ ...sent, name: "n".repeat(999) })?.name).toHaveLength(60);
    for (const bad of [null, "x", { ...sent, v: 2 }, { ...sent, kind: "command" }, { ...sent, name: "" }, { ...sent, name: { toString: () => "x" } }, { ...sent, text: "\u200b\n" }, { ...sent, text: ["x"] }, { ...sent, text: "x".repeat(COMMAND_MAX + 1) }]) expect(readSharedSnippet(bad)).toBeNull();
    expect(readShared(sent)).toBeNull();
  });
});
