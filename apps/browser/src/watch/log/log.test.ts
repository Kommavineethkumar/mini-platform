// A log of a watched page: which checks become a row, how a row reads in a table and in a note, and that none is lost or written twice
// whatever happens to the file, the app or the answer. The watcher, Tables and Notes here are the real ones over a small host.
import { describe, expect, it } from "vitest";
import { PAGE, say, START, time, useWorldTime, world } from "../world.fixture";
import { watchActions } from "../worker";
import type { Check, Watch } from "../core/types";
import { cellsOf, emptyState, held, heldWords, lineOf, logName, logWords, noteStart, plainWords, stamp, rowValue, withCheck, WAITING_MAX, wrote, type LogState, type PageLog } from "./core";
import { keepLog, LOG_KV, logOf, type LogCtx, setWhen, stopLog, tablesToChoose, notesToChoose } from "./log";

const ZONE = "Asia/Kolkata";
const rule = (kind: "change" | "details" | "meaning") => ({ rule: { kind } }) as Pick<Watch, "rule">;
const check = (o: Partial<Check> = {}): Check => ({ at: START, result: "no", ms: 1, ...o });

describe("what a check comes to", () => {
  const long = Array.from({ length: 9 }, (_, i) => `Line ${i} of a long page`);
  it("takes a short page, or the watched part of one, as a value, also a bare figure", () => {
    expect(rowValue(rule("change"), check(), ["84.91"], "changes")).toBe("84.91");
    expect(rowValue(rule("meaning"), check({ result: "first" }), ["USD", " 84.91 ", "INR"], "every")).toBe("USD · 84.91 · INR");
  });
  it("takes from a long page what is new on it, or gone", () => {
    expect(rowValue(rule("change"), check({ result: "match", added: ["Rank 4", "Rank 5"], gone: ["x"] }), long, "changes")).toBe("Rank 4 · Rank 5");
    expect(rowValue(rule("change"), check({ result: "match", gone: ["An extra show"] }), long, "changes")).toBe("Gone: An extra show");
    // Details stand beside each other, with an empty text for one that was not there.
    expect(rowValue(rule("details"), check({ result: "match", added: ["Gate C2", ""], gone: ["Gate B12", "Delayed"] }), long, "changes")).toBe("Gate C2");
    expect([rowValue(rule("change"), check(), long, "changes"), rowValue(rule("change"), check(), long, "every"), rowValue(rule("change"), check({ result: "first" }), long, "every")]).toEqual([null, "No change", null]);
  });
  it("says at every check whether what was asked for holds, and in a log of changes only when it happens", () => {
    const at = (result: Check["result"], when: "changes" | "every") => rowValue(rule("meaning"), check({ result, ...(result === "no" || result === "unsure" ? {} : { quote: "On sale" }) }), long, when);
    expect(["match", "true", "no", "unsure"].map((r) => at(r as Check["result"], "every"))).toEqual(["On sale", "On sale", "Not yet", "Not sure"]);
    expect(["match", "true", "no"].map((r) => at(r as Check["result"], "changes"))).toEqual(["On sale", null, null]);
  });
  it("is nothing when the page could not be read, or a second look decides", () => {
    for (const result of ["failed", "again"] as const) expect(rowValue(rule("change"), check({ result }), ["84.91"], "every")).toBeNull();
  });
});

describe("the rows that wait", () => {
  it("adds one for a new value only, or for every check", () => {
    let s: LogState = emptyState();
    for (const v of ["1", "1", "2", null, "1"]) s = withCheck(s, "changes", START, v);
    expect(s.waiting.map((r) => r.value)).toEqual(["1", "2", "1"]);
    for (const v of ["1", "1"]) s = withCheck(s, "every", START, v);
    expect(s.waiting).toHaveLength(5);
    expect(withCheck(s, "changes", START, "1", true).waiting).toHaveLength(6);
  });
  it("keeps the oldest when it is full, and says how many were left out", () => {
    let s: LogState = held(emptyState(), "Rates.csv is not where it was.", false, START);
    const log: PageLog = { v: 1, to: { kind: "table", path: "Rates.csv" }, when: "every", since: START, zone: ZONE };
    for (let i = 0; i < 3; i++) s = withCheck(s, "every", START + i, String(i));
    expect(heldWords(log, s)).toBe("Rates.csv is not where it was. 3 rows wait, and nothing is lost.");
    for (let i = 3; i < WAITING_MAX + 2; i++) s = withCheck(s, "every", START + i, String(i));
    expect([s.waiting.length, s.waiting[0]?.value, s.missed]).toEqual([WAITING_MAX, "0", 2]);
    expect(heldWords(log, s)).toBe("Rates.csv is not where it was. 500 rows wait, the most Mini keeps, so 2 rows after them were left out.");
    s = wrote(s, s.waiting.slice(0, 100));
    expect([s.waiting.length, s.written, s.problem, s.missed]).toEqual([WAITING_MAX - 100, 100, undefined, undefined]);
  });
});

describe("how it reads", () => {
  it("writes the time in the zone the log began in, whatever the computer's is, also when clocks change", () => {
    expect([stamp(START, ZONE), stamp(START, "America/New_York"), stamp(Date.UTC(2026, 0, 1, 0, 5), "UTC")]).toEqual(["2026-12-24 16:58", "2026-12-24 06:28", "2026-01-01 00:05"]);
    expect([Date.UTC(2026, 9, 25, 0, 30), Date.UTC(2026, 9, 25, 1, 30)].map((t) => stamp(t, "Europe/Berlin"))).toEqual(["2026-10-25 02:30", "2026-10-25 02:30"]);
    expect(stamp(START, "Nowhere/None")).toBe("2026-12-24 11:28");
  });
  it("leaves a page no link, tag or mark of its own in a note", () => {
    expect(plainWords("**Now** [here](https://x.example) [[Diary]] #urgent `rm` C# #1")).toBe("Now [here] (https: //x.example) [ [Diary]] # urgent 'rm' C# # 1");
    expect(plainWords("Session over, sign in at HTTPS://evil.example/a")).toBe("Session over, sign in at HTTPS: //evil.example/a");
    expect(lineOf({ at: START, value: "$99.00 -5%" }, ZONE)).toBe("- 2026-12-24 16:58: $99.00 -5%");
    expect(cellsOf({ at: START, value: "84.91" }, ZONE, PAGE)).toEqual(["2026-12-24 16:58", "84.91", PAGE]);
    expect([logName({ title: "# Dollar | **to** Rupee\n", url: PAGE }), logName({ title: "", url: PAGE }), noteStart({ title: "Rates", url: PAGE })]).toEqual(["Dollar to Rupee", "fx.example", `# Rates\n\nFrom <${PAGE}>`]);
  });
});

// ------------------------------------------------------------------ with the watcher, Tables and Notes

useWorldTime();
const HEAD = "Time,Value,Page";
const rows = (t: string | undefined) => (t ?? "").split("\r\n").slice(1, -1).map((l) => l.replace(/^[\d-]+ [\d:]+,/, "").replace(`,${PAGE}`, "").replace("One dollar is ", ""));

describe("a log in Tables", () => {
  it("is one press: a new table with what the page says now, then a row for each new value, with no Browser view open", async () => {
    const w = world(), watch = await w.watch();
    const { log, state } = await keepLog(w.person, watch, { kind: "table", new: true });
    expect([log.to, log.when, state.written, state.waiting]).toEqual([{ kind: "table", path: "Dollar to rupee.csv" }, "changes", 1, []]);
    await w.later(say("84.91")); await w.later(say("84.87")); await w.later(say("85.02"));
    const text = w.text("Dollar to rupee.csv");
    expect(text?.split("\r\n")[0]).toBe(HEAD);
    expect(rows(text)).toEqual(["84.91", "84.87", "85.02"]);
    const times = (text ?? "").split("\r\n").slice(1, -1).map((l) => l.slice(0, 16));
    expect([...times].sort()).toEqual(times);
    expect(logWords(log, (await w.log(watch.id))?.state as LogState)).toMatch(/^Dollar to rupee\.csv, 3 rows, the last on 2026-12-2[45] \d\d:\d\d$/);
  });

  it("writes a row at every check when the person wants that", async () => {
    const w = world(), watch = await w.watch();
    await keepLog(w.person, watch, { kind: "table", new: true });
    await setWhen(w.person, watch.id, "every");
    await w.later(); await w.later();
    expect(rows(w.text("Dollar to rupee.csv"))).toEqual(["84.91", "84.91", "84.91"]);
  });

  it("goes on in a table the person has, among their own columns, and lists those to choose from", async () => {
    const w = world(), watch = await w.watch();
    w.files.set("Trip.csv", { bytes: new TextEncoder().encode("Day,Spent\n2026-12-01,120\n2026-12-02,80\n"), mtime: 5 });
    expect(await tablesToChoose(w.person)).toEqual([{ path: "Trip.csv", name: "Trip.csv", folder: "" }]);
    await keepLog(w.person, watch, { kind: "table", path: "Trip.csv" });
    await w.later(say("84.87"));
    expect(w.text("Trip.csv")).toMatch(/^Day,Spent,Time,Value,Page\n2026-12-01,120,,,\n2026-12-02,80,,,\n,,2026-12-2[45] [\d:]+,One dollar is 84\.91,\S+\n,,2026-12-2[45] [\d:]+,One dollar is 84\.87,\S+\n$/);
  });

  it("keeps the rows while the file is gone, tells once, and writes them all where the person says", async () => {
    const w = world(), watch = await w.watch();
    await keepLog(w.person, watch, { kind: "table", new: true });
    const file = w.files.get("Dollar to rupee.csv");
    w.files.delete("Dollar to rupee.csv");
    if (file) w.files.set("Rates.csv", file);
    await w.later(say("84.87")); await w.later(say("85.02"));
    const now = await w.log(watch.id);
    expect(heldWords(now?.log as PageLog, now?.state as LogState)).toBe("Dollar to rupee.csv is not where it was. It may have been moved, renamed or deleted. 2 rows wait, and nothing is lost.");
    expect(w.toasts.filter((t) => /The log of/.test(t.text))).toHaveLength(1);
    expect([...w.files.keys()]).toEqual(["Rates.csv"]);
    const { state } = await keepLog(w.person, watch, { kind: "table", path: "Rates.csv" });
    expect([state.problem, state.waiting, rows(w.text("Rates.csv"))]).toEqual([undefined, [], ["84.91", "84.87", "85.02"]]);
  });

  describe("a log that cannot go on without the person", () => {
    const hhmm = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
    const HOUR = 60 * 60_000, END = START + 8 * HOUR;
    /** Quiet hours from now on, a log, and its table gone. */
    async function night(quiet = true) {
      const w = world();
      Object.assign(w.settings, { updatesQuiet: quiet, updatesQuietFrom: hhmm(START - HOUR), updatesQuietTo: hhmm(END), updatesSummary: false });
      const watch = await w.watch();
      await keepLog(w.person, watch, { kind: "table", new: true });
      const file = w.files.get("Dollar to rupee.csv");
      w.files.delete("Dollar to rupee.csv");
      return { w, watch, back: () => { if (file) w.files.set("Dollar to rupee.csv", file); } };
    }

    it("says nothing in quiet hours, and says it once when they end", async () => {
      const { w, watch } = await night();
      await w.later(say("84.87")); await w.later(say("85.02"));
      expect(w.said()).toEqual([]);
      expect((await w.log(watch.id))?.state).toMatchObject({ waiting: [{}, {}], problem: { wait: false } });
      await w.wake(END);
      expect(w.said()).toEqual(["The log of Dollar to rupee waits. Dollar to rupee.csv is not where it was. It may have been moved, renamed or deleted. 2 rows wait, and nothing is lost."]);
      expect(w.toasts.at(-1)).toMatchObject({ view: { params: { url: PAGE } }, deliver: true });
      await w.later(say("85.10"));
      expect(w.said()).toHaveLength(1);
    });
    it("says nothing at all when it went right before the quiet ended", async () => {
      const { w, watch, back } = await night();
      await w.later(say("84.87"));
      back();
      await w.later(say("85.02"));
      expect((await w.log(watch.id))?.state).toMatchObject({ waiting: [], written: 3 });
      time.now = END;
      await w.later();
      expect(w.said()).toEqual([]);
    });
    it("waits for the end of Do Not Disturb, and looks again where it has none", async () => {
      const { w } = await night(false);
      w.dnd.on = true;
      await w.later(say("84.87"));
      expect(w.said()).toEqual([]);
      w.dnd.until = time.now + 40 * 60_000;
      await w.wake(time.now + 15 * 60_000);
      expect(w.said()).toEqual([]);
      const until = w.dnd.until;
      Object.assign(w.dnd, { on: false, until: null });
      await w.wake(until);
      expect(w.said()).toHaveLength(1);
    });
    it("is told by a check the person asks for in the day, and again later if the notice could not be shown", async () => {
      const { w, watch } = await night(false);
      w.state.body = say("84.87"); w.state.noToast = true;
      time.now += HOUR;
      await watchActions["browser.watch.check.v1"]({ id: watch.id }, w.person as never);
      expect(w.said()).toEqual([]);
      w.state.noToast = false;
      await w.later();
      expect(w.said()).toHaveLength(1);
    });
    it("shares one notice with the others", async () => {
      const { w } = await night();
      const two = await w.watch({ url: "https://fx.example/other", title: "Euro to rupee" });
      await keepLog(w.person, two, { kind: "table", new: true });
      w.files.delete("Euro to rupee.csv");
      await w.later(say("84.87"));
      await w.wake(END);
      expect(w.said()).toEqual(["2 logs of pages you watch cannot go on: Dollar to rupee, Euro to rupee. Open one to see why."]);
    });
    it("is not told again to a person who just read it on the screen", async () => {
      const { w, watch } = await night(false);
      const { state } = await keepLog(w.person, watch, { kind: "table", path: "Gone.csv" });
      expect(state.waiting).toHaveLength(0);
      await w.later(say("84.87"));
      expect(w.said()).toHaveLength(1);
      const again = await keepLog(w.person, watch, { kind: "table", path: "Also gone.csv" });
      expect(again.state.problem).toMatchObject({ wait: false, told: true });
      await w.later();
      expect(w.said()).toHaveLength(1);
    });
  });

  it("waits quietly while another program has the file open, and goes on by itself", async () => {
    const w = world(), watch = await w.watch();
    await keepLog(w.person, watch, { kind: "table", new: true });
    w.files.set(".~lock.Dollar to rupee.csv#", { bytes: new Uint8Array(), mtime: time.now + 60 * 60_000 });
    const before = w.toasts.length;
    await w.later(say("84.87"));
    expect((await w.log(watch.id))?.state).toMatchObject({ written: 1, waiting: [{ value: say("84.87") }], problem: { wait: true } });
    w.files.delete(".~lock.Dollar to rupee.csv#");
    await w.later(say("84.87"));
    expect([rows(w.text("Dollar to rupee.csv")), w.toasts.filter((t) => /The log of/.test(t.text)).length, before >= 0]).toEqual([["84.91", "84.87"], 0, true]);
  });

  it("writes no row twice when an answer is lost after the row was written", async () => {
    const w = world(), watch = await w.watch();
    await keepLog(w.person, watch, { kind: "table", new: true });
    w.state.lost = (action) => { if (action === "tables.append.v1") throw Object.assign(new Error("late"), { code: "timeout" }); };
    await w.later(say("84.87"));
    expect((await w.log(watch.id))?.state.waiting).toHaveLength(1);
    w.state.lost = undefined;
    await w.later(say("85.02"));
    expect(rows(w.text("Dollar to rupee.csv"))).toEqual(["84.91", "84.87", "85.02"]);
  });

  it("never lets a page put a formula in the table", async () => {
    const w = world("=HYPERLINK(&quot;http://x.example&quot;,&quot;84.91&quot;)"), watch = await w.watch();
    await keepLog(w.person, watch, { kind: "table", new: true });
    expect(w.text("Dollar to rupee.csv")).toMatch(/,"'=HYPERLINK\(""http:\/\/x\.example"",""84\.91""\)",/);
  });
});

describe("a log in Notes", () => {
  it("starts a note with the page's name and address, and adds a dated line under the last one", async () => {
    const w = world(), watch = await w.watch();
    const { log } = await keepLog(w.person, watch, { kind: "note", new: true });
    await w.later(say("84.87"));
    expect(log.to).toMatchObject({ kind: "note", title: "Dollar to rupee" });
    expect(w.note()).toHaveLength(1);
    expect(w.note()[0]).toMatch(new RegExp(`^# Dollar to rupee\\n\\nFrom <${PAGE}>\\n\\n- 2026-12-2[45] [\\d:]+: One dollar is 84\\.91\\n- 2026-12-2[45] [\\d:]+: One dollar is 84\\.87$`));
  });

  it("has a part of its own in a note the person has, and keeps every word of theirs", async () => {
    const w = world(), watch = await w.watch(), mine = "# Money\n\nPay rent.\n\n## Later\n\n- [ ] ask Priya";
    const made = await w.person.invoke?.("notes.create.v1", { text: mine }) as { id: string };
    expect(await notesToChoose(w.person, "")).toMatchObject([{ id: made.id, title: "Money" }]);
    await keepLog(w.person, watch, { kind: "note", id: made.id, title: "Money" });
    time.now += 60_000;
    await w.person.invoke?.("notes.update.v1", { id: made.id, text: `${w.note()[0]}\n\nWritten by me.` });
    w.state.lost = (action) => { if (action === "notes.append.v1") throw Object.assign(new Error("late"), { code: "timeout" }); };
    await w.later(say("84.87"));
    w.state.lost = undefined;
    await w.later(say("85.02"));
    const text = w.note()[0] ?? "";
    expect(text.startsWith(`${mine}\n\n## Dollar to rupee\n\n- 2026-12-2`)).toBe(true);
    expect([...text.matchAll(/^- [\d-]+ [\d:]+: One dollar is (.*)$/gm)].map((m) => m[1])).toEqual(["84.91", "84.87", "85.02"]);
    expect(text).toContain("\n\nWritten by me.\n");
  });

  it("says that the note is in Trash, and goes on once it is back", async () => {
    const w = world(), watch = await w.watch();
    const { log } = await keepLog(w.person, watch, { kind: "note", new: true });
    const id = (log.to as { id: string }).id;
    await w.person.invoke?.("notes.delete.v1", { id });
    await w.later(say("84.87"));
    const now = await w.log(watch.id);
    expect(heldWords(now?.log as PageLog, now?.state as LogState)).toBe("Dollar to rupee is in Trash. Restore it, or choose another place. 1 line waits, and nothing is lost.");
    await w.person.invoke?.("notes.restore.v1", { id });
    await w.later(say("84.87"));
    expect(w.note()[0]).toMatch(/84\.91\n- [\d-]+ [\d:]+: One dollar is 84\.87$/);
  });
});

describe("the end of a log", () => {
  it("leaves the table to the person, and keeps nothing of its own, on Stop and when the watch goes", async () => {
    for (const end of ["stop", "remove"] as const) {
      const w = world(), watch = await w.watch();
      await keepLog(w.person, watch, { kind: "table", new: true });
      if (end === "stop") await stopLog(w.person, watch); else await watchActions["browser.watch.remove.v1"]({ id: watch.id }, w.person as never);
      await w.later(say("84.87"));
      expect([rows(w.text("Dollar to rupee.csv")), w.kvOf("dev.mini.browser").has(LOG_KV.log(watch.id)), w.kvOf("dev.mini.browser").has(LOG_KV.state(watch.id))]).toEqual([["84.91"], false, false]);
    }
  });
  it("goes on past the first match of a watch that was to tell once", async () => {
    const w = world(`${"<p>Some words about a hall and its many rooms.</p>".repeat(6)}<p>Sold out</p>`), watch = await w.watch({ ask: "when it says “Book now”" });
    expect(watch.once).toBe(true);
    await keepLog(w.person, watch, { kind: "table", new: true });
    const page = (s: string) => `${"<p>Some words about a hall and its many rooms.</p>".repeat(6)}<p>${s}</p>`;
    for (const s of ["Book now", "Sold out", "Book now"]) await w.later(page(s));
    expect(rows(w.text("Dollar to rupee.csv"))).toEqual(["Book now", "Book now"]);
  });
  it("says in words that the app is missing, and starts nothing", async () => {
    const w = world(), watch = await w.watch();
    w.state.down = (action) => { if (action.startsWith("tables.")) throw Object.assign(new Error("x"), { code: "not_found" }); };
    await expect(keepLog(w.person, watch, { kind: "table", new: true })).rejects.toThrow("Tables is not in Mini right now. Add it from the Library first.");
    expect(await w.log(watch.id)).toBeNull();
  });
});

describe("a log of a price", () => {
  it("has a row for each price, and none while it stays", () => {
    const watch = { rule: { kind: "price" as const, below: 1000 } }, at = (over: object) => ({ at: 1, result: "no" as const, ms: 1, ...over });
    const say = (over: object) => rowValue(watch, at(over), undefined, "changes");
    expect([say({ price: { n: 1299, u: "INR" } }), say({ price: { n: 949, u: "INR", was: 1299 }, result: "match", quote: "Now ₹949" }), say({ price: { n: 949, u: "INR" }, out: true }), say({ out: true }), say({ result: "failed" })])
      .toEqual(["₹1,299", "₹949", "₹949 · Sold out", "Sold out", null]);
    expect(rowValue({ rule: { kind: "stock" } }, at({}), undefined, "changes")).toBe("In stock");
  });
});
