// BRW-02, Ask Mini from the address bar: a question gets an "Ask Mini: …" row that leads the list and takes a plain Enter;
// searches, addresses and short words are left as they were.
import { describe, expect, it } from "vitest";
import { askRow, looksLikeQuestion, suggest } from "./suggest";
import { enterPick, resolveCommit } from "./omnibox";
import { suggestionRows } from "./toolbar";
import type { HistoryEntry } from "./types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const engine = "duckduckgo" as const;
const hist = (url: string, title: string): HistoryEntry => ({ url, title, visitedAt: NOW - 3600_000, by: "you" });
const input = { tabs: [], history: [hist("https://harbourline.example/ferry", "Why ferries run late")], bookmarks: [], engine, now: NOW };

describe("looksLikeQuestion", () => {
  it("takes words ending in a question mark, or three or more words opening with a question word", () => {
    expect(looksLikeQuestion("why do ferries run on the half hour?")).toBe(true);
    expect(looksLikeQuestion("ferry timetable saltmere?")).toBe(true);
    expect(looksLikeQuestion("how does a tide clock work")).toBe(true);
    expect(looksLikeQuestion("What's new in Tauri")).toBe(true);
  });
  it("leaves plain searches, single words and addresses alone", () => {
    expect(looksLikeQuestion("ferry timetable saltmere")).toBe(false);
    expect(looksLikeQuestion("why?")).toBe(false);
    expect(looksLikeQuestion("how to")).toBe(false);
    expect(looksLikeQuestion("harbourline.example")).toBe(false);
    expect(looksLikeQuestion("   ")).toBe(false);
  });
});

describe("the Ask Mini row", () => {
  it("leads the list for a question, above the pages that match its words, and keeps the web search", () => {
    const rows = suggest("why ferries run late", input);
    expect(rows[0]).toEqual(askRow("why ferries run late"));
    expect(rows[0]!.title).toBe("Ask Mini: why ferries run late");
    expect(rows.some((r) => r.kind === "history")).toBe(true);
    expect(rows.at(-1)!.kind).toBe("search");
  });
  it("is not offered for a plain search or an address", () => {
    expect(suggest("ferry timetable", input).some((r) => r.kind === "ask")).toBe(false);
    expect(suggest("harbourline.example/ferry", input).some((r) => r.kind === "ask")).toBe(false);
  });
  it("takes a plain Enter, so the question asks Mini instead of searching", () => {
    const q = "why do ferries run on the half hour?";
    const rows = suggest(q, input);
    const pick = enterPick(q, rows, 0, false, engine);
    expect(pick?.kind).toBe("ask");
    expect(resolveCommit(q, pick, {}, engine)).toEqual({ kind: "ask", query: q });
  });
  it("asks on the row even with Option held (asking in the background is not built), and a search row still searches", () => {
    const q = "how does a tide clock work";
    const rows = suggest(q, input);
    expect(resolveCommit(q, rows[0], { alt: true }, engine)).toEqual({ kind: "ask", query: q });
    const search = rows.find((r) => r.kind === "search");
    expect(resolveCommit(q, search, {}, engine)).toMatchObject({ kind: "open", beside: false });
  });
  it("moving the highlight down to the search row searches", () => {
    const q = "how does a tide clock work";
    const rows = suggest(q, input);
    const i = rows.findIndex((r) => r.kind === "search");
    expect(enterPick(q, rows, i, true, engine)?.kind).toBe("search");
  });
  it("an empty field never asks", () => {
    expect(resolveCommit("  ", askRow("x"), {}, engine)).toBeNull();
  });
  it("reaches the shell's band as a row the band can draw, marked as what Enter takes", () => {
    const q = "why do ferries run on the half hour?";
    const rows = suggest(q, input);
    const out = suggestionRows(q, rows, undefined, enterPick(q, rows, 0, false, engine));
    expect(out[0]).toMatchObject({ kind: "ask", title: `Ask Mini: ${q}`, url: "", label: "Ask Mini", enter: true });
    expect(out[0]!.complete).toBeUndefined();
  });
});
