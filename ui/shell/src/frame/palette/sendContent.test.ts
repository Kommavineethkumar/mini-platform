// What "Send to…" hands over for each kind of launcher row: the exact fields, and what never leaves (docs/design/cross-app-flow.md).
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { describe, expect, it, vi } from "vitest";
import type { CrossHit, CrossKind } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { FILE_TEXT_MAX, gatherHit, sendSource, wordsData } from "./sendContent";

const APP: Partial<Record<CrossKind, string>> = { tab: "dev.mini.browser", bookmark: "dev.mini.browser", teampage: "dev.mini.browser", history: "dev.mini.browser", note: "dev.mini.notes", file: "dev.mini.files", recent: "dev.mini.editor", chat: "dev.mini.agent", task: "dev.mini.teamboard", bot: "dev.mini.agent", recipe: "dev.mini.recipes" };
const A = (id: string, appId: string, sideEffect = "none") => ({ id, appId, sideEffect }) as ActionInfo;
const ACTIONS = [
  A("browser.tabs.list.v1", "dev.mini.browser"), A("browser.kept.about.v1", "dev.mini.browser"), A("browser.team.pages.v1", "dev.mini.browser"), A("browser.history.search.v1", "dev.mini.browser"), A("notes.get.v1", "dev.mini.notes"),
  A("files.read.v1", "dev.mini.files"), A("editor.read.v1", "dev.mini.editor"), A("agent.conversations.read.v1", "dev.mini.agent"), A("teamboard.tasks.list.v1", "dev.mini.teamboard"),
];
const hit = (kind: CrossKind, more: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:${APP[kind]}:x1`, kind, title: "Shown title", appId: APP[kind] ?? "", ref: "x1", workspace: "w1", ...more });
/** Gather `h` while its app answers with `out` (or fails). */
async function gather(h: CrossHit, out: unknown, more: { actions?: ActionInfo[]; workspace?: () => string } = {}) {
  const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => { void r; if (out instanceof Error) throw out; return { status: "ok", invocation: "i", output: out } as InvokeResponse; });
  const got = await gatherHit(h, { actions: more.actions ?? ACTIONS, invoke, context: () => ({ workspace: more.workspace?.() ?? "w1" }) as never, timeoutMs: 40 });
  return { got, calls: invoke.mock.calls.map((c) => c[0]) };
}

describe("the exact fields that leave", () => {
  it("a tab: its address and title as they are now, and nothing else the Browser said of it", async () => {
    const { got } = await gather(hit("tab"), { tabs: [{ id: "x1", url: "https://a.example/now", title: "Now", group: "SECRET-GROUP", profile: "SECRET-PROFILE", lastActive: 5 }] });
    expect(got).toEqual({ ok: true, intent: "share.url", data: { url: "https://a.example/now", title: "Now" } });
  });

  it("a page from the history: its address and title, or its site for a title", async () => {
    expect((await gather(hit("history", { url: "https://a.example/h", title: "Fares" }), {})).got).toEqual({ ok: true, intent: "share.url", data: { url: "https://a.example/h", title: "Fares" } });
    expect((await gather(hit("history", { url: "https://a.example/", title: "" }), {})).got).toMatchObject({ data: { url: "https://a.example/", title: "a.example" } });
  });

  it("a note: its title, text and the way back to it, read in the workspace it was found in", async () => {
    const { got, calls } = await gather(hit("note"), { note: { id: "x1", title: "Trip", text: "Pack\nPassport", kind: "note", pinned: true } });
    expect(got).toEqual({ ok: true, intent: "share.text", data: { title: "Trip", text: "Pack\nPassport", back: { view: "main", params: { noteId: "x1" } } } });
    expect(calls).toEqual([{ action: "notes.get.v1", input: { id: "x1", expectedWorkspace: "w1" }, context: { workspace: "w1" } }]);
  });

  it("a small file: its name and text; a big one, a picture or a PDF: its name and path", async () => {
    const file = hit("file", { ref: "docs/a.md", title: "a.md" });
    const small = await gather(file, { path: "docs/a.md", size: 4, preview: { kind: "markdown", content: "# Hi", outline: ["Hi"] }, revision: "0" });
    expect(small.got).toEqual({ ok: true, intent: "share.text", data: { title: "a.md", text: "# Hi" } });
    expect(small.calls[0]?.input).toEqual({ path: "docs/a.md", maxBytes: FILE_TEXT_MAX, trackRecent: false, source: true });
    expect((await gather(file, { preview: { kind: "json", source: '{"a":1}', content: "{\n}" } })).got).toMatchObject({ data: { text: '{"a":1}' } });
    // A table is read as rows, which are no text: its text is asked for beside them, or only its name would go.
    const table = await gather({ ...file, ref: "docs/b.csv", title: "b.csv" }, { preview: { kind: "csv", rows: [["day", "cost"]], source: "day,cost\n1,20" } });
    expect(table.got).toMatchObject({ data: { title: "b.csv", text: "day,cost\n1,20" } });
    expect(table.calls[0]?.input).toMatchObject({ source: true });
    for (const kind of ["oversize", "image", "pdf", "binary", "csv"]) expect((await gather(file, { preview: { kind, summary: "x" } })).got).toEqual({ ok: true, intent: "share.text", data: { title: "a.md", text: "docs/a.md" } });
  });

  it("a file open in the Editor: its text, or its path when the Editor cannot read it", async () => {
    const file = hit("recent", { ref: "src/a.ts", title: "a.ts" });
    expect((await gather(file, { path: "src/a.ts", content: "let a;", sha256: "x" })).got).toEqual({ ok: true, intent: "share.text", data: { title: "a.ts", text: "let a;" } });
    expect((await gather(file, new Error("too big"))).got).toEqual({ ok: true, intent: "share.text", data: { title: "a.ts", text: "src/a.ts" } });
  });

  it("a chat: Mini's last answer, not what the person wrote", async () => {
    const { got } = await gather(hit("chat"), { id: "x1", title: "T", text: "You: MY-WORDS", turns: [{ who: "mini", text: "First" }, { who: "you", text: "MY-WORDS" }, { who: "mini", text: "Last" }, { who: "you", text: "MY-WORDS" }] });
    expect(got).toEqual({ ok: true, intent: "share.text", data: { title: "Shown title", text: "Last", back: { view: "main", params: { conversationId: "x1" } } } });
    expect((await gather(hit("chat"), { turns: [{ who: "you", text: "MY-WORDS" }] })).got).toEqual({ ok: false, message: "That chat has no answer to send yet." });
  });

  it("an event: its title, when it is and its notes, on the day it was found, without who is on it or its call", async () => {
    const actions = [A("schedule.events.list.v1", "dev.mini.schedule")];
    const talk = hit("event", { appId: "dev.mini.schedule", title: "Talk", params: { eventId: "x1", day: "2026-12-28" } });
    const e = { id: "x1", title: "Talk", start: "2026-12-28T10:00:00", end: "2026-12-28T11:00:00", notes: "Bring figures", people: ["SECRET-NAME"], host: "SECRET-HOST", link: "https://call.example/SECRET" };
    const { got, calls } = await gather(talk, { events: [e] }, { actions });
    expect(got).toMatchObject({ ok: true, intent: "share.text", data: { title: "Talk", text: expect.stringMatching(/^Talk\n\n.*2026.* to .*\n\nBring figures$/), back: { view: "main", params: { eventId: "x1", day: "2026-12-28" } } } });
    expect(JSON.stringify(got)).not.toContain("SECRET");
    expect(calls[0]?.input).toEqual({ from: "2026-12-28", to: "2026-12-28", limit: 100 });
    expect((await gather(talk, { events: [{ ...e, private: true }] }, { actions })).got).toMatchObject({ ok: false });
    expect(sendSource({ id: "e", kind: "event", title: "Talk", data: { ...talk, facts: { private: true } } }, { typed: "", selection: null }, actions)).toBeNull();
  });

  it("a board task: its title, notes and due day, without who it is for", async () => {
    const { got } = await gather(hit("task"), { tasks: [{ id: "other", title: "No" }, { id: "x1", title: "Book it", notes: "By train", due: "2026-12-31", assignee: "SOMEONE", createdBy: "SOMEONE" }] });
    expect(got).toEqual({ ok: true, intent: "share.text", data: { title: "Book it", text: "Book it\n\nBy train\n\nDue 2026-12-31", back: { view: "main", params: { task: "x1", taskId: "x1" } } } });
  });

  it("words: a page when they are one web address, else the text alone", () => {
    expect(wordsData("https://a.example/x")).toEqual({ ok: true, intent: "share.url", data: { url: "https://a.example/x", title: "a.example/x" } });
    expect(wordsData("see https://a.example/x")).toEqual({ ok: true, intent: "share.text", data: { text: "see https://a.example/x" } });
    expect(wordsData("javascript:alert(1)")).toMatchObject({ intent: "share.text" });
  });

  it("keeps to the host's limits, in bytes", async () => {
    const { got } = await gather(hit("note"), { note: { title: "é".repeat(600), text: "x" } });
    expect(new TextEncoder().encode(got.ok ? String(got.data.title) : "é".repeat(600)).length).toBeLessThanOrEqual(500);
    expect((await gather(hit("note"), { note: { title: "Long", text: "é".repeat(600_000) } })).got).toEqual({ ok: false, message: "That is too long to send to another app." });
  });
});

describe("what never leaves", () => {
  it("a private tab, even if the Browser listed one, and a tab that is gone", async () => {
    const r = await gather(hit("tab"), { tabs: [{ id: "x1", url: "https://secret.example/", title: "SECRET", private: true }] });
    expect(r.got.ok).toBe(false);
    expect(JSON.stringify(r.got)).not.toMatch(/secret/i);
    expect((await gather(hit("tab"), { tabs: [] })).got.ok).toBe(false);
  });

  it("a page the team shares, unless it was taken off the list meanwhile", async () => {
    const t = hit("teampage", { url: "https://a.example/t", title: "Tides" });
    const there = await gather(t, { pages: [{ url: "https://a.example/t", title: "Tides" }] });
    expect(there.got).toMatchObject({ ok: true });
    expect((await gather(t, { pages: [] })).got).toEqual({ ok: false, message: "“Tides” is no longer on the team’s list, so it was not sent." });
  });
  it("a bookmark the Browser does not share with other apps: one made in a private tab", async () => {
    const b = hit("bookmark", { url: "https://a.example/b", title: "Kept" });
    const shared = await gather(b, { sections: [{ id: "bookmark", items: [{ id: "x1" }] }] });
    expect(shared.got).toEqual({ ok: true, intent: "share.url", data: { url: "https://a.example/b", title: "Kept" } });
    expect(shared.calls[0]?.input).toEqual({ subject: { kind: "page", url: "https://a.example/b" }, limit: 50 });
    const refusal = { ok: false, message: "The Browser does not share that bookmark with other apps. It may be from a private tab." };
    expect((await gather(b, { sections: [] })).got).toEqual(refusal);
    // The same page is also kept as another bookmark, or only as one from the same site.
    expect((await gather(b, { sections: [{ id: "bookmark", items: [{ id: "x2" }] }, { id: "site-bookmarks", items: [{ id: "x1" }] }] })).got).toEqual(refusal);
    expect((await gather(b, new Error("off"))).got.ok).toBe(false);
  });

  it("a private chat: the Agent's refusal is passed on", async () => {
    expect((await gather(hit("chat"), new Error("That chat was private."))).got).toEqual({ ok: false, message: "Mini could not send “Shown title”. That chat was private." });
  });

  it("a page that is not on the web", async () => {
    for (const url of ["about:blank", "file:///etc/passwd", "javascript:alert(1)"]) expect((await gather(hit("history", { url }), {})).got).toEqual({ ok: false, message: "Only a web page can be sent to another app." });
  });

  it("anything from another workspace, found there or left while it was read", async () => {
    const other = await gather(hit("note", { workspace: "w2" }), { note: { text: "x" } });
    expect(other.got.ok).toBe(false);
    expect(other.calls).toEqual([]);
    let now = 0;
    expect((await gather(hit("note"), { note: { text: "x" } }, { workspace: () => (now++ ? "w2" : "w1") })).got).toEqual({ ok: false, message: "The workspace changed before that was sent. Search again here." });
  });

  it("reads only through the row's own app, and only with an action that changes nothing", async () => {
    for (const bad of [A("notes.get.v1", "dev.mini.notes", "local"), A("notes.get.v1", "dev.other.app")]) {
      const r = await gather(hit("note"), { note: { text: "x" } }, { actions: [bad] });
      expect(r.got.ok).toBe(false);
      expect(r.calls).toEqual([]);
    }
  });

  it("gives up on an app that does not answer", async () => {
    const got = await gatherHit(hit("note"), { actions: ACTIONS, invoke: () => new Promise(() => {}), context: () => ({ workspace: "w1" }) as never, timeoutMs: 5 });
    expect(got).toEqual({ ok: false, message: "Mini could not send “Shown title”. Its app is taking too long. Try again." });
  });
});

describe("which rows can be sent", () => {
  const row = (id: string, kind: PaletteItem["kind"], data?: unknown): PaletteItem => ({ id, kind, title: id, data });
  const words = { typed: " buy milk ", selection: { text: "Gate 4", from: "Browser", appId: "dev.mini.browser" } };

  it("found things whose app can be read, never a bot, a recipe or a row that only opens something", () => {
    for (const k of ["tab", "bookmark", "history", "note", "file", "recent", "chat", "task"] as const) expect(sendSource(row(k, k, hit(k)), words, ACTIONS)).toEqual({ kind: "hit", hit: hit(k) });
    expect(sendSource(row("n", "note", hit("note")), words, [])).toBeNull();
    for (const k of ["bot", "recipe"] as const) expect(sendSource(row(k, k, hit(k)), words, ACTIONS)).toBeNull();
    for (const r of [row("app:x", "app"), row("command:x", "view"), row("page:settings", "setting"), row("action:x", "action")]) expect(sendSource(r, words, ACTIONS)).toBeNull();
  });

  it("a copied entry, the selected text with the app it is from, and what was typed on the rows about it", () => {
    expect(sendSource(row("clip:1", "clipboard", { text: "copied" }), words, [])).toMatchObject({ text: "copied", from: "your clipboard" });
    expect(sendSource(row("sel:note", "verb"), words, [])).toMatchObject({ text: "Gate 4", from: "Browser", appId: "dev.mini.browser", label: "Send the selected text to…" });
    expect(sendSource(row("agent:ask", "agent"), words, [])).toEqual({ kind: "words", text: "buy milk", from: "the command bar", label: "Send what you typed to…" });
    expect(sendSource(row("agent:ask", "agent"), { typed: " ", selection: null }, [])).toBeNull();
  });
});
