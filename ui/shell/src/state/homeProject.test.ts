import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { nowRows } from "./home";
import { CARD_ROWS, heldTitle, heldWhen, outsideWords, ownFirst, projectCards, projectNow, WIDE_ROWS } from "./homeProject";
import { itemOf, type ProjectItem } from "./projects";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser", N = "dev.mini.notes", A = "dev.mini.agent";
const NAMES: Record<string, string> = { [B]: "Browser", [N]: "Notes", [A]: "Agent" };
const name = (id: string) => NAMES[id] ?? id;
const tab = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, ...x });
const note = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, ...x });
const chat = (id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId: A, id, kind: "chat", title: `Chat ${id}`, ...x });
const run = (id: string, parentId: string): SbEntry => ({ appId: A, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Task ${id}`, parentId, lastActiveAt: 1, state: { agent: true, loading: true } });
const of = (...rows: SbEntry[]) => ({ items: rows.map((r, i) => itemOf(r, i + 1)).filter((i): i is ProjectItem => i !== null) });
const request = { id: "q", status: "pending", createdAt: 1, actor: { kind: "agent", runId: "x", appId: A }, detail: {} } as unknown as ApprovalRequest;

describe("Right now in a project", () => {
  it("keeps what the project holds, a run through its chat, and every request, and counts the rest", () => {
    const rows = nowRows([chat("c1"), run("r1", "c1"), run("r2", "c2"), note("n", { state: { loading: true } }), note("other", { state: { loading: true } })], [request], 5).rows;
    const mine = projectNow(of(chat("c1"), note("n")), rows);
    expect(mine.rows.map((r) => (r.kind === "request" ? r.request.id : r.entry.id)).sort()).toEqual(["n", "q", "run:r1"]);
    expect(mine.outside).toBe(2);
  });
  it("says how many are elsewhere", () => {
    expect(outsideWords(2, 3)).toBe("2 more outside this project");
    expect(outsideWords(1, 0)).toBe("1 outside this project");
  });
});

describe("the cards", () => {
  it("are one per app: the most things first and large, then by name, each with its share", () => {
    const p = of(note("n"), chat("c"), tab("a"), tab("b"));
    const cards = projectCards(p, [], name);
    expect(cards.map((c) => [c.name, c.held.length, c.share, c.wide, c.shown])).toEqual([["Browser", 2, 0.5, true, WIDE_ROWS], ["Agent", 1, 0.25, false, CARD_ROWS], ["Notes", 1, 0.25, false, CARD_ROWS]]);
  });
  it("list what is there now first, as the sidebar does, under its name of now", () => {
    const [card] = projectCards(of(tab("a"), tab("b"), tab("c")), [tab("b", { title: "Renamed" })], name);
    expect(card?.held.map(heldTitle)).toEqual(["Renamed", "Page c", "Page a"]);
  });
  it("leave out, and do not count, what is private or hidden now", () => {
    const cards = projectCards(of(tab("a"), note("n")), [tab("a"), note("n", { redacted: true })], name);
    expect(cards.map((c) => [c.name, c.share])).toEqual([["Browser", 1]]);
    expect(projectCards(of(note("n")), [note("n", { private: true })], name)).toEqual([]);
  });
  it("say open only of what is open, else when it was used, else nothing", () => {
    const at = (e: SbEntry | null) => heldWhen({ item: of(tab("a")).items[0] as ProjectItem, live: e });
    expect([at(tab("a", { lastActiveAt: 7 })), at(note("n", { lastActiveAt: 7 })), at(chat("c", { lastActiveAt: 7, state: { active: true } })), at(note("n")), at(null)]).toEqual(["open", 7, "open", null, null]);
  });
});

it("the project's own apps come first, in its order", () => {
  expect(ownFirst([{ id: "x" }, { id: N }, { id: B }], [B, "gone", N]).map((a) => a.id)).toEqual([B, N, "x"]);
});
