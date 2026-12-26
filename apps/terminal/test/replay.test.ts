import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { EVENTS_MAX, readCast, writeCast } from "../src/replay/cast";
import { covered } from "../src/replay/cover";
import { Player } from "../src/replay/player";
import { dataKey, dropKept, KEPT_MAX, KEPT_SIZE, keep, LIST_KEY, listKept, type Meta, renameKept } from "../src/replay/kept";
import { Recorder, SIZE_MAX, TIME_MAX } from "../src/replay/record";
import { drawScreen } from "../src/replay/snapshot";
import { cleaned, type Event } from "../src/replay/stream";
import { commandAt, countAt, nextCommand, timeline } from "../src/replay/timeline";
import { clock, coveredWords, fileName, spoken } from "../src/replay/words";

const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const o = (...parts: string[]): Event[] => parts.map((p, i) => [i / 10, "o", p]);
const all = (e: readonly Event[]) => e.filter((x) => x[1] === "o").map((x) => x[2]).join("");
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const cut = (s: string, n = 1) => s.match(new RegExp(`[\\s\\S]{1,${n}}`, "g")) ?? [];
const cover = async (events: Event[], cols = 80, rows = 24) => covered(cleaned(events), cols, rows);
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe("only what draws gets through", () => {
  it("drops the clipboard, titles, links, bells, notifications, questions and mouse modes, wherever the output is cut", () => {
    const bad = "a\x1b]52;c;aGk=\x07b\x1b]0;title\x1b\\c\x1b]8;;https://x.test\x07link\x1b]8;;\x07\x07\x1b]9;note\x07\x1b]777;notify;a;b\x07\x1b[6n\x1b[c\x1b[>0c\x1b[14t\x1b[>q\x1b[?1000h\x1b[?1049;2004h\x1bP+q544e\x1b\\\x1b_Gx\x1b\\\x1bZd\x9d52;c;eA==\x9c\x9b6ne";
    const want = "abclink\x1b[?1049hde";
    for (const n of [1, 2, 3, 7, 500]) expect(all(cleaned(o(...cut(bad, n))))).toBe(want);
  });
  it("keeps colours, moves and erasing, and holds numbers down", () => {
    expect(all(cleaned(o("\x1b[1;38:2::1:2:3mx\x1b[2J\x1b[H\x1b[99999999b\x1b(0\x1b7\x1b8")))).toBe("\x1b[1;38:2::1:2:3mx\x1b[2J\x1b[H\x1b[9999b\x1b(0\x1b7\x1b8");
  });
  it("marks where a command starts, with the words the shell told, and not those it was asked to leave out", () => {
    const e = cleaned([[1, "o", `$ \x1b]7771;cmd;${b64("npm test")}\x07\x1b]133;C\x07ok\r\n\x1b]133;D;0\x07`], [2, "o", `\x1b]7771;cmd;${b64(" secret")}\x07\x1b]7771;nokeep\x07\x1b]133;C\x07`]]);
    expect(e).toEqual([[1, "o", "$ "], [1, "m", "npm test"], [1, "o", "ok\r\n"], [2, "m", ""]]);
  });
});

describe("covering", () => {
  it("covers a value cut between chunks and between colours, whatever the cut", async () => {
    const text = `$ echo hi\r\nAPI_TOKEN=\x1b[32m${TOKEN.slice(0, 9)}\x1b[1m${TOKEN.slice(9)}\x1b[0m\r\nfine\r\n`;
    for (const n of [1, 2, 5, 13, 999]) {
      const r = await cover(o(...cut(text, n)));
      expect(plain(all(r.events))).toBe(`$ echo hi\r\nAPI_TOKEN=${"█".repeat(TOKEN.length)}\r\nfine\r\n`);
      expect(all(r.events)).toContain("\x1b[32m");
      expect(r.count).toBe(1);
    }
  });
  it("covers a value typed key by key that the shell draws again with every key", async () => {
    // As zsh with highlighting does: each key goes back over the word and draws it once more.
    const word = `TOKEN=${TOKEN}`;
    const keys = [...word].map((_, i) => `${"\b".repeat(i)}\x1b[36m${word.slice(0, i + 1)}\x1b[39m`);
    const r = await cover(o("$ export ", ...keys, "\r\n"));
    expect(plain(all(r.events))).not.toMatch(/ghp_|abcd|=[a-z]/);
    expect(r.count).toBe(1);
  });
  it("covers a key without a name that only tells what it is once it is long enough", async () => {
    const keys = [...TOKEN].map((_, i) => `${"\b".repeat(i)}${TOKEN.slice(0, i + 1)}`);
    expect(all((await cover(o("$ echo ", ...keys, "\r\n"))).events)).not.toMatch(/ghp_|abcd/);
  });
  it("covers a value the terminal wrapped, one placed by the cursor, and the same value printed bare", async () => {
    const wrapped = await cover(o(`TOKEN=${TOKEN}`, "\r\n"), 20, 5);
    expect(all(wrapped.events)).toBe(`TOKEN=${"█".repeat(TOKEN.length)}\r\n`);
    const placed = await cover(o("\x1b[?1049h\x1b[2;7H", "hunter2abc", "\x1b[2;1HTOKEN="));
    expect(all(placed.events)).not.toContain("hunter2abc");
    const bare = await cover(o("DB_PASSWORD=corr3cthorse\r\n", "$ echo $DB_PASSWORD\r\ncorr3ct", "horse\r\n"));
    expect(all(bare.events)).not.toMatch(/corr|horse/);
    expect(bare.count).toBe(1);
  });
  it("covers a whole private key, once, and nothing after it", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => `${String(i)}Ab9`.repeat(16));
    const text = `$ cat id\r\n-----BEGIN RSA PRIVATE KEY-----\r\n${rows.join("\r\n")}\r\n-----END RSA PRIVATE KEY-----\r\nafter it\r\n`;
    const r = await cover(o(...cut(text, 11)));
    for (const k of rows) expect(all(r.events)).not.toContain(k.slice(0, 12));
    expect(all(r.events)).toContain("after it");
    expect(r.count).toBe(1);
  });
  it("covers the words of a command too, and leaves an ordinary recording as it is", async () => {
    const r = await covered([[0, "m", `curl -H "Authorization: Bearer ${TOKEN}" x.test`]], 80, 24);
    expect(r.events[0]?.[2]).not.toContain("ghp_");
    const e = cleaned(o("$ git status\r\nOn branch main\r\n", "\x1b[31mmodified: src/key.ts\x1b[0m\r\n", "日本語 ok\r\n"));
    expect(await covered(e, 80, 24)).toEqual({ events: e, count: 0 });
  });
  it("reads a long recording in good time", async () => {
    const line = "\x1b[32mPASS\x1b[0m src/components/checkout/total.test.ts (12 tests) 34 ms\r\n";
    const e: Event[] = Array.from({ length: 6000 }, (_, i) => [i / 100, "o", `${i} ${line}`.repeat(9)]);
    const at = Date.now();
    await covered(e, 120, 40);
    expect(Date.now() - at).toBeLessThan(15_000);
  });
});

describe("a key in pieces", () => {
  const KEY = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  const shown = async (text: string) => all((await covered(cleaned([[0, "o", text]]), 80, 24)).events);
  it("is covered on every line it was broken over", async () => {
    expect(await shown(`key ${KEY.slice(0, 20)}\r\n${KEY.slice(20)}\r\ndone\r\n`)).toBe(`key ${"█".repeat(20)}\r\n${"█".repeat(20)}\r\ndone\r\n`);
    expect(await shown(`TOKEN=${KEY.slice(0, 26)}\r\n${KEY.slice(26)}\r\n$ ls\r\n`)).toBe(`TOKEN=${"█".repeat(26)}\r\n${"█".repeat(14)}\r\n$ ls\r\n`);
    expect(await shown(`${KEY.slice(0, 12)}\r\n${KEY.slice(12, 24)}\r\n${KEY.slice(24, 34)}\r\n${KEY.slice(34)}\r\n`)).not.toMatch(/[a-z0-9]{3}/);
  });
  it("is covered where a command holds its halves and the key shows elsewhere", async () => {
    const out = await shown(`$ printf "${KEY.slice(0, 20)}"; echo ${KEY.slice(20)}\r\n${KEY}\r\n`);
    expect(await shown(`$ printf '${KEY.slice(0, 20)}\\n${KEY.slice(20)}'\r\n${KEY}\r\n`)).not.toMatch(/ghp_|qrst/);
    expect(out).toBe(`$ printf "${"█".repeat(20)}"; echo ${"█".repeat(20)}\r\n${"█".repeat(40)}\r\n`);
  });
  it("leaves the plain lines after a secret, and words that only begin like a key", async () => {
    const text = "password: \r\nnotes\r\nghp_docs\r\nREADME.md\r\nsk-learn-examples\r\npackage.json\r\n";
    expect(await shown(text)).toBe(text);
    expect(await shown("SMTP_PASS=mailpw99\r\nPORT_NUMBER=8080\r\n")).toContain("PORT_NUMBER=8080");
    expect(await shown("PASSWORD=hunter2secret\r\nbuild\r\nnode_modules\r\n")).toContain("build\r\nnode_modules");
  });
});

describe("a recording as it is made", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  it("has the screen first, output with times, sizes, and letters cut in two", () => {
    let now = 1000;
    const r = new Recorder(80, 24, () => now, () => {});
    const e = bytes("é");
    r.output(bytes("a")); now += 5; r.output(e.slice(0, 1)); now += 500; r.output(e.slice(1)); r.resize(100, 30); now += 100; r.wipe();
    r.first("screen");
    const raw = r.stop("stopped");
    expect(raw.events).toEqual([[0, "o", "screen"], [0, "o", "a"], [0.505, "o", "é"], [0.505, "r", "100x30"], [0.605, "o", "\x1bc"]]);
    expect(raw.ms).toBe(605);
    r.output(bytes("later"));
    expect(r.stop("ended")).toBe(raw);
  });
  it("stops by itself at its limits and says which", () => {
    let now = 0;
    const said: string[] = [];
    const a = new Recorder(80, 24, () => now, (w) => said.push(w));
    now = TIME_MAX; a.output(bytes("x")); a.output(bytes("x"));
    const b = new Recorder(80, 24, () => 0, (w) => said.push(w)), piece = bytes("x".repeat(1_000_000));
    for (let i = 0; i <= SIZE_MAX / 1_000_000; i++) b.output(piece);
    expect(said).toEqual(["time", "size"]);
    expect(all(b.stop("stopped").events)).toHaveLength(SIZE_MAX);
    expect(b.stop("stopped").why).toBe("size");
  });
  it("lists a command once when the host sends the whole session again", () => {
    const r = new Recorder(80, 24, () => 0, () => {});
    const run = (name: string) => `\x1b]7771;cmd;${btoa(name)}\x07\x1b]133;C\x07out of ${name}\r\n`;
    r.output(bytes(run("one"))); r.wipe(); r.output(bytes(run("one"))); r.output(bytes(run("two")));
    const events = cleaned(r.stop("stopped").events);
    expect(events.filter((e) => e[1] === "m").map((e) => e[2])).toEqual(["one", "two"]);
    expect(all(events.filter((e) => e[1] === "o")).split("out of one")).toHaveLength(3);
  });
  it("draws the screen as it stood: colours, wrapped rows, wide letters, the cursor, a full-screen program", async () => {
    const write = (t: Terminal, s: string) => new Promise<void>((r) => t.write(s, r));
    const make = () => new Terminal({ cols: 20, rows: 6, allowProposedApi: true });
    const rows = (t: Terminal) => Array.from({ length: 6 }, (_, y) => t.buffer.active.getLine(t.buffer.active.baseY + y)?.translateToString(true));
    for (const s of ["one\r\ntwo\r\n\x1b[1;31mred\x1b[0m \x1b[48;5;200mpink\x1b[0m \x1b[38;2;1;2;3mrgb\x1b[0m\r\n", `${"long ".repeat(9)}end\r\n$ `, "1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n7\r\n日本 x\x1b[3;4H", "under\x1b[?1049h\x1b[2;5Hvim\x1b[6;1H-- INSERT --\x1b[1;3H", ""]) {
      const a = make(), b = make();
      await write(a, s); await write(b, drawScreen(a));
      expect(rows(b)).toEqual(rows(a));
      expect([b.buffer.active.type, b.buffer.active.cursorX, b.buffer.active.cursorY]).toEqual([a.buffer.active.type, a.buffer.active.cursorX, a.buffer.active.cursorY]);
      for (let x = 0; x < 20; x++) { const p = a.buffer.active.getLine(2)?.getCell(x), q = b.buffer.active.getLine(2)?.getCell(x); if (p?.getChars()) expect([q?.getFgColor(), q?.getBgColor(), q?.isBold()]).toEqual([p.getFgColor(), p.getBgColor(), p.isBold()]); }
    }
  });
});

describe("a file", () => {
  const head = '{"version":2,"width":80,"height":24}';
  const why = (text: string) => { const r = readCast(text); return r.ok ? "" : r.error; };
  it("comes back as it was saved", () => {
    const cast = { cols: 80, rows: 24, length: 3, title: "Shop", at: 1_700_000_000_000, events: [[0, "o", "a\r\n"], [1, "m", "npm test"], [1.5, "r", "100x30"], [2, "o", "\x1b[31mb"]] as Event[] };
    const text = writeCast(cast);
    expect(text.split("\n").slice(0, 2)).toEqual(['{"version":2,"width":80,"height":24,"timestamp":1700000000,"duration":3,"title":"Shop","env":{"TERM":"xterm-256color"}}', '[0,"o","a\\r\\n"]']);
    expect(readCast(text)).toEqual({ ok: true, missed: 0, cast });
  });
  it("says in plain words why it can't be played", () => {
    expect(why("")).toBe("This file is empty.");
    expect(why("hello")).toContain("not a terminal recording");
    expect(why("[1,2]")).toContain("not a terminal recording");
    expect(why('{"version":1,\n"width":80,"stdout":[]}')).toContain("older format");
    expect(why('{"version":3,"term":{}}\n')).toContain("newer format");
    expect(why('{"version":2,"width":99999,"height":24}\n[0,"o","x"]')).toContain("how large");
    expect(why(`${head}\n[0,"o"\n[1`)).toContain("damaged");
    expect(why(head)).toContain("nothing in this recording");
    expect(why(`${head}\n[0,"i","password"]`)).toContain("nothing in this recording");
    expect(why(`${head}\n[99999999,"o","x"]`)).toContain("too long");
    expect(why(`${head}\n${'[0,"o","x"]\n'.repeat(EVENTS_MAX + 1)}`)).toContain("too many");
  });
  it("leaves out odd lines, what was typed and what does more than draw, and never runs time back", () => {
    const r = readCast(`${head}\n[2,"o","a\\u001b]52;c;eA==\\u0007"]\n[1,"o","b"]\n[1,"i","hunter2"]\n[null,"o","x"]\n[-1,"o","x"]\n["1","o","x"]\n[3,"r","9x99999"]\n[3,"o",5]\n[4,"o","c`);
    expect(r).toMatchObject({ ok: true, missed: 6, cast: { length: 3, events: [[2, "o", "a"], [2, "o", "b"]] } });
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });
});

it("shortens long waits, and finds the command before and after", () => {
  const e: Event[] = [[0, "o", "a"], [1, "m", "one"], [1, "o", "b"], [61, "m", "two"], [62, "o", "c"]];
  const t = timeline(e, 100, true);
  expect([...t.times]).toEqual([0, 1, 1, 3, 4]);
  expect([t.length, t.skipped]).toEqual([6, 94]);
  expect(t.commands.map((c) => [c.name, c.at])).toEqual([["one", 1], ["two", 3]]);
  expect([...timeline(e, 100, false).times]).toEqual([0, 1, 1, 61, 62]);
  expect([countAt(t, 0), countAt(t, 1), countAt(t, 2.9), countAt(t, 9)]).toEqual([1, 3, 3, 5]);
  expect([commandAt(t, 1), commandAt(t, 2), commandAt(t, 5)]).toEqual([-1, 0, 1]);
  expect(nextCommand(t, 1, 0, 1)?.name).toBe("one");
  expect(nextCommand(t, 4, 3, -1)?.name).toBe("one");
  expect(nextCommand(t, 5, 5, -1)?.name).toBe("two");
  expect(nextCommand(t, 5, 5, 1)).toBeNull();
});

it("keeps a few small recordings, each on the list as it is now, and never writes over a list it can't read", async () => {
  const kv = new Map<string, unknown>();
  const store = { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } };
  const m = (n: number): Meta => ({ id: `rabcd${n}`, name: `R${n}`, at: n, length: 1, size: 10, covered: 0, theme: "" });
  for (let i = 0; i < KEPT_MAX; i++) await keep(store, m(i), "x");
  await expect(keep(store, m(9), "x")).rejects.toThrow("up to 5");
  expect(kv.has(dataKey("rabcd9"))).toBe(false);
  await expect(keep(store, m(1), "x".repeat(KEPT_SIZE + 1))).rejects.toThrow("200 KB");
  await renameKept(store, "rabcd2", "Two"); await dropKept(store, "rabcd0");
  expect((await listKept(store)).map((x) => x.name)).toEqual(["R4", "R3", "Two", "R1"]);
  expect(kv.has(dataKey("rabcd0"))).toBe(false);
  kv.set(LIST_KEY, "odd");
  await expect(keep(store, m(8), "x")).rejects.toThrow("could not be read");
  expect(kv.get(LIST_KEY)).toBe("odd");
  expect(kv.has(dataKey("rabcd8"))).toBe(false);
});

it("says time, and what was covered", () => {
  expect([clock(7.9), clock(750), clock(3725)]).toEqual(["0:07", "12:30", "1:02:05"]);
  expect([spoken(0), spoken(65), spoken(3600)]).toEqual(["0 seconds", "1 minute 5 seconds", "1 hour"]);
  expect(coveredWords(2)).toBe("2 values that look like secrets are covered. This check can miss some, so look through the recording before you share it.");
  expect(fileName("~/shop: npm test", new Date(2026, 11, 26, 9, 5).getTime())).toBe("shop-npm-test-20261226-0905.cast");
});

describe("the player", () => {
  const run = async (events: Event[], length: number) => {
    const term = new Terminal({ cols: 80, rows: 5, allowProposedApi: true });
    let now = 0, next: (() => void) | null = null;
    const held: boolean[] = [];
    const p = new Player(term, events, { cols: 20, rows: 5 }, timeline(events, length, false), { changed: () => {}, hold: (on) => held.push(on) }, { now: () => now, frame: (fn) => { next = fn; return 1; }, cancel: () => { next = null; } });
    const settle = () => new Promise<void>((r) => { const wait = () => (p.busy ? setTimeout(wait, 1) : r()); wait(); });
    const pass = async (ms: number) => { for (let t = 0; t < ms; t += 100) { now += 100; const fn = next; next = null; fn?.(); await settle(); } };
    const screen = () => Array.from({ length: term.rows }, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)?.translateToString(true)).join("|").replace(/\|+$/, "");
    await settle();
    return { p, term, pass, settle, screen, held };
  };
  it("plays at its speed, stops at the end, and starts over from there", async () => {
    const { p, pass, screen } = await run([[0, "o", "a"], [1, "o", "b"], [2, "o", "c"]], 3);
    expect(screen()).toBe("a");
    p.play(); await pass(1100); expect(screen()).toBe("ab");
    p.speed = 4; await pass(600); expect([screen(), p.playing, p.at]).toEqual(["abc", false, 3]);
    p.play(); expect(p.at).toBe(0); await pass(100); expect(screen()).toBe("a");
    p.dispose();
  });
  it("goes back and forth, through a new size, always to the last place asked for", async () => {
    const e: Event[] = [[0, "o", "\x1b[31mone\r\n"], [1, "r", "30x4"], [1, "m", "two"], [1, "o", "two\r\n"], [2, "o", "\x1b[2J\x1b[Hthree"]];
    const { p, term, settle, screen } = await run(e, 3);
    p.seek(3); p.seek(0.5); p.seek(1.5); await settle();
    expect([screen(), term.cols, term.rows]).toEqual(["one|two", 30, 4]);
    p.seek(0); await settle(); expect([screen(), term.cols, term.rows]).toEqual(["one", 20, 5]);
    const c = timeline(e, 3, false).commands[0];
    if (c) p.seekTo(c);
    await settle(); expect([screen(), p.at]).toEqual(["one", 1]);
  });
  it("keeps the picture while a long stretch is drawn", async () => {
    const { p, settle, held, screen } = await run([[0, "o", "a\r\n"], [1, "o", "line\r\n".repeat(60_000)], [2, "o", "end"]], 3);
    p.seek(3); await settle();
    expect(held).toEqual([true, false]);
    expect(screen()).toContain("end");
  });
});
