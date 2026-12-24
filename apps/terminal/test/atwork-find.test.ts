import { describe, expect, it } from "vitest";
import { countWords, findInRows, findInText, HITS_MAX, phrase, rowsOf, shownLine, type Going, type Hit, type Rows } from "../src/atwork/find";
import { againOf, stopFirst } from "../src/atwork/acts";
import { works } from "../src/atwork/Overview";
import type { LiveSession } from "../src/live";
import type { SessionView } from "../src/sessions";

/** Rows as xterm has them; one that starts with ">" goes on from the row before. */
const rows = (lines: string[]): Rows => ({ length: lines.length, getLine: (i) => { const l = lines[i]; return l === undefined ? undefined : { isWrapped: l.startsWith(">"), translateToString: (trim) => { const t = l.replace(/^>/, ""); return trim ? t.trimEnd() : t; } }; } });
const going = (): Going => ({ stopped: false, ends: [] });
const text = (h: Hit) => `${h.shown.before}[${h.shown.words}]${h.shown.rest}`;

describe("a line with the words in it", () => {
  it("is found whatever its case and cut around them", () => {
    expect(shownLine("  src/a.ts: Error TS2322\t", phrase(" error "))).toEqual({ before: "src/a.ts: ", words: "Error", rest: " TS2322" });
    expect(shownLine("nothing", "error")).toBeNull();
    expect(shownLine("nothing", "")).toBeNull();
    const far = shownLine(`${"x".repeat(300)}error${"y".repeat(300)}`, "error");
    expect(far?.before).toBe(`…${"x".repeat(32)}`);
    expect(far?.rest.endsWith("y…")).toBe(true);
    expect((far?.rest.length ?? 0) < 220).toBe(true);
  });
  it("is shown without a mark where a letter changes its length", () => expect(shownLine("İİ error", "error")).toEqual({ before: "", words: "", rest: "İİ error" }));
});

describe("in a terminal", () => {
  it("newest first, with a line that went over several rows as one", async () => {
    const b = rows(["error one", "ok", "a long er", ">ror here", "error one", ""]);
    const r = await findInRows(b, "error", null, going());
    expect(r.hits.map((h) => [text(h), h.row, h.after])).toEqual([["[error] one", 4, 0], ["a long [error] here", 2, 0], ["[error] one", 0, 1]]);
    expect(r.more).toBe(false);
  });
  it("keeps the newest and says there are more", async () => {
    const r = await findInRows(rows(Array.from({ length: 300 }, (_, i) => `error ${i}`)), "error", null, going());
    expect(r.hits).toHaveLength(HITS_MAX);
    expect(r.hits[0]?.line).toBe("error 299");
    expect(r.more).toBe(true);
    expect(countWords([r, { hits: [], more: false }])).toBe("100+ lines in 1 session");
  });
  it("never finds, or shows, what is covered on screen", async () => {
    const cover = (l: string) => l.replace(/hunter2/, "•••••••");
    expect((await findInRows(rows(["password=hunter2"]), "hunter2", cover, going())).hits).toEqual([]);
    expect((await findInRows(rows(["password=hunter2"]), "password", cover, going())).hits.map(text)).toEqual(["[password]=•••••••"]);
  });
  it("stops when it is told to", async () => {
    const g = going(); g.stopped = true;
    const slow: Rows = { length: 1e6, getLine: () => { const t = Date.now(); while (Date.now() - t < 2) { /* a slow row */ } return { isWrapped: false, translateToString: () => "error" }; } };
    expect((await findInRows(slow, "error", null, g)).hits.length).toBeLessThan(20);
  });
});

it("in the host's text, where a progress bar is what it was at the end", async () => {
  const r = await findInText("10%\r50%\r100% error\r\nplain\nerror\n", "error", null, going());
  expect(r.hits.map((h) => [text(h), h.row])).toEqual([["[error]", null], ["100% [error]", null]]);
});

describe("finding a line again", () => {
  const hit = (line: string, row: number | null, after = 0): Hit => ({ line, row, after, shown: { before: "", words: "", rest: line } });
  const b = rows(["same", "other", "same", "wide", ">r", "same"]);
  it("where it was, if it still reads the same", () => expect(rowsOf(b, hit("same", 2), 2)?.first).toBe(2));
  it("else by its words, counted from the end", () => {
    expect(rowsOf(b, hit("same", 9, 1), 1)?.first).toBe(2);
    expect(rowsOf(b, hit("wider", null), null)).toMatchObject({ first: 3, last: 4 });
    // Some of the same lines are gone: the nearest one that is left.
    expect(rowsOf(b, hit("same", null, 9), null)?.first).toBe(0);
    expect(rowsOf(b, hit("gone", 1), 1)).toBeNull();
  });
});

it("asks before it closes what would stop", () => {
  const v = (o: Partial<SessionView>): SessionView => ({ id: "a", title: "x", cwd: "/", ended: false, exitCode: null, ...o });
  expect([v({}), v({ ended: true, running: true }), v({ lastExit: 1 })].map(works)).toEqual([false, false, false]);
  expect([v({ running: true }), v({ fg: "vim" })].map(works)).toEqual([true, true]);
});

describe("stopping a command to run it again", () => {
  const shell = (command: string, onStop: (e: { command: string; running: boolean }) => void) => { const entry = { command, running: true }, sent: string[] = []; return { sent, entry, live: { ended: false, last: { entry }, type: (d: string) => { sent.push(d); onStop(entry); } } as unknown as LiveSession }; };
  it("sends one Ctrl+C and waits for the prompt", async () => {
    const s = shell("npm run dev", (e) => { setTimeout(() => { e.running = false; }, 100); });
    expect(await stopFirst(() => s.live, { do: "stop", command: "npm run dev" })).toBeNull();
    expect(s.sent).toEqual(["\x03"]);
  });
  it("never stops anything but what the person was shown", async () => {
    const s = shell("vim notes.md", () => {});
    expect(await stopFirst(() => s.live, { do: "stop", command: "npm run dev" })).toContain("Something else is running");
    expect(await stopFirst(() => s.live, { do: "run", command: "vim notes.md" })).toContain("Something else is running");
    expect(s.sent).toEqual([]);
  });
  it("is offered for a server and for tests, not for an editor or an agent", () => {
    const v = (kind: string, o = {}) => ({ id: "a", title: "x", cwd: "/", ended: false, exitCode: null, work: { kind, state: "up", title: "x", at: null, command: "c", project: null }, ...o }) as unknown as SessionView;
    expect([v("server"), v("editor"), v("server", { ended: true }), v("server", { agent: {} })].map((x) => againOf(x, undefined)?.do)).toEqual(["stop", undefined, undefined, undefined]);
  });
});
