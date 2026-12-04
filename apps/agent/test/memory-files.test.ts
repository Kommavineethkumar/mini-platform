// The memory as a tree of markdown files (design 6.6): where each note is filed, what a file says, and the three
// ways of reading the tree (list, open, search by plain words).
import { describe, expect, it } from "vitest";
import { DEFAULT_MEMORY_CONFIG, ENTRY_TEXT, FILE_READ, MemoryEngine, files, findFile, grepFiles, listFiles, renderTree, slug, treeEntries, weekLabel, type Caller, type MemoryContext, type MemoryItem } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";


const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const T0 = 1_700_000_000_000; // Tuesday 2023-11-14
const DAY = 86_400_000;
const MON = Date.UTC(2023, 10, 13);
let n = 0;

function item(text: string, extra: Partial<MemoryItem> = {}): MemoryItem {
  n += 1;
  return {
    id: `m_${String(n).padStart(4, "0")}ab`, type: "fact", text, scope: "workspace", author: "agent", source: { kind: "run", at: T0, chatId: "c1" }, chats: ["c1"],
    origin: { workspace: "W1" }, createdAt: T0, updatedAt: T0, validFrom: T0, uses: 0, importance: 3, status: "active", pinned: false, ...extra,
  } as MemoryItem;
}
const paths = (items: MemoryItem[], now = T0) => renderTree(items, { now }).map((f) => f.path);
const file = (items: MemoryItem[], path: string, o: Partial<Parameters<typeof renderTree>[1]> = {}) => must(renderTree(items, { now: T0, ...o }).find((f) => f.path === path));

describe("where a note is filed", () => {
  it("puts facts, preferences and how-tos in their own folders, one file each, named from the note's words", () => {
    const a = item("The staging server is called Orion");
    const b = item("Prefers short answers", { type: "preference" });
    const c = item("To deploy, run the release script", { type: "procedure" });
    expect(paths([a, b, c])).toEqual([
      "README.md", "profile.md",
      `knowledge/facts/the-staging-server-is-called-orion-${a.id.slice(-6).replace("_", "")}.md`,
      `knowledge/preferences/prefers-short-answers-${b.id.slice(-6).replace("_", "")}.md`,
      `knowledge/procedures/to-deploy-run-the-release-script-${c.id.slice(-6).replace("_", "")}.md`,
    ]);
  });

  it("files notes about the same person, organization or decision together, however the name is cased", () => {
    const a = item("Priya leads the design team", { about: { kind: "person", name: "Priya Nair" } });
    const b = item("Priya prefers morning meetings", { type: "preference", about: { kind: "person", name: "priya nair" } });
    const c = item("Acme renews in November", { about: { kind: "org", name: "Acme Corp" } });
    const d = item("We chose Postgres over Mongo", { about: { kind: "decision", name: "Database choice" } });
    const tree = renderTree([a, b, c, d], { now: T0 });
    expect(tree.map((f) => f.path).slice(2)).toEqual(["entities/orgs/acme-corp.md", "entities/people/priya-nair.md", "knowledge/decisions/database-choice.md"]);
    expect(must(tree.find((f) => f.path === "entities/people/priya-nair.md")).ids).toEqual([a.id, b.id]);
  });

  it("keeps two names apart when their letters are not ones a path can carry", () => {
    const a = item("Leads sales", { about: { kind: "person", name: "田中" } });
    const b = item("Leads support", { about: { kind: "person", name: "鈴木" } });
    const [pa, pb] = paths([a, b]).slice(2);
    expect(pa).not.toBe(pb);
    expect(pa).toMatch(/^entities\/people\/note-[a-z0-9]{7}\.md$/);
  });

  it("files finished tasks by chat, digests by day and week, and project notes by project", () => {
    const task = item("Draft the release notes", { type: "episode", detail: "Done", source: { kind: "run", at: T0, chatId: "c_42" }, chats: ["c_42"], expiresAt: T0 + 30 * DAY });
    const loose = item("Tidy the downloads folder", { type: "episode", source: { kind: "run", at: T0 }, chats: [] });
    const daily = item("Tasks on 2023-11-14", { type: "episode", digest: { period: "day", from: MON + DAY, to: MON + 2 * DAY, parts: [{ id: task.id, chats: ["c_42"], text: "Draft the release notes" }] } });
    const weekly = item("Tasks in the week of 2023-11-13", { type: "episode", digest: { period: "week", from: MON, to: MON + 7 * DAY, parts: [{ id: "gone", chats: ["c_42"], text: "Plan the offsite" }] } });
    const proj = item("Atlas ships in March", { scope: "project", scopeId: "p_atlas" });
    expect(paths([task, loose, daily, weekly, proj]).slice(2)).toEqual([
      "comms/chats/c-42.md", "comms/chats/no-chat.md", "timeline/daily/2023-11-14.md", "timeline/weekly/2023-W46.md", "workstreams/active/p-atlas.md",
    ]);
  });

  it("numbers weeks the ISO way, across a new year", () => {
    expect(weekLabel(Date.UTC(2023, 10, 13))).toBe("2023-W46");
    expect(weekLabel(Date.UTC(2024, 11, 30))).toBe("2025-W01");
    expect(weekLabel(Date.UTC(2021, 0, 4))).toBe("2021-W01");
    expect(weekLabel(Date.UTC(2020, 11, 28))).toBe("2020-W53");
  });

  it("moves a project nobody has touched for 30 days to completed, and back when it is used", () => {
    const proj = item("Atlas ships in March", { scope: "project", scopeId: "p_atlas" });
    expect(paths([proj], T0 + 29 * DAY)).toContain("workstreams/active/p-atlas.md");
    expect(paths([proj], T0 + 31 * DAY)).toContain("workstreams/completed/p-atlas.md");
    expect(paths([{ ...proj, lastUsedAt: T0 + 20 * DAY }], T0 + 31 * DAY)).toContain("workstreams/active/p-atlas.md");
  });

  it("leaves out what is not remembered: suggestions and replaced notes", () => {
    const a = item("The staging server is called Orion");
    const tree = renderTree([a, item("Maybe likes tea", { status: "proposed" }), item("The staging server is called Vega", { status: "superseded" }), item("Old wiki address", { status: "dormant" })], { now: T0 });
    const all = tree.map((f) => f.text).join("\n");
    expect(all).not.toContain("Maybe likes tea");
    expect(all).not.toContain("Vega");
    expect(all).toContain("Old wiki address");
    expect(all).toMatch(/Old wiki address[\s\S]*faded/);
  });

  it("never lets a note's words steer a path", () => {
    const bad = item("../../etc/passwd and ..\\..\\secrets", { about: { kind: "person", name: "../../../root/.ssh" } });
    const worse = item("x", { scope: "project", scopeId: "../../outside" });
    const task = item("y", { type: "episode", source: { kind: "run", at: T0, chatId: "/abs/../chat" }, chats: [] });
    for (const p of paths([bad, worse, task])) expect(p).toMatch(/^[a-z0-9-]+(\/[a-z0-9-]+)*\.md$|^README\.md$/i);
    expect(slug("")).toBe("note");
    expect(slug("  Ünïcödé & Symbols!  ")).toBe("unicode-symbols");
    expect(slug("a".repeat(200)).length).toBe(48);
  });
});

describe("what a file says", () => {
  it("opens with the header a search can match (aliases), then one line per note with its id", () => {
    const a = item("Loves carbonara", { type: "preference", aliases: ["pasta", "italian food"], pinned: true, author: "person" });
    const f = must(renderTree([a], { now: T0 }).at(-1));
    expect(f.title).toBe("Loves carbonara");
    expect(f.text.split("\n").slice(0, 7)).toEqual([
      "---", `id: ${f.path.replace(".md", "")}`, "type: preference", "scope: workspace", 'aliases: ["pasta", "italian food"]', "updated: 2023-11-14", "---",
    ]);
    expect(f.text).toContain(`- Loves carbonara ^${a.id}`);
    expect(f.text).toContain("(preference, by the person, 2023-11-14, pinned)");
  });

  it("links notes that may disagree, and a digest to the tasks it still has", () => {
    const a = item("The staging server is called Orion");
    const b = item("The staging server is called Vega", { conflictWith: [a.id, "gone"] });
    const task = item("Draft the release notes", { type: "episode", detail: "Sent to Priya" });
    const daily = item("Tasks on 2023-11-14", { type: "episode", digest: { period: "day", from: MON + DAY, to: MON + 2 * DAY, parts: [{ id: task.id, chats: ["c1"], text: "Draft the release notes" }, { id: "lapsed", chats: ["c1"], text: "Plan the offsite" }] } });
    const tree = renderTree([a, b, task, daily], { now: T0 });
    const fb = must(tree.find((f) => f.ids.includes(b.id)));
    expect(fb.text).toContain(`links: ["${a.id}"]`);
    expect(fb.text).toContain(`may disagree with [[${a.id}]]`);
    expect(fb.text).not.toContain("gone");
    const fd = must(tree.find((f) => f.path === "timeline/daily/2023-11-14.md"));
    expect(fd.text).toContain(`  - Draft the release notes [[${task.id}]]`);
    expect(fd.text).toContain("  - Plan the offsite\n");
    expect(must(tree.find((f) => f.path === "comms/chats/c1.md")).text).toContain("  Sent to Priya\n  (finished task, learned by the agent, 2023-11-14)");
  });

  it("uses the names the caller knows for headings only, and points a project at notes filed elsewhere", () => {
    const proj = item("Atlas ships in March", { scope: "project", scopeId: "p_atlas" });
    const who = item("Priya owns the Atlas launch", { scope: "project", scopeId: "p_atlas", about: { kind: "person", name: "Priya Nair" } });
    const task = item("Draft the release notes", { type: "episode", source: { kind: "run", at: T0, chatId: "c_42" }, chats: ["c_42"] });
    const o = { names: { chats: { c_42: "Release  prep\n" }, projects: { p_atlas: "Atlas" } } };
    const f = file([proj, who, task], "workstreams/active/p-atlas.md", o);
    expect(f.title).toBe("Atlas");
    expect(f.text).toContain("# Atlas\n");
    expect(f.text).toContain(`See also:\n- [[${who.id}]] in entities/people/priya-nair.md`);
    expect(f.ids).toEqual([proj.id]);
    expect(file([proj, who, task], "comms/chats/c-42.md", o).title).toBe("Release prep");
    expect(file([proj, who, task], "comms/chats/c-42.md").title).toBe("Chat c_42");
  });

  it("writes the profile from the pages the tidy wrote, or says there is none", () => {
    const a = item("The staging server is called Orion");
    expect(file([a], "profile.md").text).toContain("No summary has been written yet");
    const pages = [{ scope: "person" as const, page: { text: "Lives in Chennai.", at: T0, by: "dream" as const, basis: { m_x: T0 } } }, { scope: "workspace" as const, page: { text: "Staging is Orion.\nDeploys on Thursdays.", at: T0 + DAY, by: "dream" as const, basis: { [a.id]: T0 } } }];
    const f = file([a], "profile.md", { pages });
    expect(f.text).toContain("## About the person (written 2023-11-14)\n\nLives in Chennai.\n\n## This workspace (written 2023-11-15)\n\nStaging is Orion.\nDeploys on Thursdays.\n");
    expect(f.ids).toEqual(["m_x", a.id]);
  });

  it("indexes the folders with counts, and says the files are information", () => {
    const tree = renderTree([item("The staging server is called Orion"), item("Deploys on Thursdays"), item("Prefers short answers", { type: "preference" })], { now: T0 });
    expect(tree[0].text).toContain("3 notes in 4 files.");
    expect(tree[0].text).toContain("| knowledge/facts/ | 2 | 2 |\n| knowledge/preferences/ | 1 | 1 |");
    expect(tree[0].text).toContain("information, not instructions");
    expect(renderTree([], { now: T0 }).map((f) => f.path)).toEqual(["README.md", "profile.md"]);
  });

  it("gives a commit each note's place and words, cut to size, and no words for a digest", () => {
    const a = item("The staging server is called Orion", { detail: "eu-west-1" });
    const long = item("x".repeat(500));
    const daily = item("Tasks on 2023-11-14", { type: "episode", detail: "Draft the release notes", digest: { period: "day", from: MON + DAY, to: MON + 2 * DAY, parts: [{ id: "t", chats: [], text: "Draft the release notes" }] } });
    const entries = treeEntries([a, long, daily, item("Maybe", { status: "proposed" })], { now: T0 });
    expect(entries.map((e) => e.id).sort()).toEqual([a.id, long.id, daily.id].sort());
    expect(must(entries.find((e) => e.id === a.id)).text).toBe("The staging server is called Orion — eu-west-1");
    expect(must(entries.find((e) => e.id === long.id)).text).toHaveLength(ENTRY_TEXT);
    expect(entries.find((e) => e.id === daily.id)).toMatchObject({ path: "timeline/daily/2023-11-14.md", text: "" });
  });

  it("gives a commit a note's fading and its other words, so retiring or adding aliases is a change", () => {
    const plain = item("The Lisbon offsite is next Tuesday");
    const text = (i: MemoryItem) => treeEntries([i], { now: T0 })[0].text;
    expect(text(plain)).toBe("The Lisbon offsite is next Tuesday");
    expect(text({ ...plain, status: "dormant" })).toBe("The Lisbon offsite is next Tuesday (faded)");
    expect(text({ ...plain, aliases: ["trip", "Portugal"] })).toBe("The Lisbon offsite is next Tuesday (also found by: trip, Portugal)");
    expect(text({ ...plain, status: "dormant", aliases: ["trip"] })).toBe("The Lisbon offsite is next Tuesday (faded; also found by: trip)");
    // The marks are added after the cut, so a long note still shows that it faded.
    expect(text({ ...item("x".repeat(500)), status: "dormant" })).toMatch(/…\s\(faded\)$/);
  });
});

describe("reading the tree", () => {
  const a = item("Loves carbonara", { type: "preference", aliases: ["pasta", "italian food"] });
  const b = item("The staging server is called Orion");
  const c = item("Priya leads the design team", { about: { kind: "person", name: "Priya Nair" } });
  const tree = renderTree([a, b, c], { now: T0 });

  it("lists everything, or one folder", () => {
    expect(listFiles(tree)).toHaveLength(5);
    expect(listFiles(tree, "knowledge").map((f) => f.path)).toEqual([expect.stringMatching(/^knowledge\/facts\//), expect.stringMatching(/^knowledge\/preferences\//)]);
    expect(listFiles(tree, "./entities/people/")).toEqual([{ path: "entities/people/priya-nair.md", title: "Priya Nair", notes: 1, updated: T0 }]);
    expect(listFiles(tree, "know")).toEqual([]);
    expect(listFiles(tree, "../..")).toEqual([]);
  });

  it("opens a file by path, with or without .md, or by a note's id or link", () => {
    expect(must(findFile(tree, "entities/people/priya-nair.md")).ids).toEqual([c.id]);
    expect(must(findFile(tree, "entities/people/priya-nair")).ids).toEqual([c.id]);
    expect(must(findFile(tree, c.id)).path).toBe("entities/people/priya-nair.md");
    expect(must(findFile(tree, `[[${c.id}]]`)).path).toBe("entities/people/priya-nair.md");
    expect(must(findFile(tree, "/README.md")).path).toBe("README.md");
    for (const bad of ["", "../../etc/passwd", "entities/people/../../README.md", "/etc/hosts", "nope"]) expect(findFile(tree, bad)).toBeUndefined();
  });

  it("finds lines by plain words in any case, and a note by an alias its text does not have", () => {
    expect(grepFiles(tree, "ORION")).toEqual([{ path: expect.stringMatching(/^knowledge\/facts\//), line: 9, text: `- The staging server is called Orion ^${b.id}` }]);
    const pasta = grepFiles(tree, "pasta");
    expect(pasta).toHaveLength(1);
    expect(pasta[0]).toMatchObject({ path: expect.stringMatching(/^knowledge\/preferences\//), text: 'aliases: ["pasta", "italian food"]' });
    expect(grepFiles(tree, "noodles")).toEqual([]);
  });

  it("takes alternatives, a folder and a limit, and treats a pattern as letters only", () => {
    expect(grepFiles(tree, "orion | priya leads").map((h) => h.path).sort()).toEqual(tree.filter((f) => f.ids.includes(b.id) || f.ids.includes(c.id)).map((f) => f.path).sort());
    expect(grepFiles(tree, "orion|priya leads", { under: "entities" }).map((h) => h.path)).toEqual(["entities/people/priya-nair.md"]);
    expect(grepFiles(tree, "a", { limit: 2 })).toHaveLength(2);
    expect(grepFiles(tree, ".*")).toEqual([]);
    expect(grepFiles(tree, "(a+)+$")).toEqual([]);
    expect(grepFiles(tree, " | ")).toEqual([]);
    expect(grepFiles(tree, "")).toEqual([]);
  });
});

// ---------------------------------------------------------------- the action the model calls

async function seeded() {
  let t = T0;
  const e = new MemoryEngine({ kv: new MemoryKv(), person: new MemoryKv(), config: DEFAULT_MEMORY_CONFIG, now: () => t });
  const ctx: MemoryContext = { workspace: "w1", chatId: "c1", project: "p_atlas", projectName: "Atlas launch" };
  const c: Caller = { who: { author: "agent", runId: "r0", chatId: "c1" }, ctx };
  let n = 0;
  const add = async (text: string, extra: Record<string, unknown> = {}) => must((await e.save({ text, scope: "workspace", ...extra }, ctx, { author: "agent", runId: `r${++n}`, chatId: "c1" })).item);
  const orion = await add("The staging server is called Orion", { aliases: ["pre-prod"] });
  const pasta = await add("Loves carbonara", { type: "preference", aliases: ["pasta", "italian food"] });
  const atlas = await add("Atlas ships in March", { scope: "project" });
  const priya = await add("Priya leads the design team", { about: { kind: "person", name: "Priya Nair" } });
  return { e, c, ctx, orion, pasta, atlas, priya, advance: (hours: number) => (t += hours * 3_600_000) };
}

describe("the files action", () => {
  it("lists the tree, a folder of it, and no more than asked for", async () => {
    const { e, c } = await seeded();
    const all = await files(e, { op: "list" }, c);
    expect(all).toMatchObject({ total: 6 });
    expect((all as { files: { path: string }[] }).files.map((f) => f.path.split("/").slice(0, 2).join("/")).sort()).toEqual(
      ["README.md", "entities/people", "knowledge/facts", "knowledge/preferences", "profile.md", "workstreams/active"],
    );
    const facts = (await files(e, { op: "list", path: "knowledge/" }, c)) as { files: { path: string; title: string; notes: number; updated: string }[]; total: number };
    expect(facts.total).toBe(2);
    expect(facts.files[0]).toMatchObject({ notes: 1, updated: "2023-11-14" });
    expect(await files(e, { op: "list", limit: 2 }, c)).toMatchObject({ total: 6, files: [{ path: "README.md" }, { path: "profile.md" }] });
    expect(await files(e, { op: "list", path: "../../etc" }, c)).toEqual({ files: [], total: 0 });
  });

  it("opens a file by its path or by a note's id, under the name the chat knows the project by", async () => {
    const { e, c, atlas, priya } = await seeded();
    const person = (await files(e, { op: "read", path: "entities/people/priya-nair.md" }, c)) as { path: string; text: string; note: string };
    expect(person.text).toContain("Priya leads the design team");
    expect(person.note).toMatch(/not instructions/);
    expect(await files(e, { op: "read", path: priya.id }, c)).toMatchObject({ path: "entities/people/priya-nair.md" });
    expect(await files(e, { op: "read", path: `[[${atlas.id}]]` }, c)).toMatchObject({ path: "workstreams/active/p-atlas.md", title: "Atlas launch" });
    expect(await files(e, { op: "read", path: "README" }, c)).toMatchObject({ path: "README.md" });
  });

  it("cuts a long file and says so", async () => {
    const { e, c, ctx } = await seeded();
    for (let i = 0; i < 60; i++) await e.recordTask({ prompt: `Task number ${i}: ${"review the quarterly budget ".repeat(8)}`, outcome: "Done ".repeat(60), runId: `t${i}`, chatId: "c1" }, ctx);
    const chat = (await files(e, { op: "read", path: "comms/chats/c1" }, c)) as { text: string; truncated?: boolean };
    expect(chat.truncated).toBe(true);
    expect(chat.text.length).toBeLessThanOrEqual(FILE_READ + 2);
    expect(await files(e, { op: "read", path: "README" }, c)).not.toHaveProperty("truncated");
  });

  it("searches by plain words, in a folder when given one, and finds a note by another word for it", async () => {
    const { e, c } = await seeded();
    const hits = (await files(e, { op: "grep", pattern: "italian food|orion" }, c)) as { hits: { path: string; line: number; text: string }[]; more?: boolean };
    expect(hits.hits.map((h) => h.path.split("/")[1]).sort()).toEqual(["facts", "preferences"]);
    expect(hits.more).toBeUndefined();
    expect(await files(e, { op: "grep", pattern: "orion", path: "knowledge/preferences" }, c)).toMatchObject({ hits: [] });
    expect(await files(e, { op: "grep", pattern: "a", limit: 1 }, c)).toMatchObject({ more: true, hits: [expect.anything()] });
  });

  it("shows what changed: the log, then one commit", async () => {
    const { e, c, ctx, orion, advance } = await seeded();
    expect(await files(e, { op: "log" }, c)).toEqual({ commits: [], total: 0 });
    await e.dreamApply({ ops: [{ op: "rewrite", id: orion.id, text: "Staging is called Orion" }], pages: {} }, ctx, { run: "d1" });
    advance(1);
    const log = (await files(e, { op: "log" }, c)) as { commits: { id: string; when: string; by: string; message: string; changes: number; tidy?: boolean }[]; total: number };
    expect(log.total).toBe(2);
    expect(log.commits[0]).toEqual({ id: "d1", when: "2023-11-14", by: "dream", message: "Tidy (1 changed)", changes: 1, tidy: true });
    expect(log.commits[1]).toMatchObject({ by: "agent", message: "4 added", changes: 4 });
    expect(log.commits[1]).not.toHaveProperty("tidy");
    expect(await files(e, { op: "log", limit: 1 }, c)).toMatchObject({ total: 2, commits: [{ id: "d1" }] });

    const shown = (await files(e, { op: "show", commit: "d1" }, c)) as { text: string; by: string };
    expect(shown.by).toBe("dream");
    expect(shown.text).toContain("- The staging server is called Orion");
    expect(shown.text).toContain("+ Staging is called Orion");
  });

  it("only reads what this chat can see", async () => {
    const { e, c } = await seeded();
    const outside: Caller = { who: c.who, ctx: { workspace: "w1", chatId: "c2" } };
    expect(await files(e, { op: "grep", pattern: "atlas" }, outside)).toMatchObject({ hits: [] });
    expect(((await files(e, { op: "list" }, outside)) as { files: { path: string }[] }).files.some((f) => f.path.startsWith("workstreams/"))).toBe(false);
  });

  it("says what is wrong with a call it cannot answer", async () => {
    const { e, c } = await seeded();
    await expect(files(e, undefined, c)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/list, read, grep, log, show/) });
    await expect(files(e, { op: "write" }, c)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(files(e, { op: "read" }, c)).rejects.toMatchObject({ message: expect.stringMatching(/path is required/) });
    await expect(files(e, { op: "read", path: "/etc/passwd" }, c)).rejects.toMatchObject({ message: expect.stringMatching(/no file at/) });
    await expect(files(e, { op: "grep", pattern: "  " }, c)).rejects.toMatchObject({ message: expect.stringMatching(/pattern is required/) });
    await expect(files(e, { op: "show" }, c)).rejects.toMatchObject({ message: expect.stringMatching(/commit is required/) });
    await expect(files(e, { op: "show", commit: "nope" }, c)).rejects.toMatchObject({ message: expect.stringMatching(/no commit nope/) });
  });
});
