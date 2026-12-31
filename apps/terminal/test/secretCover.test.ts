import { describe, expect, it } from "vitest";
import { isSecretLine } from "../src/history";
import { coverLines, masked, maskedText, secretRanges, startsInKey } from "../src/secretCover";

/** What is covered, as text. */
const hid = (line: string) => secretRanges(line).map(([a, b]) => line.slice(a, b));
const x = (n: number) => "aB3dE6gH9".repeat(20).slice(0, n);

describe("well-known formats", () => {
  // Put together here, so no scanner takes this file for a leak.
  const keys = [
    `ghp_${x(36)}`, `github_pat_${x(40)}`, `glpat-${x(20)}`, `AKIA${"ABCD2345".repeat(2)}`, `sk-ant-api03-${x(40)}`, `sk_live_${x(24)}`, `xoxb-${"1234567890"}-${x(20)}`,
    `AIza${x(35)}`, `npm_${x(36)}`, `hf_${x(34)}`, `SG.${x(22)}.${x(43)}`, `eyJ${x(20)}.${x(30)}.${x(43)}`,
  ];
  it("are covered wherever they stand", () => {
    for (const k of keys) {
      expect(hid(k), k).toEqual([k]);
      expect(hid(`remote: using ${k}, retrying`), k).toEqual([k]);
      expect(hid(`("${k}")`), k).toEqual([k]);
    }
  });
  it("are not taken from inside other words", () => {
    for (const s of ["task-force-of-one-hundred-people", "desk_organizer_with_drawers_big", "sha256:9f86d081884c7d659a2feaa0c55ad015", "8829302e9d45fb049761b59d2af27d4954d0df73", "sk-foo", "eyJhbGci", "global-configuration-of-the-app", ".sk-loading-spinner-container"]) expect(hid(s), s).toEqual([]);
  });
});

describe("NAME=value", () => {
  it("covers the whole value of a line of an env file, with its spaces and signs", () => {
    expect(hid("DB_PASSWORD=p&ss, w#rd")).toEqual(["p&ss, w#rd"]);
    expect(hid("export API_KEY=abc")).toEqual(["abc"]);
    expect(hid('SECRET_KEY = "it is \\"quoted\\" here" # note')).toEqual(['it is \\"quoted\\" here']);
    expect(hid("  aws_secret_access_key = abc/def+x==  ")).toEqual(["abc/def+x=="]);
    expect(hid("12:STRIPE_SECRET=abc")).toEqual(["abc"]);
    expect(hid("+TOKEN=abc")).toEqual(["abc"]);
    expect(hid("PGPASSWORD='unclosed value")).toEqual(["unclosed value"]);
    expect(hid("$env:GH_TOKEN = 'abc'")).toEqual(["abc"]);
    expect(hid("SSH_KEY=abc")).toEqual(["abc"]);
    expect(hid("DB_PWD=abc")).toEqual(["abc"]);
  });
  it("covers one word inside a longer line", () => {
    expect(hid("$ TOKEN=abc npm publish")).toEqual(["abc"]);
    expect(hid("GET http://localhost:8888/lab?token=abc123&x=1 200")).toEqual(["abc123&x=1"]);
    expect(hid("a_token=1 b_secret=2")).toEqual(["1 b_secret=2"]); // at the start of a line all of it is covered
    expect(hid("x a_token=1 b_secret=2")).toEqual(["1", "2"]);
  });
  it("reads JSON and YAML", () => {
    expect(hid('  "clientSecret": "abc", "user": "me"')).toEqual(["abc"]);
    expect(hid('{"user":"me","access_token":"abc","expires_in":3600}')).toEqual(["abc"]);
    expect(hid("  password: hunter2")).toEqual(["hunter2"]);
    expect(hid("< x-api-key: abc")).toEqual(["abc"]);
    expect(hid(`  tls.key: ${x(40)}`)).toEqual([x(40)]);
  });
  it("leaves alone what is about a secret and is not one", () => {
    for (const s of [
      "PWD=/home/me", "OLDPWD=/tmp", "TOKEN_URL=https://x.example", "token_type: bearer", "PASSWORD_FILE=/run/secrets/db", "max_tokens: 4096", "tokens=12", "API_KEY=$API_KEY", `API_KEY=$${"{API_KEY}"}`,
      "apiKey: string;", "password: process.env.DB_PASSWORD,", "token = <your token>", "PASSWORD=", "Password: ", "token == other", "Token::new()", "PASS: all good", "primary_key=id", "public_key: abc", "key: value",
      "monkey=banana", "keyboard: us", "secret=********", "  password: null,", "PATH=/usr/bin", "error: expected a token here",
    ]) expect(hid(s), s).toEqual([]);
  });
});

describe("commands, headers and addresses", () => {
  it("covers flags, headers, cookies and a password in an address", () => {
    expect(hid("$ mysql --password=abc -u root")).toEqual(["abc"]);
    expect(hid("$ gh auth --token abc")).toEqual(["abc"]);
    expect(hid("$ x --db-password 'a b' --token $TOKEN")).toEqual(["a b"]);
    expect(hid("$ docker login --password-stdin --token --yes")).toEqual([]);
    expect(hid('curl -H "Authorization: Bearer abc.def" https://x.example')).toEqual(["abc.def"]);
    expect(hid("> authorization: Basic dXNlcjpwdw==")).toEqual(["dXNlcjpwdw=="]);
    expect(hid("sent Bearer abcdefghijkl123 ok")).toEqual(["abcdefghijkl123"]);
    expect(hid("< set-cookie: sid=abc; Path=/")).toEqual(["sid=abc; Path=/"]);
    expect(hid("postgres://me:p4ss@db.example/x")).toEqual(["p4ss"]);
    expect(hid("https://x.example:8080/a@b")).toEqual([]);
  });
  it("covers something in the lines history keeps out for their value", () => {
    for (const s of ["export TOKEN=abc", "MY_API_KEY=x y", "curl --token abc", "psql postgres://u:p@h/d", "curl -H 'Authorization: Bearer abc'", "CREDENTIAL=abc", "deploy --secret=abc"]) {
      expect(isSecretLine(s), s).toBe(true);
      expect(hid(s).length, s).toBeGreaterThan(0);
    }
  });
});

describe("private keys", () => {
  const begin = "-----BEGIN OPENSSH PRIVATE KEY-----", end = "-----END OPENSSH PRIVATE KEY-----";
  const text = (lines: string[], inside = false) => coverLines(lines, inside).map((r, i) => r.map(([a, b]) => lines[i]?.slice(a, b)));
  it("are covered between their first and last line, also when the first has scrolled away", () => {
    expect(text(["$ cat id", begin, "b3Bl", "c2g=", end, "done"])).toEqual([[], [], ["b3Bl"], ["c2g="], [], []]);
    expect(text(["b3Bl", end, "done"], true)).toEqual([["b3Bl"], [], []]);
    expect(text([`KEY="${begin}\\nabc\\n${end}\\n"`, "x"])[0]?.[0]).toContain("abc");
    expect(text(["-----BEGIN PUBLIC KEY-----", "MIIB"])).toEqual([[], []]);
  });
});

describe("private keys, seen in part", () => {
  const begin = "-----BEGIN RSA PRIVATE KEY-----", end = "-----END RSA PRIVATE KEY-----";
  const row = (i: number) => `${String.fromCharCode(65 + i)}bcd12+/`.repeat(8);
  const text = (lines: string[], inside = false) => coverLines(lines, inside).map((r, i) => r.map(([a, b]) => lines[i]?.slice(a, b)));
  it("does not cover everything after text that only names a key's first line", () => {
    expect(text([`a.md: ${begin}`, "$ ls -la src", "total 12", "TOKEN=abc"])).toEqual([[], [], [], ["abc"]]);
    expect(text([`if (s === "${begin}") {`, "  return true;", "}"]).slice(1)).toEqual([[], []]);
  });
  it("covers its lines with numbers, a diff's sign, quotes and headers", () => {
    expect(text([`  1  ${begin}`, `  2  ${row(0)}`, `  3  ${row(1)}`]).slice(1).every((r) => r.length === 1)).toBe(true);
    expect(text([`+${begin}`, `+${row(0)}`, `+${end}`, "+next line"])).toEqual([[], [`+${row(0)}`], ["+"], []]);
    expect(text([begin, "Proc-Type: 4,ENCRYPTED", "", row(0)])[3]).toEqual([row(0)]);
    expect(text([`"${begin}\\n"`, `"${row(0)}\\n" +`]).slice(1)[0]?.[0]).toContain(row(0));
  });
  it("knows one whose first line is out of reach by its last line, or by several full lines", () => {
    expect(startsInKey([row(0), "c2g=", end, "$ ls"])).toBe(true);
    expect(startsInKey([row(0), row(1), row(2), row(3)])).toBe(true);
    for (const lines of [[], [end], ["$ cat id", row(0), end], [row(0), row(1)], ["done", "ok", "fine"], ["9f86d081884c7d659a2feaa0c55ad0159f86d081884c7d659a2feaa0c55ad015", "8f86d081884c7d659a2feaa0c55ad0159f86d081884c7d659a2feaa0c55ad015", "7f86d081884c7d659a2feaa0c55ad0159f86d081884c7d659a2feaa0c55ad015"]]) expect(startsInKey(lines), lines.join()).toBe(false);
  });
});

it("covers passwords that some commands take without a name for them", () => {
  expect(hid("$ curl -s -u me:s3cret https://x.example")).toEqual(["s3cret"]);
  expect(hid("$ curl --user 'me:s3cret' https://x.example")).toEqual(["s3cret"]);
  expect(hid("$ mysql -u root -ps3cret shop")).toEqual(["s3cret"]);
  expect(hid("$ sshpass -p s3cret ssh me@host")).toEqual(["s3cret"]);
  expect(hid("$ docker login -u me -p s3cret registry.example")).toEqual(["s3cret"]);
  expect(hid("$ podman login registry.example --username me -p 's3cret'")).toEqual(["s3cret"]);
  expect(hid("$ redis-cli -h db -a s3cret ping")).toEqual(["s3cret"]);
  expect(hid("> set -gx API_KEY s3cret")).toEqual(["s3cret"]);
  expect(hid("setx DB_PASSWORD s3cret")).toEqual(["s3cret"]);
  for (const l of ["docker run -p 8080:80 web", "docker login -u me --password-stdin", "docker login -p $PASS", "Please set password policy first", "set -x EDITOR vim", "set -x TOKEN_URL https://a.example"]) expect(hid(l), l).toEqual([]);
  for (const s of ["$ docker run -u 1000:1000 x", "$ mkdir -parents", "$ mysql -u root -p shop", "$ curl -u me https://x.example", "$ curl -u me:$PASS x"]) expect(hid(s), s).toEqual([]);
});

it("masks a command of several lines", () => {
  expect(maskedText("TOKEN=abc \\\nnpm publish")).toMatch(/^TOKEN=█+\nnpm publish$/);
});

it("is not slowed down by long or odd lines", () => {
  const from = performance.now();
  for (const s of ["a".repeat(50_000), "a-".repeat(25_000), "token=".repeat(8000), "--a-".repeat(12_000), "://a:".repeat(10_000), "eyJ".repeat(16_000), " ".repeat(50_000), '"'.repeat(50_000), "cookie:a".repeat(6000), "bearer ".repeat(7000), "curl -u ".repeat(6000), "mysql -p".repeat(6000), "sshpass ".repeat(6000), `curl ${"-u a".repeat(12_000)}`, "docker login ".repeat(4000), `docker login ${"-p ".repeat(15_000)}`, "set -x ".repeat(7000), `set -x ${"token".repeat(9000)}`]) secretRanges(s);
  for (const s of ["a".repeat(50_000), "1".repeat(50_000), `${"+".repeat(50_000)}!`, `${"=".repeat(50_000)}!`]) coverLines(["-----BEGIN PRIVATE KEY-----", s, "x"]);
  expect(performance.now() - from).toBeLessThan(3000);
});

it("draws a covered part as blocks of the same length", () => {
  const line = "a TOKEN=abc b";
  expect(masked(line, secretRanges(line))).toBe("a TOKEN=███ b");
  expect(masked("plain", [])).toBe("plain");
});

it("a private key in a text of several lines is covered with all its lines, also one that was cut before its end", () => {
  const rows = [`MII${"aB3dE5gH".repeat(7)}`, "Zx9Yw8Vu".repeat(8)], of = (word: string) => `-----${word} RSA PRIVATE ${"KEY"}-----`;
  for (const lines of [[of("BEGIN"), ...rows, of("END")], [of("BEGIN"), ...rows]]) {
    const said = maskedText(["Cannot read this key:", ...lines, "Exit code: 1"].join("\n"));
    for (const row of rows) expect(said).not.toContain(row.slice(0, 12));
    expect(said).toMatch(/^Cannot read this key:\n/);
    expect(said).toMatch(/\nExit code: 1$/);
    expect(said.split("\n")).toHaveLength(lines.length + 2);
  }
});
