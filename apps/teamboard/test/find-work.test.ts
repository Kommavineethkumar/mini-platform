// "Link something…" (findWork.ts): what each app's answer becomes, who may see it, and that a slow, failing, asking or hostile app
// changes nothing for the others.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_MS, RECENT_MAX, createFinder, grouped, madeNote, newNoteInput, pageFound, recent, typedAddress, type FindClient, type Found, type Place } from "../src/findWork";
import { isPrivate, readPrivate } from "../src/privateWork";

const NOW = new Date(2026, 11, 24, 10, 0).getTime(), HOUR = 3_600_000;
const TEAM: Place = { team: true, canShare: true, project: true }, MINE: Place = { team: false, canShare: true, project: false };
const ok = (output: unknown) => ({ status: "ok", output });
const ANSWERS: Record<string, unknown> = {
  "notes.search.v1": ok({ notes: [{ id: "n_1", title: "Launch notes", updatedAt: NOW - HOUR, text: "the whole note" }, { id: "n_2", title: "", updatedAt: NOW }] }),
  "notes.list.v1": ok({ notes: [{ id: "n_1", title: "Launch notes", updatedAt: NOW - HOUR }] }),
  "canvas.widget.boards.v1": ok({ kind: "list", items: [
    { id: "canvas.copy.a1", title: "Launch board", time: NOW - 2 * HOUR, open: { app: "dev.mini.canvas", view: "main", params: { board: "canvas.copy.a1", go: "abc:1" } } },
    { id: "project-1", title: "Project canvas", time: NOW - 3 * HOUR, open: { app: "dev.mini.canvas", view: "main", params: { go: "abc:2" } } },
    { id: "personal-2", title: "Personal canvas", time: NOW, open: { app: "dev.mini.canvas", view: "main" } }] }),
  "browser.kept.list.v1": ok({ sources: [{ id: "bookmarks", label: "Bookmarks" }], items: [
    { id: "b1", source: "bookmarks", title: "Launch plan", snippet: "example.com", updatedAt: NOW - 4 * HOUR, open: { view: "main", params: { url: "https://www.example.com/plan?utm_source=x&token=s3cret" } } }] }),
  "browser.tabs.list.v1": ok({ tabs: [{ url: "https://news.test/a/", title: "The news" }, { url: "https://other.test/", title: "Other" }] }),
  "files.search.v1": ok({ results: [{ path: "docs/launch.md", kind: "file" }, { path: "docs/launch.pdf", kind: "file" }, { path: "docs", kind: "dir" }] }),
  "files.widget.recent.v1": ok({ items: [{ time: NOW - 5 * HOUR, open: { params: { path: "a.txt" } } }] }),
  "reader.search.v1": ok({}),
  "agent.conversations.search.v1": ok({ conversations: [{ id: "c1", title: "Launch chat", bot: false, updatedAt: NOW }] }),
  "agent.conversations.list.v1": ok({ conversations: [{ id: "c1", title: "Launch chat", updatedAt: NOW }, { id: "b", title: "Bot", bot: true, updatedAt: NOW }, { id: "w", title: "Work", workOf: "b", updatedAt: NOW }] }),
  "builder.apps.list.v1": ok({ apps: [{ draftId: "p1", name: "Launch app" }], more: 0 }),
  "schedule.meetings.next.v1": ok({ meetings: [{ key: "me:ev@home@2026-12-25", series: "me:ev@home", title: "Launch call", start: NOW + 24 * HOUR, end: NOW + 25 * HOUR }, { key: "me:x@home", title: "Launch lunch", start: NOW + HOUR, end: NOW + 2 * HOUR }] }),
  "schedule.events.list.v1": ok({ events: [
    { id: "ev@home", title: "Launch call", start: "2026-12-25T10:00", end: "2026-12-25T11:00", day: "2026-12-25" },
    { id: "old", title: "Launch over", start: "2026-12-24T08:00", end: "2026-12-24T09:00", day: "2026-12-24" },
    { title: "Launch hidden", busy: true, start: "2026-12-26T08:00", end: "2026-12-26T09:00", day: "2026-12-26" }] }),
};
const fake = (over: Record<string, unknown> = {}) => {
  const all: Record<string, unknown> = { ...ANSWERS, ...over };
  const invoke = vi.fn(async (action: string, _input: unknown) => { const a = all[action]; return typeof a === "function" ? (a as () => unknown)() : a; });
  return { invoke, actions: vi.fn(async () => ({ actions: Object.keys(all).map((id) => ({ id })) })) } satisfies FindClient;
};
const ask = async (client: FindClient, q: string, place = TEAM) => createFinder(client, place, () => NOW).find(q, () => {});
const titles = (parts: Found[][]) => parts.flat().map((f) => f.work.title);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

it("finds in every app, by app, with what opens each again", async () => {
  const groups = grouped(await ask(fake(), "launch"), "launch");
  expect(groups.map((g) => [g.app.replace("dev.mini.", ""), g.rows.map((f) => f.work.title)])).toEqual([
    ["notes", ["Launch notes", "Untitled"]], ["canvas", ["Launch board"]], ["browser", ["Launch plan"]], ["files", ["launch.md"]], ["reader", ["launch.pdf"]],
    ["agent", ["Launch chat"]], ["builder", ["Launch app"]], ["schedule", ["Launch call", "Launch lunch"]],
  ]);
  const back = Object.fromEntries(groups.flatMap((g) => g.rows).map((f) => [f.work.title, isPrivate(f.work) ? f.work.back.params : f.work.back]));
  expect(back).toMatchObject({ "Launch notes": { noteId: "n_1" }, "Launch board": { board: "canvas.copy.a1" }, "Launch plan": { url: "https://www.example.com/plan" }, "launch.md": { path: "docs/launch.md" },
    "Launch chat": { conversationId: "c1" }, "Launch app": { project: "p1" }, "Launch call": { eventId: "ev@home", day: "2026-12-25" }, "Launch lunch": { eventId: "x@home", day: "2026-12-24" } });
});

it("tells the team about pages and its own canvas only: a personal note, a board of one's own and the rest stay with the person", async () => {
  const shared = (parts: Found[][]) => parts.flat().filter((f) => !isPrivate(f.work)).map((f) => f.work.title);
  expect(shared(await ask(fake(), "launch"))).toEqual(["Launch plan"]);
  expect(shared(await ask(fake(), ""))).toEqual(["Project canvas", "Launch plan"]);
  // Someone who can only view the board keeps every link to themselves, and what is kept can be read again.
  const viewer = (await ask(fake(), "", { ...TEAM, canShare: false })).flat();
  expect(viewer.filter((f) => !isPrivate(f.work))).toEqual([]);
  const links = viewer.map((f) => ({ ...f.work, task: "t1", at: 1 }));
  expect(readPrivate({ v: 1, links })).toHaveLength(links.length);
  // On a personal board everything is only here, and a note is an ordinary link.
  expect(shared(await ask(fake(), "", MINE))).toEqual(["Launch notes", "Launch board", "Project canvas", "Launch plan"]);
});

it("mixes the latest of every app by how near they are to now, and never more than eight", async () => {
  const parts = await ask(fake(), "");
  expect(recent(parts, NOW).map((f) => f.work.title)).toEqual(["Launch chat", "Launch notes", "Launch lunch", "Launch board", "Project canvas", "Launch plan", "a.txt", "Launch call"]);
  expect(recent(parts, NOW)).toHaveLength(RECENT_MAX);
  expect(titles(parts)).not.toContain("Bot");
  expect(titles(parts)).not.toContain("Work");
});

it("is held up by nobody: a slow app and a failing one show nothing, and the rest are there at once", async () => {
  const client = fake({ "notes.search.v1": () => new Promise(() => {}), "files.search.v1": () => { throw new Error("no"); }, "builder.apps.list.v1": { status: "denied", error: { code: "forbidden" } } });
  const heard: Found[][][] = [];
  const done = createFinder(client, TEAM, () => NOW).find("launch", (p) => heard.push(p));
  await vi.advanceTimersByTimeAsync(10);
  expect(titles(heard.at(-1) ?? [])).toContain("Launch chat");
  await vi.advanceTimersByTimeAsync(ANSWER_MS);
  expect(titles(await done)).not.toEqual(expect.arrayContaining(["Launch notes"]));
  expect(titles(await done)).not.toContain("launch.md");
});

it("does not ask an app again once a call to it waits for the person, even when it says so late", async () => {
  const client = fake({ "notes.search.v1": { status: "pending" }, "agent.conversations.search.v1": () => new Promise((r) => setTimeout(() => r({ status: "pending" }), ANSWER_MS + 500)) });
  const finder = createFinder(client, TEAM, () => NOW);
  const first = finder.find("launch", () => {});
  await vi.advanceTimersByTimeAsync(ANSWER_MS + 1000);
  await first;
  client.invoke.mockClear();
  await finder.find("plan", () => {});
  await finder.find("", () => {});
  const asked = client.invoke.mock.calls.map((c) => c[0]);
  expect(asked.filter((a) => a.startsWith("notes.") || a.startsWith("agent."))).toEqual([]);
  expect(asked).toContain("files.search.v1");
});

it("asks only the apps that are here, never Browser's history or Reader's own list, and nobody when Mini does not say", async () => {
  const client = fake();
  await ask(client, "launch"); await ask(client, "");
  const asked = client.invoke.mock.calls.map((c) => c[0]);
  expect(asked.some((a) => /history|reader\./.test(a))).toBe(false);
  const few = fake(); few.actions.mockResolvedValue({ actions: [{ id: "notes.search.v1" }, null, { id: 4 }] as never });
  expect(titles(await ask(few, "launch"))).toEqual(["Launch notes", "Untitled"]);
  expect(few.invoke).toHaveBeenCalledTimes(1);
  const broken = fake(); broken.actions.mockRejectedValue(new Error("no"));
  expect(await ask(broken, "launch").then(titles)).toEqual([]);
  // A PDF opens in Files where there is no Reader.
  const noReader = fake(); noReader.actions.mockResolvedValue({ actions: [{ id: "files.search.v1" }] });
  expect((await ask(noReader, "launch")).flat().map((f) => f.app)).toEqual(["dev.mini.files", "dev.mini.files"]);
});

it("never offers a row that could not open, whatever an app answers", async () => {
  const bad = [null, 4, "x", [], {}, { id: { a: 1 }, title: "T" }];
  const hostile = fake({
    "notes.search.v1": ok({ notes: [...bad, { id: "../x", title: "T" }, { id: "n_9", title: "A\u202eB\nC" }] }),
    "canvas.widget.boards.v1": ok({ items: [...bad, { id: "project-0", title: "launch", open: { params: { board: "a b" } } }, { id: "project-0", title: { toString: 1 } }] }),
    "browser.kept.list.v1": ok({ sources: [{ id: "bookmarks", label: "B" }], items: [...bad, { id: "1", source: "bookmarks", title: "launch", open: { view: "main", params: { url: "javascript:alert(1)" } } }, { id: "2", source: "bookmarks", title: "launch", open: { view: "main", params: { url: "file:///etc/passwd" } } }] }),
    "files.search.v1": ok({ results: [...bad, { path: "/etc/passwd", kind: "file" }, { path: "../launch.md", kind: "file" }, { path: "C:\\launch.md", kind: "file" }] }),
    "agent.conversations.search.v1": ok({ conversations: [...bad, { id: "a/b", title: "launch" }, { id: "ok", title: "Hidden", private: true }] }),
    "builder.apps.list.v1": ok({ apps: { length: 3 } }),
    "schedule.meetings.next.v1": ok({ meetings: [...bad, { key: "a", title: "launch", start: 1e300, end: 1e301 }, { key: "a b", title: "launch", start: NOW, end: NOW + 1 }] }),
    "schedule.events.list.v1": ok({ events: [...bad, { id: "e", title: "launch", start: "soon", end: "later", day: "x" }] }),
  });
  const parts = await ask(hostile, "launch");
  expect(titles(parts)).toEqual(["A B C"]);
  for (const wrong of [null, undefined, "x", 5, [], { status: "ok" }, { status: "ok", output: [] }]) {
    const client = fake(Object.fromEntries(Object.keys(ANSWERS).map((id) => [id, wrong])));
    expect(titles(await ask(client, "launch"))).toEqual([]);
    expect(await createFinder(client, TEAM).titleOf("https://a.test/")).toBe("");
  }
});

it("takes a web address clean, and says why another one cannot be added", () => {
  expect(typedAddress(" https://user:pw@www.example.com/a?utm_source=x&token=1&q=2#top ")).toEqual({ url: "https://www.example.com/a?q=2" });
  expect(typedAddress("www.example.com")).toEqual({ url: "https://www.example.com/" });
  expect(typedAddress("example.com/plan")).toEqual({ url: "https://example.com/plan" });
  for (const words of ["", "launch plan", "plan.md", "docs/plan.md", "javascript:alert(1)", "see https://a.test"]) expect(typedAddress(words), words).toBeNull();
  expect(typedAddress("mini://open?app=local.interviews&item=record%3Acandidates%3Ac1")).toEqual({ problem: "A link to something in Mini goes in the notes of the task. It opens from there with one press." });
  for (const wrong of ["file:///etc/passwd", "ftp://a.test/x", "https://"]) expect(typedAddress(wrong), wrong).toHaveProperty("problem");
});

it("calls a page by its bookmark, else by a tab that shows it, else by where it is", async () => {
  const finder = createFinder(fake(), TEAM);
  expect(await finder.titleOf("https://example.com/plan")).toBe("Launch plan");
  expect(await finder.titleOf("https://news.test/a")).toBe("The news");
  expect(await finder.titleOf("https://news.test/b")).toBe("");
  expect(pageFound("https://www.news.test/b/", "", TEAM)?.work).toEqual({ from: "browser", title: "news.test/b", back: { url: "https://www.news.test/b/" } });
});

it("makes a plain note named after the task, a link only the person sees on a team's board", () => {
  expect(newNoteInput("Ship\nit", "ws")).toEqual({ text: "Ship it", kind: "note", expectedWorkspace: "ws" });
  const made = madeNote(ok({ id: "n_7" }), "Ship it", TEAM);
  expect(made).toMatchObject({ work: { app: "dev.mini.notes", title: "Ship it", back: { params: { noteId: "n_7" } } } });
  expect(madeNote(ok({ id: "n_7" }), "Ship it", MINE)).toMatchObject({ work: { from: "notes", back: { noteId: "n_7" } } });
  expect(madeNote({ status: "pending" }, "Ship it", TEAM)).toContain("Requests");
  for (const wrong of [null, { status: "error" }, ok({}), ok({ id: "../x" })]) expect(madeNote(wrong, "Ship it", TEAM)).toBe("The note was not made. Try again.");
});

it("finds the records that made apps share with the workspace, by a word of their name, and never asks them for a list", async () => {
  const list = Array.from({ length: 1500 }, (_, i) => ({ id: `x.a${i}.v1` }));
  const made = [["local.leads", "Leads"], ["local.trips", "Trips"], ["dev.mini.bills", "Bills"]].map(([appId, appName]) => ({ id: `${appId}.linked.items.v1`, appId, appName, sideEffect: "none", handler: "worker" }));
  const client: FindClient & { invoke: ReturnType<typeof vi.fn> } = {
    actions: async () => ({ actions: [...list, ...made] }),
    invoke: vi.fn(async (action: string) => (action.startsWith("local.leads") ? ok({ items: [
      { key: "record:leads:r1", title: "Acme", kind: "Lead", state: { label: "Talking", tone: "progress" } }, { key: "record:leads:r2", title: "Acme North", kind: "Lead" },
      { key: "record:leads:r4", title: "Acme South", kind: "Lead", limited: true },
      { key: "mine:7", title: "Acme, mine", kind: "Lead" }, { key: "record:leads:r3", title: "", kind: "Lead" }, null] }) : ok({ items: "x" }))),
  };
  const found = (await ask(client, "acme")).flat();
  expect(found.map((f) => [f.app, f.work, f.sub])).toEqual([
    ["local.leads", { from: "made", title: "Acme", back: { app: "local.leads", key: "record:leads:r1" } }, "Talking"],
    ["local.leads", { from: "made", title: "Acme North", back: { app: "local.leads", key: "record:leads:r2" } }, "Lead"],
    // Not everyone on the board may see this one: the task keeps no name, and whoever looks for it reads which it is.
    ["local.leads", { from: "made", title: "A record in Leads", back: { app: "local.leads", key: "record:leads:r4" } }, "Acme South · Lead"],
  ]);
  expect(client.invoke.mock.calls.map((c) => c[0])).toEqual(["local.leads.linked.items.v1", "local.trips.linked.items.v1"]);
  // Who may only look at the board keeps it as a link of their own, which opens the same record.
  const viewer = (await ask(client, "acme", { ...TEAM, canShare: false })).flat();
  expect(viewer.map((f) => f.work)[0]).toEqual({ app: "local.leads", title: "Acme", back: { view: "main", params: { sharedItem: "record:leads:r1" } } });
  expect(readPrivate({ v: 1, links: viewer.map((f) => ({ ...f.work, task: "t1", at: 1 })) })).toHaveLength(3);
  // Nothing typed, or a board of one's own: they are not asked.
  client.invoke.mockClear();
  await ask(client, ""); await ask(client, "acme", MINE);
  expect(client.invoke).not.toHaveBeenCalled();
});
