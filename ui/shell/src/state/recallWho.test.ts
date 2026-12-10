// @vitest-environment happy-dom
// Half-remembered, who (labs.recall): the record keeps which app sent or handed a view over, from the host's or the shell's
// stamp only; the sketch takes Me, the Agent or another app as a clue, sure or maybe, and says it in each result.
import { describe, expect, it } from "vitest";
import { captureRecall, emptyRecall, noteRecall, parseRecall, type RecallRecord } from "./layoutRecall";
import type { ShellLayout } from "./layout";
import { setSketchLevel, setWho, sketchFromQuery, sketchKey, sketchLine, sketchRecall, weakestSketchClue, type Sketch } from "./recallSketch";
import { WHO_ME, readWho, senderOf, whoChoices, whoFit, whoLabel, whoOf } from "./recallWho";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const AGENT = "dev.mini.agent", TERM = "dev.mini.terminal", NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser", READER = "dev.mini.reader";
const NAMES: Record<string, string> = { [READER]: "Reader", [NOTES]: "Notes", [BROWSER]: "Browser", [TERM]: "Terminal", [AGENT]: "Agent" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const view = (id: string, appId: string, params?: Record<string, unknown>) => ({ id, appId, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });
const name = (id: string, recorded: string) => NAMES[id] ?? recorded;
const nameOf = (id: string) => NAMES[id] ?? "";

function record(...ls: { l: ShellLayout; at: number }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => { r = noteRecall(r, must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, who: true, name: (i) => NAMES[i.appId] ?? i.appId, id: `w${k}` }), "entry"), x.at); });
  return r;
}

// Monday: a page the Agent sent (an intent, `from` stamped by the host) beside Notes. Tuesday: a page the person opened
// beside Notes. Today: a PDF Terminal handed over (a hand-off, `kinFrom` stamped by the shell) beside Notes.
const R = record(
  { l: { mode: 2, items: [view("a", BROWSER, { url: "https://atlas.example.com/plan", intent: "open.url", from: AGENT, data: { url: "x" } }), view("n", NOTES, { noteId: "n1" })] }, at: day(2, 10) },
  { l: { mode: 2, items: [view("b", BROWSER, { url: "https://news.example.org/today" }), view("n", NOTES, { noteId: "n2" })] }, at: day(1, 10) },
  { l: { mode: 2, items: [view("p", READER, { path: "/Users/me/q3.pdf", kinFrom: { id: "s1", appId: TERM } }), view("n", NOTES, { noteId: "n3" })] }, at: day(0, 10) },
);
const run = (s: Sketch) => sketchRecall(R, s, NOW, { appName: name });

describe("who is kept", () => {
  it("keeps the sender the host or the shell stamped, and marks the rest as the person's own", () => {
    const [mon, tue, today] = R.entries;
    expect(must(must(mon).panes[0]).by).toBe(AGENT);
    expect(must(must(tue).panes[0]).by).toBeUndefined();
    expect(must(must(today).panes[0]).by).toBe(TERM);
    expect(R.entries.every((e) => e.who === true)).toBe(true);
    expect(whoOf(must(tue), must(must(tue).panes[0]))).toBe(WHO_ME);
    expect(whoOf(must(mon), must(must(mon).panes[0]))).toBe(AGENT);
  });

  it("never takes a sender the view names for itself, without its intent, or on a private view", () => {
    expect(senderOf({ appId: BROWSER, params: { from: AGENT } })).toBeUndefined(); // no intent: not the host's delivery
    expect(senderOf({ appId: BROWSER, params: { intent: "open.url", from: BROWSER } })).toBeUndefined();
    expect(senderOf({ appId: BROWSER, params: { intent: "open.url", from: "not an id!" } })).toBeUndefined();
    expect(senderOf({ appId: BROWSER, params: { kinFrom: "s1" } })).toBeUndefined(); // a bare id names no sender
    const priv = must(captureRecall({ mode: 1, items: [view("x", BROWSER, { private: true, intent: "open.url", from: AGENT })] }, { maxCols: 3, now: NOW, where: { workspace: "" }, name: () => "Browser", id: "p", who: true }), "entry");
    expect(must(priv.panes[0]).by).toBeUndefined();
  });

  it("is kept only when asked for (the layout record asks; Desk Tape does not)", () => {
    const l: ShellLayout = { mode: 1, items: [view("x", BROWSER, { intent: "open.url", from: AGENT })] };
    const bare = must(captureRecall(l, { maxCols: 3, now: NOW, where: { workspace: "" }, name: () => "Browser", id: "t" }), "entry");
    expect(must(bare.panes[0]).by).toBeUndefined();
    expect(bare.who).toBeUndefined();
  });

  it("survives storage, re-checked", () => {
    const back = parseRecall(JSON.parse(JSON.stringify(R)));
    expect(back.entries.map((e) => must(e.panes[0]).by)).toEqual([AGENT, undefined, TERM]);
    expect(back.entries.every((e) => e.who === true)).toBe(true);
    const bad = parseRecall({ entries: [{ ...JSON.parse(JSON.stringify(R.entries[0])), panes: [{ col: 0, appId: BROWSER, viewId: "main", app: "Browser", by: "x y" }] }] });
    expect(must(must(bad.entries[0]).panes[0]).by).toBeUndefined();
  });

  it("does not know who opened a view in a layout recorded before who was kept, unless an intent's sender was kept", () => {
    const old = { panes: [], who: undefined };
    expect(whoOf(old, { appId: BROWSER })).toBeUndefined();
    expect(whoFit(old, { appId: BROWSER }, WHO_ME)).toBe(0.5);
    expect(whoOf(old, { appId: BROWSER, params: { intent: "open.url", from: AGENT } })).toBe(AGENT);
  });

  it("offers Me, then the Agent, then other senders", () => {
    expect(whoChoices(R.entries)).toEqual([WHO_ME, AGENT, TERM]);
    expect(whoChoices(R.entries).map((w) => whoLabel(w, nameOf))).toEqual(["Me", "The Agent", "From Terminal"]);
    expect(whoLabel("dev.mini.gone", () => "")).toBe("From Gone");
  });
});

describe("who in the sketch", () => {
  const notesRight: Sketch = { thing: 0, near: [{ cell: 1, appId: NOTES }] };

  it("ranks the thing the Agent sent first as a maybe, and says so in the reason", () => {
    const hits = run(setWho(notesRight, AGENT));
    expect(must(hits[0]).view.appId).toBe(BROWSER);
    expect(must(hits[0]).view.by).toBe(AGENT);
    expect(must(hits[0]).reason).toMatch(/from the Agent$/);
    // A maybe never leaves anything out: the other two still show, saying what they missed.
    expect(hits).toHaveLength(3);
    expect(hits.slice(1).flatMap((h) => h.misses)).toEqual(expect.arrayContaining(["you opened it, not the Agent", "from Terminal, not the Agent"]));
  });

  it("leaves out what misses a sure who, and says it under Sure", () => {
    const hits = run(setSketchLevel(setWho(notesRight, WHO_ME), sketchKey.who, "sure"));
    expect(hits.map((h) => h.view.params?.url)).toEqual(["https://news.example.org/today"]);
    expect(sketchLine(must(hits[0]))).toContain("Sure: you opened it");
    const term = run(setSketchLevel(setWho(notesRight, TERM), sketchKey.who, "sure"));
    expect(term.map((h) => h.view.appId)).toEqual([READER]);
  });

  it("offers to loosen a sure who that leaves nothing", () => {
    // Two pages the Agent sent and a PDF the person opened, each left of Notes. Sure it was a page the person opened:
    // nothing. Making who a maybe brings back both pages; making the kind a maybe brings back only the PDF.
    const agentPage = (url: string) => view("a", BROWSER, { url, intent: "open.url", from: AGENT });
    const r = record(
      { l: { mode: 2, items: [agentPage("https://one.example.com/"), view("n", NOTES, { noteId: "n1" })] }, at: day(2, 10) },
      { l: { mode: 2, items: [agentPage("https://two.example.com/"), view("n", NOTES, { noteId: "n2" })] }, at: day(1, 10) },
      { l: { mode: 2, items: [view("p", READER, { path: "/Users/me/q3.pdf" }), view("n", NOTES, { noteId: "n3" })] }, at: day(0, 10) },
    );
    const sure = (s: Sketch, k: string) => setSketchLevel(s, k, "sure");
    const s = sure(sure(setWho({ thing: 0, near: [{ cell: 1, appId: NOTES }], kind: "page" }, WHO_ME), sketchKey.who), sketchKey.kind);
    expect(sketchRecall(r, s, NOW, { appName: name })).toEqual([]);
    const l = must(weakestSketchClue(r, s, NOW, { appName: name }), "loosening");
    expect(l).toMatchObject({ key: sketchKey.who, to: "maybe", back: 2 });
  });
});

describe("who in words", () => {
  const senders = [{ id: WHO_ME, name: "Me" }, { id: AGENT, name: "Agent" }, { id: TERM, name: "Terminal" }];
  it("reads the Agent, another app and the person, with how sure", () => {
    expect(readWho("the page from the Agent left of Notes", senders)).toEqual({ who: AGENT, sure: false, rest: "the page left of Notes" });
    expect(readWho("the pdf Terminal sent me", senders)).toEqual({ who: TERM, sure: false, rest: "the pdf" });
    expect(readWho("a page I opened it myself yesterday", senders)).toEqual({ who: WHO_ME, sure: false, rest: "a page yesterday" });
    expect(readWho("definitely sent by the agent", senders)?.sure).toBe(true);
    expect(readWho("from the Agent for sure", senders)).toMatchObject({ who: AGENT, sure: true, rest: "" });
    expect(readWho("probably from Terminal", senders)).toMatchObject({ who: TERM, sure: false, rest: "" });
    // Not a sender in the record, and "by the side of" is a side, not a sender.
    expect(readWho("from Notes", senders)).toBeNull();
    expect(readWho("the page by the side of Terminal", senders)).toBeNull();
  });

  it("seeds the sketch: the sender is never read as the neighbour", () => {
    const apps = [{ id: NOTES, name: "Notes" }, { id: TERM, name: "Terminal" }];
    const s = must(sketchFromQuery("the page definitely from Terminal left of Notes", apps, NOW, senders), "sketch");
    expect(s.near).toEqual([{ cell: 1, appId: NOTES }]);
    expect(s.who).toBe(TERM);
    expect(s.sure).toContain(sketchKey.who);
    const alone = must(sketchFromQuery("the pdf the Agent sent", apps, NOW, senders), "sketch");
    expect(alone).toMatchObject({ near: [], kind: "pdf", who: AGENT });
    expect(sketchFromQuery("the pdf the Agent sent", apps, NOW)).toBeNull();
  });
});
