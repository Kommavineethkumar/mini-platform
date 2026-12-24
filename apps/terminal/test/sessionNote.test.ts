// Labs: Save a session as a note, the pure part: what the text is, what is taken out of it, what is cut, and that Notes gets it as shown.
import { describe, expect, it } from "vitest";
import { captureModes, createInput, defaultMode, kept, parseCapture } from "../../notes/src/capture/capture";
import { isSecretLine } from "../src/history";
import { NOTE_MAX_CHARS, OUTPUT_LINES_KEPT, SCREEN_LINES_KEPT, bareText, cleanTitle, fenced, isPrivate, noteCommand, noteOf, noteOfScreen, noteSecrets, notesSheet, secretTitle, whyNot } from "../src/sessionNote";

const ESC = "\u001b";
let n = 0;
const cmd = (command: string | null, out: string | null = "", more: Partial<Parameters<typeof noteCommand>[0]> & { cut?: boolean } = {}) =>
  noteCommand({ n: ++n, command, untold: command === null ? "unnamed" : null, running: false, exit: 0, startedAt: 1000, endedAt: 4000, ...more }, out === null ? null : { text: out, cut: !!more.cut }, 9000);
const cleaned = (line: string) => noteOfScreen([line]).text;
// Made up here so that no scanner takes them for real ones.
const GH = `ghp_${"a1B2c3D4e5".repeat(4)}`, RANDOM = "aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW3xY5z", CARD = ["4242", "4242", "4242", "4242"].join(" ");

describe("the text", () => {
  it("is each command as code, how it ended, and what it printed, in the order they ran", () => {
    expect(noteOf([cmd("npm test", "1 failed\n", { exit: 1 }), cmd("ls", "a\nb")], true)).toEqual({
      covered: 0,
      text: "```sh\nnpm test\n```\n\nFailed with exit code 1, took 3s.\n\n```\n1 failed\n```\n\n```sh\nls\n```\n\nDone, took 3s.\n\n```\na\nb\n```",
    });
  });
  it("leaves output out when asked, and says when there was none left to include", () => {
    expect(noteOf([cmd("ls", "a")], false).text).toBe("```sh\nls\n```\n\nDone, took 3s.");
    expect(noteOf([cmd("ls", null)], true).text).toContain("What it printed had scrolled out of the terminal.");
    expect(noteOf([cmd("ls", "end", { cut: true })], true).text).toContain("The beginning had scrolled out of the terminal.\n\n```\nend");
    expect(noteOf([cmd("true", "")], true).text).toBe("```sh\ntrue\n```\n\nDone, took 3s.");
    expect(noteOf([], true).text).toBe("");
  });
  it("names a command it cannot show, and one that still runs", () => {
    expect(noteOf([cmd(null, "x")], true).text).toMatch(/^A command the shell did not name\./);
    expect(noteOf([cmd(null, "x", { untold: "long" })], true).text).toMatch(/^A command that was too long to keep\./);
    expect(noteOf([cmd("npm run dev", "up", { running: true, exit: null, endedAt: null })], true).text).toContain("Still running, 8s so far.");
  });
  it("holds its code blocks whatever backticks are inside", () => {
    const evil = "```\n# out\n````` <img src=x onerror=1>\n~~~";
    expect(fenced(evil)).toBe(`\`\`\`\`\`\`\n${evil}\n\`\`\`\`\`\``);
    expect(noteOf([cmd("echo '```'", evil)], true).text).toContain("````sh\necho '```'\n````");
    expect(fenced("")).toBe("```\n\n```");
    const wall = "`".repeat(60_000), t = noteOf([cmd("cat wall", wall)], true).text;
    expect(t.length).toBeLessThanOrEqual(NOTE_MAX_CHARS);
    const [open = ""] = t.split("\n\n").at(-1)?.split("\n") ?? [];
    expect(open.length).toBeGreaterThan(t.split("\n").at(-2)?.length ?? 0);
  });
  it("has no escape sequences or characters that cannot be seen", () => {
    expect(bareText(`${ESC}[1;31mred${ESC}[0m ${ESC}]8;;https://x.test${ESC}\\link${ESC}]8;;\u0007 ${ESC}(Bplain\u0008\u0000\u202eend\u009b2Jx`)).toBe("red link plainendx");
    expect(bareText(`${ESC}]0;never closed\nnext`)).toBe("\nnext");
    expect(noteOf([cmd(`echo ${ESC}[31mhi`, `a${ESC}[2Kb\u0007\tc`)], true).text).toContain("echo hi\n```\n\nDone, took 3s.\n\n```\nab\tc");
  });
});

describe("secrets", () => {
  it("are gone from the text, in commands and in output, and are counted", () => {
    const t = noteOf([cmd(`deploy --region eu ${GH}`, `token: ${GH}\nok\nDATABASE_PASSWORD=hunter2hunter2`)], true);
    expect(t.covered).toBe(3);
    expect(t.text).not.toMatch(/ghp_|hunter2/);
    expect(t.text).toContain("deploy --region eu <covered>");
    expect(t.text).toContain("DATABASE_PASSWORD=<covered>");
    expect(noteOf([cmd("ls", `token: ${GH}`)], false).covered).toBe(0); // counted only in what goes
  });
  it("shows none in the list of commands either", () => {
    expect(cmd(`deploy ${GH}`).label).toBe("deploy <covered>");
  });
  it("are found when colour codes run through them", () => {
    expect(cleaned(`token: ${GH.slice(0, 12)}${ESC}[0m${GH.slice(12)}`)).not.toContain(GH.slice(14));
  });
  it("also are card numbers and long random strings with no name beside them", () => {
    expect(cleaned(`paid with ${CARD} today`)).toContain("paid with <covered> today");
    expect(cleaned(`paid with ${CARD.replaceAll(" ", "")}.`)).toContain("paid with <covered>.");
    expect(cleaned(`got ${RANDOM}`)).toContain("got <covered>");
  });
  it("are not times, ids, paths, checksums or the names of tests", () => {
    for (const line of [
      "1766544000123 1766544000123456789 2026-12-24-103015-0001", "commit 06d085fb3a1b2c3d4e5f60718293a4b5c6d7e8f9", "at /Users/Someone/Projects/App2/src/components/Button",
      "PASS testShouldReturn404WhenTheUserIsMissing", `integrity sha512-${RANDOM}${RANDOM}==`, "node_modules/typescript/lib/typescriptServices2", "4242 4242 4242 4241",
    ]) expect(noteSecrets(line), line).toEqual([]);
  });
  it("a private key goes whole, also when the cut falls inside it", () => {
    const row = "MIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn4ygWyF8PbnGy0AHB7MaXuWvV1kX9Tz1Qb", key = ["-----BEGIN RSA PRIVATE KEY-----", ...Array.from({ length: 30 }, () => row), "-----END RSA PRIVATE KEY-----"];
    const lines = [...Array.from({ length: 50 }, (_, i) => `line ${i}`), ...key, ...Array.from({ length: OUTPUT_LINES_KEPT - 10 }, (_, i) => `after ${i}`)];
    const t = noteOf([cmd("cat it", lines.join("\n"))], true);
    expect(t.text).not.toContain(row.slice(0, 20));
    expect(t.covered).toBe(1);
    expect(t.text).toContain(`${lines.length - OUTPUT_LINES_KEPT} earlier lines were left out.`);
  });
  it("go to their very end, whatever is in them", () => {
    const left = (line: string) => cleaned(line).split("\n").slice(1, -1).join("\n");
    for (const [line, want] of [
      ["DB=postgresql://u:p@ss@h/db", "DB=postgresql://u:<covered>@h/db"], ["postgres://u:p/ss@h/db", "postgres://u:<covered>@h/db"], ["http://localhost:8080/a@2x.png", "http://localhost:8080/a@2x.png"],
      ["Server=db;User Id=sa;Password=P@ss w0rd;App=x", "Server=db;User Id=sa;Password=<covered>;App=x"],
      ["mysql --password='it'\\''s it' -u root", "mysql --password='<covered> -u root"], ['x --token ab"c d" -v', "x --token <covered> -v"], ["x --token my\\ pass -v", "x --token <covered> -v"],
      ['{"password":"abc","x":"def"}', '{"password":"<covered>","x":"def"}'],
      ['> Authorization: Digest username="me", response="6629fae49393"', "> Authorization: Digest <covered>"], ['Cookie: a="b c"; sid=12345', "Cookie: <covered>"],
    ] as const) expect(left(line), line).toBe(want);
  });
  it("are found where tools keep them", () => {
    const v = "Zq7hunter2";
    for (const line of [
      `origin\thttps://${v}${v}@github.com/x/y.git (fetch)`, `curl -ume:${v} https://x.test`, `docker login -u me -p ${v} reg.test`, `redis-cli -a ${v} ping`, `machine x.test login me password ${v}`, `  password ${v}`,
      `"auth": "${v}=="`, `_auth=${v}`, `set -gx API_TOKEN ${v}`, `https://x.test/f?sig=${v}&se=1`, `the api key is ${v}${v}`, `hvs.${v}${v}${v}`,
      `secrets/production/services/payments/configuration/${RANDOM}`, `{"private_key":"-----BEGIN PRIVATE KEY-----\\nMIIabc\\n-----END PRIVATE KEY-----\\n","client_secret":"${v}"}`,
      `["-----BEGIN PRIVATE KEY-----\\nMIIabc\\n-----END PRIVATE KEY-----","-----BEGIN PRIVATE KEY-----\\n${v}\\n-----END PRIVATE KEY-----"]`,
    ]) expect(cleaned(line), line).not.toMatch(/hunter2|MIIabc|aB3dE5/);
    for (const line of ["password for me:", "docker run -p 8080:80 x", "set -e", "auth: required", "git@github.com:me/x.git", "the token is missing", "monkey business 2024", "-rw-r--r--  1 me  staff  1234 Dec 24 10:30 token.ts"]) expect(noteSecrets(line), line).toEqual([]);
  });
  it("are found in a command that goes on over several lines, and in rows a program broke at the edge", () => {
    const c = cmd("curl \\\n  -u me:hunter2 \\\n  https://x.test");
    expect(noteOf([c], false).text).toContain("```sh\ncurl \\\n  -u me:<covered> \\\n  https://x.test\n```");
    // Neither half says what it is; the third row is the program's next line.
    const line = `${"-".repeat(66)} token=${GH}`, rows = [line.slice(0, 80), line.slice(80), "fine"];
    const t = noteOfScreen(rows, 80).text;
    expect(t).toBe(`\`\`\`\n${"-".repeat(66)} token=<covered>\n<covered>\nfine\n\`\`\``);
    const half = `${"x ".repeat(36)}${GH}`; // "ghp_" and four characters, then the rest
    expect(noteOfScreen([half.slice(0, 80), half.slice(80)], 80).text).not.toContain(GH.slice(10));
    const out = noteCommand({ n: 1, command: "x", untold: null, running: false, exit: 0, startedAt: 1, endedAt: 2 }, { text: rows.join("\n"), cut: false }, 9, 80);
    expect(noteOf([out], true).text).toContain("token=<covered>\n<covered>\nfine");
  });
  it("are each counted, one under the other too, and a key with an empty line in it once", () => {
    expect(noteOfScreen([GH, GH, GH]).covered).toBe(3);
    expect(noteOfScreen(["-----BEGIN RSA PRIVATE KEY-----", "Proc-Type: 4,ENCRYPTED", "", "MIIabc123", "-----END RSA PRIVATE KEY-----"]).covered).toBe(1);
  });
  it("are looked for in no time, also in text made to be slow", () => {
    const long = (s: string) => s.repeat(Math.ceil(100_000 / s.length));
    for (const s of ["-eyJ", "sk-", "-whsec_", "://:", "://a:b", "?sig=", "password ", "key ", "TOKEN=", 'a="', "set TOKEN ", "-----BEGIN PRIVATE KEY-----", "aB3", "\\", "'", "cookie:"]) {
      const at = performance.now();
      noteOfScreen([`curl login redis-cli; ${long(s)}`]);
      expect(performance.now() - at, s).toBeLessThan(1500);
    }
    // Every line is read with this one; it is as long as a shell sends.
    const at = performance.now();
    for (const s of ["TOKEN", "SECRET", "PASSWORD."]) isSecretLine(s.repeat(800).slice(0, 4096));
    expect(performance.now() - at).toBeLessThan(500);
  });
  it("in a title stop it, and a command kept private is never one to offer", () => {
    expect(secretTitle(`my ${GH}`)).toBe(true);
    expect(secretTitle("API_KEY=")).toBe(true);
    expect(secretTitle(`my ${GH.slice(0, 2)}\u200b${GH.slice(2)}`)).toBe(true);
    expect(secretTitle("Terminal session, 24 December 2026")).toBe(false);
    expect(cleanTitle(`  a\n\tb${ESC}[1m  `)).toBe("a b");
    expect([isPrivate({ command: null, untold: "private" }), isPrivate({ command: "export TOKEN=x", untold: null }), isPrivate({ command: "ls", untold: null }), isPrivate({ command: null, untold: "long" })]).toEqual([true, true, false, false]);
  });
});

describe("long output", () => {
  const long = (rows: number, word = "row") => Array.from({ length: rows }, (_, i) => `${word} ${i}`).join("\n");
  it("keeps the end and says how much was left out", () => {
    const t = noteOf([cmd("seq", long(1500))], true).text;
    expect(t).toContain("1,300 earlier lines were left out.\n\n```\nrow 1300\n");
    expect(t).toContain("row 1499\n```");
    expect(noteOf([cmd("seq", long(OUTPUT_LINES_KEPT + 1))], true).text).toContain("1 earlier line was left out.");
    expect(noteOf([cmd("seq", long(OUTPUT_LINES_KEPT))], true).text).not.toContain("left out");
  });
  it("says so when one line alone is too long", () => {
    const t = noteOf([cmd("cat bundle.js", `first\n${"x ".repeat(60_000)}end`)], true).text;
    expect(t).toContain("1 earlier line was left out. The start of a very long line was left out.");
    expect(t).toMatch(/x end\n```$/);
  });
  it("never makes more than Notes takes: the newest keep their output, the older ones say what is gone", () => {
    const many = Array.from({ length: 200 }, (_, i) => cmd(`step ${i}`, long(300, "a fairly long line of output, number")));
    const t = noteOf(many, true);
    expect(t.tooLong).toBeUndefined();
    expect(t.text.length).toBeLessThanOrEqual(NOTE_MAX_CHARS);
    expect(t.text).toContain("step 0\n```\n\nDone, took 3s.\n\nWhat it printed was left out, to fit in one note: 300 lines.");
    expect(t.text.endsWith("number 299\n```")).toBe(true);
    expect(noteOf(Array.from({ length: 40 }, () => cmd("x".repeat(4000))), true).tooLong).toBe(true);
  });
});

describe("with no commands known", () => {
  it("is the end of the terminal, covered and cut the same way", () => {
    const t = noteOfScreen([...Array.from({ length: SCREEN_LINES_KEPT + 5 }, (_, i) => `l${i}`), `$ curl -u me:${RANDOM} https://x.test`, "", ""]);
    expect(t.text).toMatch(/^6 earlier lines were left out\.\n\n```\nl6\n/);
    expect(t.text).toContain("curl -u me:<covered> https://x.test\n```");
    expect(t.covered).toBe(1);
    expect(noteOfScreen(["", "  "])).toEqual({ text: "", covered: 0 });
    expect(noteOfScreen([])).toEqual({ text: "", covered: 0 });
  });
});

describe("Notes", () => {
  it("takes the text to the letter, as text of its own and not as a quote", () => {
    const { text } = noteOf([cmd("npm test", "a <b>bold</b>\n\ttab\n```\n> q\u2028x"), cmd("ls", "z")], true);
    const c = parseCapture(notesSheet("My session", text).params);
    if (!c) throw new Error("Notes did not take it");
    expect([c.title, c.pageText, c.selection, c.pageCut, captureModes(c), defaultMode(c)]).toEqual(["My session", text, "", undefined, ["page"], "page"]);
    expect(kept(c, "page")).toBe(text);
    expect(createInput(c, "page", "")).toMatchObject({ kind: "note", text: `My session\n\n${text}`, app: "Terminal" });
  });
  it("still gets all of the longest text this makes", () => {
    const { text } = noteOf(Array.from({ length: 60 }, (_, i) => cmd(`s${i}`, "w ".repeat(9000))), true);
    expect(parseCapture(notesSheet("t", text).params)?.pageText).toBe(text);
  });
  it("missing, off or not allowed is said plainly, with what is still safe", () => {
    expect(whyNot({ code: "not_found", message: "That app is not installed here." })).toMatch(/^Notes was not found here\..*Nothing was saved\.$/);
    expect(whyNot({ code: "forbidden", message: "Notes is turned off." })).toBe("Notes is turned off. Nothing was saved.");
    expect(whyNot({ code: "capability_not_granted", message: "Apps can only open their own views." })).toMatch(/not allowed to open Notes/);
    for (const e of [new Error("fetch failed"), undefined, null, "x", { code: "internal", message: "boom" }]) expect(whyNot(e)).toBe("Notes could not be opened. Nothing was saved. Try again.");
  });
});
