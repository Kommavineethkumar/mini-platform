import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeResponse } from "@mini/types";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import { must } from "../../testSupport";
import { peekAsk, peekBlocks, peekCarried } from "./peekKinds";
import { forgetPeeks, peekReading, PEEK_TIMEOUT_MS } from "./peekRead";
import { blockWords } from "./peekText";

const act = (id: string, appId: string, sideEffect = "none", title = id) => ({ id, appId, title, sideEffect }) as unknown as ActionInfo;
const ACTIONS = [act("notes.get.v1", "dev.mini.notes"), act("files.read.v1", "dev.mini.files"), act("teamboard.tasks.list.v1", "dev.mini.teamboard"), act("agent.conversations.read.v1", "dev.mini.agent"), act("recipes.list.v1", "dev.mini.recipes"), act("browser.open.v1", "dev.mini.browser", "local", "Open a page")];
const hit = (kind: CrossKind, appId: string, more: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:1`, kind, title: "Thing", appId, ref: "1", ...more });
const W = { query: "plan", actions: ACTIONS };
const words = (h: CrossHit, out: unknown) => peekBlocks(h, out, W).map(blockWords);

describe("what is asked for a found thing", () => {
  it("asks each app's own read action, and never puts a looked-at file in Recent", () => {
    expect(peekAsk(hit("note", "dev.mini.notes"), ACTIONS)).toEqual({ action: "notes.get.v1", input: { id: "1" } });
    expect(peekAsk(hit("chat", "dev.mini.agent"), ACTIONS)).toEqual({ action: "agent.conversations.read.v1", input: { id: "1", turns: true } });
    // A file open in the Editor is read by Files.
    expect(peekAsk(hit("recent", "dev.mini.editor", { ref: "a.ts" }), ACTIONS)).toEqual({ action: "files.read.v1", input: { path: "a.ts", maxBytes: 256_000, trackRecent: false } });
  });
  it("asks nothing for a page, a kind it does not know, a private thing or a thing with no name to ask by", () => {
    for (const k of ["tab", "bookmark", "history", "bot", "event" as CrossKind] as const) expect(peekAsk(hit(k, "dev.mini.browser"), ACTIONS)).toBeNull();
    expect(peekAsk({ ...hit("note", "dev.mini.notes"), private: true } as CrossHit, ACTIONS)).toBeNull();
    expect(peekAsk(hit("note", "dev.mini.notes", { ref: undefined }), ACTIONS)).toBeNull();
  });
  it("asks nothing when the action could change something, or another app offers it", () => {
    expect(peekAsk(hit("note", "dev.mini.notes"), [act("notes.get.v1", "dev.mini.notes", "local")])).toBeNull();
    expect(peekAsk(hit("note", "dev.mini.notes"), [act("notes.get.v1", "com.other.app")])).toBeNull();
  });
});

describe("an answer as blocks", () => {
  it("shows a note's text without saying its title twice", () => {
    expect(words(hit("note", "dev.mini.notes", { title: "Launch **plan**" }), { note: { text: "# Launch **plan**\n\nBuy bread" } })).toEqual(["Buy bread"]);
    expect(peekBlocks(hit("note", "dev.mini.notes"), { note: { text: "# Thing" } }, W)).toEqual([{ is: "about", text: "Nothing is written under the title." }]);
  });
  it("shows nothing of an answer marked private or in a shape it does not know", () => {
    expect(words(hit("note", "dev.mini.notes"), { note: { text: "secret", private: true } })).toEqual([]);
    expect(words(hit("note", "dev.mini.notes"), "odd")).toEqual([]);
    expect(words(hit("chat", "dev.mini.agent"), { text: "You: hi" })).toEqual([]);
  });
  it("shows what is in a folder, folders first, and says how much; nothing Files hides", () => {
    const e = (name: string, kind = "file", over = {}) => ({ path: `docs/${name}`, name, kind, ...over });
    const f = hit("folder", "dev.mini.files", { ref: "docs" }), show = (entries: unknown[]) => peekBlocks(f, { entries }, { query: "", actions: [] });
    expect(show([e("a.md"), e(".env"), e("old", "dir")])).toEqual([{ is: "about", text: "1 folder and 1 file." }, { is: "item", depth: 0, mark: "•", spans: [{ t: "old/" }] }, { is: "item", depth: 0, mark: "•", spans: [{ t: "a.md" }] }]);
    expect(show(Array.from({ length: 20 }, (_, i) => e(`f${i}`))).at(-1)).toEqual({ is: "about", text: "And 6 more." });
    expect(show([])).toEqual([{ is: "about", text: "This folder is empty." }]);
  });
  it("shows a file's own lines, and says the size and kind of one that has none", () => {
    const f = hit("file", "dev.mini.files", { ref: "a/data.json", line: 2 });
    expect(peekBlocks(f, { size: 20, preview: { kind: "json", source: '{"a":1,\n"plan":2}', content: "reworked" } }, W)[0]).toMatchObject({ is: "code", lines: ['{"a":1,', '"plan":2}'], from: 1, hit: 2 });
    const say = (preview: unknown, ref = "a/x.bin") => peekBlocks({ ...f, ref }, { size: 3 * 1024 * 1024, preview }, W);
    expect(say({ kind: "binary" })).toEqual([{ is: "about", text: "BIN file, not text, 3.0 MB." }]);
    expect(say({ kind: "oversize" })).toEqual([{ is: "about", text: "Too large to show here, 3.0 MB." }]);
    expect(say({ kind: "image" }, "p.png")).toEqual([{ is: "about", text: "PNG picture, 3.0 MB." }]);
  });
  it("shows a task's column, person, date and notes, and no address of a bot", () => {
    const t = hit("task", "dev.mini.teamboard", { hay: "carried notes" });
    const b = peekBlocks(t, { tasks: [{ id: "2", column: "Later" }, { id: "1", column: "Doing", assignee: "bot:u1/b2", due: "2031-05-09", notes: "- check **this**" }] }, W);
    expect(b[0]).toMatchObject({ is: "facts", rows: [["Column", "Doing"], ["Assigned to", "A bot"], ["Due", expect.stringContaining("2031")]] });
    expect(b[1]).toMatchObject({ is: "item" });
    // The board did not answer: what the row brought along.
    expect(words(t, null)).toEqual(["carried notes"]);
  });
  it("shows a chat's last messages and who said them", () => {
    const turns = Array.from({ length: 9 }, (_, i) => ({ who: i % 2 ? "mini" : "you", text: `m${i}` }));
    const b = peekBlocks(hit("chat", "dev.mini.agent"), { turns }, W);
    expect(b[0]).toEqual({ is: "about", text: "Earlier messages are not shown." });
    expect(b.slice(1).map((x) => (x.is === "said" ? `${x.who} ${blockWords(x)}` : ""))).toEqual(["Mini m3", "You m4", "Mini m5", "You m6", "Mini m7", "You m8"]);
  });
  it("says a recipe's steps and its ask in words, never by an action's id", () => {
    const recipes = [{ id: "1", steps: [{ action: "browser.open.v1" }, { action: "x.secret.v1", ask: true }], prompt: "Read {{url}} then {{steps.0.output}}", inputs: [{ name: "url", label: "Address" }] }];
    expect(words(hit("recipe", "dev.mini.recipes"), { recipes }).filter(Boolean)).toEqual(["Open a page", "A step in another app (asks you first)", "Read (address) then …"]);
  });
});

describe("reading and keeping", () => {
  const note = hit("note", "dev.mini.notes", { workspace: "w1" });
  const ctx = { workspace: "w1" } as never;
  const ok = (output: unknown) => ({ status: "ok", output }) as unknown as InvokeResponse;
  beforeEach(() => { vi.useFakeTimers(); forgetPeeks(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps an answer until it is told to forget", async () => {
    const invoke = vi.fn(async () => ok({ a: 1 }));
    expect(await must(peekReading(note, ACTIONS, invoke, ctx)).ask()).toEqual({ a: 1 });
    expect(must(peekReading(note, ACTIONS, invoke, ctx)).now).toEqual({ out: { a: 1 } });
    forgetPeeks();
    expect(must(peekReading(note, ACTIONS, invoke, ctx)).now).toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("drops an answer that lands after the launcher closed, the workspace changed or Mini locked", async () => {
    let land: (r: InvokeResponse) => void = () => {};
    const asked = must(peekReading(note, ACTIONS, () => new Promise((r) => { land = r; }), ctx)).ask();
    forgetPeeks();
    land(ok({ a: 1 }));
    expect(await asked).toBeNull();
    expect(must(peekReading(note, ACTIONS, vi.fn(), ctx)).now).toBeUndefined();
  });
  it("gives up on a slow or failing app without keeping that, and never reads another workspace's thing", async () => {
    const slow = must(peekReading(note, ACTIONS, () => new Promise(() => {}), ctx)).ask();
    await vi.advanceTimersByTimeAsync(PEEK_TIMEOUT_MS);
    expect(await slow).toBeNull();
    forgetPeeks();
    expect(await must(peekReading(note, ACTIONS, async () => { throw new Error("no"); }, ctx)).ask()).toBeNull();
    expect(await must(peekReading(note, ACTIONS, async () => ok({ b: 2 }), ctx)).ask()).toEqual({ b: 2 });
    expect(peekReading(note, ACTIONS, vi.fn(), { workspace: "w2" } as never)).toBeNull();
  });
  it("keeps only a few", async () => {
    for (let i = 0; i < 20; i++) await must(peekReading({ ...note, ref: `n${i}` }, ACTIONS, async () => ok({ i }), ctx)).ask();
    expect(must(peekReading({ ...note, ref: "n0" }, ACTIONS, vi.fn(), ctx)).now).toBeUndefined();
    expect(must(peekReading({ ...note, ref: "n19" }, ACTIONS, vi.fn(), ctx)).now).toEqual({ out: { i: 19 } });
  });
});

describe("an event", () => {
  const actions = [act("schedule.events.list.v1", "dev.mini.schedule")], found = hit("event", "dev.mini.schedule", { params: { eventId: "1", day: "2026-12-24" } });
  it("is asked for on the day it was found on, and shows when it is, who is on it and its notes", () => {
    expect(peekAsk(found, actions)).toEqual({ action: "schedule.events.list.v1", input: { from: "2026-12-24", to: "2026-12-24", limit: 100 } });
    const out = { events: [{ id: "1", start: "2026-12-24T15:00", end: "2026-12-24T16:00", people: ["Sam", "Ana"], notes: "Bring the slides", private: true }] };
    const said = words(found, out).join(" ");
    for (const part of ["3:00 to 4:00", "Sam, Ana", "Only you", "Bring the slides"]) expect(said).toContain(part);
  });
  it("shows nothing of a time that is only busy, or of one that is gone", () => {
    expect([words(found, { events: [{ id: "1", start: "2026-12-24T15:00", end: "2026-12-24T16:00", busy: true }] }), words(found, { events: [] })]).toEqual([[], []]);
  });
});

describe("a live session", () => {
  it("shows what its row carries, asks no app, and shows nothing when it came to nothing", () => {
    const h = hit("live", "dev.mini.creative", { about: { line: "1 decided", points: ["Go **blue**"] } });
    expect(peekAsk(h, ACTIONS)).toBeNull();
    expect(peekCarried(h)).toBe(true);
    expect(peekCarried(hit("task", "dev.mini.teamboard"))).toBe(false);
    expect(peekBlocks(h, null, W)).toEqual([{ is: "about", text: "1 decided" }, { is: "item", depth: 0, mark: "•", spans: [{ t: "Go **blue**" }] }]);
    expect(peekBlocks(hit("live", "dev.mini.creative"), null, W)).toEqual([]);
  });
});
