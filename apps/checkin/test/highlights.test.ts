import { describe, expect, it, vi } from "vitest";
import type { Update } from "../src/core";
import { answersOf, asText, fits, groupsOf, headline, highlightProblem, markId, momentsOf, newsFor, newsTitle, newsTo, outdated, peopleIn, reactId, readSeen, thanksId, wordsIn, type HighlightEntry, type HighlightValue } from "../src/highlights";
import { followed, listHighlights, readOwn, setOwnHighlight } from "../src/ownHighlights";
import { key } from "../src/service";
import { summaryOf, summaryText } from "../src/weekSummary";

const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime(), NOW = at(17, 16), DAY = 86_400_000;
const body = (done: string) => `## Completed\n${done}\n\n## Up next\nNone\n\n## Blockers\nNone`;
const post = (id: string, day: number, who: string, done: string): Update => ({ id, createdAt: at(day), health: "on_track", body: body(done), author: { id: who, name: who === "u1" ? "Asha" : "Ben" } as Update["author"] });
const feed = [post("2", 16, "u1", "- Shipped the importer\n- Wrote notes"), post("1", 9, "me", "- Ran interviews")];
let seq = 0;
const entry = (id: string, by: string, value: HighlightValue, when = NOW): HighlightEntry => ({ id, by, at: when, seq: ++seq, value });
const about = (u: Update, line: string) => ({ on: u.id, said: u.createdAt, words: wordsIn(line), line });
const mark = (u: Update, line: string, by: string, who = (u.author as { id?: string }).id ?? "", when = NOW) => entry(markId(u.id, wordsIn(line), by), by, { kind: "mark", ...about(u, line), who, whoName: "Kept", name: by }, when);
const thank = (u: Update, line: string, by: string, text: string, when = NOW) => entry(thanksId(u.id, wordsIn(line), by), by, { kind: "thanks", ...about(u, line), to: (u.author as { id?: string }).id ?? "", toName: "Kept", text, name: by }, when);
const names: Record<string, string> = { u1: "Asha", me: "Ben", u3: "Cara" };
const look = { feed, me: "me", shared: true, nameOf: (id: string) => names[id] };
const [a, b] = feed as [Update, Update];

describe("what is kept", () => {
  it("takes only an entry whose id names its line and its writer, and no thanks to oneself", () => {
    const m = mark(a, "Shipped the importer", "me"), t = thank(a, "", "me", "");
    expect(highlightProblem(m.id, m.value)).toBeNull();
    expect(highlightProblem(t.id, t.value)).toBeNull();
    expect(highlightProblem(`${m.id}x:~me`, m.value)).not.toBeNull();
    expect(highlightProblem(thanksId("2", "", "u1"), { ...t.value, to: "u1" })).toContain("somebody else");
    expect(highlightProblem(t.id, { ...t.value, text: "x".repeat(201) })).not.toBeNull();
    expect(highlightProblem(reactId("2", "me"), { kind: "react", on: "2", say: ["well", "well"], name: "" })).not.toBeNull();
    expect(highlightProblem(reactId("2", "me"), { kind: "react", on: "2", say: ["well"], name: "" })).toBeNull();
  });

  it("joins marks and thanks of one line, in the order of the check-in, and leaves out what it never said", () => {
    const all = [thank(a, "Wrote notes", "u3", "Clear"), mark(a, "Shipped the importer", "u3"), thank(a, "Shipped the importer", "me", "Saved me a day"), mark(a, "Never said this", "u3"), mark(b, "Ran interviews", "u3", "u1")];
    const found = momentsOf(all, look);
    expect(found.map(m => [m.line, m.who.name, m.marks.length, m.thanks.map(t => t.text)])).toEqual([["Shipped the importer", "Asha", 1, ["Saved me a day"]], ["Wrote notes", "Asha", 0, ["Clear"]]]);
    // Written in somebody else's name: the Portal recorded another person.
    expect(momentsOf([{ ...all[1] as HighlightEntry, by: "me" }], look)).toEqual([]);
  });

  it("keeps what has left the list, and not what was taken away", () => {
    const old = post("old", 1, "u1", "- Older"), between = post("x", 12, "u1", "- Deleted");
    expect(momentsOf([mark(between, "Deleted", "u3")], look)).toEqual([]);
    expect(momentsOf([mark(between, "Deleted", "u3")], { ...look, feed: null })).toHaveLength(1);
    const full = Array.from({ length: 50 }, (_, i) => post(`p${i}`, 16, "u1", "- A"));
    expect(momentsOf([mark(old, "Older", "u3")], { ...look, feed: full })[0]).toMatchObject({ line: "Older", listed: false });
  });

  it("lets my old short answers go once their room is needed, and nothing else", () => {
    const gone = NOW - 31 * DAY, x = (on: string, by: string) => entry(reactId(on, by), by, { kind: "react", on, say: ["well"], name: "" }, gone);
    expect(outdated([x("zz", "me"), x("zz", "u3"), x("2", "me"), mark(post("zz", 1, "u1", "- A"), "A", "me", "u1", gone)], "me", feed, NOW, 8)).toEqual([reactId("zz", "me")]);
    expect(outdated([x("zz", "me")], "me", feed, NOW, 2000)).toEqual([]);
  });
});

describe("what it says", () => {
  const all = momentsOf([mark(a, "Shipped the importer", "u3"), thank(a, "Shipped the importer", "me", "Saved me a day"), thank(b, "", "u3", ""), mark(b, "Ran interviews", "u3")], look);

  it("puts them by week and month, finds by person and words, and copies as text", () => {
    expect(groupsOf(all, "week", NOW).map(g => [g.title, g.items.length])).toEqual([["This week", 1], ["Last week", 2]]);
    expect(groupsOf(all, "month", NOW)).toHaveLength(1);
    expect(headline(all, NOW)).toBe("1 highlight and 1 thank-you this week");
    expect(peopleIn(all).map(p => p.name)).toEqual(["Asha", "Ben", "Cara"]);
    expect(all.filter(m => fits(m, "me", "")).map(m => m.line)).toEqual(["Shipped the importer", "Ran interviews", ""]);
    expect(all.filter(m => fits(m, null, "ASHA day")).map(m => m.line)).toEqual(["Shipped the importer"]);
    const text = asText(groupsOf(all, "week", NOW), true, NOW);
    expect(text).toContain("- Shipped the importer (Asha, ");
    expect(text).toContain("  - Thanks from Ben: “Saved me a day”");
    expect(text).toContain("- Thanks to Ben (");
  });

  it("tells whoever was thanked once: only of their own lines, and only what came since", () => {
    const news = newsFor(all, NOW - 1);
    expect(newsTitle(news)).toBe("Cara thanked you");
    expect(news.every(n => n.moment.mine)).toBe(true);
    expect(newsFor(all, newsTo(news))).toEqual([]);
    expect(newsTitle(newsFor(momentsOf([mark(b, "Ran interviews", "u3")], look), 0))).toBe("Cara marked your work as a highlight");
    expect(readSeen({ to: 5 }, NOW)).toBe(5);
    expect(readSeen("broken", NOW)).toBe(NOW - 7 * DAY);
  });

  it("shows the short answers in one order, with who gave them", () => {
    const r = [entry(reactId("2", "u3"), "u3", { kind: "react", on: "2", say: ["know", "well"], name: "" }), entry(reactId("2", "me"), "me", { kind: "react", on: "2", say: ["well"], name: "" }), entry(reactId("2", "zz"), "u3", { kind: "react", on: "2", say: ["well"], name: "" })];
    expect(answersOf(r, look).get("2")?.map(x => [x.label, x.people.map(p => p.name)])).toEqual([["Well done", ["Cara", "Ben"]], ["Good to know", ["Cara"]]].map(([l, p]) => [l, expect.arrayContaining(p as string[])]));
  });

  it("goes into the week's summary once, and leaves it as it was without", () => {
    const base = { feed, back: 0, now: NOW, me: "me", people: undefined, entries: [], nameOf: look.nameOf };
    const text = summaryText(summaryOf({ ...base, good: all }));
    expect(text).toContain("Highlights\n- Shipped the importer (Asha)\n\nAlso completed\n- Wrote notes (Asha)");
    expect(text).toContain("Thanks\n- Ben to Asha, for Shipped the importer: “Saved me a day”");
    expect(text.match(/Shipped the importer \(/g)).toHaveLength(1);
    expect(summaryText(summaryOf(base))).toContain("Completed\n- Shipped the importer (Asha)\n- Wrote notes (Asha)");
    expect(summaryText(summaryOf(base))).not.toMatch(/Highlights|Thanks/);
  });
});

describe("on one's own", () => {
  const ctx = { workspace: "local:one" };
  const own = post("o", 16, "", "- Fixed the tap\n- Paid rent");
  const kv = new Map<string, unknown>();
  const client = {
    get: async <T,>(k: string) => (kv.get(k) as T) ?? null, set: vi.fn(), request: vi.fn(), invoke: vi.fn(),
    history: async (op: string, a: Record<string, unknown>) => {
      if (op === "getMany") return { values: Object.fromEntries((a.keys as string[]).filter(k => kv.has(k)).map(k => [k, kv.get(k)])) };
      kv.set(a.key as string, (a.replacement as { value: unknown }).value);
      return { swapped: true };
    },
  };
  const K = key(ctx, "");
  it("marks a line for the agent, says how to take it back, and refuses in a team", async () => {
    kv.set(`${K}updates`, [own]);
    const out = await setOwnHighlight(client, ctx, { checkin: "o", line: "- fixed the tap" }, NOW);
    expect(out).toMatchObject({ highlight: true, line: "Fixed the tap", undo: { action: "checkin.highlight.set.v1", input: { checkin: "o", line: "Fixed the tap", on: false } } });
    expect(readOwn(kv.get(`${K}highlights`))).toHaveLength(1);
    expect((await setOwnHighlight(client, ctx, { checkin: "o", line: "Fixed the tap" })).undo).toBeUndefined();
    await setOwnHighlight(client, ctx, out.undo?.input as never);
    expect(readOwn(kv.get(`${K}highlights`))).toEqual([]);
    await expect(setOwnHighlight(client, ctx, { checkin: "o", line: "Something else" })).rejects.toMatchObject({ code: "not_found" });
    await expect(setOwnHighlight(client, { account: "acct", org: "o", workspace: "portal/ws1", project: "p" }, { checkin: "o", line: "x" })).rejects.toMatchObject({ code: "forbidden" });
  });
  it("follows a line that was reworded, and refuses a list it cannot read", () => {
    const kept = [{ on: "o", said: own.createdAt, words: wordsIn("Fixed the tap"), line: "Fixed the tap", at: 1 }];
    expect(followed(kept, own, { ...own, body: body("- Fixed the kitchen tap\n- Paid rent") })[0]?.line).toBe("Fixed the kitchen tap");
    expect(followed(kept, own, { ...own, body: body("- Paid rent") })).toEqual(kept);
    expect(() => readOwn({ a: 1 })).toThrow("could not be read");
  });
  it("says when a project's are not known here, and checks the days it is given", () => {
    expect(listHighlights(null, {})).toMatchObject({ known: false, highlights: [], more: 0 });
    expect(() => listHighlights([], { since: "yesterday" })).toThrow("must be a day");
  });
});
