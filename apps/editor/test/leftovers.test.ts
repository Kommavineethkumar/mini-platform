// The last look before a commit (commit/leftovers.ts): what is worth a word, and, more important, what is not. Then the same over a
// real git folder.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE, onlyPart, partsOf } from "../src/commit/codeParts";
import type { CommitHost, CommitState } from "../src/commit/job";
import { type Added, askWords, type Finding, keptOut, leftovers, lineWords, placeWords } from "../src/commit/leftovers";
import { changesOf, newRows } from "../src/commit/model";
import { readAdded } from "../src/commit/readAdded";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({ host: null as unknown as ReturnType<typeof import("./gitHost").gitHost> }));
vi.mock("@mini/sdk", () => ({ mini: { get git() { return mocks.host.git; }, get fs() { return mocks.host.fs; } } }));

/** A file in which every line is new, but for `old` ones above them. */
const file = (path: string, text: string, over: Partial<Added> & { old?: string } = {}): Added => {
  const { old = "", ...rest } = over, before = old ? old.split("\n").length : 0, whole = old ? `${old}\n${text}` : text;
  return { path, fresh: !old, lines: text.split("\n").map((t, i) => ({ line: before + i + 1, text: t })), gone: [], text: whole, ...rest };
};
const words = (a: Added | Added[]) => leftovers([a].flat()).map((f) => `${f.words} | ${placeWords(f)}`);
// Put together here, so that no line of this file looks like a real one.
const GH = `gh${"p_"}R4nd0mR4nd0mZq8Zq8Lk3Lk3Vb7Vb7Nm2Nm2Tt`, AWS = `AK${"IA"}Q3EGRZ7PLMV2WXKT`, PASS = ["pass", "word"].join("");

describe("said", () => {
  it.each<[string, string, string, string]>([
    ["console.log", "src/a.ts", "const a = 1;\nconsole.log(a);", "console.log | a.ts, line 2"],
    ["console.debug", "src/a.jsx", "  console.debug( 'x' )", "console.debug | a.jsx, line 1"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the text of a program
    ["in a hole of a template", "a.ts", "const t = `a ${(() => { console.log(1); return 2; })()} b`;", "console.log | a.ts, line 1"],
    ["after a pattern with a quote in it", "a.ts", "const r = /[`'\"]/;\nconsole.log(r);", "console.log | a.ts, line 2"],
    ["debugger", "src/a.ts", "  debugger;", "Debugger line | a.ts, line 1"],
    ["debugger in a test too", "test/a.test.ts", "debugger", "Debugger line | a.test.ts, line 1"],
    ["print", "app/a.py", "def f():\n    print(x)", "print | a.py, line 2"],
    ["breakpoint", "app/a.py", "    breakpoint()", "Breakpoint | a.py, line 1"],
    ["pdb", "app/a.py", "import pdb; pdb.set_trace()", "Breakpoint | a.py, line 1"],
    ["dbg!", "src/a.rs", "let y = dbg!(x + 1);", "dbg! | a.rs, line 1"],
    ["binding.pry", "app/a.rb", "  binding.pry", "Breakpoint | a.rb, line 1"],
    ["it.only", "test/a.test.ts", "it.only('x', () => {});", "Only this test runs, the others are skipped | a.test.ts, line 1"],
    ["describe.only", "src/a.spec.ts", "describe.only(\"x\", () => {", "Only this test runs, the others are skipped | a.spec.ts, line 1"],
    ["test.concurrent.only", "src/a.spec.ts", "test.concurrent.only('x')", "Only this test runs, the others are skipped | a.spec.ts, line 1"],
    ["fit in a test", "src/a.spec.js", "  fit('x', () => {})", "Only this test runs, the others are skipped | a.spec.js, line 1"],
    ["a TODO", "src/a.ts", "// TODO(sam): handle refunds", "TODO: handle refunds | a.ts, line 1"],
    ["a FIXME in Python", "a.py", "x = 1  # FIXME round it", "FIXME: round it | a.py, line 1"],
    ["a note in HTML", "a.html", "<!-- TODO: a real title -->", "TODO: a real title | a.html, line 1"],
    ["a note in text", "notes.md", "- TODO: say how", "TODO: say how | notes.md, line 1"],
    ["a conflict", "a.ts", "a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> other", "Two versions of the same lines, not settled | a.ts, line 2"],
    ["a GitHub token", "src/a.ts", `const t = "${GH}";`, "Looks like a key | a.ts, line 1"],
    ["a key in a comment", "src/a.ts", `// was ${AWS}`, "Looks like a key | a.ts, line 1"],
    ["a key in a test", "test/a.test.ts", `const t = "${GH}";`, "Looks like a key | a.test.ts, line 1"],
    ["a password", "src/a.ts", `const ${PASS} = "hunter2";`, "Looks like a password | a.ts, line 1"],
    ["a password in settings", "app.yaml", `db_${PASS}: tr0ub4dor`, "Looks like a password | app.yaml, line 1"],
    ["a password in an address", "src/a.ts", "const db = 'postgres://app:tr0ub4dor@db.shop.io/x';", "Looks like a password | a.ts, line 1"],
    ["a secret with no known look", "a.env.ts", 'const clientSecret = "9f8a7c6b5d4e3f2a1b0c9d8e";', "Looks like a key | a.env.ts, line 1"],
    ["a private key", "id.pem", `-----BEGIN RSA ${"PRIVATE"} KEY-----\nMIIEowIBAAKCAQEAx7Jx0m8m4kq3Zp5sQmKc9d3uZ\n`, "Looks like a private key | id.pem, line 1"],
  ])("%s", (_n, path, text, row) => { expect(words(file(path, text))).toEqual([row]); });
});

describe("not said", () => {
  it.each<[string, string, string]>([
    ["console.error", "a.ts", "console.error(e); console.warn(e);"],
    ["console.log in a string or a comment", "a.ts", "const s = 'console.log(1)'; // console.log(2)\n/* console.log(3)\n console.log(4) */ const t = `console.log(5)`;"],
    ["in a test", "test/a.test.ts", "console.log(1)"],
    ["in a script", "scripts/build.mjs", "console.log(1)"],
    ["in a command", "a.js", "#!/usr/bin/env node\nconsole.log(1)"],
    ["meant, and said so", "a.ts", "// eslint-disable-next-line no-console\nconsole.log(1)"],
    ["meant in the whole file", "a.ts", "/* eslint-disable no-console */\nconsole.log(1)"],
    ["somebody's own console", "a.ts", "this.console.log(1); my.debugger = 2;"],
    ["a print method", "a.py", "doc.print(x)\nblueprint(x)\n'''\nprint(1)\n'''"],
    ["a Python program", "a.py", "print(1)\nif __name__ == '__main__':\n    main()"],
    ["fmt.Println", "a.go", "fmt.Println(x)"],
    ["dbg in a comment", "a.rs", "/* a /* b */ dbg!(x) */ // dbg!(y)\nlet q = '\"'; let s = r#\"dbg!(\"z\")\"#;"],
    ["fit() of a chart", "src/chart.ts", "chart.fit(1); fit(box);"],
    ["only as a word", "test/a.test.ts", "const only = list.only; // it.only('x')"],
    ["TODO as a name", "a.ts", "const TODO = 1; list(TODO); const s = '// TODO: x';"],
    ["XXX as a shape", "a.ts", "// XXX-XX-1234"],
    ["the word in a text", "notes.md", "The TODO list, and FIXME comments"],
    ["a heading underlined", "a.md", "Title\n=======\ntext"],
    ["a call for a token", "a.ts", "const token = getToken(); const password = form.password; const t: string = process.env.TOKEN1234;"],
    ["a call beside a quoted name", "a.ts", `x({ "${PASS}": readFrom(Vault2), "token": make(9, 8) })`],
    ["made up in the tests of a Rust file", "a.rs", `fn a() {}\n#[cfg(test)]\nmod t { const P: &str = "x"; fn b() { login("${PASS}: hunter2"); } }`],
    ["the key anybody may know", "a.xml", '<x publicKeyToken="6595b64144ccf1df"/>'],
    ["words for a password", "a.ts", `const ${PASS}Label = "Enter 1 password"; const p = { ${PASS}: "Password" };`],
    ["a name of a token", "a.ts", 'const tokenKey = "session-token-2024"; const accessToken = "refresh_token";'],
    ["one to fill in", "app.yaml", `${PASS}: change-me-123\napi_key: your-api-key-12345\ntoken: \${TOKEN_1234}`],
    ["a made-up key", "a.md", `AKIAIOSFODNN7EXAMPLE and ghp_${"x".repeat(36)}`],
    ["a made-up password in a test", "test/a.test.ts", `login({ ${PASS}: "hunter2" })`],
    ["the database on this computer", "a.ts", "'postgres://app:tr0ub4dor@localhost/x'"],
    ["code that looks for a key", "a.ts", `if (text.includes("-----BEGIN ${"PRIVATE"} KEY-----")) return true;`],
    ["a checksum", "package-lock.json", '"integrity": "sha512-9f8a7c6b5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a=="'],
    ["a class name", "a.css", ".sk-chase-dot-animation-2 { color: red }"],
    ["an example of settings", ".env.example", `DB_${PASS}=tr0ub4dor`],
  ])("%s", (_n, path, text) => { expect(words(file(path, text))).toEqual([]); });

  it("a file that uses console.log everywhere is not told each time; one with a few is", () => {
    expect(words(file("a.ts", "console.log(9)", { old: "console.log(1)\nconsole.log(2)\nconsole.log(3)" }))).toEqual([]);
    expect(words(file("a.ts", "console.log(9)", { old: "console.log(1)\n// console.log(2)\nconst s = 'console.log(3)'" }))).toEqual(["console.log | a.ts, line 4"]);
  });
  it("what was there before and was only edited or moved", () => {
    expect(words(file("a.ts", "console.log(a, b); // TODO: x", { gone: ["console.log(a); // TODO: x"] }))).toEqual([]);
    expect(words([file("new.ts", "// TODO: x\n// FIXME: y"), { path: "old.ts", fresh: false, lines: [], gone: ["  // TODO: x"] }])).toEqual(["FIXME: y | new.ts, line 2"]);
  });
  it("what a merge brings in, but for a conflict left in it", () => {
    expect(words(file("a.ts", `console.log(1)\nconst t = "${GH}";\n<<<<<<< a\n=======\n>>>>>>> b`, { brought: true }))).toEqual(["Two versions of the same lines, not settled | a.ts, line 3"]);
  });
});

it("whole files: what usually stays out of git, and what is very large", () => {
  const out = (p: string) => { const w = keptOut(p); return w && ("folder" in w ? w.folder : w.secret ? "secret" : "junk"); };
  expect([".env", "api/.env.local", "a/.DS_Store", "debug.log", "x/node_modules/a/b.js", "dist/a.js", "target/debug/x.d", "build/main.4f3a2b1c.js", "app/__pycache__/a.pyc", "id_rsa", "cert.p12"].map(out))
    .toEqual(["secret", "secret", "junk", "junk", "x/node_modules", "dist", "target", "build", "app/__pycache__", "secret", "secret"]);
  expect([".env.example", ".env.sample", "build/webpack.config.js", "src/target/index.ts", "src/tokens/a.ts", "ca.pem", ".npmrc", "bin/run.sh", "src/coverage/a.ts"].map(out)).toEqual(Array(9).fill(null));
  const list = leftovers([file("node_modules/a.js", "console.log(1)"), file("node_modules/b.js", ""), file(".env", "PORT=1"), file("clip.mov", "", { lines: [], size: 12 * 1024 * 1024 }), { ...file("old.mov", ""), fresh: false, size: 9e9 }]);
  expect(list.map((f) => [f.words, f.files])).toEqual([["Usually stays out of git: it may hold passwords or keys", [".env"]], ["Very large: 12 MB. git keeps it for good", ["clip.mov"]], ["2 files in a folder that usually stays out of git", ["node_modules/a.js", "node_modules/b.js"]]]);
});

it("the sentence", () => {
  const all = leftovers([file("a.ts", `console.log(1)\n// TODO: x\nconst ${PASS} = "hunter2"`)]);
  expect(lineWords(all)).toBe("3 things to look at: a console.log, a TODO, and what looks like a password");
  expect(lineWords(all.slice(0, 1))).toBe("1 thing to look at: what looks like a password");
  expect(lineWords(leftovers([file("a.ts", "console.log(1)\nconsole.log(2)\n// TODO: x")]))).toBe("3 things to look at: 2 console.logs and a TODO");
  expect(lineWords(leftovers([file("a.ts", `console.log(1)\ndebugger\n// TODO\n// FIXME\n<<<<<<< a\n=======\n>>>>>>> b\nconst t = "${GH}"`)]))).toBe("6 things to look at: 3 smaller ones, a FIXME, a conflict that is not settled, and what looks like a key");
  const secrets = all.filter((f) => f.secret);
  expect(askWords(secrets)).toBe("This looks like a password. Commit it anyway?");
  expect(askWords([...secrets, { ...secrets[0], secret: "key" } as Finding])).toBe("These look like passwords and keys. Commit them anyway?");
});

it("a finding never holds the value, and keeps its name when its line moves", () => {
  const text = `const ${PASS} = "hunter2"; // TODO: use ${GH}`, a = leftovers([file("a.ts", text)]), b = leftovers([file("a.ts", `\n\n${text}`)]);
  expect(a).toHaveLength(2);
  expect(JSON.stringify(a)).not.toMatch(/hunter2|R4nd0m/);
  expect(b.map((f) => f.id)).toEqual(a.map((f) => f.id));
});

it("parts of a line keep their places", () => {
  const t = "a('x') // b";
  expect(onlyPart(t, partsOf(t, "typescript"), 0, t.length, CODE)).toBe("a(   )     ");
});

it("quick on a diff of 5,000 lines, and on hostile ones", () => {
  const row = (i: number) => (i % 50 ? `  const value${i} = compute(${i}, "token ${i}", { password: input.password, url: \`https://x.io/\${id}\` }); // and so on` : "  // TODO: later");
  const big = file("a.ts", Array.from({ length: 5_000 }, (_, i) => row(i)).join("\n"));
  leftovers([big]);
  const t0 = performance.now();
  expect(leftovers([big])).toHaveLength(100);
  const took = performance.now() - t0;
  expect(took).toBeLessThan(1_500); // about 110 ms on a quiet machine
  const t1 = performance.now();
  leftovers([file("b.js", `${"password=".repeat(40_000)}\n${"`${".repeat(20_000)}\n${"/".repeat(50_000)}console.log(1)`)]);
  expect(performance.now() - t1).toBeLessThan(4_000);
});

describe("over a real git folder", () => {
  afterEach(() => mocks.host.end());
  const look = async () => {
    const h = mocks.host, st = await h.git.status(), changes = changesOf(st);
    h.asked.length = 0;
    const host = { diff: async (c: { path: string }) => newRows(h.text(c.path)) } as unknown as CommitHost;
    const r = await readAdded(host, { repo: h.dir, head: st.head, doing: null } as CommitState, changes);
    return { rows: leftovers(r.files).map((f) => `${f.words} | ${f.path}${f.line ? `:${f.line}` : ""}`), asked: [...h.asked], missed: r.missed };
  };
  it("one question to git; only what was added, at its line now", async () => {
    const h = gitHost(); mocks.host = h;
    h.run("init", "-q", "-b", "main");
    h.put("src/cart.ts", "// TODO: old one\nconsole.log('old');\nexport const a = 1;\nexport const b = 2;\n"); h.put("src/was name.ts", "export const n = 1;\nexport const m = 2;\nexport const o = 3;\n"); h.put("gone.ts", "x\n");
    h.commit("start");
    expect((await look()).asked).toEqual([]);
    h.put("src/cart.ts", `// TODO: old one\nconsole.log('old');\n/* a longer\n console.log(0)\n*/\nexport const a = 1;\nconsole.log(a);\nexport const b = 2;\nconst t = "${GH}";\n`);
    h.run("mv", "src/was name.ts", "src/is name.ts"); h.put("src/is name.ts", "export const n = 1;\nexport const m = 2;\nexport const o = 3; // FIXME: why\n");
    h.remove("gone.ts"); h.put("é new.py", "x = 1\nbreakpoint()\n"); h.put(".env", "A=1\n"); h.put("node_modules/x/i.js", "console.log(1)\n");
    const r = await look();
    expect(r.rows).toEqual(["Looks like a key | src/cart.ts:9", "console.log | src/cart.ts:7", "FIXME: why | src/is name.ts:3", "Usually stays out of git: it may hold passwords or keys | .env", "Breakpoint | é new.py:2", "1 file in a folder that usually stays out of git | node_modules"]);
    expect(r.asked).toHaveLength(1);
  });
  it("before the first commit every line is new", async () => {
    const h = gitHost(); mocks.host = h;
    h.run("init", "-q", "-b", "main"); h.put("a.ts", "debugger;\n");
    expect(await look()).toEqual({ rows: ["Debugger line | a.ts:1"], asked: [], missed: 0 });
  });
});

it("a line that Mini added to show a value counts, also in a test and a script, and once", () => {
  const look = (path: string, lines: string[]) => leftovers([{ path, fresh: false, gone: [], text: lines.join("\n"), lines: lines.map((text, i) => ({ line: i + 1, text })) }]).map((f) => [f.words, f.line]);
  expect(look("src/a.ts", ["const a = 1;", 'console.log("mini:k3f9", { a });', 'console.log("done");'])).toEqual([["Shows a value when it runs", 2], ["console.log", 3]]);
  expect(look("scripts/a.py", ["a = 1", 'print("mini:k3f9 a =", repr(a))', "print(a)"])).toEqual([["Shows a value when it runs", 2]]);
  expect(look("src/a.ts", ['const words = "mini:k3f9";'])).toEqual([]);
});
