import { describe, expect, it, vi } from "vitest";
import { chaptersOf, changedWords, factOf, type Facts, linesOf, listWords, MAX_FOLDERS, narrow, noFacts, pagesFrom, changedFrom, tasksFrom, wantedFor } from "./projectContents";
import { askFacts } from "./projectFacts";
import type { ProjectItem } from "./projects";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser", F = "dev.mini.files", R = "dev.mini.reader", T = "dev.mini.teamboard";
let n = 0;
const item = (appId: string, id: string, x: Partial<ProjectItem> = {}): ProjectItem => ({ appId, id, kind: "item", title: id, addedAt: ++n, ...x });
const page = (id: string, x: Partial<ProjectItem> = {}) => item(B, id, { kind: "tab", title: `Page ${id}`, url: `https://${id}.test/`, ...x });
const now = new Date(2026, 11, 24, 12).getTime(), HOUR = 3_600_000;
const line = (i: ProjectItem, live: SbEntry[] = []) => { const [l] = linesOf({ items: [i] }, live, true); if (!l) throw new Error("no line"); return l; };
const facts = (x: Partial<Facts>): Facts => ({ ...noFacts, ...x });

describe("chapters", () => {
  const items = [page("a"), item(R, "open:x/plan.pdf"), item("dev.mini.notes", "n1"), item(F, "open:trips/"), item("dev.mini.creative", "s", { kind: "session" }), item("dev.mini.agent", "c", { kind: "chat" }), item(T, "t", { kind: "task" }), item("dev.mini.builder", "b"), item("com.else", "z"), item("dev.mini.editor", "a.md")];
  it("puts each kind under plain words, in one fixed order, and leaves empty ones out", () => {
    expect(chaptersOf(linesOf({ items }, [], true)).map((c) => [c.title, c.lines.map((l) => l.item.id)])).toEqual([
      ["Documents", ["open:x/plan.pdf", "open:trips/", "a.md"]], ["Notes", ["n1"]], ["Boards and drawings", ["s"]], ["Pages", ["a"]],
      ["Chats", ["c"]], ["Tasks", ["t"]], ["Apps made here", ["b"]], ["Other", ["z"]],
    ]);
    expect(chaptersOf(linesOf({ items: [page("a")] }, [], true)).map((c) => c.id)).toEqual(["pages"]);
  });
  it("keeps the project's order, or puts the last added first", () => {
    const three = [page("a"), page("b"), page("c", { addedAt: 1 })], lines = linesOf({ items: three }, [], true);
    const order = (latest: boolean) => chaptersOf(lines, latest)[0]?.lines.map((l) => l.item.id);
    expect(order(false)).toEqual(["a", "b", "c"]);
    expect(order(true)).toEqual(["b", "a", "c"]);
  });
  it("narrows by the words shown, a page's site too", () => {
    const lines = linesOf({ items: [page("alpha"), page("beta")] }, [], true);
    expect(narrow(lines, "PAGE alpha").map((l) => l.item.id)).toEqual(["alpha"]);
    expect(narrow(lines, "beta.test").map((l) => l.item.id)).toEqual(["beta"]);
    expect(narrow(lines, " ")).toHaveLength(2);
  });
});

describe("the fact at the end of a line", () => {
  it("says a PDF's page, or that it is read, whichever app has it", () => {
    const pages = pagesFrom({ documents: [{ path: "a.pdf", page: 12, pages: 80 }, { path: "b.pdf", page: 9, pages: 9 }, { path: "c.pdf", page: 0, pages: 3 }, null] });
    expect(factOf(line(item(R, "open:a.pdf")), facts({ pages }), now)).toEqual({ words: "page 12 of 80", read: 0.15 });
    expect(factOf(line(item(F, "open:b.pdf")), facts({ pages }), now)).toEqual({ words: "read", read: 1 });
    expect(factOf(line(item(R, "c.pdf")), facts({ pages }), now).words).toBe("");
  });
  it("says when a file changed, a task's column, a page's site and that a folder is one", () => {
    const changed = changedFrom({ entries: [{ path: "x/a.md", kind: "file", mtime: now - HOUR }, { path: "x/d", kind: "dir", mtime: now }] });
    expect(factOf(line(item("dev.mini.editor", "x/a.md")), facts({ changed }), now).words).toBe("changed today");
    expect(factOf(line(item(F, "open:x/d/")), facts({ changed }), now).words).toBe("folder");
    expect(factOf(line(item(T, "t1", { kind: "task" })), facts({ tasks: tasksFrom({ tasks: [{ id: "t1", column: "Doing" }] }) }), now).words).toBe("Doing");
    expect(factOf(line(page("alpha")), noFacts, now).words).toBe("Alpha");
    expect(factOf(line(item("dev.mini.notes", "n")), noFacts, now).words).toBe("");
    expect(changedWords(now - 25 * HOUR, now)).toBe("changed yesterday");
    expect(changedWords(new Date(2025, 0, 9).getTime(), now)).toMatch(/2025/);
    expect(changedWords(now + 24 * HOUR, now)).not.toMatch(/tomorrow/i);
  });
  it("says open only for what is open, not for what an app merely lists", () => {
    const row = (e: Partial<SbEntry>): SbEntry => ({ appId: "dev.mini.notes", id: "n", kind: "item", title: "N", ...e });
    expect(factOf(line(item("dev.mini.notes", "n"), [row({})]), noFacts, now).words).toBe("");
    expect(factOf(line(item("dev.mini.notes", "n"), [row({ selected: true })]), noFacts, now).words).toBe("open");
    expect(factOf(line(page("a"), [row({ appId: B, id: "a", kind: "tab", url: "https://a.test/" })]), noFacts, now).words).toBe("open");
    expect(line(item(R, "open:a.pdf"), [row({ appId: R, id: "a.pdf" })]).open).toBe(false); // pinned, not open
  });
});

describe("what is asked", () => {
  it("asks only for what the project has, and of Files at most a few folders", () => {
    expect(wantedFor(linesOf({ items: [page("a"), item("dev.mini.notes", "n"), item(F, "open:trips/")] }, [], true))).toEqual({ reader: false, tasks: false, folders: [] });
    const many = Array.from({ length: 12 }, (_, i) => item(F, `open:f${i}/a.txt`));
    const w = wantedFor(linesOf({ items: [...many, item(R, "open:f11/b.pdf"), item(T, "t", { kind: "task" })] }, [], true));
    expect(w).toMatchObject({ reader: true, tasks: true });
    expect(w.folders).toHaveLength(MAX_FOLDERS);
    expect(w.folders[0]).toBe("f11");
  });
  it("calls read-only actions only, and leaves out what fails or says no", async () => {
    const invoke = vi.fn(async ({ action }: { action: string }) => { if (action === "files.list.v1") throw new Error("gone"); return { status: "ok", output: { tasks: [{ id: "t", column: "Done" }] } }; });
    const parts: Partial<Facts>[] = [];
    const actions = [{ id: "reader.library.list.v1", sideEffect: "local" }, { id: "files.list.v1", sideEffect: "none" }, { id: "teamboard.tasks.list.v1", sideEffect: "none" }] as never;
    await askFacts({ reader: true, tasks: true, folders: ["x"] }, actions, invoke as never, { workspace: "local:w1" } as never, (p) => parts.push(p));
    expect(invoke.mock.calls.map(([a]) => a.action)).toEqual(["files.list.v1", "teamboard.tasks.list.v1"]);
    expect(invoke.mock.calls[0]?.[0]).toMatchObject({ input: { path: "x" }, context: { workspace: "local:w1" } });
    expect(parts.map((p) => [...(p.tasks ?? [])])).toEqual([[["t", "Done"]]]);
  });
});

describe("while someone else may be looking", () => {
  it("says what the sidebar says: no name, no site", () => {
    expect(linesOf({ items: [page("a"), item(R, "open:secret.pdf")] }, [], false).map((l) => [l.title, l.site])).toEqual([["A page", ""], ["An item", ""]]);
    const hidden: SbEntry = { appId: B, id: "a", kind: "tab", title: "Private tab", url: "https://a.test/", redacted: true };
    expect(linesOf({ items: [page("a")] }, [hidden], true)[0]).toMatchObject({ title: "Private tab", site: "" });
  });
});

describe("copied as a list", () => {
  it("is names, with an address for a page and nothing that is hidden", () => {
    const items = [page("a", { title: "Fares [2026]", url: "https://a.test/x_(y)" }), item("dev.mini.notes", "n", { title: "Pack *light*" }), page("p")];
    const hidden: SbEntry = { appId: B, id: "p", kind: "tab", title: "Hidden", url: "https://p.test/", private: true };
    expect(listWords({ name: "Trip", about: "Lisbon in March" }, chaptersOf(linesOf({ items }, [hidden], true)))).toBe(
      "# Trip\n\nLisbon in March\n\n## Notes\n\n- Pack \\*light\\*\n\n## Pages\n\n- [Fares \\[2026\\]](https://a.test/x_%28y%29)\n");
  });
});
