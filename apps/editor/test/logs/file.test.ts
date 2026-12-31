import { describe, expect, it } from "vitest";
import { BLOCK, LogFile, looksBinary, type Source } from "../../src/logs/file";
import { ERROR, INFO, WARNING } from "../../src/logs/parse";
import { readQuery } from "../../src/logs/query";
import { type Filter, LogRows, NO_FILTER } from "../../src/logs/store";
import { clockWords, kindsIn, stretchWords, timelineOf } from "../../src/logs/timeline";
import { JAVA, NGINX_ACCESS, SYSLOG, TOMCAT } from "./samples";

const bytes = (s: string) => new TextEncoder().encode(s);
class Disk implements Source {
  reads = 0; mtime = Date.UTC(2026, 11, 24, 15);
  constructor(public data: Uint8Array) {}
  async read(at: number, n: number) { this.reads++; return this.data.slice(at, at + n); }
  async stat() { return { size: this.data.length, mtime: this.mtime }; }
  async pause() { await new Promise((r) => setTimeout(r, 0)); }
  now() { return performance.now(); }
  add(s: string) { const b = bytes(s), next = new Uint8Array(this.data.length + b.length); next.set(this.data); next.set(b, this.data.length); this.data = next; this.mtime += 1000; }
}
const open = async (text: string | Uint8Array) => { const disk = new Disk(typeof text === "string" ? bytes(text) : text), file = new LogFile(disk, () => {}); await file.open(); return { disk, file }; };
const ids = (f: LogFile) => Array.from({ length: f.rows.length }, (_, r) => f.rows.id(r));
const lines = (f: LogFile) => ids(f).map((id) => f.show(id)?.line);
const only = (f: LogFile, part: Partial<Filter>) => { f.setRows(new LogRows(f.store, { ...NO_FILTER, ...part })); };
const look = async (f: LogFile, words: string) => { const asked = readQuery(words); if (!asked || !("query" in asked)) throw new Error("no query"); f.search(asked.query); only(f, { hits: true }); for (let i = 0; i < 200 && f.searching; i++) await new Promise((r) => setTimeout(r, 5)); };
/** A long log: an entry a second, an error with a trace every 50, one kind that starts late. */
const long = (n: number, from = Date.UTC(2026, 11, 24, 8)) => {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const t = new Date(from + i * 1000).toISOString();
    if (i % 50 === 49) out.push(`${t} ERROR [exec-${i % 9}] c.a.Orders - Payment for order ${i} failed`, "java.io.IOException: no route", `\tat com.acme.Orders.pay(Orders.java:${40 + (i % 3)})`);
    else out.push(`${t} INFO [exec-${i % 9}] c.a.Orders - Order ${i} listed for Zoë from ${i % 255}.0.0.1`);
  }
  return `${out.join("\n")}\n`;
};

describe("reading a log", () => {
  it("a trace folds under the line it belongs to, and like errors are one kind", async () => {
    const { file } = await open(JAVA);
    expect(file.phase).toBe("ready");
    expect(ids(file).map((id) => [file.store.level(id), file.store.more(id)])).toEqual([[INFO, 0], [ERROR, 7], [WARNING, 0], [ERROR, 5], [1, 0]]);
    const errors = file.store.kinds.filter((k) => k.level === ERROR);
    expect(errors.length).toBe(1);
    expect(errors[0]).toMatchObject({ count: 2, words: "Payment for order … failed after … ms", from: "SocketTimeoutException in PaymentClient.charge" });
    expect([errors[0]?.first, errors[0]?.last].map((id) => clockWords(file.store.time(id ?? 0)))).toEqual(["14:02:11", "14:02:15"]);
    expect((await file.text(errors[0]?.first ?? 0)).text.split("\n").length).toBe(8);
  });
  it("Tomcat: what a program printed in between stays a line of its own", async () => {
    const { file } = await open(TOMCAT);
    expect(lines(file).map((l) => l?.slice(0, 7))).toEqual(["24-Dec-", "24-Dec-", "24-Dec-", "printed", "24-Dec-"]);
    expect(file.store.kinds.find((k) => k.level === ERROR)?.from).toBe("NullPointerException in CartServlet.doGet");
    expect(clockWords(file.store.time(ids(file)[3] ?? 0))).toBe("09:12:40");
  });
  it("requests and syslog", async () => {
    const web = (await open(NGINX_ACCESS.join("\n"))).file;
    expect(web.store.kinds.map((k) => k.words).sort()).toEqual(["404 GET /favicon.ico", "502 GET /api/orders/…/items"]);
    const sys = (await open(SYSLOG.join("\n"))).file;
    expect(ids(sys).map((id) => clockWords(sys.store.time(id)))).toEqual(["14:02:11", "14:02:12", "14:02:13"]);
    expect(new Date(sys.store.from * 1000).getUTCFullYear()).toBe(2026);
  });
  it("java.util.logging: two lines, one entry", async () => {
    const { file } = await open("Dec 24, 2026 2:02:11 PM a.b.C start\nSEVERE: Port 8080 is taken\nDec 24, 2026 2:02:12 PM a.b.C stop\nINFO: Stopped\n");
    expect(ids(file).map((id) => [file.show(id)?.message, file.store.level(id)])).toEqual([["Port 8080 is taken", ERROR], ["Stopped", INFO]]);
  });
  it("text that is no log reads as its lines", async () => {
    const { file } = await open("one\n  two\n\nthree");
    expect(lines(file)).toEqual(["one", "  two", "", "three"]);
    expect(file.store.kinds.length).toBe(0);
  });
  it("many pieces give the same entries as the text itself, in order, with their own places", async () => {
    const text = long(70_000), { file, disk } = await open(text);
    expect(disk.data.length).toBeGreaterThan(BLOCK * 2);
    expect(file.store.size).toBe(70_000);
    expect(file.store.levels).toEqual([0, 0, 68_600, 0, 1_400]);
    expect(file.start).toBe(0);
    const all = bytes(text), dec = new TextDecoder();
    for (const row of [0, 1, 49, 12_345, 34_999, 69_998, 69_999]) {
      const id = file.rows.id(row);
      expect(dec.decode(all.subarray(file.store.offset(id), file.store.endOf(id)))).toContain(row % 50 === 49 ? `order ${row} failed\njava.io` : `Order ${row} listed`);
      expect(file.store.time(id)).toBe(Date.UTC(2026, 11, 24, 8) / 1000 + row);
      expect(file.store.entryAt(file.store.offset(id) + 5)).toBe(id);
    }
    expect(file.store.lineOf(file.rows.id(50))).toBe(53);
    expect(file.store.kinds.map((k) => k.count)).toEqual([1_400]);
  });
  it("an entry over the edge of two pieces stays whole", async () => {
    const trace = `2026-12-24T10:00:00Z ERROR big\n${Array.from({ length: 4000 }, (_, i) => `\tat com.acme.deep.Level${i}.call(Level${i}.java:${i})`).join("\n")}\n`;
    const { file } = await open(`2026-12-24T09:00:00Z INFO first\n${trace}${long(5000)}`);
    expect(file.store.more(file.rows.id(1))).toBe(4000);
    expect(file.store.size).toBe(5002);
  });
  it("a file of one endless line, zeros left by a crash, and what is not text", async () => {
    const { file } = await open("x".repeat(BLOCK + 500_000));
    expect(file.phase).toBe("ready");
    expect(file.store.size).toBeGreaterThan(0);
    expect(looksBinary(new Uint8Array(5000))).toBe(true);
    const zeros = new Uint8Array(100_000); zeros.set(bytes(long(900)), 0);
    expect(looksBinary(bytes(long(900)))).toBe(false);
    expect((await open("")).file.phase).toBe("empty");
    expect((await open(new Uint8Array(9000))).file.phase).toBe("binary");
  });
});

describe("what shows", () => {
  it("levels, a stretch of time, one kind", async () => {
    const { file } = await open(long(20_000)), t0 = Date.UTC(2026, 11, 24, 8) / 1000;
    only(file, { levels: [false, false, false, false, true] });
    expect(file.rows.length).toBe(400);
    only(file, { from: t0 + 100, to: t0 + 199 });
    expect([file.rows.length, file.store.time(file.rows.id(0)) - t0]).toEqual([100, 100]);
    only(file, { kind: 0 });
    expect(file.rows.length).toBe(400);
    const id = file.rows.id(7);
    expect(file.rows.row(id)).toBe(7);
    only(file, {});
    expect(file.rows.id(file.rows.row(id))).toBe(id);
  });
  it("words, with letters beyond plain ones too, a pattern, and a pattern that would not end", async () => {
    const { file } = await open(long(30_000));
    await look(file, "order 12349 FAILED");
    expect([file.rows.length, file.hits]).toEqual([1, 1]);
    await look(file, "zoë");
    expect(file.hits).toBe(29_400);
    await look(file, "/orders\\.java:41/");
    expect(file.hits).toBe(200);
    expect(ids(file).every((id, i, a) => i === 0 || id > (a[i - 1] ?? 0))).toBe(true);
    expect(readQuery("/(a+)+$/")).toHaveProperty("problem");
    expect(readQuery("/(oops/")).toHaveProperty("problem");
    expect(readQuery(" ")).toBeNull();
    const plain = (await open(long(3000).replaceAll("Zoë", "Zoe"))).file;
    await look(plain, "order 2");
    expect(plain.hits).toBe([...Array(3000).keys()].filter((i) => String(i).startsWith("2")).length);
  });
  it("the timeline adds up, and its bars are of a length people count in", async () => {
    const { file } = await open(long(9000)), line = timelineOf(file.store, 120);
    expect(line?.step).toBe(120);
    expect(line?.all.reduce((a, b) => a + b, 0)).toBe(9000);
    expect(line?.errors.reduce((a, b) => a + b, 0)).toBe(180);
    const [kind] = kindsIn(file.store, 0, 0, 24), from = file.store.from;
    expect([kind?.count, kind?.when.reduce((a, b) => a + b, 0)]).toEqual([180, 180]);
    expect(kindsIn(file.store, from, from + 99, 24).map((k) => k.count)).toEqual([2]);
    expect(kindsIn(file.store, from, from + 9, 24)).toEqual([]);
    expect(timelineOf((await open("one\ntwo")).file.store, 120)).toBeNull();
    const t = Date.UTC(2026, 11, 24, 14, 2) / 1000;
    expect(stretchWords(t, t + 299, false)).toBe("14:02:00 to 14:06:59");
    expect(stretchWords(t, t + 86400 * 2, true)).toBe("24 Dec, 14:02 to 26 Dec, 14:02");
  });
});

describe("a file that goes on", () => {
  it("takes in new lines, a trace that arrives later, and half a line", async () => {
    const { file, disk } = await open(long(100));
    disk.add("2026-12-24T09:00:00Z ERROR [x] a.B - Disk is ");
    expect(await file.poll()).toBe("grew");
    disk.add("full\n");
    await file.poll();
    disk.add("java.io.IOException: No space left on device\n\tat a.B.write(B.java:9)\n2026-12-24T09:00:01Z INFO done\n");
    await file.poll();
    expect(file.store.size).toBe(102);
    const id = file.store.next - 2;
    expect([file.show(id)?.message, file.store.more(id), file.store.kinds.filter((k) => k.count).map((k) => k.words)]).toEqual(["Disk is full", 2, ["Payment for order … failed", "Disk is full"]]);
    expect(await file.poll()).toBe("same");
  });
  it("keeps a filter and a search going over new lines", async () => {
    const { file, disk } = await open(long(100));
    only(file, { levels: [false, false, false, false, true] });
    disk.add("2026-12-24T09:00:00Z ERROR new\n");
    await file.poll();
    expect(file.rows.length).toBe(3);
    await look(file, "new one");
    expect(file.rows.length).toBe(0);
    disk.add("2026-12-24T09:00:00Z INFO a new one\n2026-12-24T09:00:00Z INFO other\n");
    await file.poll();
    await new Promise((r) => setTimeout(r, 20));
    expect(file.rows.length).toBe(1);
  });
  it("says when the file started over, by being shorter or by being another one", async () => {
    const { file, disk } = await open(long(100));
    disk.data = bytes("2026-12-24T09:00:00Z INFO fresh\n"); disk.mtime++;
    expect(await file.poll()).toBe("over");
    expect([file.store.size, file.startedOver > 0]).toEqual([1, true]);
    disk.data = bytes(long(300, Date.UTC(2026, 11, 25))); disk.mtime++;
    expect(await file.poll()).toBe("over");
    expect(file.store.size).toBe(300);
    disk.data = new Uint8Array(0); disk.mtime++;
    await file.poll();
    expect(file.phase).toBe("empty");
    disk.add("2026-12-24T09:00:00Z INFO back\n");
    await file.poll();
    expect(file.store.size).toBe(1);
  });
});

describe("a search that cannot read a part of the file", () => {
  it("says that it is not finished, and finds the rest when it is asked again", async () => {
    const line = (i: number) => `2026-12-24 15:00:00 INFO ${i === 3 ? "needle" : "straw"} ${"x".repeat(200)} ${i}\n`;
    const { disk, file } = await open(Array.from({ length: 60_000 }, (_, i) => line(i)).join(""));
    for (let i = 0; i < 400 && file.phase !== "ready"; i++) await new Promise((r) => setTimeout(r, 5));
    const read = disk.read.bind(disk);
    disk.read = async () => { throw new Error("the disk is away"); };
    await look(file, "needle");
    expect([file.hits, file.searching, file.unfinished]).toEqual([0, false, true]);
    disk.read = read;
    await look(file, "needle");
    expect([file.hits, file.searching, file.unfinished]).toEqual([1, false, false]);
  });
});
